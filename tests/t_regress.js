/* Earlier fixes must stay fixed: 0.9.0 (MaskEnable, inputs, 0.01 grid, long names,
   stacking order) and 0.10.1 (clean numbers, Save as, full pool, reload, guides,
   four table rows, size arrows, 2 M/E tags, program window basics). */
const { boot, popup, mkStore, sleep, ok, section, done, crash, POOL, STATE, BOX } = require('./helpers');

const S4 = STATE('ATEM 4 M/E Constellation 4K', `
    <Macro index="0" name="L" description="">
      <Op id="SuperSourceV2BoxEnable" superSource="0" boxIndex="0" enable="True"/>
      <Op id="SuperSourceV2BoxInput" superSource="0" boxIndex="0" input="Camera5"/>
      <Op id="SuperSourceV2BoxEnable" superSource="0" boxIndex="1" enable="True"/>
      <Op id="SuperSourceV2BoxInput" superSource="0" boxIndex="1" input="Camera7"/>
      <Op id="SuperSourceV2BoxEnable" superSource="0" boxIndex="2" enable="True"/>
      <Op id="SuperSourceV2BoxInput" superSource="0" boxIndex="2" input="MediaPlayer1"/>
      <Op id="SuperSourceV2BoxEnable" superSource="0" boxIndex="3" enable="True"/>
      <Op id="SuperSourceV2BoxInput" superSource="0" boxIndex="3" input="Camera5"/>
    </Macro>`, [BOX(0, true, 21, 0, 0, 0.5, true), BOX(1, true, 21, 0, 0, 0.5, true), BOX(2, false, 21), BOX(3, false, 21)].join(''));

(async () => {
  let w = await boot(), ev = w.ev, $ = w.$;

  section('0.9.0: a touched box is written in full');
  await w.openText(S4, 'state.xml'); ev('openSlot(0)');
  const ids = i => ev(`opsOf(sel).filter(o=>+o.getAttribute('boxIndex')===${i}).map(o=>o.getAttribute('id')).join(',')`);
  const row = i => [...w.document.querySelectorAll('#tb tr[data-i]')].find(r => r.dataset.i === String(i));
  const type = (i, k, v) => { const f = row(i).querySelector(`input[data-k="${k}"]`); f.value = String(v); f.dispatchEvent(new w.Event('input', { bubbles: true })); };
  type(0, 'mB', 2);
  ok(/BoxMaskEnable/.test(ids(0)), 'MaskEnable written although the state says cropped=True');
  ok(ev(`opsOf(sel).find(o=>o.getAttribute('id')==='SuperSourceV2BoxMaskEnable' && o.getAttribute('boxIndex')==='0').getAttribute('enable')`) === 'True', '… and it is True');
  type(0, 'x', 5.217);
  ok(ev(`opsOf(sel).find(o=>o.getAttribute('id')==='SuperSourceV2BoxXPosition').getAttribute('xPosition')`) === '5.22', 'values snap to the 0.01 grid');
  ok(ev("labelFor('Camera21')") === 'Camera 5', 'long names resolve');
  ok(ev("cbItems('camera 5').some(o=>o.tok==='Camera21')"), 'source search by long name');
  ok(ev('srcCatalogue().length') > 50, 'source catalogue built');
  ok(ev("typeof snapBox") === 'function', 'snapping present');

  section('0.9.0 / 0.10.0: stacking order and outlines');
  ev("box=0; refresh()");
  const svg = ev('svg.outerHTML');
  const p1 = svg.indexOf('data-b="1"'), p0 = svg.indexOf('data-b="0"');
  ok(p1 >= 0 && p0 >= 0 && p1 < p0, 'box 2 drawn before box 1, so box 1 is on top (confirmed on the 2 M/E)');
  ok(/stroke="#48c264" stroke-width="6"/.test(svg) && /stroke="#9aa3ad" stroke-width="2"/.test(svg), 'selected box thick green, others thin grey');

  section('0.10.1: numbers without binary tails');
  w = await boot(); ev = w.ev; $ = w.$;
  await w.openText(POOL('ATEM 4 M/E Constellation 4K')); ev('openSlot(5)');
  ev("setP(0,'x',0.57,true); setP(0,'y',-15.95,true); setP(0,'size',0.29,true); setP(0,'mL',1.13,true)");
  const vals = ev("opsOf(sel).filter(o=>+o.getAttribute('boxIndex')===0).map(o=>[...o.attributes].filter(a=>/Position|size|left/.test(a.name)).map(a=>a.value).join('')).filter(Boolean).join(' ')");
  ok(vals === '0.57 -15.95 0.29 1.13', 'written exactly: ' + vals);
  let bad = 0; for (let i = -1600; i <= 1600; i++){ const s = String(ev(`q(${i/100})`)); if (s.length > String(i/100).length) bad++; }
  ok(bad === 0, 'the whole grid −16…16 without tails');
  ok(String(ev('q(-0.001)')) === '0', 'minus zero written as 0');

  section('0.10.1: Save as keeps the original');
  ev("openSlot(5); setP(0,'x',3)"); ev('saveAs(50)');
  ok(ev("bv(boxes(macAt(5))[0],'x')") === -8 && ev("bv(boxes(macAt(50))[0],'x')") === 3, 'original untouched, the copy has the edit');
  ev('openSlot(50); saveAs(50)');
  ok(ev("macs().filter(m=>m.getAttribute('index')==='50').length") === 1, 'Save as into the same slot = Save');
  ev("openSlot(5); setP(0,'x',4)"); ev('openSlot(9)');
  ok($('dLeave').open, 'leaving with an edit asks');
  $('dlAs').click(); $('dsSel').value = '60'; $('dsOk').click();
  ok(ev("bv(boxes(macAt(60))[0],'x')") === 4 && ev("bv(boxes(macAt(5))[0],'x')") === -8 && ev("sel.getAttribute('index')") === '9',
     '“Save as…” from the dialog saves the copy and goes on to the slot you picked');

  section('0.10.1: a full pool');
  let extra = ''; for (let i = 0; i < 100; i++) if (i !== 5 && i !== 9) extra += `\n        <Macro index="${i}" name="M${i}" description=""/>`;
  w = await boot(); ev = w.ev; $ = w.$;
  await w.openText(POOL('ATEM 4 M/E Constellation 4K', extra));
  ev('openSlot(5); dup(false)');
  ok(ev('macAt(100)') === null && ev('macs().length') === 100 && /All 100 slots/.test($('sess').textContent), 'Copy never makes slot 100');

  section('0.10.1: reload keeps the draft mark');
  const store = mkStore();
  w = await boot({ store }); ev = w.ev; $ = w.$;
  await w.openText(POOL('ATEM 4 M/E Constellation 4K'));
  ev("openSlot(5); setP(0,'x',2)"); await sleep(900);
  w = await boot({ store }); ev = w.ev; $ = w.$;
  ok(ev("sel && sel.getAttribute('index')") === '5' && ev('dirty()') === true, 'slot 5 still unsaved after a reload');
  ev('revertDraft()');
  ok(ev("bv(boxes(sel)[0],'x')") === -8, 'discard brings back the stored version');

  section('0.10.1: guides, table rows, size arrows');
  ev('openSlot(9)');
  ok(/data-ruler="y" x="0"/.test(ev('svg.outerHTML')) && /data-ruler="x" x="-74"/.test(ev('svg.outerHTML')), 'top ruler → horizontal guide, left ruler → vertical');
  ev('openSlot(5)');
  const rows = [...w.document.querySelectorAll('#tb tr[data-i]')];
  ok(rows.length === 4, 'four table rows');
  const r3 = rows.find(r => r.dataset.i === '3');
  ok(r3.classList.contains('off') && [...r3.querySelectorAll('input')].every(i => i.disabled), 'switched-off boxes dimmed and locked');
  r3.querySelector('button[data-on]').click();
  ok(ev("bv(boxes(sel)[3],'enable')") === true && ev("opsOf(sel).filter(o=>+o.getAttribute('boxIndex')===3).length") >= 5, '“on” switches box 4 on and writes it in full');
  $('uPx').click();
  const before = ev("bv(boxes(sel)[0],'size')");
  w.document.querySelector('#tb .spin button[data-up="0"][data-k="size"]').click();
  ok(Math.abs(ev("bv(boxes(sel)[0],'size')") - before - 0.01) < 1e-9, 'size arrow in px mode steps by the grid');
  $('uUnit').click();

  section('0.10.1: 2 M/E');
  w = await boot(); ev = w.ev; $ = w.$;
  await w.openText(POOL('ATEM 2 M/E Constellation HD'));
  ok(w.document.querySelectorAll('#list .m')[5].querySelector('s').textContent === 'SS1', 'SS1 without “?” — no cascade on a 2 M/E');
  ok($('bSwap').hidden, 'SS1↔2 hidden');

  section('0.10.1: stand-ins and the program window');
  w = await boot(); ev = w.ev; $ = w.$;
  await w.openText(S4, 'state.xml'); ev('openSlot(0)');
  const host = ev("standIn('Camera5')"), pc = ev("standIn('Camera7')");
  ok(/%3Cellipse/.test(host), 'a camera is a speaker silhouette');
  ok(!/%3Cellipse/.test(pc) && /PC-1/.test(decodeURIComponent(pc)), 'a source called PC-1 is a card');
  ok(ev("standIn('MediaPlayer1')") === null && ev("standIn('')") === null, 'media player without a file and an empty source: no stand-in');
  ok(ev('svg.outerHTML').split(host).length - 1 === 2, 'one camera in two boxes — the same picture');
  $('figOn').click();
  ok(!ev('svg.outerHTML').includes('%3Cellipse'), 'stand-ins can be switched off');
  $('figOn').click();
  popup.child = null;
  $('bPgm').click();
  const child = popup.child, pg = () => child.document.getElementById('pgm').innerHTML;
  ok(child && /viewBox="0 0 1920 1080"/.test(pg()), 'Program opens a 1920×1080 picture');
  ok(!/data-ruler/.test(pg()) && !/stroke-width="6"/.test(pg()), 'without rulers and editor outlines');
  ev("setP(1,'x',7,true); render()"); await sleep(60);
  ok(pg().includes('x="' + ((7 + 16) * 60 - 1920 * 0.5 / 2) + '"'), 'an edit shows up straight away');
  done();
})().catch(crash);
