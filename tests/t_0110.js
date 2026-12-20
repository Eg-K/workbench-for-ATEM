/* 0.11.0: everything new or changed in this version. */
const { boot, popup, mkStore, sleep, ok, section, done, crash, POOL, STATE, BOX } = require('./helpers');

/* a three-box layout with a border on box 3 — the border has to travel with its box */
const REORDER = STATE('ATEM 2 M/E Constellation HD', `
    <Macro index="3" name="THREE" description="">
      <Op id="SuperSourceV2BoxEnable" superSource="0" boxIndex="0" enable="True"/>
      <Op id="SuperSourceV2BoxInput" superSource="0" boxIndex="0" input="Camera5"/>
      <Op id="SuperSourceV2BoxXPosition" superSource="0" boxIndex="0" xPosition="-8"/>
      <Op id="SuperSourceV2BoxEnable" superSource="0" boxIndex="1" enable="True"/>
      <Op id="SuperSourceV2BoxInput" superSource="0" boxIndex="1" input="Camera7"/>
      <Op id="SuperSourceV2BoxXPosition" superSource="0" boxIndex="1" xPosition="0"/>
      <Op id="SuperSourceV2BoxEnable" superSource="0" boxIndex="2" enable="True"/>
      <Op id="SuperSourceV2BoxInput" superSource="0" boxIndex="2" input="Color1"/>
      <Op id="SuperSourceV2BoxXPosition" superSource="0" boxIndex="2" xPosition="8"/>
      <Op id="SuperSourceV2BoxBorderEnable" superSource="0" boxIndex="2" enable="True"/>
    </Macro>
    <Macro index="4" name="EMPTY" description="">
      <Op id="ProgramInput" mixEffectBlockIndex="0" input="Camera5"/>
    </Macro>`,
  [BOX(0, true, 21, 1, 1, 0.3), BOX(1, true, 2, 2, 2, 0.3), BOX(2, true, 2, 3, 3, 0.3), BOX(3, false, 2)].join(''));

(async () => {
  let w = await boot(), ev = w.ev, $ = w.$, D = w.document;

  section('toolbar and layout stay put');
  await w.openText(POOL('ATEM 4 M/E Constellation 4K')); ev('openSlot(5)');
  ok($('dirty').parentElement.classList.contains('namewrap'), '“unsaved” lives inside the name field');
  const kidsA = $('barA').children.length, kidsB = $('barB').children.length;
  ev("setP(0,'x',3)");
  ok(!$('dirty').hidden && $('name').classList.contains('dirty'), 'an edit marks the name field');
  ok($('barA').children.length === kidsA && $('barB').children.length === kidsB, 'nothing is added to the toolbar rows');
  ok(!D.getElementById('cropSeg') && !D.getElementById('crSrc'), 'the crop model switch is gone');
  ok($('bUndo').querySelector('svg') && $('bRedo').querySelector('svg'), 'undo and redo are drawn arrows');
  ok(D.querySelector('#boxTbl colgroup') && D.querySelectorAll('#boxTbl col').length === 13, 'table columns have fixed widths');
  ok(D.getElementById('tblNote') && !D.querySelector('#tb tr.addrow'), 'the inherited-boxes notice has its own fixed line');

  section('visible columns');
  ev('saveToSlot(true)');
  const px = () => [...D.querySelectorAll('#tb tr[data-i="0"] td.px')].map(t => t.textContent);
  ok(/^\d+ px$/.test(px()[0]) && /^\d+ px$/.test(px()[1]), 'width and height in pixels by default: ' + px().join(' / '));
  $('thVisX').click();
  ok(/^-?\d+ → -?\d+$/.test(px()[0]) && /^-?\d+ → -?\d+$/.test(px()[1]), 'a click on the header shows start → end: ' + px().join(' / '));
  $('thVisY').click();
  ok(/ px$/.test(px()[0]), 'and back');

  section('crop: one model, as measured on the switcher');
  ev("setP(0,'x',0,true); setP(0,'y',0,true); setP(0,'size',0.5,true); setP(0,'maskOn',true,true); setP(0,'mL',4,true); setP(0,'mR',0,true); setP(0,'mT',0,true); setP(0,'mB',0,true)");
  const v = ev("JSON.stringify(rects(boxes(sel)[0]).vis)");
  ok(v === JSON.stringify({x:600, y:270, w:840, h:540}), 'size 0.5, X 0, crop left 4 → visible 600…1440 (the Capture Still): ' + v);

  section('⌥ crops both edges');
  ev("startDrag(0,'mL',{x:600,y:540}); dragMoveTo({x:660,y:540}, true); onUp()");
  ok(Math.abs(ev("bv(boxes(sel)[0],'mL')") - 6) < 1e-9 && Math.abs(ev("bv(boxes(sel)[0],'mR')") - 2) < 1e-9, 'left 4→6 and right 0→2 together');
  ev("startDrag(0,'mL',{x:600,y:540}); dragMoveTo({x:660,y:540}, false); onUp()");
  ok(Math.abs(ev("bv(boxes(sel)[0],'mL')") - 8) < 1e-9 && Math.abs(ev("bv(boxes(sel)[0],'mR')") - 2) < 1e-9, 'without ⌥ only the edge you pull');
  ev("startDrag(0,'mT',{x:960,y:300}); dragMoveTo({x:960,y:330}, true); dragMoveTo({x:960,y:330}, false); onUp()");
  ok(Math.abs(ev("bv(boxes(sel)[0],'mB')")) < 1e-9, 'let go of ⌥ during the drag and the opposite edge springs back');

  section('export holds what is saved');
  w = await boot(); ev = w.ev; $ = w.$; D = w.document;
  w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => {};
  let got = null; w.HTMLAnchorElement.prototype.click = function(){ got = this.download; };
  const texts = []; const B0 = w.Blob; w.Blob = function(parts, o){ texts.push(parts.join('')); return new B0(parts, o); };
  await w.openText(POOL('ATEM 4 M/E Constellation 4K')); ev('openSlot(5)');
  $('bSave').click();
  ok(!$('dExport').open && texts.length === 1, 'nothing unsaved: export at once');
  ev("setP(0,'x',7)");
  $('bSave').click();
  ok($('dExport').open, 'an unsaved edit: the export asks');
  $('dxWithout').click();
  ok(/xPosition="-8"/.test(texts[1]) && !/xPosition="7"/.test(texts[1]), '“without them” exports the saved -8, not the draft 7');
  ok(ev('dirty()') === true && ev("bv(boxes(sel)[0],'x')") === 7, 'the draft is still in the editor');
  $('bSave').click(); $('dxSave').click();
  ok(/xPosition="7"/.test(texts[2]) && ev('dirty()') === false, '“save and export” saves first');
  ok(new RegExp('_wb' + ev('APP_VERSION').replace(/\./g, '') + '\\.xml$').test(got || ''), 'build number in the file name: ' + got);

  section('box order: drag a box to another position');
  w = await boot(); ev = w.ev; $ = w.$; D = w.document;
  await w.openText(REORDER, 'state.xml'); ev('openSlot(3)');
  ok(D.querySelectorAll('#tb [data-grip]').length === 4, 'every box number is a drag handle');
  const inp = i => ev(`bv(boxes(sel)[${i}],'input')`), xx = i => ev(`bv(boxes(sel)[${i}],'x')`);
  ev('reorderBoxes(2, 0)');
  ok(inp(0) === 'Color1' && xx(0) === 8, 'box 3 is now box 1 (Color1, X 8)');
  ok(inp(1) === 'Camera5' && xx(1) === -8 && inp(2) === 'Camera7' && xx(2) === 0, 'old 1 → 2, old 2 → 3');
  ok(ev(`opsOf(sel).find(o=>o.getAttribute('id')==='SuperSourceV2BoxBorderEnable').getAttribute('boxIndex')`) === '0', 'its border went with it');
  ok(ev("[0,1,2].every(i => ['enable','input','x','y','size','maskOn'].every(k => hasOp(i,k)))"), 'every moved box is written in full, nothing left to the switcher');
  ok(ev("[0,1,2].every(i => Math.abs(bv(boxes(sel)[i],'size') - 0.3) < 1e-9)"), 'sizes the macro never set came from the state and moved with their box');
  ok(ev('box') === 0 && ev('dirty()') === true, 'the moved box stays selected; the macro is unsaved');
  ok(!ev("opsOf(sel).some(o=>o.getAttribute('boxIndex')==='3')"), 'box 4, not involved, is untouched');
  ev('doUndo()');
  ok(inp(0) === 'Camera5' && inp(2) === 'Color1', 'undo puts the order back');
  ev('reorderBoxes(0, 2)');
  ok(inp(0) === 'Camera7' && inp(1) === 'Color1' && inp(2) === 'Camera5', 'moving down works the same way');

  section('names, colours, bars');
  ok(ev("friendly('ColorBars')") === 'Color Bars' && ev("friendly('ME2Program')") === 'M/E 2 PGM' && ev("friendly('Color1')") === 'Color 1', 'internal sources have readable names');
  ok(ev("srcLabel('ColorBars')") === 'Color Bars', 'the table field shows them');
  ok(ev("cbItems('bars').some(o=>o.tok==='ColorBars')") && ev("cbItems('color 1').some(o=>o.tok==='Color1')"), 'search finds them by the readable name');
  ev("cbOpen($('artSrc'), '', ()=>{})");
  ok(!/no name on the switcher/.test($('cbPop').innerHTML) && /<s>ColorBars<\/s>/.test($('cbPop').innerHTML), 'the list shows the token, not “no name on the switcher”');
  ev('cbClose(true)');
  const bars = decodeURIComponent(ev("standIn('ColorBars')").split(',')[1]);
  ok((bars.match(/<rect /g) || []).length === 8 && /fill="#ffffff"/.test(bars) && /x="1680"[^>]*fill="#000000"/.test(bars), 'Color Bars as the switcher draws them: 8 bars, white first, black last');
  const c1 = decodeURIComponent(ev("standIn('Color1')").split(',')[1]), c2 = decodeURIComponent(ev("standIn('Color2')").split(',')[1]);
  ok(/fill="#ffd500"/.test(c1) && /fill="#ff7300"/.test(c2), 'Color 1 and 2 in the state file colours (as on the Capture Still)');
  ok(!/<text/.test(decodeURIComponent(ev("standIn('Camera5')").split(',')[1])), 'silhouettes carry no name');

  section('inherited source is marked');
  /* box 2 is on in the state file, the macro only touches box 1 */
  const INH = STATE('ATEM 2 M/E Constellation HD', `
    <Macro index="1" name="ONE" description="">
      <Op id="SuperSourceV2BoxEnable" superSource="0" boxIndex="0" enable="True"/>
      <Op id="SuperSourceV2BoxInput" superSource="0" boxIndex="0" input="Camera5"/>
    </Macro>`);
  await w.openText(INH, 'state.xml'); ev('openSlot(1)');
  const r2 = D.querySelector('#tb tr[data-i="1"]'), r1 = D.querySelector('#tb tr[data-i="0"]');
  ok(r2 && /inh/.test(r2.querySelector('.tok').textContent), 'table: box 2 takes its source from the switcher → “inh”');
  ok(!/inh/.test(r1.querySelector('.tok').textContent), 'box 1, set by the macro, is not marked');
  ok(/· inh<\/tspan>/.test(ev('svg.outerHTML')), 'canvas label says so too');
  await w.openText(REORDER, 'state.xml'); ev('openSlot(3)');

  section('overlays over the boxes');
  ok(ev('ovl.safe') === true && ev('ovl.grid') === false && ev('ovl.r43') === false, 'safe areas on, grid and 4:3 off by default');
  ok(/graphics safe 90/.test(ev('svg.outerHTML')), 'safe areas drawn');
  ok(!/action safe/.test(decodeURIComponent(ev('cardUrl()').split(',')[1])), 'the test card no longer carries them');
  const order = ev("(()=>{const s=svg.outerHTML; return [s.indexOf('data-b=\"0\"'), s.indexOf('graphics safe 90')];})()");
  ok(order[1] > order[0], 'they are drawn after the boxes, i.e. on top');
  $('ovGrid').click(); $('ov43').click(); $('ovSafe').click();
  const s2 = ev('svg.outerHTML');
  ok(/>4:3</.test(s2) && !/graphics safe/.test(s2) && $('ovGrid').classList.contains('on'), 'each switches on its own');

  section('media pool banner');
  w = await boot(); ev = w.ev; $ = w.$; D = w.document;
  let picked = 0; $('fPool').click = () => { picked++; };
  await w.openText(REORDER, 'state.xml');
  ok(!$('poolBanner').hidden, 'a full state file shows the banner, not a system dialog');
  $('pbPick').click();
  ok(picked === 1 && $('poolBanner').hidden, '“Pick folder…” opens the folder picker straight from the click');
  await w.openText(REORDER, 'state.xml'); $('pbLater').click();
  ok($('poolBanner').hidden && ev('sel') !== null, '“Not now” just gets out of the way');
  await w.openText(POOL('ATEM 2 M/E Constellation HD'));
  ok($('poolBanner').hidden, 'a macros-only file: no banner');

  section('keys in any keyboard layout');
  await w.openText(REORDER, 'state.xml'); ev('openSlot(3)');
  ev("setP(0,'x',5)");
  w.dispatchEvent(new w.KeyboardEvent('keydown', { key: '\u044f', code: 'KeyZ', metaKey: true, bubbles: true }));
  ok(ev("bv(boxes(sel)[0],'x')") === -8, '⌘Z with a Russian layout undoes');
  ev("box = 0; render()");
  w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true }));
  ok(ev("bv(boxes(sel)[0],'x')") === -7.98 && ev("['y','size','maskOn'].every(k=>hasOp(0,k))"), 'arrow nudge (1 px, on the 0.01 grid: −8 → −7.98) writes the box in full');

  section('program window: editing');
  popup.child = null;
  $('bPgm').click();
  const ch = popup.child, pg = () => ch.document.getElementById('pgm').innerHTML;
  ok(/WORKBENCH PREVIEW/.test(pg()), 'preview mark in the corner');
  const v0 = ev("JSON.stringify(rects(boxes(sel)[0]).vis)"), r0 = JSON.parse(v0);
  const cx = r0.x + r0.w / 2, cy = r0.y + r0.h / 2;
  ev('wbPgmLockToggle()');            /* 0.12.1: the window opens locked — unlock to edit (checked in t_0121) */
  let r = ev(`wbPgmPointer('move', ${cx}, ${cy}, false, 0.5)`);
  ok(r.cursor === 'grab', 'hovering a box offers to grab it');
  r = ev(`wbPgmPointer('down', ${cx}, ${cy}, false, 0.5)`);
  ok(ev('box') === 0 && r.cursor === 'grabbing', 'a click picks the box — the table follows');
  const x0 = ev("bv(boxes(sel)[0],'x')");
  ev(`wbPgmPointer('move', ${cx + 120}, ${cy}, false, 0.5)`); ev(`wbPgmPointer('up', ${cx + 120}, ${cy}, false, 0.5)`);
  ok(Math.abs(ev("bv(boxes(sel)[0],'x')") - x0 - 2) < 0.02, 'a drag of 120 px moves it 2 units, like on the main canvas');
  await sleep(60);
  ok(/stroke="#48c264"/.test(pg()), 'handles show while the mouse moves');
  ok(ev(`wbPgmHitAny(${cx + 120}, ${cy})`) === true && ev('wbPgmHitAny(5, 5)') === false, 'double-click on a box is not a full-screen request');
  const rr = JSON.parse(ev("JSON.stringify(rects(boxes(sel)[0]).vis)"));
  r = ev(`wbPgmPointer('down', ${rr.x + rr.w}, ${rr.y + rr.h}, false, 0.5)`);
  ok(r.cursor === 'nwse-resize', 'the corner handle resizes');
  ev(`wbPgmPointer('up', 0, 0, false, 0.5)`);
  ch.document.dispatchEvent(new ch.KeyboardEvent('keydown', { key: '\u0434', code: 'KeyL', bubbles: true }));
  ok(ev('pgmLock') === true, 'L locks editing (Russian layout)');
  r = ev(`wbPgmPointer('down', ${cx}, ${cy}, false, 0.5)`);
  ok(r.locked === true, 'locked: clicks do nothing and the window says why');
  ch.document.dispatchEvent(new ch.KeyboardEvent('keydown', { key: 'l', code: 'KeyL', bubbles: true }));
  ok(ev('pgmLock') === false, 'L again unlocks');
  ch.document.dispatchEvent(new ch.KeyboardEvent('keydown', { key: '\u0449', code: 'KeyO', bubbles: true })); await sleep(60);
  ok(/slot 3 · THREE/.test(pg()), 'O (Russian layout) shows outlines and labels');
  ch.document.dispatchEvent(new ch.KeyboardEvent('keydown', { key: '\u044c', code: 'KeyM', bubbles: true })); await sleep(60);
  ok(!/WORKBENCH PREVIEW/.test(pg()), 'M hides the preview mark');
  const xb = ev("bv(boxes(sel)[0],'x')");
  ch.document.dispatchEvent(new ch.KeyboardEvent('keydown', { key: 'ArrowLeft', code: 'ArrowLeft', bubbles: true }));
  ok(ev("bv(boxes(sel)[0],'x')") === ev(`q(${xb} - 1/60)`), 'arrows nudge the selected box from the program window');
  ch.document.dispatchEvent(new ch.KeyboardEvent('keydown', { key: '\u044f', code: 'KeyZ', metaKey: true, bubbles: true }));
  ok(Math.abs(ev("bv(boxes(sel)[0],'x')") - xb) < 1e-9, '⌘Z works there too');
  ev('saveToSlot(true); openSlot(4)'); await sleep(60);
  ok(/no SuperSource layout in this macro/.test(pg()), 'a macro without boxes says so instead of a blank picture');

  section('session keeps the new settings');
  const store = mkStore();
  w = await boot({ store }); ev = w.ev; $ = w.$; D = w.document;
  await w.openText(REORDER, 'state.xml'); ev('openSlot(3)');
  $('ovGrid').click(); $('thVisX').click(); await sleep(900);
  w = await boot({ store }); ev = w.ev; $ = w.$; D = w.document;
  ok(ev('ovl.grid') === true && $('ovGrid').classList.contains('on'), 'grid overlay remembered');
  ok(ev('visMode') === 'edges' && / → /.test(D.querySelector('#tb td.px').textContent), 'visible-column mode remembered');
  ok(!$('poolBanner').hidden, 'after a reload the banner asks for the media pool folder again');
  done();
})().catch(crash);
