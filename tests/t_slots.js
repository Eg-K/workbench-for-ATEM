/* Slots, slot types, filter, the draft, Save as / Move / Clear, export order. */
const { boot, VERSION, ok, section, done, crash } = require('./helpers');

const STATE = `<?xml version="1.0" encoding="UTF-8"?>
<Profile majorVersion="2" minorVersion="1" product="ATEM 4 M/E Constellation 4K">
  <Settings><Inputs><Input id="21" longName="Camera 5" shortName="C5"/><Input id="2" longName="Wide Shot" shortName="WS"/></Inputs></Settings>
  <SuperSources>
    <SuperSource index="0" artFillInput="0" artKeyInput="0" artOption="Foreground" artPreMultiplied="False" artClip="50" artGain="50" artInvertKey="False"><Boxes>
      <Box index="0" enabled="True" inputSource="21" xPosition="0" yPosition="0" size="0.5" cropped="True" cropTop="0" cropBottom="0" cropLeft="0" cropRight="0"/>
      <Box index="1" enabled="True" inputSource="2" xPosition="0" yPosition="0" size="0.5" cropped="True" cropTop="0" cropBottom="0" cropLeft="0" cropRight="0"/>
      <Box index="2" enabled="False" inputSource="2" xPosition="0" yPosition="0" size="0.5" cropped="False" cropTop="0" cropBottom="0" cropLeft="0" cropRight="0"/>
      <Box index="3" enabled="False" inputSource="2" xPosition="0" yPosition="0" size="0.5" cropped="False" cropTop="0" cropBottom="0" cropLeft="0" cropRight="0"/>
    </Boxes></SuperSource>
    <SuperSource index="1" artFillInput="0" artKeyInput="0" artOption="Foreground" artPreMultiplied="False" artClip="50" artGain="50" artInvertKey="False"><Boxes>
      <Box index="0" enabled="False" inputSource="2" xPosition="0" yPosition="0" size="0.5" cropped="False" cropTop="0" cropBottom="0" cropLeft="0" cropRight="0"/>
      <Box index="1" enabled="False" inputSource="2" xPosition="0" yPosition="0" size="0.5" cropped="False" cropTop="0" cropBottom="0" cropLeft="0" cropRight="0"/>
      <Box index="2" enabled="False" inputSource="2" xPosition="0" yPosition="0" size="0.5" cropped="False" cropTop="0" cropBottom="0" cropLeft="0" cropRight="0"/>
      <Box index="3" enabled="False" inputSource="2" xPosition="0" yPosition="0" size="0.5" cropped="False" cropTop="0" cropBottom="0" cropLeft="0" cropRight="0"/>
    </Boxes></SuperSource>
  </SuperSources>
  <MacroPool>
    <Macro index="0" name="PLAIN" description="">
      <Op id="ProgramInput" mixEffectBlockIndex="0" input="Camera21"/>
      <Op id="KeyOnAir" mixEffectBlockIndex="0" keyIndex="0" onAir="True"/>
      <Op id="MediaPlayerSourceStillIndex" mediaPlayer="0" index="4"/>
    </Macro>
    <Macro index="5" name="LAYOUT" description="">
      <Op id="SuperSourceV2BoxEnable" superSource="0" boxIndex="0" enable="True"/>
      <Op id="SuperSourceV2BoxXPosition" superSource="0" boxIndex="0" xPosition="-8"/>
    </Macro>
    <Macro index="7" name="CASC" description="">
      <Op id="SuperSourceV2Cascade" cascade="True"/>
      <Op id="SuperSourceV2BoxEnable" superSource="0" boxIndex="0" enable="True"/>
      <Op id="SuperSourceV2BoxEnable" superSource="1" boxIndex="1" enable="True"/>
    </Macro>
  </MacroPool>
  <MacroControl loop="False"/>
</Profile>`;

(async () => {
  const w = await boot(), ev = w.ev, $ = w.$, D = w.document;
  section('build');
  ok($('ver').textContent === 'v' + VERSION, 'version badge shows v' + VERSION);
  await w.openText(STATE, 's.xml');

  section('slots');
  ok(ev('slotCount()') === 100, '100 slots');
  ok(D.querySelectorAll('#list .m').length === 100, 'list shows every slot');
  ok(D.querySelectorAll('#list .m.empty').length === 97, 'empty slots marked (97)');
  ok(/3 \/ 100/.test($('cnt').textContent), 'counter shows used / total');
  ok([...D.querySelectorAll('#list .m')].map(r => +r.querySelector('i').textContent).every((v, i) => v === i), 'slots in numeric order, counted from 0 as in the file');

  section('slot type tags');
  const tagAt = n => D.querySelectorAll('#list .m')[n].querySelector('s').textContent;
  ok(tagAt(0) === '·', 'non-SuperSource macro tagged ·');
  ok(tagAt(7) === 'cascade', 'cascade macro tagged cascade');
  ok(tagAt(5).startsWith('SS1') && tagAt(5).endsWith('?'), 'layout macro tagged SS1? on a 4 M/E (' + tagAt(5) + ')');
  ok(ev('cascadeOf(macAt(7))') === true && ev('cascadeOf(macAt(5))') === null, 'cascade read: set vs absent');

  section('filter');
  $('q').value = '7'; ev('drawList()');
  ok([...D.querySelectorAll('#list .m')].some(r => r.querySelector('i').textContent === '7'), 'filter finds a slot by number');
  $('q').value = 'casc'; ev('drawList()');
  ok(D.querySelectorAll('#list .m').length === 1, 'filter finds a slot by name');
  $('q').value = ''; ev('drawList()');

  section('draft: save / discard');
  ev('openSlot(5)');
  ok(ev("sel.getAttribute('index')") === '5', 'slot 5 opened');
  ok(ev('dirty()') === false, 'a freshly opened macro is clean');
  ev("setP(0,'x',3)");
  ok(ev('dirty()') === true && !$('dirty').hidden, 'editing marks it unsaved');
  ok($('name').classList.contains('dirty'), 'the name field turns orange');
  ev('saveToSlot(true)');
  ok(ev('dirty()') === false && $('dirty').hidden && !$('name').classList.contains('dirty'), 'saving clears the mark');
  ev("setP(0,'x',9); revertDraft()");
  ok(Math.abs(ev("bv(boxes(sel)[0],'x')") - 3) < 1e-9 && ev('dirty()') === false, 'discard restores the saved version');

  section('save as / move / clear');
  ev('openSlot(5); saveAs(50)');
  ok(ev("macAt(50) && macAt(50).getAttribute('name')") === 'LAYOUT', 'saved into a free slot');
  ok(ev('macAt(5) !== null') && ev("sel.getAttribute('index')") === '50', 'original kept, the copy is open');
  ev('moveTo(7)');
  ok(ev("macAt(7).getAttribute('name')") === 'LAYOUT' && ev("macAt(50).getAttribute('name')") === 'CASC', 'move into an occupied slot swaps');
  ev('moveTo(60)');
  ok(ev('macAt(60) !== null && macAt(7) === null'), 'move into a free slot leaves the old one empty');
  ev('clearSlot()');
  ok(ev('macAt(60) === null') && ev('macAt(0) !== null && macAt(5) !== null'), 'clear removes only that macro');
  ok(ev("[...doc.querySelectorAll('Macro')].length") === 3, 'no empty element left behind');

  section('export');
  const out = ev('exportText()');
  const order = [...out.matchAll(/<Macro index="(\d+)"/g)].map(m => +m[1]);
  ok(order.every((v, i) => i === 0 || v > order[i - 1]), 'macros export in slot order: ' + order.join(','));
  ok(/<MacroControl/.test(out), 'MacroControl kept');
  done();
})().catch(crash);
