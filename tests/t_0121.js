/* 0.12.1: the fixes from the 0.12.0 review — undo, where new operations go, work that was
   never exported, value limits, keys in fields and dialogs, Move, the program window,
   and the Switcher panel's restore summary, backup list and reload. */
const { boot, mkStore, sleep, ok, section, done, crash, POOL, STATE, BOX } = require('./helpers');

const P4 = POOL('ATEM 4 M/E Constellation 4K');
const name = (w, i) => w.ev(`(macAt(${i}) || {getAttribute:()=>null}).getAttribute('name')`);
const xOf = (w, i) => w.ev(`bv(boxes(macAt(${i}))[0],'x')`);
const ids = (w, i) => w.ev(`opsOf(macAt(${i})).map(o => o.getAttribute('id') + (o.getAttribute('boxIndex') !== null ? '#' + o.getAttribute('boxIndex') : ''))`);
const key = (w, k, o = {}) => w.dispatchEvent(new w.KeyboardEvent('keydown', Object.assign({ key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, bubbles: true }, o)));
const input = (w, el, v) => { el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); };

(async () => {
  let w = await boot(), ev = w.ev, $ = w.$, D = w.document;

  section('A1: undo brings back the slot it belongs to, with its saved version');
  await w.openText(P4); ev('openSlot(5)');
  ev("setP(0,'x',3)"); ev('saveToSlot(true)');
  ev('openSlot(9)');
  ok(ev("sel.getAttribute('index')") === '9', 'slot 9 open');
  ev('doUndo()');
  ok(ev("sel.getAttribute('index')") === '5', 'undo after opening another slot goes back to slot 5');
  ok(xOf(w, 5) === -8 && ev('dirty()') === false, 'slot 5 shows the undone value and is not marked unsaved (it matches what it held then)');
  ok(/Undo went to slot 5/.test($('sess').textContent), 'and says so');
  ev('doRedo()');
  ok(xOf(w, 5) === 3 && ev("sel.getAttribute('index')") === '9', 'redo: the saved edit is back, slot 9 open again');

  await w.openText(P4); ev('openSlot(5)');
  ev('moveTo(9)');
  ok(name(w, 9) === 'LAYOUT' && name(w, 5) === 'OTHER', 'Move into an occupied slot swaps the two');
  ev('doUndo()');
  ok(name(w, 5) === 'LAYOUT' && name(w, 9) === 'OTHER', 'undo swaps them back');
  ok(ev("sel.getAttribute('name')") === 'LAYOUT' && ev('dirty()') === false, 'the open macro and its saved version agree — nothing looks unsaved');
  ev('openSlot(9)');
  ok(!$('dLeave').open && name(w, 9) === 'OTHER', 'opening slot 9 asks nothing and slot 9 still holds OTHER (0.12.0 overwrote it with LAYOUT)');

  await w.openText(P4); ev('openSlot(5)');
  ev('saveAs(9)');
  ok(name(w, 9) === 'LAYOUT', 'Save as into slot 9 replaces OTHER');
  ev('doUndo()');
  ok(name(w, 9) === 'OTHER' && ev("sel.getAttribute('index')") === '5' && ev('dirty()') === false, 'undo: OTHER back in 9, slot 5 open and clean');

  section('A2: new operations go next to the SuperSource ones, not after the cut');
  const CUT = STATE('ATEM 2 M/E Constellation HD', `
    <Macro index="3" name="CUT" description="">
      <Op id="SuperSourceV2BoxEnable" superSource="0" boxIndex="0" enable="True"/>
      <Op id="SuperSourceV2BoxInput" superSource="0" boxIndex="0" input="Camera5"/>
      <Op id="ProgramInput" mixEffectBlockIndex="0" input="SuperSource"/>
      <Op id="AutoTransition" mixEffectBlockIndex="0"/>
    </Macro>
    <Macro index="4" name="NOSS" description="">
      <Op id="PreviewInput" mixEffectBlockIndex="0" input="Camera1"/>
      <Op id="AutoTransition" mixEffectBlockIndex="0"/>
    </Macro>
    <Macro index="6" name="STEPS" description="">
      <Op id="SuperSourceV2BoxEnable" superSource="0" boxIndex="0" enable="True"/>
      <Op id="SuperSourceV2BoxXPosition" superSource="0" boxIndex="0" xPosition="-8"/>
      <Op id="MacroSleep" frames="25"/>
      <Op id="SuperSourceV2BoxXPosition" superSource="0" boxIndex="0" xPosition="8"/>
    </Macro>`);
  await w.openText(CUT, 'state.xml'); ev('openSlot(3)');
  ev("setP(1,'enable',true); completeBox(1)");
  let o = ids(w, 3);
  ok(o[o.length - 1] === 'AutoTransition' && o[o.length - 2] === 'ProgramInput', 'the macro still ends with the switch: ' + o.slice(-3).join(', '));
  ok(o.slice(0, -2).every(x => /^SuperSourceV2/.test(x)) && o.filter(x => /#1$/.test(x)).length >= 5, 'box 2 written in full, before the switch');
  ev("setArt('fill','Camera5')");
  o = ids(w, 3);
  ok(o.indexOf('SuperSourceV2ArtFillInput') < o.indexOf('ProgramInput'), 'art operations too');
  ok(/\n\s+<Op id="SuperSourceV2BoxEnable" superSource="0" boxIndex="1"/.test(ev('macXml(macAt(3))')), 'each new operation on its own line, indented like the file');
  ev('saveToSlot(true); openSlot(4)'); ev("setP(0,'enable',true)");
  o = ids(w, 4);
  ok(o[0] === 'SuperSourceV2BoxEnable#0' && o[1] === 'PreviewInput', 'a macro with no SuperSource operations: before its first switching operation');
  ev('saveToSlot(true); openSlot(6)');
  ok(ev('stepped(sel)') === true && !$('stepB').hidden && /last step/.test($('stepB').dataset.tip), 'a layout in steps (MacroSleep between box operations) is pointed out next to the name');
  ev('openSlot(3)');
  ok(ev('stepped(sel)') === false && $('stepB').hidden, 'an ordinary macro is not');

  section('A3: Save keeps a macro in this page; leaving without Export asks');
  w = await boot(); ev = w.ev; $ = w.$; D = w.document;
  w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => {};
  w.HTMLAnchorElement.prototype.click = function(){};
  let picks = 0; $('fXml').click = () => { picks++; };
  await w.openText(P4); ev('openSlot(5)');
  ok($('unexp').hidden, 'a freshly opened file: nothing to export');
  $('bOpen').click();
  ok(!$('dDiscard').open && picks === 1, 'Open asks nothing when nothing is lost');
  ev("setP(0,'x',2)"); ev('saveToSlot(true)');
  ok(!$('unexp').hidden && /slot 5 not exported/.test($('unexp').textContent), 'header: slot 5 not exported');
  ok(D.querySelector('#list .m.ux') && /5/.test(D.querySelector('#list .m.ux i').textContent), 'the slot is marked in the list');
  $('bOpen').click();
  ok($('dDiscard').open && picks === 1 && /Slot 5 has changes/.test($('ddText').textContent), 'Open XML asks first');
  $('ddCancel').click();
  ok(!$('dDiscard').open && picks === 1 && xOf(w, 5) === 2, 'Cancel keeps everything');
  $('bNew').click();
  ok($('dDiscard').open && !$('dNew').open, 'New file asks too');
  $('ddDiscard').click();
  ok($('dNew').open, '“Discard them” goes on to the New file dialog');
  $('dNew').close();
  const drop = new w.Event('drop', { bubbles: true, cancelable: true });
  let dropped = 0;
  Object.defineProperty(drop, 'dataTransfer', { value: { files: [{ name: 'other.xml', text: () => { dropped++; return Promise.resolve(P4); } }] } });
  w.dispatchEvent(drop); await sleep(20);
  ok($('dDiscard').open && dropped === 0, 'a file dropped on the page asks before replacing anything');
  $('ddCancel').click();
  const bu = new w.Event('beforeunload', { cancelable: true });
  w.dispatchEvent(bu);
  ok(bu.defaultPrevented, 'closing the tab warns');
  $('bSave').click();
  ok($('unexp').hidden && !D.querySelector('#list .m.ux'), 'after Export nothing is marked');
  $('bOpen').click();
  ok(!$('dDiscard').open && picks === 2, 'and Open goes straight to the file picker');
  const bu2 = new w.Event('beforeunload', { cancelable: true });
  w.dispatchEvent(bu2);
  ok(!bu2.defaultPrevented, 'no warning when everything is exported, even with undo history');
  ev("setP(0,'x',4)");
  $('bOpen').click();
  ok($('dDiscard').open && /unsaved edits/.test($('ddText').textContent), 'an unsaved draft alone is reason enough to ask');
  $('ddCancel').click();
  ev('saveToSlot(true)');
  const store = mkStore();
  w = await boot({ store }); ev = w.ev; $ = w.$;
  await w.openText(P4); ev('openSlot(9)'); ev("setP(0,'x',1)"); ev('saveToSlot(true)');
  await sleep(900);
  w = await boot({ store }); ev = w.ev; $ = w.$;
  ok(!$('unexp').hidden && /slot 9/.test($('unexp').textContent), 'after a reload the page still knows what was not exported');
  ok(ev('SKEY') === 'atem_workbench_session_' + ev('APP_VERSION'), 'B5: the session is kept per version');

  section('A7: values stay within what the switcher accepts');
  w = await boot(); ev = w.ev; $ = w.$; D = w.document;
  await w.openText(P4); ev('openSlot(5)');
  ev("setP(0,'size',5)");  ok(ev("bv(boxes(sel)[0],'size')") === 1, 'size 5 → 1');
  ev("setP(0,'size',0)");  ok(ev("bv(boxes(sel)[0],'size')") === 0.07, 'size 0 → 0.07');
  ev("setP(0,'x',100)");   ok(ev("bv(boxes(sel)[0],'x')") === 48, 'X 100 → 48');
  ev("setP(0,'y',-40)");   ok(ev("bv(boxes(sel)[0],'y')") === -27, 'Y −40 → −27');
  ev("setP(0,'mT',40); setP(0,'mL',-3); setP(0,'mR',99)");
  ok(ev("bv(boxes(sel)[0],'mT')") === 18 && ev("bv(boxes(sel)[0],'mL')") === 0 && ev("bv(boxes(sel)[0],'mR')") === 32, 'crop top ≤ 18, left ≥ 0, right ≤ 32');
  ev("setP(0,'size',0.5); setP(0,'x',0); setP(0,'y',0)");
  ev("startDrag(0,'size',{x:1440,y:810}); dragMoveTo({x:4000,y:3000}); onUp()");
  ok(ev("bv(boxes(sel)[0],'size')") === 1, 'dragging the corner stops at size 1');
  ev("setArt('clip', 3)"); ok(ev("av(artOf(sel),'clip')") === 1, 'art clip ≤ 1');
  const BIG = POOL('ATEM 2 M/E Constellation HD', `
        <Macro index="2" name="BIG" description="">
            <Op id="SuperSourceV2BoxEnable" superSource="0" boxIndex="0" enable="True"/>
            <Op id="SuperSourceV2BoxSize" superSource="0" boxIndex="0" size="1.5"/>
        </Macro>`);
  await w.openText(BIG); ev('openSlot(2)');
  const sz = D.querySelector('#tb input[data-i="0"][data-k="size"]');
  ok(sz.classList.contains('bad') && /Out of range/.test(sz.dataset.tip), 'a value from the file outside the range is flagged in the table');
  ok(ev("bv(boxes(sel)[0],'size')") === 1.5, '… and left as it is until edited');

  section('B2: one undo step per field, nothing written while half typed');
  await w.openText(P4); ev('openSlot(5)');
  ev('render(); drawTable()');
  let f = () => D.querySelector('#tb input[data-i="0"][data-k="size"]');
  const u0 = ev('undo.length');
  f().focus(); f().dispatchEvent(new w.Event('focus'));
  input(w, f(), '0');
  ok(f().classList.contains('bad') && ev("bv(boxes(sel)[0],'size')") === 0.5, 'typing “0” on the way to 0.3: not written, field marked');
  input(w, f(), '0.');  input(w, f(), '0.3');
  ok(ev("bv(boxes(sel)[0],'size')") === 0.3 && !f().classList.contains('bad'), '0.3 written');
  input(w, f(), '0.35');
  ok(ev('undo.length') === u0 + 1, 'one undo step for the whole edit, not one per keystroke');
  input(w, f(), '0.02'); f().dispatchEvent(new w.Event('change'));
  ok(ev("bv(boxes(sel)[0],'size')") === 0.07 && f().value === '0.07', 'leaving the field with 0.02 writes the nearest allowed value, 0.07');
  const nm = $('name'), u1 = ev('undo.length');
  nm.focus(); nm.dispatchEvent(new w.Event('focus'));
  input(w, nm, 'LAYOUTX'); input(w, nm, 'LAYOUTXY'); input(w, nm, 'LAYOUTXYZ');
  ok(ev('undo.length') === u1 + 1 && ev("sel.getAttribute('name')") === 'LAYOUTXYZ', 'renaming: one undo step');
  input(w, nm, 'CAFÉ_1');
  ok(ev("sel.getAttribute('name')") === 'CAF_1' && nm.value === 'CAF_1', 'letters the switcher cannot show are not taken (ASCII only)');

  section('B1: ⌘Z and arrows respect the field and the dialog you are in');
  await w.openText(P4); ev('openSlot(5)');
  ev("setP(0,'x',3)");
  nm.focus();
  key(w, 'z', { metaKey: true });
  ok(xOf(w, 5) === 3, '⌘Z in the name field is the field’s own undo — the box keeps X 3');
  nm.blur(); D.body.focus();
  key(w, 'z', { metaKey: true });
  ok(xOf(w, 5) === -8, 'outside a field it undoes the macro edit');
  ev("setP(0,'x',3)");
  $('dDiscard').showModal();
  key(w, 'z', { metaKey: true });
  ok(xOf(w, 5) === 3, 'with a dialog open nothing behind it changes');
  $('dDiscard').close();
  ev('box = 0');
  $('bAdd').focus();
  key(w, 'ArrowRight');
  ok(xOf(w, 5) === 3, 'arrow keys on a button do not move the box');
  $('bAdd').blur(); D.body.focus();
  key(w, 'ArrowRight');
  ok(xOf(w, 5) === 3.02, 'on the page they do');

  section('B3: a click on a box without dragging changes nothing');
  await w.openText(P4); ev('openSlot(5)');
  const n0 = ev('opsOf(sel).length'), u2 = ev('undo.length');
  ev("startDrag(1,'move',{x:960,y:540}); onUp()");
  ok(ev('opsOf(sel).length') === n0 && ev('dirty()') === false && ev('undo.length') === u2, 'no operations added, not unsaved, no undo step');
  ok(ev('box') === 1, 'the box is selected');

  section('B4: Move asks about unsaved edits like Copy does');
  ev("setP(0,'x',6)");
  $('bMove').click();
  ok($('dLeave').open && !$('dSlot').open, 'Move… with unsaved edits: the save question first');
  $('dlCancel').click();
  ok(!$('dSlot').open && ev('dirty()') === true, 'Cancel: nothing moved, edits still there');

  section('names of SS1↔2 copies');
  await w.openText(P4); ev('openSlot(5)');
  ev('dup(true)');
  const c1 = ev("sel.getAttribute('name')");
  ok(c1 === 'SS2_LAYOUT', 'SS1 → SS2: ' + c1);
  ev('dup(true)');
  const c2 = ev("sel.getAttribute('name')");
  ok(c2 === 'SS1_LAYOUT', 'and back: ' + c2 + ' (0.12.0 made SS2_SS2_LAYOUT)');

  section('B10: the program window starts locked');
  ok(ev('pgmLock') === true, 'locked by default — it is a monitor first');

  done();
})().catch(crash);
