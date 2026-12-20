#!/usr/bin/env node
'use strict';
// Bridge for ATEM — trial version. Start: node bridge.js  (or npm start, or the "Start bridge" launcher)
//   --open  open Workbench in the browser once the bridge is running
//   --demo  a fake switcher, no hardware

const fs = require('fs');
const path = require('path');
const readline = require('readline');

const VERSION = require('./package.json').version;
const U = require('./lib/util');
const { loadConfig, defaultDataDir } = require('./lib/config');
const { SwitcherLink, STATUS, describeProtocol } = require('./lib/link');
const M = require('./lib/macros');
const { listBackups, loadBackup } = require('./lib/backupStore');
const { capacityTest, releaseTest } = require('./lib/limitTest');
const { BridgeServer } = require('./lib/server');

let atemLib;
try {
  atemLib = require('atem-connection');
} catch (e) {
  console.error('The atem-connection library was not found.');
  console.error('Open the Terminal in the bridge folder and run: npm install');
  console.error(`(details: ${e.message})`);
  process.exit(1);
}

// ---------- looks ----------

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const green = paint('32');
const red = paint('31');
const yellow = paint('33');
const dim = paint('2');
const bold = paint('1');
const stripAnsi = (s) => String(s).replace(/\x1b\[[0-9;]*m/g, '');

function fmtDur(totalS) {
  const m = Math.floor(totalS / 60);
  const s = totalS % 60;
  if (m > 0) return s > 0 ? `${m} min ${s} s` : `${m} min`;
  return `${s} s`;
}

function rangesText(indexes, base) {
  if (indexes.length === 0) return 'none';
  const parts = [];
  let start = indexes[0];
  let prev = indexes[0];
  for (let i = 1; i <= indexes.length; i++) {
    const cur = indexes[i];
    if (cur === prev + 1) {
      prev = cur;
      continue;
    }
    parts.push(start === prev ? `#${start + base}` : `#${start + base}–${prev + base}`);
    start = cur;
    prev = cur;
  }
  return parts.join(', ');
}

// ---------- input, output, log file ----------

const appDir = __dirname;
const DEMO = process.argv.includes('--demo');
const OPEN = process.argv.includes('--open');
// Demo mode uses a fake switcher and a separate data folder, so real backups are never mixed in.
const dataDir = DEMO ? path.join(defaultDataDir(appDir), 'demo') : defaultDataDir(appDir);
let AtemClass = atemLib.Atem;
let logFile = null;

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
let asking = false;
// 0.11.1: after Ctrl+D the input is closed. Node 24 throws on any use of a closed input
// (a prompt, a question) — and the bridge crashed instead of exiting cleanly. So a closed input is left alone.
let rlClosed = false;

function say(line = '') {
  const tty = process.stdout.isTTY;
  if (asking && tty) {
    readline.clearLine(process.stdout, 0);
    readline.cursorTo(process.stdout, 0);
  }
  process.stdout.write(line + '\n');
  if (logFile) {
    try {
      fs.appendFileSync(logFile, stripAnsi(line) + '\n', 'utf8');
    } catch {
      // the log file is a helper; carry on without it
    }
  }
  if (asking && tty && !rlClosed) rl.prompt(true);
}

function ask(question) {
  return new Promise((resolve) => {
    if (rlClosed) return resolve('');
    asking = true;
    rl.setPrompt(question);
    rl.prompt();
    rl.once('line', (answer) => {
      asking = false;
      if (logFile) {
        try {
          fs.appendFileSync(logFile, `${stripAnsi(question)}${answer}\n`, 'utf8');
        } catch {
          // see above
        }
      }
      resolve(answer.trim());
    });
  });
}

function progress(text) {
  if (process.stdout.isTTY) process.stdout.write(`\r\x1b[K  ${text}`);
}

function progressDone() {
  if (process.stdout.isTTY) process.stdout.write('\r\x1b[K');
}

// ---------- start ----------

let config;
let link;
let base = 1;
let watching = false;
let server = null;
let webUrl = null;

function switcherTag(sw) {
  return sw.onAir ? red('[ON AIR]') : yellow('[test]');
}

function statusLine() {
  if (link.status === STATUS.CONNECTED) {
    let tail = '';
    if (link.isHeld()) tail = 'held open (watching)';
    else if (link.idleLeftS()) tail = `closes when idle in ${fmtDur(link.idleLeftS())}`;
    return `${green('● Connection OPEN')} — ${link.info.productIdentifier}${tail ? dim(`, ${tail}`) : ''}`;
  }
  if (link.status === STATUS.CONNECTING) return yellow('◌ Connecting…');
  const pause = link.pauseLeftS();
  return `${red('○ Connection CLOSED')}${pause
    ? yellow(` — pause after the switcher did not answer, ${pause} s left`)
    : dim(' — the bridge connects by itself when needed')}`;
}

function parseOneSlot(text) {
  const n = Number(String(text).trim());
  const max = (link.info && link.info.macroCount) || 100;
  if (!Number.isInteger(n)) throw new U.BridgeError('BAD_INPUT', `"${text}" is not a slot number`);
  const idx = U.numberToIndex(n, base);
  if (idx < 0 || idx >= max) throw new U.BridgeError('BAD_INPUT', `Slot numbers: from ${base} to ${max - 1 + base}`);
  return idx;
}

const L = (index) => U.slotLabel(index, base);
const macrosN = (n) => U.plural(n, 'macro', 'macros');
const slotsN = (n) => U.plural(n, 'slot', 'slots');
const bytesN = (n) => U.plural(n, 'byte', 'bytes');

async function confirmTwice(lines, typed, typedPrompt) {
  say('');
  say(bold('— Confirmation 1 of 2 —'));
  for (const l of lines) say(`  ${l}`);
  if (!U.isYes(await ask('Continue? (yes/no): '))) {
    say('Cancelled. Nothing was written to the switcher.');
    return false;
  }
  say(bold('— Confirmation 2 of 2 —'));
  const answer = await ask(typedPrompt);
  if (answer !== String(typed)) {
    say(`You typed "${answer}", expected ${typed}. Cancelled — nothing was written to the switcher.`);
    return false;
  }
  return true;
}

function switcherLine() {
  return `Switcher: ${link.switcher.name} (${link.switcher.address}) ${switcherTag(link.switcher)}`;
}

// ---------- menu items ----------

async function cmdConnect() {
  const wasOpen = link.status === STATUS.CONNECTED;
  await link.run(async () => {});
  const i = link.info;
  if (wasOpen) say(`The connection has been open for ${fmtDur(Math.round((Date.now() - link.connectedAt) / 1000))}.`);
  say(`  Model: ${i.productIdentifier}`);
  say(`  Link: ${describeProtocol(i.apiVersion)}`);
  say(`  Macro slots: ${i.macroCount}` +
    (i.mixEffects !== undefined ? `, M/E: ${i.mixEffects}` : '') +
    (i.superSources !== undefined ? `, SuperSource: ${i.superSources}` : ''));
}

async function cmdDisconnect() {
  if (link.status === STATUS.CLOSED && !link.isBusy()) {
    say('The connection is already closed.');
    return;
  }
  // 0.12.1 (A4): through the queue — an operation from the browser (restore, backup) finishes first
  if (link.isBusy()) say(dim('An operation with the switcher is running — disconnecting as soon as it finishes…'));
  await link.disconnect('on command');
}

async function cmdList() {
  const { slots, player } = await M.listMacros(link);
  const used = slots.filter((s) => s.isUsed);
  const empty = slots.filter((s) => !s.isUsed).map((s) => s.index);
  say('');
  say(bold(`Macros: ${used.length} of ${slots.length} slots in use`));
  for (const s of used) {
    const flags = [];
    if (s.hasUnsupportedOps) flags.push(yellow('has operations the switcher marked as unsupported'));
    if (player.isRunning && player.macroIndex === s.index) flags.push(green('running'));
    const desc = s.description ? dim(` — ${s.description.length > 50 ? `${s.description.slice(0, 50)}…` : s.description}`) : '';
    say(`  ${L(s.index).padEnd(base === 0 ? 5 : 18)} ${s.name}${desc}${flags.length ? `  [${flags.join(', ')}]` : ''}`);
  }
  say(dim(`  Empty: ${rangesText(empty, base)}`));
}

async function cmdBackup() {
  const t0 = Date.now();
  say('Downloading all used slots…');
  const r = await M.backupAll(link, {
    dataDir, bridgeVersion: VERSION, base,
    onProgress: (done, total, s) => progress(`Downloaded ${done} of ${total}: ${L(s.index)} "${s.name}"`),
  });
  progressDone();
  say(green(`✓ Backup done: ${macrosN(r.count)}, ${bytesN(r.totalBytes)}, in ${fmtDur(Math.round((Date.now() - t0) / 1000))}`));
  say(`  Folder: ${r.folder}`);
  say(dim('  Tip: export the macros from ATEM Software Control right now and keep the file next to it —'));
  say(dim('  a later step needs it to check the bytes ↔ XML converter.'));
}

async function cmdTestWrite() {
  const { slots } = await M.listMacros(link);
  const firstEmpty = slots.find((s) => !s.isUsed);
  const src = parseOneSlot(await ask('Number of the slot to copy: '));
  const tgtText = await ask(`Number of an EMPTY slot for the copy${firstEmpty ? ` (Enter — ${L(firstEmpty.index)})` : ''}: `);
  const tgt = tgtText === '' && firstEmpty ? firstEmpty.index : parseOneSlot(tgtText);

  const plan = await M.planTestWrite(link, { sourceIndex: src, targetIndex: tgt });
  if (plan.busyReason) throw new U.BridgeError('BUSY', `Cannot write: ${plan.busyReason}`);
  const ok = await confirmTwice([
    switcherLine(),
    `Slot: ${L(tgt)} — empty now`,
    `Will write: "${plan.name}" from ${L(src)}, ${bytesN(plan.data.length)}`,
    'Checks: the slot is empty ✓, no macro is running in it ✓',
    'After writing, the bridge reads the slot back and compares it byte for byte.',
  ], tgt + base, `You are writing to the switcher "${link.switcher.name}". Type the slot number: `);
  if (!ok) return;

  const r = await M.executeTestWrite(link, plan, { Commands: atemLib.Commands });
  reportWrite(tgt, r);

  if (U.isYes(await ask(`Delete the test copy from ${L(tgt)}? (yes/no): `))) {
    const cp = await M.planClear(link, tgt);
    const cr = await M.executeClear(link, cp, { dataDir, bridgeVersion: VERSION, base });
    say(cr.cleared ? green(`✓ ${L(tgt)} is empty again.`) : red(`✗ The switcher did not confirm clearing ${L(tgt)}.`));
  }
}

function reportWrite(index, r) {
  if (r.bytesOk) say(green(`✓ ${L(index)}: written and read back — identical byte for byte (${bytesN(r.writtenSize)}).`));
  else {
    say(red(`✗ ${L(index)}: what was read back does NOT match what was written: wrote ${bytesN(r.writtenSize)}, ` +
      `read ${bytesN(r.readBackSize)}, first difference at byte number ${r.diffAt}.`));
  }
  if (!r.propsOk) {
    say(yellow(`  The name or description on the switcher differs: now "${r.stateName}"` +
      `${r.stateDescription ? ` — «${r.stateDescription}»` : ''}.`));
  }
}

async function cmdRestore() {
  const backups = listBackups(dataDir);
  if (backups.length === 0) {
    say('No backups yet. Make a backup first (item 4).');
    return;
  }
  say('');
  say(bold('Backups (newest first):'));
  const shown = backups.slice(0, 10);
  shown.forEach((b, i) => {
    const m = b.manifest;
    say(`  ${String(i + 1).padStart(2)}  ${b.name}  — ${m.switcher.name}, ${macrosN(m.slots.length)}${m.kind !== 'full' ? dim(` (${m.kind})`) : ''}`);
  });
  const pick = await ask('Which backup (Enter — 1): ');
  const n = pick === '' ? 1 : Number(pick);
  if (!Number.isInteger(n) || n < 1 || n > shown.length) throw new U.BridgeError('BAD_INPUT', 'No such number');
  const backup = loadBackup(shown[n - 1].folder);
  say(green(`✓ Backup read, the checksums match (macros in the backup: ${backup.slots.length}).`));
  say(dim(`  It holds: ${rangesText(backup.slots.map((s) => s.index), base)}`));

  const listText = await ask('Which slots to restore (for example 5,7,10-12 or "all"): ');
  const indexes = U.parseSlotList(listText, {
    base, macroCount: backup.manifest.device.macroCount || 100, allIndexes: backup.slots.map((s) => s.index),
  });
  const missing = indexes.filter((i) => !backup.slots.some((s) => s.index === i));
  if (missing.length) throw new U.BridgeError('BAD_INPUT', `This backup has no slots: ${rangesText(missing, base)}`);

  const plan = await M.planRestore(link, { backup, indexes });
  const empty = plan.items.filter((i) => i.action === 'write-empty');
  const over = plan.items.filter((i) => i.action === 'overwrite');
  const same = plan.items.filter((i) => i.action === 'same');
  const busy = plan.items.filter((i) => i.busyReason);
  const toWrite = empty.length + over.length;
  if (toWrite === 0) {
    say(green(`The switcher already holds exactly what is in the backup (${slotsN(same.length)}). Nothing to write.`));
    return;
  }
  const lines = [switcherLine()];
  if (plan.otherModel) lines.push(yellow(`Note: the backup was made on another model (${plan.otherModel}).`));
  lines.push(`To write: ${slotsN(toWrite)} — into empty slots: ${empty.length}, over existing ones: ${over.length}`);
  for (const i of over.slice(0, 15)) lines.push(`  ${L(i.index)}: «${i.current.name}» → «${i.entry.name}»`);
  if (over.length > 15) lines.push(`  …and ${over.length - 15} more`);
  if (same.length) lines.push(dim(`Unchanged (already identical): ${same.length}`));
  if (busy.length) lines.push(yellow(`Will be skipped because they are running: ${rangesText(busy.map((i) => i.index), base)}`));
  if (over.length) lines.push('Before writing, the bridge saves a backup of the slots it overwrites.');
  lines.push('After writing, every slot is read back and compared byte for byte.');
  const ok = await confirmTwice(lines, toWrite, `You are writing to the switcher "${link.switcher.name}". Type the number of slots: `);
  if (!ok) return;

  const r = await M.executeRestore(link, plan, {
    dataDir, bridgeVersion: VERSION, base, Commands: atemLib.Commands,
    onProgress: (done, total, res) => progress(`Written ${done} of ${total}: ${L(res.index)} — ${res.status}`),
  });
  progressDone();
  if (r.beforeFolder) say(`Backup of the overwritten slots: ${r.beforeFolder}`);
  if (r.aborted) {
    say(red(`✗ Restore stopped at ${L(r.aborted.index)}: ${r.aborted.message}`));
    say(yellow('  The slots already written are listed below. The rest are untouched — you can restore them again.'));
  }
  const okN = r.results.filter((x) => x.status === 'ok').length;
  // 0.12.1 (B7): "all" — only if the name and description were written too
  const propsBad = r.results.filter((x) => x.status === 'ok' && x.propsOk === false).length;
  if (okN === r.results.length && !propsBad) say(green(`✓ Written and verified: ${slotsN(okN)} — all.`));
  else say(yellow(`Written and verified: ${okN} of ${r.results.length}` +
    (propsBad ? `; the name or description was not written: ${propsBad} — details below.` : '.')));
  for (const x of r.results) {
    if (x.status === 'ok' && x.propsOk) continue;
    if (x.status === 'ok' || x.status === 'mismatch') reportWrite(x.index, x);
    else if (x.status === 'conflict') say(yellow(`  ${L(x.index)}: the slot changed since the check — skipped.`));
    else if (x.status === 'busy') say(yellow(`  ${L(x.index)}: skipped — ${x.reason}.`));
    else if (x.status === 'error') say(red(`  ${L(x.index)}: error — ${x.reason}`));
    else if (x.status === 'not-done') say(dim(`  ${L(x.index)}: not written (the restore stopped earlier)`));
  }
}

async function cmdClear() {
  const idx = parseOneSlot(await ask('Number of the slot to clear: '));
  const plan = await M.planClear(link, idx);
  if (plan.busyReason) throw new U.BridgeError('BUSY', `Cannot clear: ${plan.busyReason}`);
  const ok = await confirmTwice([
    switcherLine(),
    `Slot: ${L(idx)} — "${plan.name}"${plan.description ? ` (${plan.description})` : ''}, ${bytesN(plan.data.length)}`,
    'Before clearing, the bridge saves a backup of this macro.',
  ], idx + base, `You are clearing a slot on the switcher "${link.switcher.name}". Type the slot number: `);
  if (!ok) return;
  const r = await M.executeClear(link, plan, { dataDir, bridgeVersion: VERSION, base });
  say(r.cleared ? green(`✓ ${L(idx)} cleared.`) : red(`✗ The switcher did not confirm clearing ${L(idx)}.`));
  say(`  Backup of the deleted macro: ${r.beforeFolder}`);
}

async function cmdWatch() {
  link.hold();
  try {
    await link.run(async () => {});
    watching = true;
    say('');
    say(bold('Watching.') + ' The connection is held open. Macro changes will show up here');
    say('(for example, edits in ATEM Software Control), as well as any change of the connection.');
    say(dim('The computer must not sleep: sleep breaks the link to the switcher. Keep it on power with the lid open.'));
    say(dim('To test a drop, unplug the cable — "Connection LOST" appears within a few seconds.'));
    // 0.11.0: the hint is printed on its own line, and we wait with an empty prompt.
    // readline redrew a long prompt with a line break over the messages,
    // and the "Connection LOST…" line got cut and glued to the hint.
    say('Press Enter to stop watching.');
    await ask('');
  } finally {
    watching = false;
    link.release();
  }
}

async function cmdLimit() {
  say('');
  say(bold('Connection-limit test'));
  say('  The bridge opens connections to the switcher one by one until it stops answering,');
  say('  closes them all and times how long until the switcher lets it in again.');
  say(yellow('  The switcher may freeze and need a restart. For a test switcher only.'));
  say('  Before the test, close ATEM Software Control and other programs connected to the switcher.');
  if (link.switcher.onAir) throw new U.BridgeError('ON_AIR', 'The limit test on an on-air switcher is not allowed.');
  if (!U.isYes(await ask('Start? (yes/no): '))) return;
  // 0.12.1 (A5): during the test the bridge does not touch the switcher itself — requests from the browser get
  // "busy" instead of opening one more connection in the middle of the count
  if (link.isBusy()) say(dim('Waiting for the operation with the switcher to finish…'));
  await link.exclusive('connection-limit test', () => limitTestBody());
}

async function limitTestBody() {
  if (link.lastClosedAt && Date.now() - link.lastClosedAt < 10 * 60 * 1000) {
    say(dim('  The bridge was connected recently. If the switcher still holds its place, it counts as taken —'));
    say(dim('  for a clean result, go back to the menu and repeat the test in a few minutes.'));
  }
  const log = (t) => say(`${dim(U.clock())}  ${t}`);
  const timeout = config.connectTimeoutSeconds * 1000;
  const cap = await capacityTest({
    AtemClass, address: link.switcher.address, max: config.limitTestMax, connectTimeoutMs: timeout, log,
  });
  if (cap.opened === 0) {
    say(red('The switcher accepted no connection at all. Check the link (item 1) or restart the switcher.'));
    return;
  }
  say('Waiting for the switcher to free its places (a check every 15 s, at most 10 min; Ctrl+C to stop)…');
  const rel = await releaseTest({ AtemClass, address: link.switcher.address, closedAt: cap.closedAt, connectTimeoutMs: timeout, log });
  say('');
  say(bold('Limit test result:'));
  say(`  Free places: ${cap.opened}${cap.reachedMax ? ' or more (stopped at limitTestMax)' : ''}`);
  if (rel.released) say(`  After all connections were closed, the switcher let a new one in after ~${rel.seconds} s.`);
  else say(red(`  In ${fmtDur(rel.seconds)} the switcher never let a new connection in — it looks frozen. Restart it.`));
  say(dim('  If you report test results, please include this summary.'));
}

// ---------- menu ----------

const MENU = [
  ['1', 'Connect and check the link', cmdConnect],
  ['2', 'Disconnect', cmdDisconnect],
  ['3', 'List macros', cmdList],
  ['4', 'Back up all macros', cmdBackup],
  ['5', 'Write test: copy a macro into an empty slot', cmdTestWrite],
  ['6', 'Restore from a backup', cmdRestore],
  ['7', 'Clear a slot', cmdClear],
  ['8', 'Watch: hold the connection and show changes', cmdWatch],
  ['9', 'Connection-limit test', cmdLimit],
  ['0', 'Quit', null],
];

let stopping = false;
let drainingOnExit = false;
const EXIT_WAIT_MS = 60000;
async function shutdown(code = 0) {
  if (stopping) {
    // 0.12.1: a second Ctrl+C while waiting for an operation — quit at once
    if (drainingOnExit) {
      say(red('Quitting without waiting — the connection closes without a goodbye.'));
      process.exit(code);
    }
    return;
  }
  stopping = true;
  // 0.12.1 (A4): first let the operation with the switcher finish (a restore from the browser,
  // a backup) — quitting used to break the connection in the middle of writing a slot
  try {
    if (link && link.isBusy()) {
      say(yellow(`Waiting for the operation with the switcher to finish (at most ${EXIT_WAIT_MS / 1000} s; Ctrl+C again — quit at once)…`));
      drainingOnExit = true;
      const done = await link.drain(EXIT_WAIT_MS);
      drainingOnExit = false;
      if (!done) say(red('The operation did not finish in time — closing the connection.'));
    }
  } catch {
    // quit in any case
  }
  try {
    if (server) await server.stop();
  } catch {
    // quit in any case
  }
  try {
    if (link) await link.close('program exit');
  } catch {
    // quit in any case
  }
  rlClosed = true;
  asking = false;
  rl.close();
  process.exit(code);
}

async function chooseSwitcher() {
  const list = config.switchers;
  if (list.length === 1) return list[0];
  say(bold('Switchers in the settings:'));
  list.forEach((sw, i) => say(`  ${i + 1}  ${sw.name} (${sw.address}) ${switcherTag(sw)}${sw.onAir ? dim(' — not available in trial versions') : ''}`));
  for (;;) {
    const n = Number(await ask('Which switcher: '));
    if (Number.isInteger(n) && n >= 1 && n <= list.length) return list[n - 1];
  }
}

async function main() {
  fs.mkdirSync(path.join(dataDir, 'logs'), { recursive: true });
  logFile = path.join(dataDir, 'logs', `bridge_${U.stamp().slice(0, 10)}.log`);
  say('');
  say(bold(`Bridge for ATEM ${VERSION} — trial version`) + dim(`  (Node ${process.version}, ${process.platform}/${process.arch})`));
  const loaded = loadConfig(dataDir);
  config = loaded.config;
  base = config.slotNumberBase;
  say(dim(`Bridge data: ${dataDir}`));
  if (loaded.created && !DEMO) {
    say(yellow(`Settings file created: ${loaded.file}`));
    say(yellow(`Switcher address: ${config.switchers[0].address} (the Blackmagic factory default). If yours differs, edit the file and restart the bridge.`));
  }
  let sw;
  if (DEMO) {
    const { makeWorld, createFakeAtemClass } = require('./tests/fakeAtem');
    const world = makeWorld({ capacity: 6, holdMs: 20000, connectDelayMs: 400 });
    world.macros.set(0, { name: 'LAYOUT 3+2', description: 'Demo: 3+2 layout', data: Buffer.from([1, 2, 3, 4, 5, 6]) });
    world.macros.set(5, { name: 'TWO BOXES', description: '', data: Buffer.from([9, 8, 7]) });
    world.macros.set(47, { name: 'Cascadé', description: 'Demo: non-ASCII text — é ü ß', data: Buffer.from([0xaa, 0xbb]) });
    AtemClass = createFakeAtemClass(world);
    sw = { id: 'demo', name: 'Demo switcher (no hardware)', address: 'demo', onAir: false };
    say(yellow('DEMO MODE: no real switcher is used. Feel free to try every menu item.'));
  } else {
    sw = await chooseSwitcher();
  }
  link = new SwitcherLink(sw, {
    AtemClass,
    connectTimeoutMs: config.connectTimeoutSeconds * 1000,
    idleMs: config.idleMinutes * 60 * 1000,
  });
  const icons = { ok: green('●'), info: dim('·'), error: red('✗') };
  link.on('log', (e) => say(`${dim(U.clock(e.time))}  ${icons[e.kind] || ' '} ${e.text}`));
  link.on('macroChanged', (index) => {
    if (!watching || !link.atem) return;
    const s = M.slotsFromState(link.atem, link.info.macroCount)[index];
    say(`${dim(U.clock())}  ${yellow('✎')} ${L(index)} changed: ${s.isUsed ? `"${s.name}"${s.description ? ` — ${s.description}` : ''}` : 'now empty'}`);
  });
  link.on('playerChanged', () => {
    if (!watching || !link.atem) return;
    const p = link.atem.state.macro.macroPlayer;
    say(`${dim(U.clock())}  ${yellow('▶')} ${p.isRunning ? `macro ${L(p.macroIndex)} is running` : 'no macro is running'}`);
  });

  if (config.web.enabled) {
    server = new BridgeServer({
      link, ops: M, backups: { listBackups, loadBackup }, config, dataDir, appDir,
      repoDir: path.resolve(appDir, '..'), version: VERSION, base, Commands: atemLib.Commands,
      log: (t) => say(`${dim(U.clock())}  ${dim('⌁')} ${t}`),
      // 0.12.0: the "Stop bridge" button in Workbench
      onShutdown: () => {
        say('');
        say('Stop requested from the browser — closing the connection cleanly…');
        shutdown(0);
      },
    });
    webUrl = await server.start();
    say(green(`Web panel: ${webUrl}`) + dim(' — open this address in a browser'));
    if (OPEN) openBrowser(`${webUrl}/workbench`);
  } else {
    say(dim('The web panel is turned off in the settings (web.enabled).'));
  }

  for (;;) {
    say('');
    say(dim('─'.repeat(60)));
    say(`${bold(`Bridge for ATEM ${VERSION}`)} · ${sw.name} (${sw.address}) ${switcherTag(sw)}`);
    say(statusLine());
    if (webUrl) say(dim(`Web panel: ${webUrl}`));
    say('');
    for (const [key, label] of MENU) say(`  ${key}  ${label}`);
    const choice = await ask('Choice: ');
    const item = MENU.find(([key]) => key === choice);
    if (!item) continue;
    if (!item[2]) break;
    try {
      await item[2]();
    } catch (e) {
      progressDone();
      if (e instanceof U.BridgeError) {
        if (!e.logged) say(red(`✗ ${e.message}`));
      }
      else say(red(`✗ Unexpected error: ${e && e.stack ? e.stack : e}\n  This looks like a bridge bug — please report it with this text.`));
    }
  }
  await shutdown(0);
}

rl.on('SIGINT', () => {
  say('');
  say('Ctrl+C — closing the connection cleanly…');
  shutdown(0);
});
// 0.11.0: Ctrl+D (end of input) always quits cleanly. With the connection closed, the bridge used
// to hang without a menu and keep the web panel port busy.
rl.on('close', () => {
  rlClosed = true;
  asking = false;
  if (stopping) return;
  say('');
  say('Input closed — quitting cleanly.');
  shutdown(0);
});

/** Opens an address in the default browser (Windows, Linux, or a Mac with web.openIn = "default"). */
function openDefault(url, prefix = 'Opening Workbench in the browser') {
  const { spawn } = require('child_process');
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
      : ['xdg-open', [url]];
  try {
    const p = spawn(cmd, args, { stdio: 'ignore', detached: true });
    p.on('error', () => say(dim(`Open in a browser: ${url}`)));
    p.unref();
    say(dim(`${prefix}: ${url}`));
  } catch {
    say(dim(`Open in a browser: ${url}`));
  }
}

// 0.12.0: on a Mac, Workbench opens as a separate Safari window, not as a tab in someone else's window.
// If a Workbench window is already open (for example, the bridge was restarted), the bridge brings it
// to the front instead of opening more. macOS lets the Terminal control Safari only with the person's consent:
// the first start asks "Terminal wants to control Safari". If refused, a tab opens instead.
// 0.12.1: the window is recognised by the address 127.0.0.1 too, and by a specific version /workbench/<file>
const SAFARI_SCRIPT = `
on isOurs(tu, u)
  return (tu is u or tu starts with (u & "?") or tu starts with (u & "#") or tu starts with (u & "/"))
end isOurs
on run argv
  set u to item 1 of argv
  set u2 to item 2 of argv
  tell application "Safari"
    repeat with w in windows
      repeat with t in tabs of w
        try
          set tu to URL of t
          if tu is not missing value then
            if my isOurs(tu, u) or my isOurs(tu, u2) then
              try
                set miniaturized of w to false
              end try
              set current tab of w to t
              set index of w to 1
              activate
              return "shown"
            end if
          end if
        end try
      end repeat
    end repeat
    make new document with properties {URL:u}
    activate
    return "new"
  end tell
end run`;

function openBrowser(url) {
  if (process.platform !== 'darwin' || (config && config.web && config.web.openIn === 'default')) return openDefault(url);
  const { execFile, spawn } = require('child_process');
  execFile('osascript', ['-e', 'application "Safari" is running'], { timeout: 5000 }, (err, out) => {
    if (err) return openDefault(url);
    if (String(out).trim() !== 'true') {
      // Safari is not running: it starts straight away with the right address in its own window.
      try {
        const p = spawn('open', ['-a', 'Safari', url], { stdio: 'ignore', detached: true });
        p.on('error', () => openDefault(url));
        p.unref();
        say(dim(`Opening Workbench in Safari: ${url}`));
      } catch {
        openDefault(url);
      }
      return;
    }
    const alt = url.replace('://localhost:', '://127.0.0.1:');
    execFile('osascript', ['-e', SAFARI_SCRIPT, url, alt], { timeout: 120000 }, (e2, out2) => {
      if (e2) {
        const denied = /-1743|not allowed|Not authorized/i.test(String(e2.message) + String(e2.stderr || ''));
        if (denied) {
          say(yellow('Could not open a separate Safari window: the Terminal is not allowed to control Safari. Opening a tab.'));
          say(dim('  To allow it: System Settings → Privacy & Security → Automation → Terminal → Safari.'));
        }
        return openDefault(url);
      }
      say(dim(String(out2).trim() === 'shown'
        ? `Workbench is already open in Safari — bringing its window to the front: ${url}`
        : `Opening Workbench in a new Safari window: ${url}`));
    });
  });
}

main().catch((e) => {
  say(red(`✗ ${e && e.message ? e.message : e}`));
  shutdown(1);
});
