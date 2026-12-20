/* A real pool from ATEM Software Control, if you have one at hand:
     REAL_POOL=/path/to/file.xml node tests/t_pool.js
   Without it this suite skips. Real studio files are NOT kept in the repository.
   The guarantee: every macro the editor did not edit comes out of the export
   operation-for-operation identical to the file that went in. */
const { boot, ok, section, done, crash, fs } = require('./helpers');
const RP = process.env.REAL_POOL;
if (!RP || !fs.existsSync(RP)){ console.log('  skipped — set REAL_POOL to an ATEM Software Control XML'); process.exit(0); }
const REAL = fs.readFileSync(RP, 'utf8');

(async () => {
  const w = await boot(), ev = w.ev;
  await w.openText(REAL, require('path').basename(RP));
  const n = ev('macs().length');
  section(`real pool: ${n} macros, ${ev('model.name')}`);
  ok(n > 0, 'macros found');
  let threw = 0;
  for (let i = 0; i < 100; i++){ try { ev(`openSlot(${i})`); } catch(e){ threw++; console.log('   threw at', i, e.message); } }
  ok(threw === 0, 'every slot opens');
  ok(ev('macs().length') === n, 'browsing every slot created nothing');
  ok(w.document.getElementById('err').style.display !== 'block', 'no error panel');
  const P = new w.DOMParser();
  const ops = x => { const D = P.parseFromString(x, 'application/xml'), o = {};
    for (const m of D.querySelectorAll('MacroPool > Macro')) o[m.getAttribute('index')] = (m.getAttribute('name') || '') + '|' +
      [...m.querySelectorAll('Op')].map(q => [...q.attributes].map(a => a.name + '=' + a.value).sort().join('|')).join(';');
    return o; };
  const A = ops(REAL), B = ops(ev('exportText()'));
  const diff = Object.keys(A).filter(k => A[k] !== B[k]);
  ok(Object.keys(A).length === Object.keys(B).length && diff.length === 0,
     'export identical operation-for-operation' + (diff.length ? ' — differs: ' + diff.join(',') : ''));
  done();
})().catch(crash);
