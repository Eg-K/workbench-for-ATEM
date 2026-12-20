/* Workbench for ATEM — run every test suite.
     cd tests && npm install && node run_tests.js
   Optional: REAL_POOL=/path/to/pool.xml (a real ATEM Software Control file). */
const { execFileSync } = require('child_process');
const path = require('path');
const suites = ['t_slots.js', 't_regress.js', 't_0110.js', 't_0120.js', 't_0121.js','t_look.js', 't_pool.js'];
let bad = 0;
for (const s of suites){
  console.log('\n──────── ' + s + ' ────────');
  try { process.stdout.write(execFileSync(process.execPath, [path.join(__dirname, s)], { encoding: 'utf8', env: process.env })); }
  catch (e){ bad++; process.stdout.write(e.stdout || ''); console.log('SUITE FAILED: ' + s); }
}
console.log(bad ? '\n' + bad + ' suite(s) failed' : '\nall suites passed');
process.exit(bad ? 1 : 0);
