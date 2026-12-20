/* 0.12.0: the Switcher panel — the bridge inside Workbench.
   A fake bridge client stands in for /bridge-client.js; the real bridge has its own tests
   (bridge_for_atem_X.Y.Z/tests). Here: what the person sees and that nothing reaches the switcher
   without the typed confirmation. */
const { boot, ok, section, done, crash, sleep } = require('./helpers');

function fakeBridge(over = {}){
  const calls = [];
  const slots = Array.from({ length: 100 }, (_, i) => ({ index: i, isUsed: [0, 5, 17].includes(i), name: { 0: 'LAYOUT_A', 5: 'LAYOUT_B', 17: 'LAYOUT_C' }[i] || '', description: '' }));
  let listener = null;
  const status = Object.assign({ bridgeVersion: '0.12.0', switcher: { name: 'Test 2 M/E', address: 'fake-switcher', onAir: false },
    status: 'closed', info: null, pauseLeftS: 0, idleLeftS: 0, held: false, lastLoss: null, slotNumberBase: 0, can: ['restore', 'clear', 'shutdown'] }, over.status || {});
  const api = {
    calls, emit: (t, d) => listener && listener(t, d),
    status: () => (calls.push(['status']), Promise.resolve(status)),
    connect: () => (calls.push(['connect']), Promise.resolve(Object.assign({}, status, { status: 'connected', info: { productIdentifier: 'ATEM 2 M/E Constellation HD', protocol: 'protocol 2.32' }, idleLeftS: 600 }))),
    disconnect: () => (calls.push(['disconnect']), Promise.resolve(status)),
    macros: () => (calls.push(['macros']), Promise.resolve({ slots, player: { isRunning: false }, slotNumberBase: 0 })),
    backup: () => (calls.push(['backup']), Promise.resolve({ folder: '2026-12-06_13-00-00_test-2me', count: 3, totalBytes: 1200 })),
    backups: () => (calls.push(['backups']), Promise.resolve({ backups: [{ name: '2026-12-06_12-00-00_test-2me', kind: 'full', createdAt: '2026-12-06T11:00:00Z', switcherName: 'Test 2 M/E', count: 3 }] })),
    backupInfo: n => (calls.push(['backupInfo', n]), Promise.resolve({ name: n, kind: 'full', createdAt: '2026-12-06T11:00:00Z', switcherName: 'Test 2 M/E',
      slots: [{ index: 0, name: 'LAYOUT_A', size: 892 }, { index: 5, name: 'LAYOUT_B', size: 388 }, { index: 9, name: 'OLD', size: 12 }] })),
    restorePlan: (n, idx) => (calls.push(['restorePlan', n, idx]), Promise.resolve({ token: 'T1', toWrite: 2, otherModel: null, items: [
      { index: 0, number: 0, action: 'same', to: { name: 'LAYOUT_A' }, from: { name: 'LAYOUT_A' } },
      { index: 5, number: 5, action: 'overwrite', to: { name: 'LAYOUT_B' }, from: { name: 'CHANGED' } },
      { index: 9, number: 9, action: 'write-empty', to: { name: 'OLD' }, from: null }] })),
    restoreExecute: (t, c) => (calls.push(['restoreExecute', t, c]), Promise.resolve({ skipped: 1, aborted: null, beforeFolder: 'b4',
      results: [{ index: 5, number: 5, status: 'ok', propsOk: true }, { index: 9, number: 9, status: 'ok', propsOk: true }] })),
    clearPlan: i => (calls.push(['clearPlan', i]), Promise.resolve({ token: 'C1', index: i, number: i, name: 'LAYOUT_B', description: '', size: 388 })),
    clearExecute: (t, n) => (calls.push(['clearExecute', t, n]), Promise.resolve({ cleared: true, beforeFolder: 'bc' })),
    workbenches: () => Promise.resolve({ workbenches: [
      { file: 'workbench_for_atem_0.12.0.html', version: '0.12.0', variant: '', url: '/workbench/workbench_for_atem_0.12.0.html', isDefault: true },
      { file: 'workbench_for_atem_0.11.0.html', version: '0.11.0', variant: '', url: '/workbench/workbench_for_atem_0.11.0.html', isDefault: false }] }),
    shutdown: () => (calls.push(['shutdown']), Promise.resolve({ ok: true })),
    on: fn => { listener = fn; return () => {}; },
  };
  return api;
}
const click = (w, id) => w.$(id).click();
const type = (w, id, v) => { const el = w.$(id); el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
const has = (w, n) => w.ev('wbBridge.api.calls').some(c => c[0] === n);

(async () => {
  section('opened from disk — no bridge');
  let w = await boot();
  ok(w.$('bBridge').hidden, 'no Switcher button without the bridge');
  ok(!w.$('app').classList.contains('br-open'), 'no panel');

  section('opened through the bridge');
  let api; w = await boot({ bridge: () => (api = fakeBridge()) });
  await sleep(50);
  ok(!w.$('bBridge').hidden, 'Switcher button shown');
  ok(w.$('app').classList.contains('br-open'), 'panel open by default');
  ok(/Not connected/.test(w.$('brState').textContent), 'state: not connected');
  ok(!w.$('brConnect').hidden && w.$('brDisconnect').hidden, 'Connect offered');
  ok(!api.calls.some(c => c[0] === 'macros' || c[0] === 'connect'), 'opening the page does not touch the switcher');
  ok(!w.$('brBankEmpty').hidden && w.$('brBank').hidden, 'bank not loaded yet');
  ok(/12:00|11:00|06\.12|12\/06|06\/12/.test(w.$('brBackups').textContent) && w.$('brBackups').querySelectorAll('button').length === 1, 'backup list shown');
  ok(/0\.12\.0/.test(w.$('brVers').textContent) && w.$('brVers').querySelectorAll('a').length >= 1, 'other Workbench versions listed');

  click(w, 'brConnect'); await sleep(30);
  ok(w.$('brLamp').className.includes('connected') && w.$('bBridgeLamp').className.includes('connected'), 'lamp green after connect');
  ok(!w.$('brDisconnect').hidden, 'Disconnect offered');
  ok(w.$('brBank').querySelectorAll('button').length === 100, 'bank: 100 keys');
  ok(w.$('brBank').querySelectorAll('button.used').length === 3, 'three used slots');
  ok(/3 of 100 used/.test(w.$('brCount').textContent), 'count shown');

  section('changes arriving from the switcher');
  api.emit('macro', { index: 17, isUsed: true, name: 'RENAMED', description: 'x' });
  const k17 = w.document.querySelector('#brBank button[data-i="17"]');
  ok(/RENAMED/.test(k17.title) && k17.classList.contains('flash'), 'slot 17 renamed and flashes');
  api.emit('player', { isRunning: true, macroIndex: 5 });
  ok(w.document.querySelector('#brBank button[data-i="5"]').classList.contains('run'), 'running macro outlined');
  api.emit('log', { time: new Date().toISOString(), kind: 'lost', text: 'Connection LOST: test' });
  ok(/LOST/.test(w.$('brLog').textContent) && w.$('brLog').lastChild.className === 'e', 'log line, drop in red');

  section('clear a slot — typed slot number required');
  w.document.querySelector('#brBank button[data-i="5"]').click();
  ok(/#5/.test(w.$('brSlotTxt').textContent) && !w.$('brClearBtn').hidden, 'slot details, Clear… offered');
  click(w, 'brClearBtn'); await sleep(30);
  ok(w.$('dClear').open && has(w, 'clearPlan'), 'review dialog, plan asked');
  ok(w.$('dcOk').disabled, 'Clear disabled before typing');
  type(w, 'dcNum', '6'); ok(w.$('dcOk').disabled, 'wrong number keeps it disabled');
  type(w, 'dcNum', '5'); ok(!w.$('dcOk').disabled, 'right number enables it');
  ok(!has(w, 'clearExecute'), 'nothing cleared yet');
  click(w, 'dcOk'); await sleep(30);
  const ce = api.calls.find(c => c[0] === 'clearExecute');
  ok(ce && ce[1] === 'C1' && ce[2] === 5, 'clear sent with the key and the typed number');
  ok(!w.$('dClear').open, 'dialog closed');

  section('restore — pick, review, type the count');
  w.$('brBackups').querySelector('button').click(); await sleep(30);
  ok(w.$('dRestore').open && w.$('drPick').querySelectorAll('input').length === 3, 'dialog lists the backup slots');
  ok(w.$('drNext').disabled, 'Review disabled with nothing picked');
  w.$('drPick').querySelectorAll('input')[1].checked = true;
  w.$('drPick').querySelectorAll('input')[2].checked = true;
  w.$('drPick').dispatchEvent(new w.Event('change', { bubbles: true }));
  ok(!w.$('drNext').disabled, 'Review enabled');
  click(w, 'drNext'); await sleep(30);
  const rp = api.calls.find(c => c[0] === 'restorePlan');
  ok(rp && JSON.stringify(rp[2]) === '[5,9]', 'plan asked for the picked slots');
  const plan = w.$('drPlan').textContent;
  ok(/Write 2 slot/.test(plan) && /«CHANGED» → «LAYOUT_B»/.test(plan) && /empty → «OLD»/.test(plan) && /Unchanged/.test(plan), 'review shows empty, overwrite, unchanged');
  ok(w.$('drNext').textContent === 'Write to switcher' && w.$('drNext').disabled, 'Write disabled before typing');
  type(w, 'drCount', '3'); ok(w.$('drNext').disabled, 'wrong count keeps it disabled');
  type(w, 'drCount', '2'); ok(!w.$('drNext').disabled, 'right count enables it');
  ok(!has(w, 'restoreExecute'), 'nothing written yet');
  click(w, 'drNext'); await sleep(30);
  const re = api.calls.find(c => c[0] === 'restoreExecute');
  ok(re && re[1] === 'T1' && re[2] === 2, 'write sent with the key and the typed count');
  ok(/Written and verified: 2 of 2 — all/.test(w.$('drProg').textContent), 'result: all verified');
  ok(w.$('drCancel').textContent === 'Close', 'Close button');
  click(w, 'drCancel');

  section('backup, stop, bridge gone');
  click(w, 'brBackup'); await sleep(30);
  ok(has(w, 'backup') && /Backup ready/.test(w.$('brProgT').textContent), 'backup runs and reports');
  click(w, 'brStop'); ok(w.$('dStop').open, 'stop asks first');
  ok(!has(w, 'shutdown'), 'not stopped before confirming');
  click(w, 'dsStop'); await sleep(20);
  ok(has(w, 'shutdown'), 'stop sent');
  api.emit('bridge-lost', {});
  ok(/Bridge not responding/.test(w.$('brState').textContent) && w.$('brLamp').className.includes('lost'), 'bridge gone shown');
  ok(w.$('brBackup').disabled && w.$('brClearBtn').disabled, 'actions disabled while the bridge is gone');

  section('panel can be hidden, remembered');
  click(w, 'brClose');
  ok(!w.$('app').classList.contains('br-open'), 'hidden');
  ok(w.localStorage.getItem('wbBridgeOpen') === '0', 'remembered');
  click(w, 'bBridge');
  ok(w.$('app').classList.contains('br-open'), 'back with the header button');

  section('older bridge');
  w = await boot({ bridge: () => fakeBridge({ status: { bridgeVersion: '0.11.1', can: undefined } }) });
  await sleep(50);
  ok(!w.$('brWarn').hidden && /older than this Workbench/.test(w.$('brWarn').textContent), 'warns that restore and clear need bridge 0.12');

  section('the editor still works with the panel open');
  ok(typeof w.ev('openFile') === 'function' && !w.$('bOpen').disabled, 'Open XML still there');
  done();
})().catch(crash);
