/* 0.12.1: the ATEM Software Control look and the English bridge messages.
   jsdom draws nothing, so the look is checked in the source (tokens, no font files,
   red only on what destroys) and in the classes the page sets; the messages are
   checked through a fake bridge client that answers with the bridge's real keys. */
const fs = require('fs');
const path = require('path');
const { boot, ok, section, done, crash, sleep } = require('./helpers');

const ROOT = path.resolve(__dirname, '..');
const WB = process.env.WB_FILE ? path.resolve(process.env.WB_FILE)
  : path.join(ROOT, fs.readdirSync(ROOT).filter(f => /^workbench_for_atem_\d+\.\d+\.\d+\.html$/.test(f))
      .sort((a, b) => { const v = f => f.match(/(\d+)\.(\d+)\.(\d+)/).slice(1).map(Number), x = v(a), y = v(b);
        return x[0]-y[0] || x[1]-y[1] || x[2]-y[2]; }).pop());
const HTML = fs.readFileSync(WB, 'utf8');
const CSS = HTML.slice(HTML.indexOf('<style>'), HTML.indexOf('</style>'));
const bridgeDir = fs.readdirSync(ROOT).filter(f => /^bridge_for_atem_\d+\.\d+\.\d+$/.test(f)).sort().pop();
const BR = bridgeDir ? path.join(ROOT, bridgeDir) : null;
const rule = sel => { const i = CSS.indexOf('\n  ' + sel + '{'); return i < 0 ? '' : CSS.slice(i, CSS.indexOf('}', i) + 1); };

function fakeBridge(over = {}){
  const calls = [];
  const slots = Array.from({ length: 20 }, (_, i) => ({ index: i, isUsed: [0, 5].includes(i), name: { 0: 'LAYOUT_A', 5: 'LAYOUT_B' }[i] || '', description: '' }));
  let listener = null;
  const status = Object.assign({ bridgeVersion: '0.12.1', switcher: { name: 'Test 2 M/E', address: 'fake-switcher', onAir: false },
    status: 'closed', info: null, pauseLeftS: 0, idleLeftS: 0, held: false, busy: false, lastLoss: null, slotNumberBase: 0,
    can: ['restore', 'clear', 'shutdown'] }, over.status || {});
  const fail = (message, key, params, code) => { const e = new Error(message); e.key = key || null; e.params = params || null; e.code = code; return Promise.reject(e); };
  const api = {
    calls, fail, emit: (t, d) => listener && listener(t, d),
    status: () => Promise.resolve(status),
    connect: () => over.connect ? over.connect() : Promise.resolve(Object.assign({}, status, { status: 'connected', info: { productIdentifier: 'ATEM', protocol: '2.32' } })),
    disconnect: () => Promise.resolve(status),
    macros: () => Promise.resolve({ slots, player: { isRunning: false }, slotNumberBase: 0 }),
    backup: () => Promise.resolve({ folder: 'f', count: 2, totalBytes: 100 }),
    backups: () => Promise.resolve({ backups: [{ name: 'b1', kind: 'full', createdAt: '2026-12-06T11:00:00Z', switcherName: 'Test 2 M/E', count: 2 }] }),
    backupInfo: n => over.backupInfo ? over.backupInfo(n) : Promise.resolve({ name: n, kind: 'full', createdAt: '2026-12-06T11:00:00Z', switcherName: 'Test 2 M/E',
      slots: [{ index: 5, name: 'LAYOUT_B', size: 300 }, { index: 9, name: 'OLD', size: 12 }] }),
    restorePlan: (n, idx) => over.restorePlan ? over.restorePlan(n, idx) : Promise.resolve({ token: 'T1', toWrite: 2, otherModel: null, items: [
      { index: 5, number: 5, action: 'overwrite', to: { name: 'LAYOUT_B' }, from: { name: 'X' } },
      { index: 9, number: 9, action: 'write-empty', to: { name: 'OLD' }, from: null }] }),
    restoreExecute: () => over.restoreExecute ? over.restoreExecute() : Promise.resolve({ results: [] }),
    clearPlan: i => over.clearPlan ? over.clearPlan(i) : Promise.resolve({ token: 'C1', index: i, number: i, name: 'LAYOUT_B', description: '', size: 300 }),
    clearExecute: () => over.clearExecute ? over.clearExecute() : Promise.resolve({ cleared: true, beforeFolder: 'bc' }),
    workbenches: () => Promise.resolve({ workbenches: [] }),
    shutdown: () => over.shutdown ? over.shutdown() : Promise.resolve({ ok: true }),
    on: fn => { listener = fn; return () => {}; },
  };
  return api;
}
const type = (w, id, v) => { const el = w.$(id); el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
const cyr = s => /[\u0400-\u04FF]/.test(s);   // any Cyrillic letter

(async () => {
  section('fonts: system only, nothing downloaded');
  ok(!/@font-face/i.test(HTML), 'no @font-face');
  ok(!/\.(woff2?|ttf|otf|eot)\b/i.test(HTML), 'no font files referenced');
  ok(!/Open Sans/i.test(HTML), 'no Open Sans');
  ok(!/url\(/i.test(CSS), 'the style block loads nothing (no url())');
  ok(/-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif/.test(CSS), 'the ASC system font stack');
  ok(/body\{[^}]*font-variant-numeric:tabular-nums/.test(CSS), 'tabular figures for the whole page');
  ok((CSS.match(/var\(--mono\)/g) || []).length === 1 && /#ops pre\{[^}]*var\(--mono\)/.test(CSS), 'monospace only in the raw operation list');
  ok(!/Menlo,monospace/.test(HTML.slice(HTML.indexOf('</style>'))), 'no Menlo on the canvas or in the Program window');

  section('tokens measured from ATEM Software Control');
  for (const [name, v] of [['--chassis', '#282828'], ['--panel', '#2d2d2d'], ['--line', '#474747'], ['--well', '#070707'],
    ['--ink', '#dbdbdb'], ['--ctl', '#d0d0d0'], ['--focus', '#9f5412'], ['--canvas', '#181818']])
    ok(new RegExp(name + ':' + v + '\\b').test(CSS), name + ' = ' + v);
  ok(/--btn:linear-gradient\(#3e3e3e,#2a2a2a\)/.test(CSS) && /border:1px solid #151515/.test(rule('button')), 'button: #3e3e3e → #2a2a2a, frame #151515');
  ok(/height:25px/.test(rule('button')) && /height:25px/.test(rule('select,input[type=text],input[type=number]')), 'buttons and fields 25 px');
  ok(/linear-gradient\(#262626,#181818\)/.test(rule('header')) && /#303030/.test(rule('header')) && /solid #000/.test(rule('header')), 'header gradient and lines');
  ok(/font-size:24px;font-weight:700/.test(rule('dialog h3')) && /#fff/.test(rule('dialog h3')), 'dialog title Bold 24 px white');
  ok(/#191919/.test(rule('dialog')) && /#424242/.test(rule('dialog')) && /#313131/.test(rule('dialog')) && /width:390px/.test(rule('dialog')), 'dialog edges and width');
  ok(/font-weight:300/.test(rule('.lbl')) && !/uppercase/.test(rule('.lbl')) && !/uppercase/.test(rule('th')), 'section titles Light, no capitals');
  ok(!/#1c1c1c|#222222/i.test(HTML), 'no values from the gamma-shifted screen');

  section('red only on what destroys');
  ok(!/--red/.test(rule('button.primary')) && !/--red/.test(rule('button.on')) && !/--red/.test(rule('.seg button.on')), 'primary and toggles are not red');
  ok(!/--red/.test(rule('.m.sel')) && !/--red/.test(rule('#cbPop .cbo.sel')), 'selection is not red');
  ok(/--red/.test(rule('button.danger')), 'danger buttons have a red frame');
  let w = await boot();
  for (const id of ['dlDiscard', 'ddDiscard', 'dcOk', 'dsStop', 'brClearBtn'])
    ok(w.$(id).classList.contains('danger') && !w.$(id).classList.contains('primary'), id + ' is a danger button');
  for (const id of ['bSave', 'bStore', 'dlSave', 'ddExport', 'nOk'])
    ok(!w.$(id).classList.contains('danger'), id + ' is not');
  ok(w.$('bClear').getAttribute('aria-label') === 'Remove from file' && /^Remove from file\|/.test(w.$('bClear').dataset.tip), '✕ says "Remove from file"');
  ok(w.$('brClearBtn').textContent === 'Clear on switcher…', 'the panel button says "Clear on switcher…"');

  section('canvas and Program window');
  ok(w.ev('textW("ABC", 28)') === Math.ceil(3 * 28 * 0.62), 'label width falls back to an estimate where nothing can measure');
  await w.openText(require('./helpers').POOL('ATEM 2 M/E Constellation HD'));
  w.ev('openSlot(5)'); await sleep(30);
  const svg = w.ev("document.querySelector('#canvasWrap svg').outerHTML");
  ok(/fill="#181818"/.test(svg) && !/#101216/.test(svg), 'rulers on #181818');
  const pg = w.ev('programSvg(true)');
  ok(!/Menlo/.test(pg) && /system-ui/.test(pg), 'Program window labels in the system font');

  section('bridge errors in English, by key');
  let api; w = await boot({ bridge: () => (api = fakeBridge()) });
  await sleep(50);
  const M = w.wbBridgeMsg;
  ok(typeof M === 'function' && Array.isArray(M.keys) && M.keys.length > 20, 'message table present');
  if (BR){
    /* every key the bridge can send has English text here */
    const src = ['lib/link.js', 'lib/macros.js', 'lib/server.js', 'lib/backupStore.js', 'lib/util.js', 'web/bridge-client.js']
      .map(f => fs.existsSync(path.join(BR, f)) ? fs.readFileSync(path.join(BR, f), 'utf8') : '').join('\n');
    const keys = new Set();
    for (const m of src.matchAll(/BridgeError\('[A-Z_]+',[^;]*?,\s*'([a-z][a-z-]+)'/g)) keys.add(m[1]);
    for (const m of src.matchAll(/err\.key = '([a-z-]+)'/g)) keys.add(m[1]);
    for (const m of src.matchAll(/key = '(loss-[a-z-]+)'/g)) keys.add(m[1]);
    const missing = [...keys].filter(k => !M.keys.includes(k));
    ok(keys.size >= 25 && !missing.length, 'all ' + keys.size + ' bridge keys translated' + (missing.length ? ' — missing: ' + missing.join(', ') : ''));
  }
  const P = { name: 'Studio', s: 15, timeoutS: 10, pauseS: 30, reason: 'connection-limit test', index: 4, why: 'running', file: 'slot_004.bin' };
  const bad = M.keys.filter(k => { const t = M({ key: k, params: P, message: 'BRIDGE TEXT' }); return !t || t === 'BRIDGE TEXT' || (cyr(t.replace(/«[^»]*»/g, '')) && k !== 'locked'); });
  ok(!bad.length, 'every message is English' + (bad.length ? ' — not: ' + bad.join(', ') : ''));
  ok(/connection-limit test/.test(M({ key: 'locked', params: P })), 'the Terminal lock is named in English');
  ok(M({ key: 'some-new-key', message: 'A new reason' }) === 'A new reason', 'an unknown key shows the bridge\'s own words');
  ok(M({ key: 'paused', params: {}, message: 'Switcher' }).length > 0, 'a missing parameter does not throw');
  ok(/password/.test(M({ code: 'LOGIN', message: 'Password needed' })), 'answers without a key: by code');
  ok(/not responding/.test(M({ code: 'BRIDGE_DOWN', key: 'bridge-down', message: 'The bridge does not answer' })), 'bridge down');

  section('…where the person sees them');
  w = await boot({ bridge: () => (api = fakeBridge({ connect: () => api.fail('Bridge text: no answer.', 'no-response', { timeoutS: 10, pauseS: 30 }, 'NO_RESPONSE') })) });
  await sleep(50);
  w.$('brConnect').click(); await sleep(30);
  ok(/did not answer within 10 s/.test(w.$('brErr').textContent) && !cyr(w.$('brErr').textContent), 'connect error in English');

  w = await boot({ bridge: () => (api = fakeBridge({
    restorePlan: () => api.fail('Bridge text: expired.', 'plan-expired', null, 'BAD_INPUT') })) });
  await sleep(50);
  w.document.querySelector('#brBackups button').click(); await sleep(30);
  ok(w.$('drNext').classList.contains('primary') && !w.$('drNext').classList.contains('danger'), 'Review… is a plain button');
  w.document.querySelector('#drPick input').checked = true; w.$('drPick').dispatchEvent(new w.Event('change', { bubbles: true }));
  w.$('drNext').click(); await sleep(30);
  ok(/expired/.test(w.$('drErr').textContent), 'review error in English');

  w = await boot({ bridge: () => (api = fakeBridge({ restoreExecute: () => Promise.resolve({ beforeFolder: 'b4',
    aborted: { index: 9, key: 'timeout', params: { s: 10 }, message: 'bridge text: no answer' },
    results: [{ index: 5, number: 5, status: 'busy', reason: 'bridge text: running', reasonKey: 'running' },
              { index: 9, number: 9, status: 'error', reason: 'bridge text: no answer', reasonKey: 'timeout', params: { s: 10 } }] }) })) });
  await sleep(50);
  w.document.querySelector('#brBackups button').click(); await sleep(30);
  w.document.querySelectorAll('#drPick input').forEach(x => { x.checked = true; }); w.$('drPick').dispatchEvent(new w.Event('change', { bubbles: true }));
  w.$('drNext').click(); await sleep(30);
  ok(w.$('drNext').classList.contains('danger') && w.$('drNext').textContent === 'Write to switcher', 'Write to switcher is a danger button');
  type(w, 'drCount', '2'); w.$('drNext').click(); await sleep(40);
  const res = w.$('drRes').textContent;
  ok(/#5: skipped — the macro is running/.test(res), 'skipped slot: reason in English');
  ok(/#9: error — The switcher did not answer within 10 s/.test(res), 'failed slot: reason in English');
  ok(/Stopped at #9: The switcher did not answer within 10 s\. Slots below/.test(res), 'abort reason in English');
  ok(!cyr(res), 'no Russian in the result list');

  w = await boot({ bridge: () => (api = fakeBridge({ clearPlan: () => api.fail('Bridge text: cannot clear.', 'slot-busy', { why: 'running' }, 'BUSY') })) });
  await sleep(50);
  w.$('brConnect').click(); await sleep(30);
  w.document.querySelector('#brBank button[data-i="5"]').click(); w.$('brClearBtn').click(); await sleep(30);
  ok(/Not done: the macro is running/.test(w.$('dcErr').textContent), 'clear error in English');

  section('drop reason and a busy bridge');
  w = await boot({ bridge: () => (api = fakeBridge({ status: {
    lastLoss: { at: '2026-12-06T11:00:00Z', reason: 'bridge text: silent 12 s', key: 'loss-silent', params: { s: 12 } } } })) });
  await sleep(50);
  ok(/Last drop .* — the switcher sent nothing for 12 s/.test(w.$('brLoss').textContent), 'drop reason in English');
  ok(!w.$('brStop').disabled && w.$('brStopNote').hidden, 'Stop bridge available while idle');
  api.emit('status', Object.assign({}, w.ev('wbBridge.st'), { busy: true }));
  ok(w.$('brStop').disabled && !w.$('brStopNote').hidden, 'Stop bridge waits while the bridge works with the switcher');
  api.emit('status', Object.assign({}, w.ev('wbBridge.st'), { busy: false }));
  ok(!w.$('brStop').disabled, '…and comes back after');
  w = await boot({ bridge: () => (api = fakeBridge({ status: { lastLoss: { at: '2026-12-06T11:00:00Z', reason: 'an older bridge said this' } } })) });
  await sleep(50);
  ok(/an older bridge said this/.test(w.$('brLoss').textContent), 'an older bridge without keys: its own words');

  if (BR){
    section('bridge web panel');
    const P2 = fs.readFileSync(path.join(BR, 'web', 'panel.html'), 'utf8');
    ok(!/prefers-color-scheme/.test(P2) && /color-scheme: dark/.test(P2), 'dark only');
    ok(!/@font-face/i.test(P2) && !/\.(woff2?|ttf|otf)\b/i.test(P2), 'no font files');
    ok(/--bg: #282828/.test(P2) && /--surface: #2d2d2d/.test(P2) && /linear-gradient\(#3e3e3e, #2a2a2a\)/.test(P2), 'the same ASC tokens');
    ok(/h1 \{[^}]*font-size: 30px[^}]*font-weight: 300/.test(P2), 'title Light 30 px');
  }
  done();
})().catch(crash);
