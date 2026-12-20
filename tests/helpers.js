/* Shared test helpers for Workbench for ATEM.
   The tests load the newest workbench_for_atem_X.Y.Z.html from the folder above this
   one (or the file named in WB_FILE) into jsdom and drive it like a user would. */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
function newestWorkbench(){
  if (process.env.WB_FILE) return path.resolve(process.env.WB_FILE);
  const files = fs.readdirSync(ROOT).filter(f => /^workbench_for_atem_\d+\.\d+\.\d+\.html$/.test(f));
  if (!files.length) throw new Error('no workbench_for_atem_X.Y.Z.html next to the tests folder');
  const ver = f => f.match(/(\d+)\.(\d+)\.(\d+)/).slice(1).map(Number);
  files.sort((a, b) => { const x = ver(a), y = ver(b); return x[0]-y[0] || x[1]-y[1] || x[2]-y[2]; });
  return path.join(ROOT, files[files.length - 1]);
}
const FILE = newestWorkbench();
const HTML = fs.readFileSync(FILE, 'utf8');
const VERSION = (HTML.match(/const APP_VERSION = '([\d.]+)'/) || [])[1];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const mkStore = () => { const s = {}; return {
  getItem: k => k in s ? s[k] : null, setItem: (k, v) => { s[k] = String(v); }, removeItem: k => { delete s[k]; } }; };

/* the program window, when a test opens one — a second jsdom window */
const popup = { child: null };
async function boot(opts = {}){
  const store = opts.store || mkStore();
  const d = new JSDOM(HTML, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://wb.test/',
    beforeParse(w){
      Object.defineProperty(w, 'localStorage', { value: store, configurable: true });
      if (opts.bridge) w.AtemBridge = opts.bridge(w);   /* 0.12: a fake bridge client for the Switcher panel */
      w.open = () => {
        if (opts.blockPopups) return null;
        if (!popup.child || popup.child.closed)
          popup.child = new JSDOM('<!doctype html><html><head></head><body></body></html>',
            { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://wb.test/' }).window;
        Object.defineProperty(popup.child, 'opener', { value: w, configurable: true, writable: true });
        return popup.child;
      };
    } });
  const w = d.window;
  w.confirm = () => true;
  w.HTMLDialogElement.prototype.showModal = function(){ this.open = true; };
  w.HTMLDialogElement.prototype.close = function(){ this.open = false; };
  await sleep(320);
  w.ev = s => w.eval(s);
  w.$ = id => w.document.getElementById(id);
  w.openText = (text, name = 'test.xml') => w.openFile({ name, text: () => Promise.resolve(text) });
  return w;
}

let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? '  ok   ' : '  FAIL ') + m); };
const section = t => console.log('\n== ' + t + ' ==');
const done = () => { console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0); };
const crash = e => { console.error('CRASH', e); process.exit(1); };

/* invented test data — no studio files in the repository */
const POOL = (product, extra = '') => `<?xml version="1.0" encoding="UTF-8"?>
<Profile majorVersion="2" minorVersion="1" product="${product}">
    <MacroPool>
        <Macro index="5" name="LAYOUT" description="">
            <Op id="SuperSourceV2BoxEnable" superSource="0" boxIndex="0" enable="True"/>
            <Op id="SuperSourceV2BoxInput" superSource="0" boxIndex="0" input="Camera5"/>
            <Op id="SuperSourceV2BoxXPosition" superSource="0" boxIndex="0" xPosition="-8"/>
            <Op id="SuperSourceV2BoxEnable" superSource="0" boxIndex="1" enable="True"/>
            <Op id="SuperSourceV2BoxInput" superSource="0" boxIndex="1" input="Camera5"/>
            <Op id="SuperSourceV2BoxEnable" superSource="0" boxIndex="2" enable="False"/>
        </Macro>
        <Macro index="9" name="OTHER" description="">
            <Op id="SuperSourceV2BoxEnable" superSource="0" boxIndex="0" enable="True"/>
        </Macro>${extra}
    </MacroPool>
</Profile>
`;
const BOX = (i, en, inp, x = 0, y = 0, sz = 0.5, crop = false) =>
  `<Box index="${i}" enabled="${en ? 'True' : 'False'}" inputSource="${inp}" xPosition="${x}" yPosition="${y}" size="${sz}" ` +
  `cropped="${crop ? 'True' : 'False'}" cropTop="0" cropBottom="0" cropLeft="0" cropRight="0"/>`;
const STATE = (product, macros, boxes) => `<?xml version="1.0" encoding="UTF-8"?>
<Profile majorVersion="2" minorVersion="1" product="${product}">
  <Settings><Inputs>
    <Input id="5" longName="Camera Left" shortName="CL"/><Input id="7" longName="PC-1" shortName="PC1"/>
    <Input id="21" longName="Camera 5" shortName="C5"/><Input id="2" longName="Wide Shot" shortName="WS"/>
  </Inputs></Settings>
  <ColorGenerators>
    <ColorGenerator index="0" hue="50" saturation="100" luma="50"/>
    <ColorGenerator index="1" hue="27" saturation="100" luma="50"/>
  </ColorGenerators>
  <SuperSources>
    <SuperSource index="0" artFillInput="0" artKeyInput="0" artOption="Background" artPreMultiplied="False" artClip="50" artGain="50" artInvertKey="False"><Boxes>
      ${boxes || [0,1,2,3].map(i => BOX(i, i < 2, i === 0 ? 21 : 2)).join('\n      ')}
    </Boxes></SuperSource>
  </SuperSources>
  <MacroPool>${macros}
  </MacroPool>
  <MacroControl loop="False"/>
</Profile>`;

module.exports = { FILE, VERSION, boot, popup, mkStore, sleep, ok, section, done, crash, POOL, STATE, BOX, fs, path };
