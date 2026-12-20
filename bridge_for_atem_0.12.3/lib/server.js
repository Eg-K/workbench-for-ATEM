'use strict';
// Web access to the bridge: the panel in the browser and the API that Workbench works through.
//
// Design ("web requests + an event stream"):
//   • the bridge serves the pages itself — the browser treats them as "its own", no permissions and no CORS;
//   • commands are ordinary requests (fetch) to /api/…;
//   • the event stream is /api/events (Server-Sent Events): the bridge itself reports the link state,
//     the log, progress and macro changes on the switcher. Works in Safari, Chrome and Edge
//     without extra libraries.
//
// Protection:
//   • by default listen on 127.0.0.1 only — the bridge is invisible from the network;
//   • with listen 127.0.0.1, accept requests only with localhost/127.0.0.1 in the Host header —
//     this blocks "DNS rebinding", where a foreign site tries to reach localhost;
//   • commands (POST) are accepted only from this same site (Origin header) and only as JSON —
//     a foreign page cannot quietly send the bridge a command;
//   • if a password is set — sign-in with the password, the session in a cookie; without a password the bridge refuses to listen on the network.
//
// 0.12.0: operations that change the switcher are available from the browser too — restore from a backup
// and clearing a slot. Each takes two steps, as in the Terminal:
//   …/plan    — only reads the switcher and returns a review and a one-time confirmation key;
//   …/execute — takes the key and the number the person typed by hand (the number of slots or
//               the slot number). The number is checked here too, on the bridge side. The key lives 5 minutes.
// An on-air switcher (onAir) stays closed: SwitcherLink does not let anyone reach it.
//
// 0.12.1:
//   • an error in a response carries key — the exact reason — and params; Workbench writes its own text
//     from them. code and the error text stay as they were;
//   • "Disconnect" waits for queued operations; "Stop bridge" during an operation answers BUSY;
//   • the state has busy — the bridge is busy with the switcher (from any window: Terminal, browser);
//   • Workbench files are read once and later only if they changed (before — on every
//     state event, every file twice).

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { BridgeError } = require('./util');
const { describeProtocol } = require('./link');

const LOOPBACK_LISTEN = new Set(['127.0.0.1', 'localhost', '::1']);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const COOKIE = 'atembridge_session';
const MAX_BODY = 64 * 1024;
const PLAN_TTL_MS = 5 * 60 * 1000;

const ERROR_STATUS = {
  BAD_INPUT: 400, ON_AIR: 403, CONFLICT: 409, BUSY: 409, CANCELLED: 409,
  PAUSED: 503, NO_RESPONSE: 504, TIMEOUT: 504, BAD_BACKUP: 422,
};

// ---------- finding the Workbench file ----------

function parseVersion(name) {
  const m = name.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] || 0)] : null;
}

function compareVersions(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

/** 0.12.1: what is written inside a Workbench file — version and variant. The file is read once
 *  and later only if it changed (time and size); before, every state event
 *  re-read all Workbench files, each one twice. */
const insideCache = new Map();
function inside(file) {
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    insideCache.delete(file);
    return { v: null, variant: '', mtime: 0 };
  }
  const hit = insideCache.get(file);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit;
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    // an unreadable file — as if there were no version inside
  }
  const m = text.match(/const APP_VERSION = '(\d+)\.(\d+)\.(\d+)'/);
  const va = text.match(/const APP_VARIANT = '([a-z0-9-]+)'/);
  const out = { v: m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null, variant: va ? va[1] : '', mtime: st.mtimeMs, size: st.size };
  insideCache.set(file, out);
  return out;
}

/** 0.11.0: the version number is taken from inside the file (const APP_VERSION = '0.11.0'), not from its name —
 *  a browser adds "-5" to the name when downloading, and the file can be renamed. */
function versionInside(file) {
  return inside(file).v;
}

/** 0.12.0: a Workbench variant (const APP_VARIANT = 'direct') — an alternative line of development.
 *  /workbench serves the main line; variants open from the version list. */
function variantInside(file) {
  return inside(file).variant;
}

/** All Workbench files next to the bridge: name, version, variant. Newest first.
 *  0.12.3: files are named workbench_for_atem_…html; the older name atem_workbench_…html is still found. */
function listWorkbenches(repoDir) {
  let files;
  try {
    files = fs.readdirSync(repoDir);
  } catch {
    return [];
  }
  return files
    .filter((f) => /^(workbench_for_atem|atem_workbench)[\w.\-]*\.html?$/i.test(f))
    .map((f) => {
      const ins = inside(path.join(repoDir, f));
      const v = ins.v || parseVersion(f);
      return { file: f, v, version: v ? v.join('.') : '', variant: ins.variant, mtime: ins.mtime };
    })
    .sort((a, b) => {
      if (a.v && b.v) return compareVersions(b.v, a.v) || (a.variant ? 1 : 0) - (b.variant ? 1 : 0) || b.mtime - a.mtime;
      if (a.v) return -1;
      if (b.v) return 1;
      return b.mtime - a.mtime;
    });
}

/** The newest workbench_for_atem…html (or older atem_workbench…html) in the repository folder (by the version inside the file, then in the name, then by date). */
function findWorkbench(repoDir, override) {
  if (override) {
    const p = path.resolve(repoDir, override);
    return fs.existsSync(p) ? p : null;
  }
  let files;
  try {
    files = fs.readdirSync(repoDir);
  } catch {
    return null;
  }
  const cands = files
    .filter((f) => /^(workbench_for_atem|atem_workbench).*\.html?$/i.test(f))
    .map((f) => ({ f, ins: inside(path.join(repoDir, f)) }))
    .filter((c) => !c.ins.variant)
    .map((c) => ({ f: c.f, v: c.ins.v || parseVersion(c.f), mtime: c.ins.mtime }));
  if (cands.length === 0) return null;
  cands.sort((a, b) => {
    if (a.v && b.v) return compareVersions(b.v, a.v) || b.mtime - a.mtime;
    if (a.v) return -1;
    if (b.v) return 1;
    return b.mtime - a.mtime;
  });
  return path.join(repoDir, cands[0].f);
}

// ---------- server ----------

class BridgeServer {
  /**
   * @param o.link       SwitcherLink
   * @param o.ops        lib/macros
   * @param o.backups    { listBackups }
   * @param o.config     all settings (o.config.web is needed)
   * @param o.dataDir, o.appDir, o.repoDir, o.version, o.base
   * @param o.log(text)  a line for the Terminal log
   */
  constructor(o) {
    Object.assign(this, o);
    // 0.12.0: "Browser: …" lines show not only in the Terminal but also in the Workbench panel log.
    const termLog = typeof o.log === 'function' ? o.log : () => {};
    this.log = (text) => {
      termLog(text);
      if (this.clients && this.clients.size) this.broadcast('log', { time: new Date().toISOString(), kind: 'web', text });
    };
    this.web = o.config.web;
    this.loopback = LOOPBACK_LISTEN.has(this.web.listen);
    this.password = String(this.web.password || '');
    if (!this.loopback && !this.password) {
      throw new BridgeError('BAD_CONFIG', `The bridge is set to listen on the network (web.listen = ${this.web.listen}), but no password is set. ` +
        'Set web.password in the settings or change web.listen back to 127.0.0.1.');
    }
    this.sessions = new Set();
    this.failedLogins = 0;
    this.loginLockedUntil = 0;
    this.clients = new Set();
    this.plans = new Map();
    this.server = null;
    this.port = null;
    this._wire();
  }

  // ---------- start and stop ----------

  start() {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        this._handle(req, res).catch((e) => this._error(res, e));
      });
      server.on('error', (e) => {
        if (e.code === 'EADDRINUSE') {
          reject(new BridgeError('PORT_BUSY', `Port ${this.web.port} is already in use. Most likely the bridge is already running in another Terminal window — ` +
            'a second one must not start: two bridges mean two connections to the switcher. Close the first one or change web.port.'));
        } else reject(e);
      });
      server.listen(this.web.port, this.web.listen, () => {
        this.server = server;
        this.port = server.address().port;
        this._heartbeat = setInterval(() => this._ping(), 20000);
        if (this._heartbeat.unref) this._heartbeat.unref();
        resolve(this.url());
      });
    });
  }

  url() {
    const host = this.loopback ? 'localhost' : this.web.listen === '0.0.0.0' ? 'address-of-this-computer' : this.web.listen;
    return `http://${host}:${this.port}`;
  }

  async stop() {
    clearInterval(this._heartbeat);
    for (const res of this.clients) {
      try {
        res.end();
      } catch {
        // the tab is already closed
      }
    }
    this.clients.clear();
    if (this.server) await new Promise((r) => this.server.close(() => r()));
    this.server = null;
  }

  // ---------- bridge events → browsers ----------

  _wire() {
    this.link.on('status', () => this.broadcast('status', this.statusPayload()));
    // 0.12.1: busy / free — Workbench disables Disconnect and Stop bridge while another operation runs
    this.link.on('busy', () => this.broadcast('status', this.statusPayload()));
    this.link.on('log', (e) => this.broadcast('log', { time: e.time.toISOString(), kind: e.kind, text: e.text }));
    this.link.on('macroChanged', (index) => {
      if (!this.link.atem) return;
      const slot = this.ops.slotsFromState(this.link.atem, this.link.info.macroCount)[index];
      this.broadcast('macro', slot);
    });
    this.link.on('playerChanged', () => {
      if (!this.link.atem) return;
      this.broadcast('player', this.link.atem.state.macro.macroPlayer);
    });
  }

  broadcast(type, data) {
    const chunk = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of this.clients) res.write(chunk);
  }

  _ping() {
    for (const res of this.clients) res.write(': ping\n\n');
  }

  statusPayload() {
    const l = this.link;
    const i = l.info;
    const wb = findWorkbench(this.repoDir, this.web.workbenchFile);
    return {
      bridgeVersion: this.version,
      switcher: { name: l.switcher.name, address: l.switcher.address, onAir: l.switcher.onAir },
      status: l.status,
      info: i && {
        productIdentifier: i.productIdentifier,
        protocol: describeProtocol(i.apiVersion),
        // 0.12.1: the number separately — Workbench writes it its own way
        protocolVersion: i.apiVersion ? `${i.apiVersion >>> 16}.${i.apiVersion & 0xffff}` : null,
        macroCount: i.macroCount,
        mixEffects: i.mixEffects,
        superSources: i.superSources,
      },
      pauseLeftS: l.pauseLeftS(),
      idleLeftS: l.idleLeftS(),
      held: l.isHeld(),
      busy: typeof l.isBusy === 'function' ? l.isBusy() : false,
      lastLoss: l.lastLoss
        ? { at: l.lastLoss.at.toISOString(), reason: l.lastLoss.reason, key: l.lastLoss.key || null, params: l.lastLoss.params || null }
        : null,
      slotNumberBase: this.base,
      workbench: wb ? { file: path.basename(wb), url: '/workbench' } : null,
      writeEnabled: true,
      can: ['restore', 'clear', 'shutdown'],
    };
  }

  // ---------- confirmations: one-time keys ----------

  _newPlan(kind, data) {
    const now = Date.now();
    for (const [t, p] of this.plans) if (now - p.at > PLAN_TTL_MS) this.plans.delete(t);
    const token = crypto.randomBytes(16).toString('hex');
    this.plans.set(token, { kind, data, at: now });
    return token;
  }

  _takePlan(token, kind) {
    const p = this.plans.get(String(token || ''));
    this.plans.delete(String(token || ''));
    if (!p || p.kind !== kind || Date.now() - p.at > PLAN_TTL_MS) {
      throw new BridgeError('BAD_INPUT', 'The confirmation has expired or was already used. Open the review again.', 'plan-expired');
    }
    return p.data;
  }

  _backupByName(name) {
    const b = this.backups.listBackups(this.dataDir).find((x) => x.name === String(name || ''));
    if (!b) throw new BridgeError('BAD_INPUT', `There is no backup "${name}".`, 'no-backup', { name: String(name || '') });
    return { name: b.name, ...this.backups.loadBackup(b.folder) };
  }

  _slotNo(index) {
    return index + this.base;
  }

  // ---------- reading a request ----------

  async _handle(req, res) {
    const url = new URL(req.url, 'http://bridge.local');
    const route = `${req.method} ${url.pathname}`;

    // A foreign address in Host while running on localhost — refused (protection against DNS rebinding).
    if (this.loopback) {
      const hostName = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
      if (!LOOPBACK_HOSTS.has(hostName)) {
        return this._json(res, 403, { ok: false, code: 'BAD_HOST', error: 'The bridge accepts requests only at the address localhost.' });
      }
    }

    // 0.11.0: any page open in the browser could "poke" GET /api/macros (with an image or
    // a fetch that does not read the answer) — it cannot read the answer, but the bridge connected to the switcher.
    // Now API requests are accepted only from the bridge's own pages: with the X-Atem-Bridge header, which
    // a foreign page cannot set without a preflight request (and the bridge refuses that),
    // and without the browser's "request from another site" mark. The event stream cannot carry headers — it
    // does nothing with the switcher, the second check is enough for it.
    if (url.pathname.startsWith('/api/')) {
      if (String(req.headers['sec-fetch-site'] || '').toLowerCase() === 'cross-site') {
        return this._json(res, 403, { ok: false, code: 'BAD_ORIGIN', error: 'A request to the bridge from another site was refused.' });
      }
      if (route !== 'GET /api/events' && req.headers['x-atem-bridge'] !== '1') {
        return this._json(res, 403, { ok: false, code: 'BAD_CLIENT', error: 'API requests are accepted only from the bridge\'s own pages.' });
      }
    }

    // Commands — only from our own site and only JSON.
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin;
      if (origin && origin !== `http://${req.headers.host}`) {
        return this._json(res, 403, { ok: false, code: 'BAD_ORIGIN', error: 'The bridge accepts commands only from its own page.' });
      }
      if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
        return this._json(res, 415, { ok: false, code: 'BAD_TYPE', error: 'A command must be JSON.' });
      }
    }

    // Open without signing in: pages and sign-in.
    if (route === 'GET /' || route === 'GET /index.html') return this._file(res, path.join(this.appDir, 'web', 'panel.html'), 'text/html; charset=utf-8');
    if (route === 'GET /bridge-client.js') return this._file(res, path.join(this.appDir, 'web', 'bridge-client.js'), 'text/javascript; charset=utf-8');
    if (route === 'POST /api/login') return this._login(req, res);

    if (!this._authed(req)) {
      if (url.pathname.startsWith('/api/')) return this._json(res, 401, { ok: false, code: 'LOGIN', error: 'The bridge password is required.' });
      res.writeHead(302, { Location: '/' });
      return res.end();
    }

    // 0.12.0: a specific Workbench version from those next to the bridge — /workbench/workbench_for_atem_0.12.3.html
    if (req.method === 'GET' && url.pathname.startsWith('/workbench/')) {
      const name = safeDecode(url.pathname.slice('/workbench/'.length));
      const wb = listWorkbenches(this.repoDir).find((w) => w.file === name);
      if (!wb) return this._json(res, 404, { ok: false, code: 'NO_WORKBENCH', error: `There is no file ${name} next to the bridge.` });
      return this._file(res, path.join(this.repoDir, wb.file), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/backups/')) {
      const b = this._backupByName(safeDecode(url.pathname.slice('/api/backups/'.length)));
      const m = b.manifest;
      return this._json(res, 200, {
        ok: true, name: b.name, kind: m.kind, createdAt: m.createdAt, switcherName: m.switcher.name,
        productIdentifier: m.device && m.device.productIdentifier,
        slots: b.slots.map((s) => ({ index: s.index, name: s.name, description: s.description, size: s.size })),
      });
    }

    switch (route) {
      case 'GET /api/workbenches': {
        const def = findWorkbench(this.repoDir, this.web.workbenchFile);
        return this._json(res, 200, {
          ok: true,
          workbenches: listWorkbenches(this.repoDir).map((w) => ({
            file: w.file, version: w.version, variant: w.variant, url: `/workbench/${encodeURIComponent(w.file)}`,
            isDefault: !!def && path.basename(def) === w.file,
          })),
        });
      }
      case 'POST /api/restore/plan': {
        const body = await readJson(req);
        const backup = this._backupByName(body.backup);
        const raw = Array.isArray(body.indexes) ? body.indexes : [];
        const indexes = [...new Set(raw.map(Number))].filter((i) => Number.isInteger(i) && i >= 0).sort((a, b) => a - b);
        if (indexes.length === 0) throw new BridgeError('BAD_INPUT', 'No slot is selected.', 'no-slots');
        this.log(`Browser: restore review from ${backup.name} — ${indexes.length} slot(s)`);
        const plan = await this.ops.planRestore(this.link, { backup, indexes });
        const toWrite = plan.items.filter((i) => i.action !== 'same').length;
        const items = plan.items.map((i) => ({
          index: i.index, number: this._slotNo(i.index), action: i.action, busyReason: i.busyReason || null, busyKey: i.busyKey || null,
          to: { name: i.entry.name, description: i.entry.description || '', size: i.entry.data.length },
          from: i.current ? { name: i.current.name, description: i.current.description || '', size: i.current.data.length } : null,
        }));
        const token = toWrite ? this._newPlan('restore', { plan, toWrite, backupName: backup.name }) : null;
        return this._json(res, 200, { ok: true, token, toWrite, items, otherModel: plan.otherModel, expiresInS: PLAN_TTL_MS / 1000 });
      }
      case 'POST /api/restore/execute': {
        const body = await readJson(req);
        const p = this._takePlan(body.token, 'restore');
        if (Number(body.confirm) !== p.toWrite) {
          this.log('Browser: restore cancelled — wrong number of slots typed');
          throw new BridgeError('BAD_INPUT', 'Wrong number of slots typed — writing cancelled.', 'wrong-count');
        }
        this.log(`Browser: restore from ${p.backupName} — writing ${p.toWrite} slot(s)`);
        const r = await this.ops.executeRestore(this.link, p.plan, {
          dataDir: this.dataDir, bridgeVersion: this.version, base: this.base, Commands: this.Commands,
          onProgress: (done, total, x) => this.broadcast('progress', { op: 'restore', done, total, index: x.index, status: x.status }),
        });
        const okN = r.results.filter((x) => x.status === 'ok').length;
        const propsBad = r.results.filter((x) => x.status === 'ok' && x.propsOk === false).length;
        this.log(`Browser: restore — written and verified ${okN} of ${r.results.length}` +
          (propsBad ? `, the name or description was not written: ${propsBad}` : '') + (r.aborted ? `, stopped: ${r.aborted.message}` : ''));
        return this._json(res, 200, {
          ok: true, skipped: r.skipped, aborted: r.aborted && { index: r.aborted.index, message: r.aborted.message, key: r.aborted.key, params: r.aborted.params }, beforeFolder: r.beforeFolder ? path.basename(r.beforeFolder) : null,
          results: r.results.map((x) => ({
            index: x.index, number: this._slotNo(x.index), status: x.status, reason: x.reason || null,
            reasonKey: x.reasonKey || null, params: x.params || null,
            bytesOk: x.bytesOk, propsOk: x.propsOk, diffAt: x.diffAt, stateName: x.stateName,
          })),
        });
      }
      case 'POST /api/clear/plan': {
        const body = await readJson(req);
        const index = Number(body.index);
        if (!Number.isInteger(index) || index < 0) throw new BridgeError('BAD_INPUT', 'Wrong slot number.', 'bad-slot');
        this.log(`Browser: review for clearing slot #${this._slotNo(index)}`);
        const plan = await this.ops.planClear(this.link, index);
        if (plan.busyReason) throw new BridgeError('BUSY', `Cannot clear: ${plan.busyReason}.`, 'slot-busy', { why: plan.busyKey });
        const token = this._newPlan('clear', plan);
        return this._json(res, 200, {
          ok: true, token, index, number: this._slotNo(index), name: plan.name, description: plan.description || '',
          size: plan.data.length, expiresInS: PLAN_TTL_MS / 1000,
        });
      }
      case 'POST /api/clear/execute': {
        const body = await readJson(req);
        const plan = this._takePlan(body.token, 'clear');
        if (Number(body.confirm) !== this._slotNo(plan.index)) {
          this.log('Browser: clearing cancelled — wrong slot number typed');
          throw new BridgeError('BAD_INPUT', 'Wrong slot number typed — clearing cancelled.', 'wrong-number');
        }
        this.log(`Browser: clearing slot #${this._slotNo(plan.index)} "${plan.name}"`);
        const r = await this.ops.executeClear(this.link, plan, { dataDir: this.dataDir, bridgeVersion: this.version, base: this.base });
        this.log(r.cleared ? `Browser: slot #${this._slotNo(plan.index)} cleared` : `Browser: the switcher did not confirm clearing slot #${this._slotNo(plan.index)}`);
        return this._json(res, 200, { ok: true, cleared: r.cleared, beforeFolder: path.basename(r.beforeFolder) });
      }
      case 'POST /api/shutdown': {
        // 0.12.1 (A4): do not stop during an operation with the switcher — that would break a write
        if (typeof this.link.isBusy === 'function' && this.link.isBusy()) {
          this.log('Browser: stop the bridge — refused, an operation with the switcher is running');
          throw new BridgeError('BUSY', 'The bridge is working with the switcher right now. Stop it when the operation is over.', 'busy-operation');
        }
        this.log('Browser: stop the bridge');
        this._json(res, 200, { ok: true });
        if (typeof this.onShutdown === 'function') setTimeout(() => this.onShutdown(), 300);
        return undefined;
      }
      case 'GET /workbench': {
        const wb = findWorkbench(this.repoDir, this.web.workbenchFile);
        if (!wb) return this._json(res, 404, { ok: false, code: 'NO_WORKBENCH', error: 'No workbench_for_atem…html file was found next to the bridge folders.' });
        return this._file(res, wb, 'text/html; charset=utf-8');
      }
      case 'GET /api/events':
        return this._events(req, res);
      case 'GET /api/status':
        return this._json(res, 200, { ok: true, ...this.statusPayload() });
      case 'POST /api/connect':
        this.log('Browser: connect');
        await this.link.run(async () => {});
        return this._json(res, 200, { ok: true, ...this.statusPayload() });
      case 'POST /api/disconnect':
        this.log('Browser: disconnect');
        await this.link.disconnect('on command from the browser');   // 0.12.1: after the queued operations
        return this._json(res, 200, { ok: true, ...this.statusPayload() });
      case 'GET /api/macros': {
        const r = await this.ops.listMacros(this.link);
        return this._json(res, 200, { ok: true, slots: r.slots, player: r.player, slotNumberBase: this.base });
      }
      case 'POST /api/backup': {
        this.log('Browser: back up all macros');
        const r = await this.ops.backupAll(this.link, {
          dataDir: this.dataDir, bridgeVersion: this.version, base: this.base,
          onProgress: (done, total, s) => this.broadcast('progress', { op: 'backup', done, total, index: s.index, name: s.name }),
        });
        this.log(`Browser: backup done — ${path.basename(r.folder)}`);
        return this._json(res, 200, { ok: true, folder: path.basename(r.folder), count: r.count, totalBytes: r.totalBytes });
      }
      case 'GET /api/backups': {
        // 0.12.1: all backups, not the 50 newest — a full backup must not drop out of the list
        const list = this.backups.listBackups(this.dataDir).map((b) => ({
          name: b.name, kind: b.manifest.kind, createdAt: b.manifest.createdAt,
          switcherName: b.manifest.switcher.name, count: b.manifest.slots.length,
        }));
        return this._json(res, 200, { ok: true, backups: list });
      }
      default:
        return this._json(res, 404, { ok: false, code: 'NOT_FOUND', error: `No such address: ${url.pathname}` });
    }
  }

  // ---------- sign-in ----------

  _authed(req) {
    if (!this.password) return true;
    const token = parseCookies(req.headers.cookie)[COOKIE];
    return !!token && this.sessions.has(token);
  }

  async _login(req, res) {
    if (!this.password) return this._json(res, 200, { ok: true, passwordRequired: false });
    const left = Math.ceil((this.loginLockedUntil - Date.now()) / 1000);
    if (left > 0) return this._json(res, 429, { ok: false, code: 'LOCKED', error: `Too many wrong attempts. Wait ${left} s.` });
    const body = await readJson(req);
    const given = crypto.createHash('sha256').update(String(body.password || '')).digest();
    const want = crypto.createHash('sha256').update(this.password).digest();
    if (!crypto.timingSafeEqual(given, want)) {
      this.failedLogins += 1;
      if (this.failedLogins >= 5) {
        this.loginLockedUntil = Date.now() + 30000;
        this.failedLogins = 0;
      }
      this.log('Browser: wrong password');
      return this._json(res, 401, { ok: false, code: 'BAD_PASSWORD', error: 'Wrong password.' });
    }
    this.failedLogins = 0;
    const token = crypto.randomBytes(24).toString('hex');
    this.sessions.add(token);
    res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/`);
    this.log('Browser: signed in with the password');
    return this._json(res, 200, { ok: true });
  }

  // ---------- event stream ----------

  _events(req, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    res.write('retry: 3000\n\n');
    res.write(`event: status\ndata: ${JSON.stringify(this.statusPayload())}\n\n`);
    this.clients.add(res);
    req.on('close', () => this.clients.delete(res));
  }

  // ---------- responses ----------

  _json(res, status, data) {
    const body = JSON.stringify(data);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(body);
  }

  _file(res, file, type) {
    fs.readFile(file, (err, data) => {
      if (err) return this._json(res, 404, { ok: false, code: 'NOT_FOUND', error: `File not found: ${path.basename(file)}` });
      res.writeHead(200, {
        'Content-Type': type,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
      });
      res.end(data);
    });
  }

  _error(res, e) {
    if (res.headersSent) {
      try {
        res.end();
      } catch {
        // already closed
      }
      return;
    }
    if (e instanceof BridgeError) {
      const out = { ok: false, code: e.code, error: e.message };
      if (e.key) out.key = e.key;
      if (e.params) out.params = e.params;
      return this._json(res, ERROR_STATUS[e.code] || 500, out);
    }
    this.log(`Browser: unexpected error — ${e && e.message ? e.message : e}`);
    return this._json(res, 500, { ok: false, code: 'INTERNAL', error: `Bridge error: ${e && e.message ? e.message : e}` });
  }
}

/** 0.12.1: "%E0%A4%A" in the address — the answer is "wrong address", not "unexpected error". */
function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    throw new BridgeError('BAD_INPUT', 'Wrong address.', 'bad-address');
  }
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new BridgeError('BAD_INPUT', 'The request is too large', 'too-large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      if (size === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new BridgeError('BAD_INPUT', 'The request is not JSON', 'not-json'));
      }
    });
    req.on('error', reject);
  });
}

module.exports = { BridgeServer, findWorkbench, listWorkbenches, parseVersion, versionInside, variantInside };
