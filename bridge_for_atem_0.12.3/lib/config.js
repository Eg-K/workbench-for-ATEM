'use strict';
// Bridge settings.
//
// Settings and backups live NOT in the version folder but in the shared atem_bridge_data folder next to it.
// That way, moving to a new version (version folders sit side by side) does not mean typing the switcher
// address again, and backups do not scatter across versions.

const fs = require('fs');
const path = require('path');
const { BridgeError } = require('./util');

const DEFAULT_CONFIG = {
  _comment: 'Bridge for ATEM settings. Change the values to the right of the colon. Restart the bridge after editing.',
  switchers: [
    {
      id: 'test-2me',
      name: 'Test 2 M/E HD',
      address: '192.168.10.240',
      onAir: false,
    },
  ],
  idleMinutes: 10,
  connectTimeoutSeconds: 10,
  slotNumberBase: 0,
  limitTestMax: 12,
  web: {
    enabled: true,
    listen: '127.0.0.1',
    port: 8787,
    password: '',
    workbenchFile: '',
    openIn: 'safari-window',
  },
  _fields: {
    switchers: 'List of switchers. address — the switcher IP address (192.168.10.240 is the Blackmagic factory default). onAir: true marks an on-air switcher — in these trial versions the bridge does not connect to it at all.',
    idleMinutes: 'After how many idle minutes the bridge closes the connection by itself.',
    connectTimeoutSeconds: 'How long to wait for the switcher to answer when connecting. No answer means a pause, not repeated attempts.',
    slotNumberBase: 'Where slot numbers on screen start: 0 — as in the XML file and in Workbench (the default), 1 — as in Bitfocus Companion.',
    limitTestMax: 'Upper bound of the connection-limit test: the test never opens more connections than this.',
    web: 'Web panel and access for Workbench. listen 127.0.0.1 — this computer only; ' +
      '0.0.0.0 — from the network, then a password is required. workbenchFile — which Workbench file to serve; ' +
      'empty — the newest workbench_for_atem…html in the folder next to the bridge folders. ' +
      'openIn — how to open Workbench when started with --open: safari-window — a separate Safari window ' +
      '(an already open Workbench window is just brought to the front), default — the default browser.',
  },
};

function defaultDataDir(appDir) {
  return path.resolve(appDir, '..', 'atem_bridge_data');
}

function loadConfig(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'config.json');
  let created = false;
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, JSON.stringify(DEFAULT_CONFIG, null, 2) + '\n', 'utf8');
    created = true;
  }
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new BridgeError('BAD_CONFIG', `Cannot read the settings file ${file}: ${e.message}. ` +
      'Check the commas and quotes, or delete the file — the bridge will create a new one.');
  }
  const config = { ...DEFAULT_CONFIG, ...raw };
  // Nested web settings get default values: a file from version 0.1 does not have them.
  config.web = { ...DEFAULT_CONFIG.web, ...(raw.web || {}) };
  config._fields = DEFAULT_CONFIG._fields;
  const port = Number(config.web.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new BridgeError('BAD_CONFIG', `In ${file}: web.port must be a number from 1 to 65535.`);
  }
  config.web.port = port;
  if (!Array.isArray(config.switchers) || config.switchers.length === 0) {
    throw new BridgeError('BAD_CONFIG', `In ${file} there is no switcher (switchers is empty).`);
  }
  const ids = new Set();
  for (const sw of config.switchers) {
    if (!sw.id || !sw.name || !sw.address) {
      throw new BridgeError('BAD_CONFIG', `In ${file} a switcher is missing id, name or address.`);
    }
    if (ids.has(sw.id)) throw new BridgeError('BAD_CONFIG', `In ${file} two switchers have the id "${sw.id}".`);
    ids.add(sw.id);
    sw.onAir = sw.onAir === true;
  }
  if (![0, 1].includes(config.slotNumberBase)) config.slotNumberBase = 0;
  // 0.12.1: numbers are checked. idleMinutes = 0 closed the connection after every operation, and before
  // the next one the bridge waited 20 s; text instead of a number gave NaN and unpredictable pauses.
  const num = (key, min, max, what) => {
    const v = Number(config[key]);
    if (!Number.isFinite(v) || v < min || v > max) {
      throw new BridgeError('BAD_CONFIG', `In ${file}: ${key} — ${what}, a number from ${min} to ${max} (now: ${JSON.stringify(config[key])}).`);
    }
    config[key] = v;
  };
  num('idleMinutes', 0.5, 240, 'idle minutes before the connection is closed');
  num('connectTimeoutSeconds', 2, 60, 'seconds to wait for the switcher to answer');
  num('limitTestMax', 1, 50, 'the largest number of connections in the limit test');
  config.limitTestMax = Math.round(config.limitTestMax);
  return { config, file, created };
}

module.exports = { DEFAULT_CONFIG, defaultDataDir, loadConfig };
