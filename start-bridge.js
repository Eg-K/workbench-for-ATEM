#!/usr/bin/env node
'use strict';
// Bridge for ATEM launcher — the shared part of "Start bridge.command" (Mac) and "Start bridge.bat" (Windows).
//
//   node start-bridge.js            the newest bridge version next to this file, Workbench opens by itself
//   node start-bridge.js 0.12.3     a specific version (folder bridge_for_atem_0.12.3)
//   node start-bridge.js --demo     a fake switcher, no hardware
//
// What it does:
//   1. finds the newest bridge_for_atem_X.Y.Z folder (numbers compared as numbers: 0.12.0 is newer than 0.2.0);
//      folders with the older name atem_bridge_X.Y.Z count too;
//   2. if a bridge is already running, only opens Workbench — two bridges would mean two
//      connections to the switcher;
//   3. on the first start installs the bridge libraries (npm install, needs the internet);
//   4. starts the bridge with --open; on a Mac keeps the computer from idle sleep while it runs.

const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('child_process');

const ROOT = __dirname;
const args = process.argv.slice(2);
const wanted = args.find((a) => /^\d+\.\d+\.\d+$/.test(a));
const passOn = args.filter((a) => a !== wanted);

function fail(text) {
  console.error('\n' + text);
  process.exit(1);
}

const major = Number(process.versions.node.split('.')[0]);
if (major < 18) fail(`Node.js ${process.versions.node} is too old. Install the LTS version from https://nodejs.org and start again.`);

// ---------- which bridge ----------
const FOLDER = /^(bridge_for_atem|atem_bridge)_(\d+)\.(\d+)\.(\d+)$/;   // the new name and the one before 0.12.3
const ver = (name) => name.match(FOLDER).slice(2).map(Number);
const folders = fs.readdirSync(ROOT, { withFileTypes: true })
  .filter((d) => d.isDirectory() && FOLDER.test(d.name))
  .map((d) => d.name)
  .sort((a, b) => { const x = ver(a), y = ver(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || (a.startsWith('bridge_for_atem') ? 1 : -1); });
if (!folders.length) fail('No bridge_for_atem_X.Y.Z folder was found next to this launcher.');
const folder = wanted ? folders.filter((f) => ver(f).join('.') === wanted).pop() : folders[folders.length - 1];
if (!folder) fail(`There is no bridge version ${wanted}. Available: ${folders.join(', ')}.`);
const bridgeDir = path.join(ROOT, folder);

// ---------- settings the launcher needs: port, how to open Workbench ----------
function readWeb() {
  const dir = passOn.includes('--demo') ? path.join(ROOT, 'atem_bridge_data', 'demo') : path.join(ROOT, 'atem_bridge_data');
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
    return Object.assign({ enabled: true, port: 8787, openIn: 'safari-window' }, cfg.web || {});
  } catch (e) {
    return { enabled: true, port: 8787, openIn: 'safari-window' };
  }
}

// Is a bridge already answering on this port? Its client script is a reliable sign.
function bridgeRunning(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/bridge-client.js', timeout: 1500 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { if (body.length < 4000) body += c; });
      res.on('end', () => resolve(res.statusCode === 200 && body.includes('AtemBridge')));
    });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

function openUrl(url, openIn) {
  let cmd, cmdArgs;
  if (process.platform === 'darwin') { cmd = 'open'; cmdArgs = openIn === 'default' ? [url] : ['-a', 'Safari', url]; }
  else if (process.platform === 'win32') { cmd = 'cmd'; cmdArgs = ['/c', 'start', '', url]; }
  else { cmd = 'xdg-open'; cmdArgs = [url]; }
  const p = spawn(cmd, cmdArgs, { stdio: 'ignore', detached: true });
  p.on('error', () => console.log(`Open in a browser: ${url}`));
  p.unref();
}

// ---------- libraries ----------
function ensureLibraries() {
  if (fs.existsSync(path.join(bridgeDir, 'node_modules', 'atem-connection'))) return;
  console.log(`First start of ${folder}: installing the bridge libraries (needs the internet, about a minute)…`);
  const r = spawnSync('npm', ['install', '--no-audit', '--no-fund'], { cwd: bridgeDir, stdio: 'inherit', shell: true });
  if (r.status !== 0) {
    fail('Could not install the libraries. Connect to the internet and start again.\n' +
      `By hand: open a terminal in the folder ${folder} and run: npm install`);
  }
}

// ---------- start ----------
(async () => {
  const web = readWeb();
  if (web.enabled !== false && await bridgeRunning(Number(web.port) || 8787)) {
    const url = `http://localhost:${Number(web.port) || 8787}/workbench`;
    console.log('The bridge is already running in another window — opening Workbench.');
    console.log('A second bridge must not start: two bridges mean two connections to the switcher.');
    openUrl(url, web.openIn);
    return;
  }
  ensureLibraries();

  console.log(`Starting ${folder}…\n`);
  const child = spawn(process.execPath, ['bridge.js', '--open', ...passOn], { cwd: bridgeDir, stdio: 'inherit' });

  // Mac: no idle sleep while the bridge runs — sleep breaks the link to the switcher.
  if (process.platform === 'darwin') {
    const awake = spawn('caffeinate', ['-i', '-w', String(child.pid)], { stdio: 'ignore' });
    awake.on('error', () => {});
  }

  // Ctrl+C reaches the bridge directly (same terminal); the launcher just waits for it to finish.
  process.on('SIGINT', () => {});
  process.on('SIGTERM', () => child.kill('SIGTERM'));
  child.on('exit', (code, signal) => process.exit(code === null ? (signal ? 1 : 0) : code));
  child.on('error', (e) => fail(`Could not start the bridge: ${e.message}`));
})();
