'use strict';
// Automated tests. Run: npm test   (or node tests/run.js)
// No real switcher needed — a fake one is used (tests/fakeAtem.js).

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const { makeWorld, createFakeAtemClass } = require('./fakeAtem');
const { SwitcherLink, STATUS, describeProtocol } = require('../lib/link');
const M = require('../lib/macros');
const { saveBackup, loadBackup, listBackups } = require('../lib/backupStore');
const { capacityTest, releaseTest } = require('../lib/limitTest');
const U = require('../lib/util');
const { loadConfig } = require('../lib/config');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

const SW = { id: 'test-2me', name: 'Test 2 M/E HD', address: 'fake-switcher', onAir: false };

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'atem-bridge-test-'));
}

function setup(worldOverrides = {}, linkOpts = {}) {
  const world = makeWorld(worldOverrides);
  const AtemClass = createFakeAtemClass(world);
  const link = new SwitcherLink(linkOpts.switcher || SW, { AtemClass, connectTimeoutMs: 200, idleMs: 60000, reconnectGapMs: 0, ...linkOpts });
  const logs = [];
  link.on('log', (e) => logs.push(e));
  return { world, AtemClass, link, logs };
}

function bufEq(a, b) {
  return Buffer.compare(a, b) === 0;
}

function bytes(...xs) {
  return Buffer.from(xs);
}

function seed(world) {
  world.macros.set(0, { name: 'LAYOUT 3+2', description: '3+2 layout', data: bytes(1, 2, 3, 4, 5) });
  world.macros.set(5, { name: 'TWO BOXES', description: '', data: bytes(9, 8, 7) });
  world.macros.set(47, { name: 'Cascadé', description: 'Non-ASCII description — é ü ß', data: bytes(0xaa, 0xbb) });
}

const VERSION = 'test';

// ---------- link ----------

test('connect: status "open", switcher details', async () => {
  const { link, world } = setup();
  await link.run(async () => {});
  assert.strictEqual(link.status, STATUS.CONNECTED);
  assert.strictEqual(link.info.productIdentifier, world.productIdentifier);
  assert.strictEqual(link.info.macroCount, 100);
  assert.strictEqual(world.sessions, 1);
  await link.close();
  assert.strictEqual(link.status, STATUS.CLOSED);
  assert.strictEqual(world.sessions, 0);
});

test('the switcher is silent: connection destroyed, pause, no immediate retry', async () => {
  const { link, world } = setup({ respond: false });
  await assert.rejects(link.run(async () => {}), (e) => e.code === 'NO_RESPONSE');
  assert.strictEqual(link.status, STATUS.CLOSED);
  assert.strictEqual(link.atem, null);
  assert.ok(world.instances.every((a) => a.destroyed), 'all connection attempts closed');
  assert.ok(link.pauseLeftS() > 0);
  await assert.rejects(link.run(async () => {}), (e) => e.code === 'PAUSED');
  assert.strictEqual(world.instances.length, 1, 'no new attempts during the pause');
});

test('the pause grows after every failure', async () => {
  let t = 1000000;
  const { link } = setup({ respond: false }, { now: () => t });
  await assert.rejects(link.run(async () => {}));
  const p1 = link.pauseLeftS();
  t += p1 * 1000 + 1;
  await assert.rejects(link.run(async () => {}), (e) => e.code === 'NO_RESPONSE');
  assert.ok(link.pauseLeftS() > p1, `the second pause (${link.pauseLeftS()}) is longer than the first (${p1})`);
});

test('on-air switcher: the bridge does not connect at all', async () => {
  const { link, world } = setup({}, { switcher: { ...SW, onAir: true } });
  await assert.rejects(link.run(async () => {}), (e) => e.code === 'ON_AIR');
  assert.strictEqual(world.instances.length, 0);
});

test('link drop: connection destroyed, no reconnect by itself', async () => {
  const { link, world, logs } = setup();
  await link.run(async () => {});
  const atem = link.atem;
  atem.simulateLoss();
  await U.sleep(10);
  assert.strictEqual(link.status, STATUS.CLOSED);
  assert.strictEqual(link.atem, null);
  assert.ok(atem.destroyed, 'the library\'s built-in retries are silenced');
  assert.strictEqual(world.instances.length, 1, 'opened no new connections by itself');
  assert.ok(logs.some((l) => /LOST/.test(l.text)));
  await link.run(async () => {});
  assert.strictEqual(world.instances.length, 2, 'reconnected only at the next operation');
});

test('idle: the connection closes by itself; watching holds it open', async () => {
  const { link } = setup({}, { idleMs: 50 });
  await link.run(async () => {});
  await U.sleep(120);
  assert.strictEqual(link.status, STATUS.CLOSED);
  link.hold();
  await link.run(async () => {});
  await U.sleep(120);
  assert.strictEqual(link.status, STATUS.CONNECTED, 'does not close while watching');
  link.release();
  await U.sleep(120);
  assert.strictEqual(link.status, STATUS.CLOSED);
});

test('queue: operations run strictly one at a time, one connection', async () => {
  const { link, world } = setup();
  const order = [];
  const a = link.run(async () => { order.push('a1'); await U.sleep(30); order.push('a2'); });
  const b = link.run(async () => { order.push('b1'); await U.sleep(5); order.push('b2'); });
  await Promise.all([a, b]);
  assert.deepStrictEqual(order, ['a1', 'a2', 'b1', 'b2']);
  assert.strictEqual(world.instances.length, 1);
});

test('an error in an operation does not break the queue', async () => {
  const { link } = setup();
  await assert.rejects(link.run(async () => { throw new Error('failure'); }));
  const r = await link.run(async () => 42);
  assert.strictEqual(r, 42);
});

test('protocol description: known, newer than known, unknown', () => {
  assert.strictEqual(describeProtocol(131104), 'protocol 2.32', 'without "firmware 9.6" from the library\'s old list');
  assert.match(describeProtocol(131105), /2\.33.*newer/);
  assert.match(describeProtocol(undefined), /unknown/);
});

// ---------- macros ----------

test('list: used and empty slots, names', async () => {
  const { link, world } = setup();
  seed(world);
  const { slots } = await M.listMacros(link);
  assert.strictEqual(slots.length, 100);
  assert.deepStrictEqual(slots.filter((s) => s.isUsed).map((s) => s.index), [0, 5, 47]);
  assert.strictEqual(slots[47].name, 'Cascadé');
});

test('backup: all used slots, checksums, reads back', async () => {
  const { link, world } = setup();
  seed(world);
  const dir = tmpDir();
  const r = await M.backupAll(link, { dataDir: dir, bridgeVersion: VERSION, base: 1, onProgress: () => {} });
  assert.strictEqual(r.count, 3);
  const loaded = loadBackup(r.folder);
  assert.strictEqual(loaded.slots.length, 3);
  assert.ok(bufEq(loaded.slots.find((s) => s.index === 47).data, bytes(0xaa, 0xbb)));
  assert.strictEqual(loaded.slots.find((s) => s.index === 47).description, 'Non-ASCII description — é ü ß');
  assert.ok(fs.readFileSync(path.join(r.folder, 'slots.txt'), 'utf8').includes('#48 (index 47)'));
  assert.strictEqual(listBackups(dir).length, 1);
});

test('backup: a damaged file is found when reading', async () => {
  const { link, world } = setup();
  seed(world);
  const dir = tmpDir();
  const r = await M.backupAll(link, { dataDir: dir, bridgeVersion: VERSION, base: 1 });
  fs.writeFileSync(path.join(r.folder, 'macro_005.bin'), bytes(9, 8, 6));
  assert.throws(() => loadBackup(r.folder), (e) => e.code === 'BAD_BACKUP');
});

test('backups in the same second do not overwrite each other', () => {
  const dir = tmpDir();
  const now = new Date(2026, 9, 20, 14, 0, 0);
  const info = { productIdentifier: 'X', macroCount: 100 };
  const a = saveBackup(dir, { switcher: SW, info, slots: [], kind: 'full', bridgeVersion: VERSION, now });
  const b = saveBackup(dir, { switcher: SW, info, slots: [], kind: 'full', bridgeVersion: VERSION, now });
  assert.notStrictEqual(a.folder, b.folder);
});

test('write test: the copy in an empty slot matches byte for byte, name and description in place', async () => {
  const { link, world } = setup();
  seed(world);
  const plan = await M.planTestWrite(link, { sourceIndex: 47, targetIndex: 10 });
  const r = await M.executeTestWrite(link, plan);
  assert.ok(r.bytesOk);
  assert.ok(r.propsOk);
  assert.strictEqual(world.macros.get(10).description, 'Non-ASCII description — é ü ß');
});

test('write test: a used target slot is refused', async () => {
  const { link, world } = setup();
  seed(world);
  await assert.rejects(M.planTestWrite(link, { sourceIndex: 0, targetIndex: 5 }), (e) => e.code === 'BAD_INPUT');
});

test('write test: an empty source is refused', async () => {
  const { link, world } = setup();
  seed(world);
  await assert.rejects(M.planTestWrite(link, { sourceIndex: 3, targetIndex: 10 }), /empty/);
});

test('write test: the slot was taken between the check and the write — cancelled', async () => {
  const { link, world } = setup();
  seed(world);
  const plan = await M.planTestWrite(link, { sourceIndex: 0, targetIndex: 10 });
  world.macros.set(10, { name: 'Other', description: '', data: bytes(1) });
  await assert.rejects(M.executeTestWrite(link, plan), (e) => e.code === 'CONFLICT');
  assert.strictEqual(world.macros.get(10).name, 'Other', 'the other macro is untouched');
});

test('write test: the macro in the slot is running — cancelled', async () => {
  const { link, world } = setup();
  seed(world);
  const plan = await M.planTestWrite(link, { sourceIndex: 0, targetIndex: 10 });
  world.running = 10;
  await assert.rejects(M.executeTestWrite(link, plan), (e) => e.code === 'BUSY');
});

test('writing: bytes garbled in transfer are caught by the read-back', async () => {
  const { link, world } = setup({ corruptUploads: true });
  seed(world);
  const plan = await M.planTestWrite(link, { sourceIndex: 0, targetIndex: 10 });
  const r = await M.executeTestWrite(link, plan);
  assert.strictEqual(r.bytesOk, false);
  assert.strictEqual(r.diffAt, 0);
});

test('writing: the switcher did not take the name/description — reported apart from the bytes', async () => {
  const { link, world } = setup({ ignoreProps: true });
  seed(world);
  const plan = await M.planTestWrite(link, { sourceIndex: 47, targetIndex: 10 });
  const r = await M.executeTestWrite(link, plan);
  assert.ok(r.bytesOk);
  assert.strictEqual(r.propsOk, false);
});

test('restore: empty, overwritten and identical slots; backup of the overwritten ones before writing', async () => {
  const { link, world } = setup();
  seed(world);
  const dir = tmpDir();
  const full = await M.backupAll(link, { dataDir: dir, bridgeVersion: VERSION, base: 1 });
  world.macros.delete(0); // becomes "into empty"
  world.macros.set(5, { name: 'Rewritten', description: '', data: bytes(1, 1) }); // "over"
  const backup = loadBackup(full.folder);
  const plan = await M.planRestore(link, { backup, indexes: [0, 5, 47] });
  assert.deepStrictEqual(plan.items.map((i) => i.action), ['write-empty', 'overwrite', 'same']);
  const r = await M.executeRestore(link, plan, { dataDir: dir, bridgeVersion: VERSION, base: 1 });
  assert.deepStrictEqual(r.results.map((x) => x.status), ['ok', 'ok']);
  assert.strictEqual(r.skipped, 1);
  assert.ok(bufEq(world.macros.get(5).data, bytes(9, 8, 7)));
  assert.strictEqual(world.macros.get(5).name, 'TWO BOXES');
  const before = loadBackup(r.beforeFolder);
  assert.strictEqual(before.manifest.kind, 'before-restore');
  assert.strictEqual(before.slots[0].name, 'Rewritten', 'the overwritten macro is saved');
});

test('restore: the slot changed after the check — skipped, the other macro untouched', async () => {
  const { link, world } = setup();
  seed(world);
  const dir = tmpDir();
  const full = await M.backupAll(link, { dataDir: dir, bridgeVersion: VERSION, base: 1 });
  world.macros.set(5, { name: 'Rewritten', description: '', data: bytes(1, 1) });
  const plan = await M.planRestore(link, { backup: loadBackup(full.folder), indexes: [5] });
  world.macros.set(5, { name: 'Rewritten', description: '', data: bytes(2, 2) }); // same name, other bytes
  const r = await M.executeRestore(link, plan, { dataDir: dir, bridgeVersion: VERSION, base: 1 });
  assert.strictEqual(r.results[0].status, 'conflict');
  assert.ok(bufEq(world.macros.get(5).data, bytes(2, 2)));
});

test('restore: a backup from another model is flagged', async () => {
  const { link, world } = setup();
  seed(world);
  const dir = tmpDir();
  const full = await M.backupAll(link, { dataDir: dir, bridgeVersion: VERSION, base: 1 });
  const backup = loadBackup(full.folder);
  backup.manifest.device.productIdentifier = 'ATEM 4 M/E Constellation 4K';
  const plan = await M.planRestore(link, { backup, indexes: [0] });
  assert.strictEqual(plan.otherModel, 'ATEM 4 M/E Constellation 4K');
});

test('clear: backup before deleting, the slot is empty', async () => {
  const { link, world } = setup();
  seed(world);
  const dir = tmpDir();
  const plan = await M.planClear(link, 5);
  const r = await M.executeClear(link, plan, { dataDir: dir, bridgeVersion: VERSION, base: 1 });
  assert.ok(r.cleared);
  assert.ok(!world.macros.has(5));
  assert.strictEqual(loadBackup(r.beforeFolder).slots[0].name, 'TWO BOXES');
});

test('clear: the slot changed after the check — cancelled', async () => {
  const { link, world } = setup();
  seed(world);
  const plan = await M.planClear(link, 5);
  world.macros.get(5).data = bytes(0);
  await assert.rejects(M.executeClear(link, plan, { dataDir: tmpDir(), bridgeVersion: VERSION, base: 1 }), (e) => e.code === 'CONFLICT');
  assert.ok(world.macros.has(5));
});

test('non-ASCII name and description: the length is counted in bytes (library bug workaround)', () => {
  const { Commands } = require('atem-connection');
  const cmd = M.makePropertiesCommand(Commands, 5, { name: 'Tést', description: 'Déjà vu ß' });
  const buf = cmd.serialize();
  assert.strictEqual(buf.readUInt16BE(2), 5);
  assert.strictEqual(buf.readUInt16BE(4), Buffer.byteLength('Tést'));
  assert.strictEqual(buf.readUInt16BE(6), Buffer.byteLength('Déjà vu ß'));
  assert.strictEqual(buf.toString('utf8', 8, 8 + 5), 'Tést');
  assert.strictEqual(buf.toString('utf8', 13, 13 + 12), 'Déjà vu ß');
  assert.strictEqual(buf.length % 4, 0);
  assert.strictEqual(buf.readUInt8(0), 3, 'flags: name and description');
});

// ---------- reading input ----------

test('slot list: single, ranges, "all", errors', () => {
  const opt = { base: 1, macroCount: 100, allIndexes: [0, 5, 47] };
  assert.deepStrictEqual(U.parseSlotList('1, 6 48', opt), [0, 5, 47]);
  assert.deepStrictEqual(U.parseSlotList('10-12', opt), [9, 10, 11]);
  assert.deepStrictEqual(U.parseSlotList('all', opt), [0, 5, 47]);
  assert.throws(() => U.parseSlotList('0', opt), /no slot/);
  assert.throws(() => U.parseSlotList('101', opt), /no slot/);
  assert.throws(() => U.parseSlotList('5-3', opt), /backwards/);
  assert.deepStrictEqual(U.parseSlotList('0', { ...opt, base: 0 }), [0]);
});

test('the answer "yes"', () => {
  for (const a of ['yes', 'Yes', 'YES', 'y', 'Y']) assert.ok(U.isYes(a), a);
  for (const a of ['no', '', 'n', 'ye', 'yes?']) assert.ok(!U.isYes(a), a);
});

test('plurals: 1 macro, 3 macros, 0 macros', () => {
  const f = (n) => U.plural(n, 'macro', 'macros');
  assert.deepStrictEqual([1, 3, 0, 11, 21].map(f), ['1 macro', '3 macros', '0 macros', '11 macros', '21 macros']);
});

test('slot numbers: from 1 and from 0', () => {
  assert.strictEqual(U.slotLabel(47, 1), '#48 (index 47)');
  assert.strictEqual(U.slotLabel(47, 0), '#47');
});

// ---------- settings ----------

test('settings: created at first start, errors are clear', () => {
  const dir = tmpDir();
  const a = loadConfig(dir);
  assert.ok(a.created);
  assert.strictEqual(a.config.switchers[0].onAir, false);
  const b = loadConfig(dir);
  assert.ok(!b.created);
  fs.writeFileSync(path.join(dir, 'config.json'), '{ broken');
  assert.throws(() => loadConfig(dir), (e) => e.code === 'BAD_CONFIG');
});

// ---------- limit test ----------

test('limit test: finds the limit, closes all connections', async () => {
  const world = makeWorld({ capacity: 4 });
  const AtemClass = createFakeAtemClass(world);
  const r = await capacityTest({ AtemClass, address: 'x', max: 10, connectTimeoutMs: 100, pauseMs: 1, holdMs: 1, log: () => {} });
  assert.strictEqual(r.opened, 4);
  assert.strictEqual(r.reachedMax, false);
  assert.strictEqual(world.sessions, 0);
  assert.ok(world.instances.every((a) => a.destroyed));
});

test('limit test: time until places are freed', async () => {
  const world = makeWorld({ capacity: 3, holdMs: 120 });
  const AtemClass = createFakeAtemClass(world);
  const cap = await capacityTest({ AtemClass, address: 'x', max: 10, connectTimeoutMs: 50, pauseMs: 1, holdMs: 1, log: () => {} });
  assert.strictEqual(cap.opened, 3);
  const rel = await releaseTest({ AtemClass, address: 'x', closedAt: cap.closedAt, intervalMs: 40, connectTimeoutMs: 30, maxWaitMs: 2000, log: () => {} });
  assert.ok(rel.released);
});

test('limit test: the switcher never freed a place — an honest report', async () => {
  const world = makeWorld({ capacity: 2, holdMs: 100000 });
  const AtemClass = createFakeAtemClass(world);
  const cap = await capacityTest({ AtemClass, address: 'x', max: 10, connectTimeoutMs: 30, pauseMs: 1, holdMs: 1, log: () => {} });
  const rel = await releaseTest({ AtemClass, address: 'x', closedAt: cap.closedAt, intervalMs: 20, connectTimeoutMs: 20, maxWaitMs: 100, log: () => {} });
  assert.strictEqual(rel.released, false);
});

// ---------- web server ----------

const http = require('http');
const { BridgeServer, findWorkbench } = require('../lib/server');
const { listBackups: listBk, loadBackup: loadBk } = require('../lib/backupStore');

function request(port, { method = 'GET', path: p = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request({
      host: '127.0.0.1', port, method, path: p,
      headers: { Host: `localhost:${port}`, 'X-Atem-Bridge': '1', ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (data !== undefined) req.write(data);
    req.end();
  });
}

async function startServer({ world, web = {}, repoDir, onShutdown } = {}) {
  const env = setup(world || {});
  seed(env.world);
  const dataDir = tmpDir();
  const config = { web: { enabled: true, listen: '127.0.0.1', port: 0, password: '', workbenchFile: '', ...web } };
  const appDir = path.resolve(__dirname, '..');
  const srv = new BridgeServer({
    link: env.link, ops: M, backups: { listBackups: listBk, loadBackup: loadBk }, config, dataDir, appDir,
    repoDir: repoDir || tmpDir(), version: 'test', base: 1, log: () => {}, onShutdown,
  });
  await srv.start();
  return { ...env, srv, port: srv.port, dataDir };
}

test('web: state, macro list, backup and backup list', async () => {
  const { srv, port, link } = await startServer();
  try {
    let r = await request(port, { path: '/api/status' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.status, 'closed');
    assert.strictEqual(r.json.writeEnabled, true, '0.12: restore and clear from the browser');
    r = await request(port, { path: '/api/macros' });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.json.slots.filter((x) => x.isUsed).map((x) => x.index), [0, 5, 47]);
    assert.strictEqual(link.status, STATUS.CONNECTED, 'the list connected the bridge on demand');
    r = await request(port, { method: 'POST', path: '/api/backup', body: {} });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.count, 3);
    r = await request(port, { path: '/api/backups' });
    assert.strictEqual(r.json.backups.length, 1);
    r = await request(port, { method: 'POST', path: '/api/disconnect', body: {} });
    assert.strictEqual(r.json.status, 'closed');
  } finally {
    await srv.stop();
    await link.close();
  }
});

test('web: the panel and the client are served', async () => {
  const { srv, port } = await startServer();
  try {
    const a = await request(port, { path: '/' });
    assert.strictEqual(a.status, 200);
    assert.match(a.headers['content-type'], /text\/html/);
    assert.match(a.text, /bridge-client\.js/);
    const b = await request(port, { path: '/bridge-client.js' });
    assert.strictEqual(b.status, 200);
    assert.match(b.text, /AtemBridge/);
  } finally {
    await srv.stop();
  }
});

test('web: a foreign address in Host is refused (DNS rebinding)', async () => {
  const { srv, port } = await startServer();
  try {
    const r = await request(port, { path: '/api/status', headers: { Host: 'evil.example:8787' } });
    assert.strictEqual(r.status, 403);
    assert.strictEqual(r.json.code, 'BAD_HOST');
  } finally {
    await srv.stop();
  }
});

test('web: a command from another site or not in JSON is refused', async () => {
  const { srv, port, world } = await startServer();
  try {
    let r = await request(port, { method: 'POST', path: '/api/backup', body: {}, headers: { Origin: 'https://evil.example' } });
    assert.strictEqual(r.status, 403);
    assert.strictEqual(r.json.code, 'BAD_ORIGIN');
    r = await request(port, { method: 'POST', path: '/api/connect', body: 'x=1', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    assert.strictEqual(r.status, 415);
    assert.strictEqual(world.instances.length, 0, 'nobody connected to the switcher');
    r = await request(port, { method: 'POST', path: '/api/connect', body: {}, headers: { Origin: `http://localhost:${port}` } });
    assert.strictEqual(r.status, 200, 'from our own site — allowed');
  } finally {
    await srv.stop();
  }
});

test('web: without a password the bridge refuses to listen on the network', async () => {
  const env = setup();
  assert.throws(() => new BridgeServer({
    link: env.link, ops: M, backups: { listBackups: listBk }, config: { web: { listen: '0.0.0.0', port: 0, password: '' } },
    dataDir: tmpDir(), appDir: tmpDir(), repoDir: tmpDir(), version: 'test', base: 1, log: () => {},
  }), (e) => e.code === 'BAD_CONFIG');
});

test('web: sign-in with a password, a wrong password, lock after 5 attempts', async () => {
  const { srv, port } = await startServer({ web: { password: 'secret' } });
  try {
    let r = await request(port, { path: '/api/status' });
    assert.strictEqual(r.status, 401);
    assert.strictEqual(r.json.code, 'LOGIN');
    r = await request(port, { method: 'POST', path: '/api/login', body: { password: 'not this one' } });
    assert.strictEqual(r.status, 401);
    r = await request(port, { method: 'POST', path: '/api/login', body: { password: 'secret' } });
    assert.strictEqual(r.status, 200);
    const cookie = String(r.headers['set-cookie']).split(';')[0];
    assert.match(String(r.headers['set-cookie']), /HttpOnly/);
    r = await request(port, { path: '/api/status', headers: { Cookie: cookie } });
    assert.strictEqual(r.status, 200);
    for (let i = 0; i < 5; i++) await request(port, { method: 'POST', path: '/api/login', body: { password: 'x' } });
    r = await request(port, { method: 'POST', path: '/api/login', body: { password: 'secret' } });
    assert.strictEqual(r.status, 429, 'after 5 wrong ones — a pause even for the right one');
  } finally {
    await srv.stop();
  }
});

test('web: the event stream sends the state at once and on change', async () => {
  const { srv, port, link } = await startServer();
  try {
    const events = [];
    const req = http.request({ host: '127.0.0.1', port, path: '/api/events', headers: { Host: `localhost:${port}` } });
    const done = new Promise((resolve) => {
      req.on('response', (res) => {
        res.setEncoding('utf8');
        let buf = '';
        res.on('data', (c) => {
          buf += c;
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const type = (block.match(/^event: (.+)$/m) || [])[1];
            const data = (block.match(/^data: (.+)$/m) || [])[1];
            if (type) events.push({ type, data: JSON.parse(data) });
            if (events.some((e) => e.type === 'status' && e.data.status === 'connected')) resolve();
          }
        });
      });
    });
    req.end();
    await U.sleep(50);
    assert.strictEqual(events[0].type, 'status');
    assert.strictEqual(events[0].data.status, 'closed');
    await link.run(async () => {});
    await Promise.race([done, U.sleep(1000)]);
    assert.ok(events.some((e) => e.type === 'status' && e.data.status === 'connected'));
    assert.ok(events.some((e) => e.type === 'log'));
    req.destroy();
  } finally {
    await srv.stop();
    await link.close();
  }
});

test('web: the switcher is silent — a clear error in JSON', async () => {
  const { srv, port } = await startServer({ world: { respond: false } });
  try {
    const r = await request(port, { path: '/api/macros' });
    assert.strictEqual(r.status, 504);
    assert.strictEqual(r.json.code, 'NO_RESPONSE');
    const r2 = await request(port, { path: '/api/macros' });
    assert.strictEqual(r2.status, 503);
    assert.strictEqual(r2.json.code, 'PAUSED');
  } finally {
    await srv.stop();
  }
});

test('web: a second bridge on the same port does not start', async () => {
  const a = await startServer();
  try {
    const env = setup();
    const b = new BridgeServer({
      link: env.link, ops: M, backups: { listBackups: listBk }, config: { web: { listen: '127.0.0.1', port: a.port, password: '' } },
      dataDir: tmpDir(), appDir: tmpDir(), repoDir: tmpDir(), version: 'test', base: 1, log: () => {},
    });
    await assert.rejects(b.start(), (e) => e.code === 'PORT_BUSY');
  } finally {
    await a.srv.stop();
  }
});

test('web: Workbench — the newest version is chosen and served at /workbench', async () => {
  const repo = tmpDir();
  fs.writeFileSync(path.join(repo, 'workbench_for_atem_0.9.0.html'), '<p>0.9</p>');
  fs.writeFileSync(path.join(repo, 'workbench_for_atem_0.10.0.html'), '<p>0.10</p>');
  fs.writeFileSync(path.join(repo, 'workbench_for_atem_0.2.5.html'), '<p>0.2.5</p>');
  assert.strictEqual(path.basename(findWorkbench(repo, '')), 'workbench_for_atem_0.10.0.html', '0.10 is newer than 0.9');
  const { srv, port } = await startServer({ repoDir: repo });
  try {
    const st = await request(port, { path: '/api/status' });
    assert.strictEqual(st.json.workbench.file, 'workbench_for_atem_0.10.0.html');
    const r = await request(port, { path: '/workbench' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.text, '<p>0.10</p>');
  } finally {
    await srv.stop();
  }
});

// ---------- 0.11.0 ----------

test('0.11.0: a new connection not before a pause after the previous one', async () => {
  const { link, logs } = setup({}, { reconnectGapMs: 300 });
  await link.run(async () => {});
  await link.close();
  const t0 = Date.now();
  await link.run(async () => {});
  assert.ok(Date.now() - t0 >= 250, 'waited before connecting again');
  assert.ok(logs.some((l) => /Waiting \d+ s for the switcher to free the place/.test(l.text)));
  await link.close();
});

test('0.11.0: reason for a drop — the library message and how long the switcher was silent', async () => {
  const { link, logs } = setup();
  await link.run(async () => {});
  link.atem.emit('info', 'Inbound stalled waiting for packet 1234');
  link.atem.simulateLoss();
  await U.sleep(10);
  const line = logs.find((l) => /LOST/.test(l.text)).text;
  assert.match(line, /the switcher sent no data for \d+ s/);
  assert.match(line, /Inbound stalled/);
  assert.ok(link.lastLoss && /Inbound stalled/.test(link.lastLoss.reason));
});

test('0.11.0: reason for a drop — the computer slept', async () => {
  let t = 1000000;
  const { link, logs } = setup({}, { now: () => t });
  await link.run(async () => {});
  t += 600000;                 // "lid closed" for 10 minutes: no pulse
  link.atem.simulateLoss();
  await U.sleep(10);
  assert.match(logs.find((l) => /LOST/.test(l.text)).text, /the computer was inactive for 600 s/);
});

test('0.11.0: a failure in the middle of a restore does not lose the report', async () => {
  const { link, world } = setup();
  seed(world);
  const dir = tmpDir();
  const full = await M.backupAll(link, { dataDir: dir, bridgeVersion: VERSION, base: 0 });
  for (const i of [0, 5, 47]) world.macros.delete(i);
  world.failUploads = new Set([5]);
  const plan = await M.planRestore(link, { backup: loadBackup(full.folder), indexes: [0, 5, 47] });
  const r = await M.executeRestore(link, plan, { dataDir: dir, bridgeVersion: VERSION, base: 0 });
  assert.deepStrictEqual(r.results.map((x) => x.status), ['ok', 'error', 'not-done']);
  assert.strictEqual(r.aborted.index, 5);
  assert.ok(world.macros.has(0) && !world.macros.has(47), 'what was written stays, nothing written after the failure');
});

test('0.11.0: a foreign page cannot make the bridge connect', async () => {
  const { srv, port, world } = await startServer();
  try {
    let r = await request(port, { path: '/api/macros', headers: { 'X-Atem-Bridge': '' } });
    assert.strictEqual(r.status, 403);
    assert.strictEqual(r.json.code, 'BAD_CLIENT');
    r = await request(port, { path: '/api/macros', headers: { 'Sec-Fetch-Site': 'cross-site' } });
    assert.strictEqual(r.status, 403);
    assert.strictEqual(world.instances.length, 0, 'nobody connected to the switcher');
    r = await request(port, { path: '/api/status' });
    assert.strictEqual(r.status, 200, 'our own pages — allowed');
  } finally {
    await srv.stop();
  }
});

test('0.11.0: the Workbench version is taken from inside the file', async () => {
  const repo = tmpDir();
  fs.writeFileSync(path.join(repo, 'atem_workbench_0.10.1.html'), "<script>const APP_VERSION = '0.10.1';</script>");
  fs.writeFileSync(path.join(repo, 'workbench_for_atem-5.html'), "<script>const APP_VERSION = '0.11.0';</script>");
  assert.strictEqual(path.basename(findWorkbench(repo, '')), 'workbench_for_atem-5.html', 'no number in the name, but 0.11.0 inside; the old file name atem_workbench_… is still found');
});

test('0.11.0: slot numbers by default as in the file — from 0', async () => {
  const dir = tmpDir();
  const { config } = loadConfig(dir);
  assert.strictEqual(config.slotNumberBase, 0);
});

// ---------- 0.12.0: operations from the browser ----------

test('0.12.0: restore from the browser — review, key, typed number, write with a check', async () => {
  const { srv, port, link, world, dataDir } = await startServer();
  try {
    let r = await request(port, { method: 'POST', path: '/api/backup', body: {} });
    const name = r.json.folder;
    r = await request(port, { path: `/api/backups/${encodeURIComponent(name)}` });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.json.slots.map((x) => x.index), [0, 5, 47]);
    world.macros.set(5, { name: 'CHANGED', description: '', data: bytes(1, 1) });
    world.macros.delete(47);
    r = await request(port, { method: 'POST', path: '/api/restore/plan', body: { backup: name, indexes: [0, 5, 47] } });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.json.toWrite, 2);
    const acts = Object.fromEntries(r.json.items.map((i) => [i.index, i.action]));
    assert.deepStrictEqual(acts, { 0: 'same', 5: 'overwrite', 47: 'write-empty' });
    assert.strictEqual(r.json.items.find((i) => i.index === 5).from.name, 'CHANGED');
    const token = r.json.token;
    r = await request(port, { method: 'POST', path: '/api/restore/execute', body: { token, confirm: 2 } });
    assert.strictEqual(r.status, 200, r.text);
    assert.deepStrictEqual(r.json.results.map((x) => x.status), ['ok', 'ok']);
    assert.ok(r.json.beforeFolder, 'backup of the overwritten slot');
    assert.strictEqual(world.macros.get(5).name, 'TWO BOXES');
    assert.strictEqual(world.macros.get(47).name, 'Cascadé');
    r = await request(port, { method: 'POST', path: '/api/restore/execute', body: { token, confirm: 2 } });
    assert.strictEqual(r.status, 400, 'the key is one-time');
    assert.ok(listBk(dataDir).some((b) => b.manifest.kind === 'before-restore'));
  } finally {
    await srv.stop();
    await link.close();
  }
});

test('0.12.0: restore — a wrong number cancels the write and burns the key', async () => {
  const { srv, port, link, world } = await startServer();
  try {
    let r = await request(port, { method: 'POST', path: '/api/backup', body: {} });
    const name = r.json.folder;
    world.macros.delete(5);
    r = await request(port, { method: 'POST', path: '/api/restore/plan', body: { backup: name, indexes: [5] } });
    const token = r.json.token;
    r = await request(port, { method: 'POST', path: '/api/restore/execute', body: { token, confirm: 2 } });
    assert.strictEqual(r.status, 400);
    assert.ok(!world.macros.has(5), 'nothing written');
    r = await request(port, { method: 'POST', path: '/api/restore/execute', body: { token, confirm: 1 } });
    assert.strictEqual(r.status, 400, 'after the error the key is no longer valid');
    assert.ok(!world.macros.has(5));
    r = await request(port, { method: 'POST', path: '/api/restore/plan', body: { backup: '../../etc', indexes: [5] } });
    assert.strictEqual(r.status, 400, 'a foreign folder instead of a backup');
    r = await request(port, { method: 'POST', path: '/api/restore/plan', body: { backup: name, indexes: [0] } });
    assert.strictEqual(r.json.toWrite, 0);
    assert.strictEqual(r.json.token, null, 'nothing to write — no key');
  } finally {
    await srv.stop();
    await link.close();
  }
});

test('0.12.0: clearing from the browser — the slot number is typed by hand, backup before deleting', async () => {
  const { srv, port, link, world, dataDir } = await startServer();
  try {
    let r = await request(port, { method: 'POST', path: '/api/clear/plan', body: { index: 5 } });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.json.number, 6, 'the number for people — with slotNumberBase');
    assert.strictEqual(r.json.name, 'TWO BOXES');
    r = await request(port, { method: 'POST', path: '/api/clear/execute', body: { token: r.json.token, confirm: 5 } });
    assert.strictEqual(r.status, 400, 'the index instead of the number — cancelled');
    assert.ok(world.macros.has(5));
    r = await request(port, { method: 'POST', path: '/api/clear/plan', body: { index: 5 } });
    r = await request(port, { method: 'POST', path: '/api/clear/execute', body: { token: r.json.token, confirm: 6 } });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.json.cleared, true);
    assert.ok(!world.macros.has(5));
    assert.ok(listBk(dataDir).some((b) => b.manifest.kind === 'before-clear'));
    r = await request(port, { method: 'POST', path: '/api/clear/plan', body: { index: 5 } });
    assert.strictEqual(r.status, 400, 'an empty slot has nothing to clear');
  } finally {
    await srv.stop();
    await link.close();
  }
});

test('0.12.0: clearing — the slot changed between the review and the confirmation', async () => {
  const { srv, port, link, world } = await startServer();
  try {
    let r = await request(port, { method: 'POST', path: '/api/clear/plan', body: { index: 0 } });
    world.macros.set(0, { name: 'DIFFERENT', description: '', data: bytes(7) });
    world.emitMacroChange && world.emitMacroChange(0);
    r = await request(port, { method: 'POST', path: '/api/clear/execute', body: { token: r.json.token, confirm: 1 } });
    assert.strictEqual(r.status, 409, r.text);
    assert.strictEqual(world.macros.get(0).name, 'DIFFERENT');
  } finally {
    await srv.stop();
    await link.close();
  }
});

test('0.12.0: write operations from a foreign page are refused', async () => {
  const { srv, port, link, world } = await startServer();
  try {
    let r = await request(port, { method: 'POST', path: '/api/clear/plan', body: { index: 0 }, headers: { 'X-Atem-Bridge': '' } });
    assert.strictEqual(r.status, 403);
    r = await request(port, { method: 'POST', path: '/api/clear/plan', body: { index: 0 }, headers: { 'Sec-Fetch-Site': 'cross-site' } });
    assert.strictEqual(r.status, 403);
    r = await request(port, { method: 'POST', path: '/api/shutdown', body: {}, headers: { Origin: 'https://evil.example' } });
    assert.strictEqual(r.status, 403);
    assert.ok(world.macros.has(0));
  } finally {
    await srv.stop();
    await link.close();
  }
});

test('0.12.0: stopping the bridge from the browser', async () => {
  let stopped = 0;
  const { srv, port, link } = await startServer({ onShutdown: () => { stopped += 1; } });
  try {
    const r = await request(port, { method: 'POST', path: '/api/shutdown', body: {} });
    assert.strictEqual(r.status, 200);
    await U.sleep(400);
    assert.strictEqual(stopped, 1);
  } finally {
    await srv.stop();
    await link.close();
  }
});

test('0.12.0: list of Workbench versions, a specific version by address, a variant does not become the main one', async () => {
  const repo = tmpDir();
  fs.writeFileSync(path.join(repo, 'workbench_for_atem_0.11.0.html'), "<script>const APP_VERSION = '0.11.0';</script>");
  fs.writeFileSync(path.join(repo, 'workbench_for_atem_0.12.0.html'), "<script>const APP_VERSION = '0.12.0';</script>A");
  fs.writeFileSync(path.join(repo, 'workbench_for_atem_0.12.0_direct.html'), "<script>const APP_VERSION = '0.12.0'; const APP_VARIANT = 'direct';</script>B");
  assert.strictEqual(path.basename(findWorkbench(repo, '')), 'workbench_for_atem_0.12.0.html');
  const { srv, port } = await startServer({ repoDir: repo });
  try {
    let r = await request(port, { path: '/api/workbenches' });
    assert.deepStrictEqual(r.json.workbenches.map((w) => [w.file, w.variant, w.isDefault]), [
      ['workbench_for_atem_0.12.0.html', '', true],
      ['workbench_for_atem_0.12.0_direct.html', 'direct', false],
      ['workbench_for_atem_0.11.0.html', '', false],
    ]);
    r = await request(port, { path: '/workbench/workbench_for_atem_0.12.0_direct.html' });
    assert.strictEqual(r.status, 200);
    assert.ok(r.text.endsWith('B'));
    r = await request(port, { path: '/workbench/..%2F..%2Fetc%2Fpasswd' });
    assert.strictEqual(r.status, 404);
    r = await request(port, { path: '/workbench' });
    assert.ok(r.text.endsWith('A'));
  } finally {
    await srv.stop();
  }
});

// ---------- 0.12.1 ----------

/** Writing a slot in the fake switcher takes ms milliseconds — time to step in during an operation. */
function slowUploads(AtemClass, ms) {
  const orig = AtemClass.prototype.uploadMacro;
  AtemClass.prototype.uploadMacro = async function (...a) {
    await U.sleep(ms);
    return orig.apply(this, a);
  };
}

test('0.12.1: "Disconnect" during a restore waits for it to end instead of breaking the write', async () => {
  const { srv, port, link, world, AtemClass } = await startServer();
  try {
    let r = await request(port, { method: 'POST', path: '/api/backup', body: {} });
    const name = r.json.folder;
    world.macros.delete(5);
    world.macros.delete(47);
    r = await request(port, { method: 'POST', path: '/api/restore/plan', body: { backup: name, indexes: [5, 47] } });
    slowUploads(AtemClass, 120);
    const exec = request(port, { method: 'POST', path: '/api/restore/execute', body: { token: r.json.token, confirm: 2 } });
    await U.sleep(40);
    assert.strictEqual(link.isBusy(), true, 'the bridge is busy with the restore');
    const st = await request(port, { path: '/api/status' });
    assert.strictEqual(st.json.busy, true, 'and says so in the state');
    const disc = request(port, { method: 'POST', path: '/api/disconnect', body: {} });
    const done = await exec;
    assert.strictEqual(done.status, 200, done.text);
    assert.deepStrictEqual(done.json.results.map((x) => x.status), ['ok', 'ok'], 'both slots written and verified');
    const d = await disc;
    assert.strictEqual(d.status, 200);
    assert.strictEqual(d.json.status, 'closed', 'and then the connection is closed');
    assert.strictEqual(world.macros.get(47).name, 'Cascadé');
  } finally {
    await srv.stop();
    await link.close();
  }
});

test('0.12.1: "Stop bridge" during an operation — refused with a reason, after it — allowed', async () => {
  let stopped = 0;
  const { srv, port, link, world, AtemClass } = await startServer({ onShutdown: () => { stopped += 1; } });
  try {
    let r = await request(port, { method: 'POST', path: '/api/backup', body: {} });
    world.macros.delete(5);
    r = await request(port, { method: 'POST', path: '/api/restore/plan', body: { backup: r.json.folder, indexes: [5] } });
    slowUploads(AtemClass, 150);
    const exec = request(port, { method: 'POST', path: '/api/restore/execute', body: { token: r.json.token, confirm: 1 } });
    await U.sleep(40);
    r = await request(port, { method: 'POST', path: '/api/shutdown', body: {} });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.json.code, 'BUSY');
    assert.strictEqual(r.json.key, 'busy-operation', 'the exact reason for Workbench');
    assert.ok(/working with the switcher/.test(r.json.error), 'the bridge text is there too');
    assert.strictEqual((await exec).status, 200);
    r = await request(port, { method: 'POST', path: '/api/shutdown', body: {} });
    assert.strictEqual(r.status, 200);
    await U.sleep(400);
    assert.strictEqual(stopped, 1);
  } finally {
    await srv.stop();
    await link.close();
  }
});

test('0.12.1: closing during a connect cancels the attempt — no false "did not answer" and no pause', async () => {
  const { link, world, logs } = setup({ connectDelayMs: 150 });
  const op = link.run(async () => 'must not run');
  await U.sleep(30);
  assert.strictEqual(link.status, STATUS.CONNECTING);
  await link.disconnect('on command');
  await assert.rejects(op, (e) => e.code === 'CANCELLED' && e.key === 'connect-cancelled');
  assert.strictEqual(link.status, STATUS.CLOSED);
  assert.strictEqual(link.atem, null);
  assert.strictEqual(link.failures, 0, 'a cancel is not a failure');
  assert.strictEqual(link.pauseLeftS(), 0, 'and there is no pause');
  assert.ok(!logs.some((l) => /did not answer/.test(l.text)), 'no "the switcher did not answer" in the log');
  await U.sleep(200);
  assert.strictEqual(world.sessions, 0, 'the cancelled attempt took no place on the switcher');
  assert.ok(world.instances.every((a) => a.destroyed));
  await link.run(async () => {});
  assert.strictEqual(link.status, STATUS.CONNECTED, 'the next operation connects as usual');
  await link.close();
});

test('0.12.1: closing during the pause before connecting — there will be no attempt', async () => {
  const { link, world } = setup({}, { reconnectGapMs: 5000 });
  await link.run(async () => {});
  await link.close();
  const before = world.instances.length;
  const t0 = Date.now();
  const op = link.run(async () => {});
  await U.sleep(30);
  await link.disconnect();
  await assert.rejects(op, (e) => e.code === 'CANCELLED');
  assert.ok(Date.now() - t0 < 1000, 'did not wait the full 5 s');
  assert.strictEqual(world.instances.length, before, 'did not knock on the switcher');
  assert.strictEqual(link.status, STATUS.CLOSED);
});

test('0.12.1: limit test — while it runs the bridge does not touch the switcher, the browser gets "busy"', async () => {
  const { srv, port, link, world } = await startServer();
  try {
    await request(port, { path: '/api/macros' });
    assert.strictEqual(link.status, STATUS.CONNECTED);
    let inside = null;
    const test = link.exclusive('connection-limit test', async () => {
      const n0 = world.instances.length;
      const r = await request(port, { path: '/api/macros' });
      const st = await request(port, { path: '/api/status' });
      inside = { r, st, opened: world.instances.length - n0, status: link.status };
    });
    await test;
    assert.strictEqual(inside.status, STATUS.CLOSED, 'its own connection is closed during the test');
    assert.strictEqual(inside.r.status, 409);
    assert.strictEqual(inside.r.json.key, 'locked');
    assert.strictEqual(inside.opened, 0, 'the browser request did not open one more connection');
    assert.strictEqual(inside.st.json.busy, true);
    assert.ok(link.lastClosedAt > 0, 'after the test — the usual pause before connecting');
    const r = await request(port, { path: '/api/macros' });
    assert.strictEqual(r.status, 200, 'after the test everything as usual');
  } finally {
    await srv.stop();
    await link.close();
  }
});

test('0.12.1: errors carry key — the exact reason; a wrong address is not an "unexpected error"', async () => {
  const { srv, port, link, world } = await startServer();
  try {
    let r = await request(port, { method: 'POST', path: '/api/backup', body: {} });
    const name = r.json.folder;
    world.macros.delete(5);
    r = await request(port, { method: 'POST', path: '/api/restore/plan', body: { backup: name, indexes: [5] } });
    const token = r.json.token;
    r = await request(port, { method: 'POST', path: '/api/restore/execute', body: { token, confirm: 7 } });
    assert.strictEqual(r.json.key, 'wrong-count');
    r = await request(port, { method: 'POST', path: '/api/restore/execute', body: { token, confirm: 1 } });
    assert.strictEqual(r.json.key, 'plan-expired');
    r = await request(port, { method: 'POST', path: '/api/restore/plan', body: { backup: 'no-such-backup', indexes: [5] } });
    assert.strictEqual(r.json.key, 'no-backup');
    r = await request(port, { method: 'POST', path: '/api/clear/plan', body: { index: 5 } });
    assert.strictEqual(r.json.key, 'already-empty');
    r = await request(port, { path: '/api/backups/%E0%A4%A' });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.json.key, 'bad-address');
  } finally {
    await srv.stop();
    await link.close();
  }
});

test('0.12.1: clearing notices a changed description between the review and the confirmation', async () => {
  const { srv, port, link, world } = await startServer();
  try {
    let r = await request(port, { method: 'POST', path: '/api/clear/plan', body: { index: 0 } });
    world.macros.get(0).description = 'another description';
    r = await request(port, { method: 'POST', path: '/api/clear/execute', body: { token: r.json.token, confirm: 1 } });
    assert.strictEqual(r.status, 409, r.text);
    assert.strictEqual(r.json.key, 'slot-changed');
    assert.ok(world.macros.has(0));
  } finally {
    await srv.stop();
    await link.close();
  }
});

test('0.12.1: a Workbench file is re-read only when it changed', async () => {
  const repo = tmpDir();
  const f = path.join(repo, 'workbench_for_atem.html');
  fs.writeFileSync(f, "<script>const APP_VERSION = '0.12.0';</script>");
  const { listWorkbenches } = require('../lib/server');
  assert.strictEqual(listWorkbenches(repo)[0].version, '0.12.0');
  const readSpy = fs.readFileSync;
  let reads = 0;
  fs.readFileSync = function (...a) { if (String(a[0]).startsWith(repo)) reads += 1; return readSpy.apply(this, a); };
  try {
    for (let i = 0; i < 5; i++) listWorkbenches(repo);
    findWorkbench(repo, '');
    assert.strictEqual(reads, 0, 'unchanged — the file is not read');
    fs.writeFileSync(f, "<script>const APP_VERSION = '0.12.1';</script>  ");
    fs.utimesSync(f, new Date(), new Date(Date.now() + 5000));
    assert.strictEqual(listWorkbenches(repo)[0].version, '0.12.1', 'the changed file was read again');
    assert.strictEqual(reads, 1);
  } finally {
    fs.readFileSync = readSpy;
  }
});

test('0.12.1: wrong numbers in the settings — a clear error, not strange pauses', async () => {
  const dir = tmpDir();
  loadConfig(dir);
  const file = path.join(dir, 'config.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const [k, v] of [['idleMinutes', 0], ['connectTimeoutSeconds', 'ten'], ['limitTestMax', -1]]) {
    fs.writeFileSync(file, JSON.stringify({ ...raw, [k]: v }));
    assert.throws(() => loadConfig(dir), (e) => e.code === 'BAD_CONFIG' && e.message.includes(k), k);
  }
  fs.writeFileSync(file, JSON.stringify({ ...raw, idleMinutes: '5' }));
  assert.strictEqual(loadConfig(dir).config.idleMinutes, 5, 'a number in quotes is a number too');
});

test('0.12.1: the name was not written — the restore says so in the answer too', async () => {
  const { srv, port, link, world } = await startServer({ world: { ignoreProps: true } });
  try {
    let r = await request(port, { method: 'POST', path: '/api/backup', body: {} });
    world.macros.delete(47);
    r = await request(port, { method: 'POST', path: '/api/restore/plan', body: { backup: r.json.folder, indexes: [47] } });
    r = await request(port, { method: 'POST', path: '/api/restore/execute', body: { token: r.json.token, confirm: 1 } });
    assert.strictEqual(r.json.results[0].status, 'ok', 'bytes written and compared');
    assert.strictEqual(r.json.results[0].propsOk, false, 'but the name was not, and that is visible');
  } finally {
    await srv.stop();
    await link.close();
  }
});

// ---------- run ----------

(async () => {
  let passed = 0;
  const failed = [];
  for (const t of tests) {
    try {
      await t.fn();
      passed += 1;
      console.log(`  ✓ ${t.name}`);
    } catch (e) {
      failed.push(t.name);
      console.log(`  ✗ ${t.name}\n      ${e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n      ') : e}`);
    }
  }
  console.log(`\nPassed ${passed} of ${tests.length}`);
  process.exit(failed.length ? 1 : 0);
})();
