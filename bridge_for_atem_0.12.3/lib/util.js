'use strict';
// Small helpers shared by all parts of the bridge.

const crypto = require('crypto');

/** An error whose text can be shown to the user as is.
 *  0.12.1: key — the exact reason (code can be shared: BAD_INPUT, BUSY), params — numbers and names
 *  for it. Workbench shows its own text by key; the bridge's text is the fallback. */
class BridgeError extends Error {
  constructor(code, message, key = null, params = null) {
    super(message);
    this.code = code;
    if (key) this.key = key;
    if (params) this.params = params;
  }
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** 14:03:12 */
function clock(d = new Date()) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** 2026-10-20_14-03-12 — for folder names */
function stamp(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}_` +
    `${pad2(d.getHours())}-${pad2(d.getMinutes())}-${pad2(d.getSeconds())}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A promise with a time limit. When the time runs out — BridgeError('TIMEOUT'). */
function withTimeout(promise, ms, what) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new BridgeError('TIMEOUT', `${what}: no answer within ${Math.round(ms / 1000)} s`, 'timeout', { s: Math.round(ms / 1000) })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** A "yes" answer: yes or y. */
function isYes(answer) {
  return /^(yes|y)$/i.test(String(answer || '').trim());
}

/**
 * Slot number for people ↔ index in the switcher.
 * base = 1: slot "#1" is index 0. base = 0: the number equals the index.
 */
function slotLabel(index, base) {
  return base === 0 ? `#${index}` : `#${index + base} (index ${index})`;
}

function numberToIndex(num, base) {
  return num - base;
}

/**
 * Reads a list of numbers: "5", "5,7,10-12", "all".
 * Returns indexes (base already applied), sorted, without repeats.
 * allIndexes — what "all" means.
 */
function parseSlotList(text, { base, macroCount, allIndexes }) {
  const t = String(text || '').trim().toLowerCase();
  if (!t) throw new BridgeError('BAD_INPUT', 'Empty slot list');
  if (t === 'all') return [...allIndexes].sort((a, b) => a - b);
  const result = new Set();
  for (const part of t.split(/[,\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) throw new BridgeError('BAD_INPUT', `Cannot read "${part}". Example: 5,7,10-12 or "all"`);
    const from = Number(m[1]);
    const to = m[2] === undefined ? from : Number(m[2]);
    if (to < from) throw new BridgeError('BAD_INPUT', `The range "${part}" is backwards`);
    for (let n = from; n <= to; n++) {
      const idx = numberToIndex(n, base);
      if (idx < 0 || idx >= macroCount) {
        throw new BridgeError('BAD_INPUT', `There is no slot number ${n}: numbers go from ${base} to ${macroCount - 1 + base}`);
      }
      result.add(idx);
    }
  }
  return [...result].sort((a, b) => a - b);
}

/** 1 macro, 2 macros */
function plural(n, one, many) {
  return n === 1 ? `${n} ${one}` : `${n} ${many}`;
}

/** The first position where the buffers differ, or -1 if they are identical. */
function firstDiff(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return a.length === b.length ? -1 : n;
}

module.exports = {
  BridgeError,
  sha256,
  clock,
  stamp,
  sleep,
  withTimeout,
  isYes,
  slotLabel,
  numberToIndex,
  parseSlotList,
  firstDiff,
  plural,
};
