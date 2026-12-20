'use strict';
// The link to one switcher.
//
// Rules (from the agreed architecture):
//  • only this object talks to the switcher, and every operation goes through one queue;
//  • connect on demand, close the connection cleanly after idle time;
//  • the switcher did not answer — a pause of growing length, not repeated attempts;
//  • the connection dropped — do NOT reconnect by ourselves (the atem-connection library
//    would reconnect every second and breed "ghosts"), wait for the next operation instead;
//  • never hold two connections: a new one opens only after the old one is closed;
//  • an on-air switcher (onAir: true) is not touched at all in trial versions.
//
// 0.12.1:
//  • "Disconnect" and closing when idle go through the queue too: they used to break the connection
//    in the middle of another operation (a backup in the Terminal, a restore from the browser);
//  • every connection attempt has its own number: closing during a connect cancels the attempt
//    instead of letting it finish (it used to give a false "the switcher did not answer" and a 15 s pause);
//  • exclusive(): the limit test opens its own connections — operations through the bridge are refused meanwhile.

const { EventEmitter } = require('events');
const { BridgeError, withTimeout, sleep } = require('./util');

const STATUS = Object.freeze({ CLOSED: 'closed', CONNECTING: 'connecting', CONNECTED: 'connected' });

/** Pauses after failed connection attempts, seconds. */
const BACKOFF_S = [15, 30, 60, 120, 300];

const KNOWN_PROTOCOLS = {
  131094: '7.2', 131099: '7.5.2', 131100: '8.0', 131101: '8.0.1',
  131102: '8.1.1', 131103: '9.4', 131104: '9.6',
};
const NEWEST_KNOWN_PROTOCOL = 131104;

/** "protocol 2.32". 0.11.0: without "the library knows it as firmware 9.6" — that was confusing:
 *  the 2 M/E runs firmware 10.2, and the library just takes the firmware number from its old list. */
function describeProtocol(v) {
  if (!v) return 'protocol version unknown';
  const text = `protocol ${v >>> 16}.${v & 0xffff}`;
  if (KNOWN_PROTOCOLS[v]) return text;
  if (v > NEWEST_KNOWN_PROTOCOL) return `${text} — newer than the library knows; reading and writing are checked`;
  return `${text} (older than expected)`;
}

function readInfo(atem) {
  const info = (atem.state && atem.state.info) || {};
  const props = (atem.state && atem.state.macro && atem.state.macro.macroProperties) || [];
  return {
    productIdentifier: info.productIdentifier || 'ATEM (model not reported)',
    model: info.model,
    apiVersion: info.apiVersion,
    macroCount: (info.macroPool && info.macroPool.macroCount) || props.length || 100,
    mixEffects: Array.isArray(info.mixEffects) ? info.mixEffects.filter(Boolean).length : undefined,
    superSources: Array.isArray(info.superSources) ? info.superSources.filter(Boolean).length : undefined,
  };
}

class SwitcherLink extends EventEmitter {
  /**
   * @param switcher {id, name, address, onAir}
   * @param opts.AtemClass  the connection class (in tests — a fake switcher)
   * @param opts.connectTimeoutMs, opts.idleMs, opts.now
   */
  constructor(switcher, opts = {}) {
    super();
    this.switcher = switcher;
    this.AtemClass = opts.AtemClass || require('atem-connection').Atem;
    this.connectTimeoutMs = opts.connectTimeoutMs ?? 10000;
    this.idleMs = opts.idleMs ?? 10 * 60 * 1000;
    // 0.11.0: limit test on a 2 M/E — after a drop the switcher frees the place within 15 s.
    // A new connection no sooner than 20 s after the previous one, so two places are never taken.
    this.reconnectGapMs = opts.reconnectGapMs ?? 20000;
    this.now = opts.now || Date.now;
    this.atem = null;
    this.status = STATUS.CLOSED;
    this.info = null;
    this.connectedAt = 0;
    this.lastClosedAt = 0;
    this.failures = 0;
    this.pausedUntil = 0;
    this.idleDeadline = 0;
    this._queue = Promise.resolve();
    this._connecting = null;
    this._attempt = 0;      // 0.12.1: number of the current connection attempt
    this._wake = null;      // interrupts waiting for a pause or for the switcher's answer
    this._pending = 0;      // operations in the queue, including the running one
    this._lockReason = null; // 0.12.1: while the limit test runs — the text of the reason
    this._idleSeq = 0;
    this._idleTimer = null;
    this._holds = 0;
    this._busy = 0;
    // 0.11.0: what the reason for a drop is made of
    this._recent = [];      // the latest library messages {t, text}
    this._lastHeard = 0;    // when the switcher last sent anything
    this._tickAt = 0;       // the bridge's own "pulse": a big gap = the computer slept
    this._sleptMs = 0;
    this._sleptAt = 0;
    this._ticker = null;
    this.lastLoss = null;   // {at, reason, key, params}
  }

  // ---------- state for the screen ----------

  pauseLeftS() {
    return Math.max(0, Math.ceil((this.pausedUntil - this.now()) / 1000));
  }

  idleLeftS() {
    if (!this.idleDeadline) return 0;
    return Math.max(0, Math.ceil((this.idleDeadline - this.now()) / 1000));
  }

  isHeld() {
    return this._holds > 0;
  }

  // ---------- connecting ----------

  async open() {
    if (this.switcher.onAir) {
      throw new BridgeError('ON_AIR', `"${this.switcher.name}" is marked as on air. In trial versions the bridge does not connect to an on-air switcher.`, 'on-air', { name: this.switcher.name });
    }
    if (this.status === STATUS.CONNECTED && this.atem) return;
    if (this._connecting) return this._connecting;
    const left = this.pauseLeftS();
    if (left > 0) {
      throw new BridgeError('PAUSED', `The switcher did not answer recently. To avoid flooding it with retries, the next attempt is in ${left} s.`, 'paused', { s: left });
    }
    this._connecting = this._doOpen();
    try {
      await this._connecting;
    } finally {
      this._connecting = null;
    }
  }

  async _doOpen() {
    const my = ++this._attempt;
    const cancelled = () => my !== this._attempt;
    const { name, address } = this.switcher;
    this._setStatus(STATUS.CONNECTING);
    const gap = this.lastClosedAt ? this.reconnectGapMs - (this.now() - this.lastClosedAt) : 0;
    if (gap > 0) {
      this._log('info', `Waiting ${Math.ceil(gap / 1000)} s for the switcher to free the place of the previous connection…`);
      await this._wait(gap);
      if (cancelled()) return this._cancelled(false);
    }
    this._log('info', `Connecting to "${name}" (${address})…`);
    // 0.12.1: this.atem holds only a finished connection. Until the switcher answers, the object lives here,
    // so closing during a connect cannot leave "connected" without a connection.
    const atem = new this.AtemClass({});
    atem.on('error', (e) => { this._note(String(e)); this._log('error', `The library reports an error: ${e}`); });
    atem.on('info', (m) => this._note(String(m)));

    const ok = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), this.connectTimeoutMs);
      this._wake = () => { clearTimeout(timer); resolve(false); };
      atem.once('connected', () => {
        clearTimeout(timer);
        resolve(true);
      });
      Promise.resolve()
        .then(() => atem.connect(address))
        .catch((e) => {
          clearTimeout(timer);
          if (!cancelled()) this._log('error', `Could not start connecting: ${e.message || e}`);
          resolve(false);
        });
    });
    this._wake = null;

    if (cancelled()) {
      await this._destroy(atem);
      return this._cancelled(true);
    }
    if (!ok) {
      await this._destroy(atem);
      this.failures += 1;
      const pause = BACKOFF_S[Math.min(this.failures, BACKOFF_S.length) - 1];
      this.pausedUntil = this.now() + pause * 1000;
      this._setStatus(STATUS.CLOSED);
      const timeoutS = Math.round(this.connectTimeoutMs / 1000);
      const msg = `The switcher did not answer within ${timeoutS} s. ` +
        `Not retrying right away: pause ${pause} s.`;
      this._log('error', msg);
      const err = new BridgeError('NO_RESPONSE', msg, 'no-response', { timeoutS, pauseS: pause });
      err.logged = true; // already in the log — the screen need not repeat it
      throw err;
    }

    this.atem = atem;
    this.failures = 0;
    this.pausedUntil = 0;
    this.info = readInfo(atem);
    this.connectedAt = this.now();
    atem.on('disconnected', () => this._onLost(atem));
    atem.on('stateChanged', (state, paths) => { this._lastHeard = this.now(); this._onState(paths); });
    atem.on('receivedCommands', () => { this._lastHeard = this.now(); });
    this._lastHeard = this.now();
    this._recent = [];
    this._startTicker();
    this._setStatus(STATUS.CONNECTED);
    this._log('ok', `Connection OPEN: ${this.info.productIdentifier}, ${describeProtocol(this.info.apiVersion)}, ` +
      `macro slots: ${this.info.macroCount}`);
    this._armIdle();
  }

  /** A pause that can be interrupted (_cancelAttempt). */
  _wait(ms) {
    return new Promise((resolve) => {
      const t = setTimeout(() => { this._wake = null; resolve(); }, ms);
      this._wake = () => { clearTimeout(t); this._wake = null; resolve(); };
    });
  }

  /** 0.12.1 (A6): cancels the connection attempt in progress. It does not count as a failure. */
  _cancelAttempt() {
    if (!this._connecting) return;
    this._attempt += 1;
    if (this._wake) this._wake();
  }

  _cancelled(touched) {
    // the attempt already knocked on the switcher — the next one waits as after a normal close
    if (touched) this.lastClosedAt = this.now();
    this._setStatus(STATUS.CLOSED);
    this._log('info', 'Connecting cancelled — the connection was closed before the switcher answered');
    throw new BridgeError('CANCELLED', 'Connecting cancelled: the connection was closed before the switcher answered.', 'connect-cancelled');
  }

  /** A clean close right away, bypassing the queue. From outside — only when the program quits;
   *  on a person's command — disconnect(): it waits for the operations already in the queue. */
  async close(reason = 'on command') {
    this._clearIdle();
    if (this._connecting) {
      this._cancelAttempt();
      try {
        await this._connecting;
      } catch {
        // a cancelled attempt is exactly the result we want
      }
    }
    const atem = this.atem;
    if (!atem) {
      this._setStatus(STATUS.CLOSED);
      return;
    }
    this.atem = null;
    this._stopTicker();
    atem.removeAllListeners('disconnected');
    atem.removeAllListeners('stateChanged');
    await this._destroy(atem);
    this.lastClosedAt = this.now();
    this._setStatus(STATUS.CLOSED);
    this._log('info', `Connection CLOSED (${reason})`);
  }

  /** 0.12.1 (A4): closes on a person's command — after the operations already in the queue
   *  (backup, restore). A connection attempt in progress is cancelled at once. */
  disconnect(reason = 'on command') {
    this._cancelAttempt();
    return this._enqueue(() => this.close(reason));
  }

  /** 0.12.1 (A5): work that bypasses this connection — the limit test opens its own connections.
   *  Waits for the queued operations, closes the connection and lets nobody reach the switcher until fn ends:
   *  run() answers BUSY right away. After fn, the next connection waits the usual pause. */
  exclusive(reason, fn) {
    if (this._lockReason) return Promise.reject(this._lockedError());
    this._lockReason = reason;
    this.emit('busy', true);
    return this._enqueue(async () => {
      try {
        await this.close(`before: ${reason}`);
        return await fn();
      } finally {
        this._lockReason = null;
        this.lastClosedAt = this.now();
        this.emit('busy', this.isBusy());
      }
    });
  }

  _lockedError() {
    return new BridgeError('BUSY', `The ${this._lockReason} is running — operations with the switcher wait until it ends.`, 'locked', { reason: this._lockReason });
  }

  /** Is there work with the switcher: an operation in the queue or the limit test. */
  isBusy() {
    return this._pending > 0 || !!this._lockReason;
  }

  /** Waits until the queue is empty, but no longer than ms. true — it emptied. */
  async drain(ms) {
    let t;
    const late = new Promise((resolve) => { t = setTimeout(() => resolve(false), ms); });
    const done = this._queue.then(() => true);
    try {
      return await Promise.race([done, late]);
    } finally {
      clearTimeout(t);
    }
  }

  _enqueue(fn) {
    const job = this._queue.then(fn);
    this._queue = job.catch(() => {});
    return job;
  }

  async _destroy(atem) {
    try {
      await withTimeout(Promise.resolve().then(() => atem.destroy()), 5000, 'Closing the connection');
    } catch (e) {
      this._log('error', `Closing the connection ended with an error: ${e.message || e}`);
    }
    atem.removeAllListeners();
  }

  _onLost(atem) {
    if (this.atem !== atem) return;
    const info = this._lossInfo();
    const reason = info.reason;
    this._stopTicker();
    this.atem = null;
    this._clearIdle();
    this.lastClosedAt = this.now();
    this.lastLoss = { at: new Date(this.now()), reason, key: info.key, params: info.params };
    this._setStatus(STATUS.CLOSED);
    this._log('error', `Connection LOST: ${reason}. Not reconnecting by myself — ` +
      'will connect at the next operation.');
    atem.removeAllListeners('disconnected');
    atem.removeAllListeners('stateChanged');
    // Silence the library's built-in retries, otherwise it would knock on the switcher every second.
    this._destroy(atem).catch(() => {});
  }

  // ---------- reason for a drop (0.11.0) ----------

  _note(text) {
    this._recent.push({ t: this.now(), text });
    if (this._recent.length > 8) this._recent.shift();
  }

  /** A pulse once a second. If more than 4 s pass between beats, the computer slept or the process stood still. */
  _startTicker() {
    this._stopTicker();
    this._tickAt = this.now();
    this._ticker = setInterval(() => {
      const n = this.now();
      if (this._tickAt && n - this._tickAt > 4000) { this._sleptMs = n - this._tickAt; this._sleptAt = n; }
      this._tickAt = n;
    }, 1000);
    if (this._ticker.unref) this._ticker.unref();
  }

  _stopTicker() {
    if (this._ticker) clearInterval(this._ticker);
    this._ticker = null;
  }

  /**
   * A human explanation of a drop from what the bridge managed to notice.
   * 0.12.1: besides the text — key and params, so Workbench can phrase the reason itself.
   */
  _lossInfo() {
    const n = this.now();
    const parts = [];
    let key, params;
    const pending = this._tickAt ? n - this._tickAt : 0;          // the pulse had no time to beat after sleep
    const slept = pending > 4000 ? pending : (this._sleptAt && n - this._sleptAt < 20000 ? this._sleptMs : 0);
    if (slept) {
      key = 'loss-slept'; params = { s: Math.round(slept / 1000) };
      parts.push(`the computer was inactive for ${params.s} s (sleep or pause), the switcher did not wait for it`);
    } else if (this._lastHeard) {
      key = 'loss-silent'; params = { s: Math.round((n - this._lastHeard) / 1000) };
      parts.push(`the switcher sent no data for ${params.s} s`);
    } else {
      key = 'loss-no-answer'; params = {};
      parts.push('the switcher stopped answering');
    }
    const lib = this._recent.filter((r) => n - r.t < 20000).map((r) => r.text);
    if (lib.length) {
      params.lib = lib.slice(-2).join('; ');
      parts.push(`library message: ${params.lib}`);
    }
    return { reason: parts.join('; '), key, params };
  }

  _lossReason() {
    return this._lossInfo().reason;
  }

  _onState(paths) {
    for (const p of paths || []) {
      const m = /^macro\.macroProperties\.(\d+)$/.exec(p);
      if (m) this.emit('macroChanged', Number(m[1]));
      else if (p === 'macro.macroPlayer') this.emit('playerChanged');
    }
  }

  // ---------- operation queue ----------

  /**
   * Runs an operation with the switcher. Operations run strictly one at a time.
   * The connection opens when needed; after the operation the idle countdown starts.
   */
  run(fn) {
    if (this._lockReason) return Promise.reject(this._lockedError());
    this._pending += 1;
    if (this._pending === 1) this.emit('busy', true);
    return this._enqueue(async () => {
      this._busy += 1;
      this._clearIdle();
      try {
        await this.open();
        return await fn(this.atem);
      } finally {
        this._busy -= 1;
        this._pending -= 1;
        this._armIdle();
        if (this._pending === 0) this.emit('busy', this.isBusy());
      }
    });
  }

  /** Watch mode: hold the connection open, do not close it when idle. */
  hold() {
    this._holds += 1;
    this._clearIdle();
  }

  release() {
    this._holds = Math.max(0, this._holds - 1);
    this._armIdle();
  }

  // ---------- idle ----------

  _armIdle() {
    this._clearIdle();
    if (this.status !== STATUS.CONNECTED || this._busy > 0 || this._holds > 0) return;
    this.idleDeadline = this.now() + this.idleMs;
    const seq = this._idleSeq;
    this._idleTimer = setTimeout(() => {
      this._idleTimer = null;
      const min = Math.round(this.idleMs / 60000);
      // 0.12.1: through the queue too; if work or watching came up meanwhile — do not close
      this._enqueue(async () => {
        if (seq !== this._idleSeq || this._pending > 0 || this._holds > 0 || this.status !== STATUS.CONNECTED) return;
        await this.close(`idle for ${min > 0 ? `${min} min` : 'a long time'}`);
      }).catch(() => {});
    }, this.idleMs);
    if (this._idleTimer.unref) this._idleTimer.unref();
  }

  _clearIdle() {
    this._idleSeq += 1;
    if (this._idleTimer) clearTimeout(this._idleTimer);
    this._idleTimer = null;
    this.idleDeadline = 0;
  }

  // ---------- log ----------

  _setStatus(s) {
    if (this.status === s) return;
    this.status = s;
    this.emit('status', s);
  }

  _log(kind, text) {
    this.emit('log', { time: new Date(this.now()), kind, text });
  }
}

module.exports = { SwitcherLink, STATUS, BACKOFF_S, describeProtocol, readInfo };
