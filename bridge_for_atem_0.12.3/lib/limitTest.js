'use strict';
// Connection-limit test — for a test switcher only.
//
// Part 1, capacity: open connections one by one; each must wait for the full
// state download. The first one the switcher does not answer is the limit. Then close them all at once.
//
// Part 2, release: when disconnecting, the atem-connection library just closes its
// network socket and does not say goodbye to the switcher. So the switcher frees a place only after its own
// timeout — and to the switcher every disconnect looks like a "ghost" until that timeout runs out.
// Once per interval try ONE connection and time how long it takes to get through.
// All places were closed at the same time, so they should be freed at about the same time.

const { sleep } = require('./util');

async function connectOnce(AtemClass, address, timeoutMs) {
  const atem = new AtemClass({ disableMultithreaded: true });
  atem.on('error', () => {});
  const ok = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    atem.once('connected', () => {
      clearTimeout(timer);
      resolve(true);
    });
    Promise.resolve().then(() => atem.connect(address)).catch(() => {
      clearTimeout(timer);
      resolve(false);
    });
  });
  if (!ok) {
    await destroyQuietly(atem);
    return null;
  }
  return atem;
}

async function destroyQuietly(atem) {
  try {
    await Promise.race([Promise.resolve().then(() => atem.destroy()), sleep(5000)]);
  } catch {
    // the test must not fail because of an error while closing
  }
  atem.removeAllListeners();
}

/**
 * Part 1. Returns {opened, reachedMax, closedAt}.
 * log(text) — a line for the log.
 */
async function capacityTest({ AtemClass, address, max, connectTimeoutMs = 10000, pauseMs = 2000, holdMs = 5000, log, now = Date.now }) {
  const clients = [];
  for (let i = 1; i <= max; i++) {
    const t0 = now();
    const atem = await connectOnce(AtemClass, address, connectTimeoutMs);
    if (!atem) {
      log(`Connection ${i}: the switcher did not answer within ${Math.round(connectTimeoutMs / 1000)} s — this is the limit.`);
      break;
    }
    clients.push(atem);
    log(`Connection ${i}: opened in ${((now() - t0) / 1000).toFixed(1)} s`);
    if (i < max) await sleep(pauseMs);
  }
  const opened = clients.length;
  if (opened === max) log(`Opened ${max} — the upper bound of the test (limitTestMax in the settings). The switcher took them all.`);
  if (opened > 0) {
    log(`Holding ${opened} connections for ${Math.round(holdMs / 1000)} s, then closing them all at once…`);
    await sleep(holdMs);
  }
  const closedAt = now();
  await Promise.all(clients.map(destroyQuietly));
  return { opened, reachedMax: opened === max, closedAt };
}

/**
 * Part 2. Returns {released, seconds}.
 * shouldStop() — the user stopped the wait.
 */
async function releaseTest({ AtemClass, address, closedAt, intervalMs = 15000, maxWaitMs = 10 * 60 * 1000, connectTimeoutMs = 10000, log, now = Date.now, shouldStop = () => false }) {
  for (;;) {
    await sleep(intervalMs);
    if (shouldStop()) return { released: false, stopped: true, seconds: Math.round((now() - closedAt) / 1000) };
    const elapsed = Math.round((now() - closedAt) / 1000);
    const atem = await connectOnce(AtemClass, address, connectTimeoutMs);
    const after = Math.round((now() - closedAt) / 1000);
    if (atem) {
      log(`${after} s after closing, a connection got through — the places are free.`);
      await destroyQuietly(atem);
      return { released: true, seconds: after };
    }
    log(`${elapsed} s: no free place yet.`);
    if (now() - closedAt > maxWaitMs) return { released: false, stopped: false, seconds: after };
  }
}

module.exports = { capacityTest, releaseTest, connectOnce };
