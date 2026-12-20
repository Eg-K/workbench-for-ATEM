'use strict';
// Macro operations.
//
// Every operation that changes something on the switcher is split in two:
//   plan…    — only reads: what is in the slots now, what will be written (for the confirmation screen);
//   execute… — after confirmation checks again that the slot has not changed since plan
//              (conflict → cancel), backs up what will be overwritten, writes and reads back.

const { BridgeError, withTimeout, firstDiff, sleep } = require('./util');
const { saveBackup } = require('./backupStore');

const DOWNLOAD_TIMEOUT_MS = 20000;
const UPLOAD_TIMEOUT_MS = 30000;
const STATE_WAIT_MS = 5000;
// 0.12.1: name and description, and deleting, have a time limit too. Without it a switcher that did not answer
// a command stopped the whole bridge queue.
const COMMAND_TIMEOUT_MS = 10000;

// ---------- reading the state ----------

function slotsFromState(atem, macroCount) {
  const props = (atem.state && atem.state.macro && atem.state.macro.macroProperties) || [];
  const count = macroCount || props.length;
  const result = [];
  for (let i = 0; i < count; i++) {
    const p = props[i];
    result.push({
      index: i,
      isUsed: !!(p && p.isUsed),
      name: (p && p.name) || '',
      description: (p && p.description) || '',
      hasUnsupportedOps: !!(p && p.hasUnsupportedOps),
    });
  }
  return result;
}

/** 0.12.1: why a slot is busy, as a word — running | recording | null. Workbench writes its own text from it. */
function slotBusyKey(atem, index) {
  const m = (atem.state && atem.state.macro) || {};
  if (m.macroPlayer && m.macroPlayer.isRunning && m.macroPlayer.macroIndex === index) return 'running';
  if (m.macroRecorder && m.macroRecorder.isRecording && m.macroRecorder.macroIndex === index) return 'recording';
  return null;
}

/** Is the slot busy running or recording a macro? Returns the reason as text, or null. */
function slotBusyReason(atem, index) {
  const k = slotBusyKey(atem, index);
  if (k === 'running') return 'this macro is running right now';
  if (k === 'recording') return 'a macro is being recorded into this slot right now';
  return null;
}

async function download(atem, index) {
  const data = await withTimeout(Promise.resolve().then(() => atem.downloadMacro(index)), DOWNLOAD_TIMEOUT_MS, `Downloading slot index ${index}`);
  return Buffer.from(data);
}

async function waitForSlot(atem, index, predicate, ms = STATE_WAIT_MS) {
  const until = Date.now() + ms;
  for (;;) {
    const p = atem.state && atem.state.macro && atem.state.macro.macroProperties && atem.state.macro.macroProperties[index];
    if (predicate(p)) return true;
    if (Date.now() > until) return false;
    await sleep(100);
  }
}

// ---------- name and description ----------

/**
 * The "macro name and description" command with the right length for non-ASCII letters.
 * In atem-connection 3.10.3 the string length is counted in characters, but UTF-8 bytes are written,
 * so names with non-Latin letters (Cyrillic, accents) get cut and garbled. Here the length is counted in bytes.
 */
function makePropertiesCommand(Commands, index, props) {
  class MacroPropertiesCommandUtf8 extends Commands.MacroPropertiesCommand {
    serialize() {
      const name = this.properties.name || '';
      const description = this.properties.description || '';
      const nameLen = Buffer.byteLength(name, 'utf8');
      const descLen = Buffer.byteLength(description, 'utf8');
      const size = Math.ceil((8 + nameLen + descLen) / 4) * 4;
      const buffer = Buffer.alloc(size);
      buffer.writeUInt8(this.flag, 0);
      buffer.writeUInt16BE(this.macroIndex, 2);
      buffer.writeUInt16BE(nameLen, 4);
      buffer.writeUInt16BE(descLen, 6);
      buffer.write(name, 8, 'utf8');
      buffer.write(description, 8 + nameLen, 'utf8');
      return buffer;
    }
  }
  const cmd = new MacroPropertiesCommandUtf8(index);
  cmd.updateProps(props);
  return cmd;
}

async function setProperties(atem, index, props, Commands) {
  const send = Commands && typeof atem.sendCommand === 'function'
    ? () => atem.sendCommand(makePropertiesCommand(Commands, index, props))
    : () => atem.macroUpdateProperties(props, index);
  return withTimeout(Promise.resolve().then(send), COMMAND_TIMEOUT_MS, 'Macro name and description');
}

// ---------- writing with a check ----------

/** Writes bytes into a slot, sets the name and description, reads back and compares. */
async function writeVerified(atem, { index, name, description, data }, { Commands } = {}) {
  await withTimeout(Promise.resolve().then(() => atem.uploadMacro(index, name, data)), UPLOAD_TIMEOUT_MS, 'Writing the macro');
  await setProperties(atem, index, { name, description: description || '' }, Commands);
  const propsOk = await waitForSlot(atem, index, (p) => !!p && p.isUsed && p.name === name && (p.description || '') === (description || ''));
  const readBack = await download(atem, index);
  const diffAt = firstDiff(data, readBack);
  const p = atem.state.macro.macroProperties[index] || {};
  return {
    bytesOk: diffAt === -1,
    diffAt,
    writtenSize: data.length,
    readBackSize: readBack.length,
    propsOk,
    stateName: p.name || '',
    stateDescription: p.description || '',
  };
}

// ---------- list and reading all ----------

async function listMacros(link) {
  return link.run(async (atem) => ({
    info: link.info,
    slots: slotsFromState(atem, link.info.macroCount),
    player: (atem.state.macro && atem.state.macro.macroPlayer) || {},
  }));
}

/** Downloads all used slots. onProgress(done, total, slot) */
async function readAll(link, onProgress = () => {}) {
  return link.run(async (atem) => {
    const used = slotsFromState(atem, link.info.macroCount).filter((s) => s.isUsed);
    const result = [];
    let done = 0;
    for (const s of used) {
      const data = await download(atem, s.index);
      result.push({ ...s, data });
      done += 1;
      onProgress(done, used.length, s);
    }
    return { info: link.info, slots: result };
  });
}

async function backupAll(link, { dataDir, bridgeVersion, base, onProgress }) {
  const { info, slots } = await readAll(link, onProgress);
  const saved = saveBackup(dataDir, { switcher: link.switcher, info, slots, kind: 'full', bridgeVersion, base });
  return { ...saved, count: slots.length, totalBytes: slots.reduce((n, s) => n + s.data.length, 0) };
}

// ---------- write test: copy a macro into an empty slot ----------

async function planTestWrite(link, { sourceIndex, targetIndex }) {
  if (sourceIndex === targetIndex) throw new BridgeError('BAD_INPUT', 'The source and the target slot are the same', 'same-slot');
  return link.run(async (atem) => {
    const slots = slotsFromState(atem, link.info.macroCount);
    const src = slots[sourceIndex];
    const tgt = slots[targetIndex];
    if (!src || !tgt) throw new BridgeError('BAD_INPUT', 'No such slot', 'no-such-slot');
    if (!src.isUsed) throw new BridgeError('BAD_INPUT', 'The source slot is empty — nothing to copy', 'source-empty');
    if (tgt.isUsed) throw new BridgeError('BAD_INPUT', `The target slot is in use ("${tgt.name}"). Choose an empty slot for the write test.`, 'target-used', { name: tgt.name });
    const data = await download(atem, sourceIndex);
    return {
      sourceIndex,
      targetIndex,
      expectEmpty: true,
      name: src.name,
      description: src.description,
      data,
      busyReason: slotBusyReason(atem, targetIndex),
    };
  });
}

async function executeTestWrite(link, plan, { Commands } = {}) {
  return link.run(async (atem) => {
    const slot = slotsFromState(atem, link.info.macroCount)[plan.targetIndex];
    if (slot.isUsed) {
      throw new BridgeError('CONFLICT', 'The target slot was taken since the check (for example, in ATEM Software Control). Writing cancelled.', 'slot-changed');
    }
    const busy = slotBusyReason(atem, plan.targetIndex);
    if (busy) throw new BridgeError('BUSY', `Writing cancelled: ${busy}.`, 'slot-busy', { why: slotBusyKey(atem, plan.targetIndex) });
    return writeVerified(atem, { index: plan.targetIndex, name: plan.name, description: plan.description, data: plan.data }, { Commands });
  });
}

// ---------- restoring from a backup ----------

function sameContent(slot, data, entry) {
  return slot.isUsed && Buffer.compare(data, entry.data) === 0 &&
    slot.name === entry.name && (slot.description || '') === (entry.description || '');
}

/**
 * What happens to each slot: write-empty (the slot is empty), overwrite (it will be overwritten),
 * same (the switcher already holds exactly this — skip).
 */
async function planRestore(link, { backup, indexes }) {
  return link.run(async (atem) => {
    const slots = slotsFromState(atem, link.info.macroCount);
    const items = [];
    for (const index of indexes) {
      const entry = backup.slots.find((s) => s.index === index);
      if (!entry) throw new BridgeError('BAD_INPUT', `The backup has no slot with index ${index}`, 'not-in-backup', { index });
      if (index >= slots.length) throw new BridgeError('BAD_INPUT', `This switcher has no slot with index ${index}`, 'no-such-slot', { index });
      const cur = slots[index];
      if (!cur.isUsed) {
        items.push({ index, action: 'write-empty', entry, busyReason: slotBusyReason(atem, index), busyKey: slotBusyKey(atem, index) });
        continue;
      }
      const data = await download(atem, index);
      if (sameContent(cur, data, entry)) {
        items.push({ index, action: 'same', entry });
      } else {
        items.push({ index, action: 'overwrite', entry, current: { name: cur.name, description: cur.description, data }, busyReason: slotBusyReason(atem, index), busyKey: slotBusyKey(atem, index) });
      }
    }
    const fromModel = backup.manifest.device && backup.manifest.device.productIdentifier;
    return {
      items,
      otherModel: !!fromModel && fromModel !== link.info.productIdentifier ? fromModel : null,
    };
  });
}

async function executeRestore(link, plan, { dataDir, bridgeVersion, base, Commands, onProgress = () => {} }) {
  return link.run(async (atem) => {
    const toWrite = plan.items.filter((i) => i.action !== 'same');
    const toBackup = toWrite.filter((i) => i.action === 'overwrite').map((i) => ({ index: i.index, ...i.current }));
    const before = toBackup.length
      ? saveBackup(dataDir, { switcher: link.switcher, info: link.info, slots: toBackup, kind: 'before-restore', bridgeVersion, base })
      : null;

    const results = [];
    let done = 0;
    let aborted = null;
    // 0.11.0: a failure in the middle of a restore (a dropped link, a refusal by the switcher) no longer loses the report —
    // slots already written stay in the list, this one is marked as an error, and the rest are left alone.
    for (const item of toWrite) {
      if (aborted) { results.push({ index: item.index, status: 'not-done' }); continue; }
      try {
      const cur = slotsFromState(atem, link.info.macroCount)[item.index];
      let conflict = false;
      if (item.action === 'write-empty') conflict = cur.isUsed;
      else {
        // 0.12.1: and the description — it could have been changed in ATEM Software Control too
        conflict = !cur.isUsed || cur.name !== item.current.name || (cur.description || '') !== (item.current.description || '');
        if (!conflict) {
          const now = await download(atem, item.index);
          conflict = Buffer.compare(now, item.current.data) !== 0;
        }
      }
      const busy = slotBusyReason(atem, item.index);
      if (conflict) results.push({ index: item.index, status: 'conflict' });
      else if (busy) results.push({ index: item.index, status: 'busy', reason: busy, reasonKey: slotBusyKey(atem, item.index) });
      else {
        const r = await writeVerified(atem, { index: item.index, name: item.entry.name, description: item.entry.description, data: item.entry.data }, { Commands });
        results.push({ index: item.index, status: r.bytesOk ? 'ok' : 'mismatch', ...r });
      }
      } catch (e) {
        aborted = { index: item.index, message: e && e.message ? e.message : String(e), key: (e && e.key) || null, params: (e && e.params) || null };
        results.push({ index: item.index, status: 'error', reason: aborted.message, reasonKey: aborted.key, params: aborted.params });
      }
      done += 1;
      onProgress(done, toWrite.length, results[results.length - 1]);
    }
    return { results, aborted, skipped: plan.items.filter((i) => i.action === 'same').length, beforeFolder: before && before.folder };
  });
}

// ---------- clearing a slot ----------

async function planClear(link, index) {
  return link.run(async (atem) => {
    const slot = slotsFromState(atem, link.info.macroCount)[index];
    if (!slot) throw new BridgeError('BAD_INPUT', 'No such slot', 'no-such-slot', { index });
    if (!slot.isUsed) throw new BridgeError('BAD_INPUT', 'The slot is already empty', 'already-empty');
    const data = await download(atem, index);
    return { index, name: slot.name, description: slot.description, data, busyReason: slotBusyReason(atem, index), busyKey: slotBusyKey(atem, index) };
  });
}

async function executeClear(link, plan, { dataDir, bridgeVersion, base }) {
  return link.run(async (atem) => {
    const slot = slotsFromState(atem, link.info.macroCount)[plan.index];
    let conflict = !slot.isUsed || slot.name !== plan.name || (slot.description || '') !== (plan.description || '');
    if (!conflict) conflict = Buffer.compare(await download(atem, plan.index), plan.data) !== 0;
    if (conflict) throw new BridgeError('CONFLICT', 'The slot changed since the check. Clearing cancelled.', 'slot-changed');
    const busy = slotBusyReason(atem, plan.index);
    if (busy) throw new BridgeError('BUSY', `Clearing cancelled: ${busy}.`, 'slot-busy', { why: slotBusyKey(atem, plan.index) });
    const before = saveBackup(dataDir, {
      switcher: link.switcher, info: link.info, kind: 'before-clear', bridgeVersion, base,
      slots: [{ index: plan.index, name: plan.name, description: plan.description, data: plan.data }],
    });
    await withTimeout(Promise.resolve().then(() => atem.macroDelete(plan.index)), COMMAND_TIMEOUT_MS, 'Clearing the slot');
    const cleared = await waitForSlot(atem, plan.index, (p) => !p || !p.isUsed);
    return { cleared, beforeFolder: before.folder };
  });
}

module.exports = {
  slotsFromState,
  slotBusyReason,
  slotBusyKey,
  makePropertiesCommand,
  writeVerified,
  listMacros,
  readAll,
  backupAll,
  planTestWrite,
  executeTestWrite,
  planRestore,
  executeRestore,
  planClear,
  executeClear,
};
