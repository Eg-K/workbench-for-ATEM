'use strict';
// Macro backups.
//
// One backup is one folder: atem_bridge_data/backups/2026-10-20_14-03-12_test-2me/
//   manifest.json   — inventory: switcher, firmware, slots, names, descriptions, sizes, checksums
//   slots.txt       — the same inventory as plain text, for reading by eye
//   macro_047.bin   — the bytes of the macro in slot index 47, exactly as the switcher gave them
//
// For now a backup is restored by the bridge itself (byte for byte).
// Restoring through ATEM Software Control will come together with a bytes ↔ XML converter.

const fs = require('fs');
const path = require('path');
const { BridgeError, sha256, stamp, slotLabel } = require('./util');

const FORMAT = 'atem-bridge-backup';
const FORMAT_VERSION = 1;

function backupsRoot(dataDir) {
  return path.join(dataDir, 'backups');
}

function macroFileName(index) {
  return `macro_${String(index).padStart(3, '0')}.bin`;
}

/**
 * Saves a backup.
 * @param slots [{index, name, description, data: Buffer}]
 * @param kind  'full' | 'before-write' | 'before-restore' | 'before-clear'
 */
function saveBackup(dataDir, { switcher, info, slots, kind, bridgeVersion, base = 1, now = new Date() }) {
  const root = backupsRoot(dataDir);
  fs.mkdirSync(root, { recursive: true });
  let folderName = `${stamp(now)}_${switcher.id}${kind && kind !== 'full' ? `_${kind}` : ''}`;
  let folder = path.join(root, folderName);
  for (let n = 2; fs.existsSync(folder); n++) folder = path.join(root, `${folderName}_${n}`);
  fs.mkdirSync(folder);

  const entries = [];
  for (const s of [...slots].sort((a, b) => a.index - b.index)) {
    const file = macroFileName(s.index);
    fs.writeFileSync(path.join(folder, file), s.data);
    entries.push({
      index: s.index,
      name: s.name || '',
      description: s.description || '',
      size: s.data.length,
      sha256: sha256(s.data),
      file,
    });
  }

  const manifest = {
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    kind: kind || 'full',
    bridgeVersion,
    createdAt: now.toISOString(),
    switcher: { id: switcher.id, name: switcher.name, address: switcher.address },
    device: {
      productIdentifier: info.productIdentifier,
      model: info.model,
      apiVersion: info.apiVersion,
      macroCount: info.macroCount,
    },
    slots: entries,
  };
  fs.writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  const lines = [
    `Macro backup — ${manifest.kind}`,
    `Switcher: ${switcher.name} (${switcher.address}), ${info.productIdentifier}`,
    `Created: ${now.toLocaleString('en-GB')}, bridge ${bridgeVersion}`,
    `Macros: ${entries.length}`,
    '',
    ...entries.map((e) => `${slotLabel(e.index, base)}  ${e.name}${e.description ? ` — ${e.description}` : ''}  (${e.size} bytes)`),
    '',
  ];
  fs.writeFileSync(path.join(folder, 'slots.txt'), lines.join('\n'), 'utf8');
  return { folder, manifest };
}

/** List of backups, newest first. */
function listBackups(dataDir) {
  const root = backupsRoot(dataDir);
  if (!fs.existsSync(root)) return [];
  const result = [];
  for (const name of fs.readdirSync(root)) {
    const folder = path.join(root, name);
    const mf = path.join(folder, 'manifest.json');
    if (!fs.existsSync(mf)) continue;
    try {
      const manifest = JSON.parse(fs.readFileSync(mf, 'utf8'));
      if (manifest.format !== FORMAT) continue;
      result.push({ folder, name, manifest });
    } catch {
      // skip a damaged inventory — loadBackup reports it if the backup is chosen by hand
    }
  }
  return result.sort((a, b) => (a.name < b.name ? 1 : -1));
}

/** Loads a backup and checks the checksums of all its files. */
function loadBackup(folder) {
  const mf = path.join(folder, 'manifest.json');
  if (!fs.existsSync(mf)) throw new BridgeError('BAD_BACKUP', `The folder ${folder} has no manifest.json`, 'backup-no-manifest');
  const manifest = JSON.parse(fs.readFileSync(mf, 'utf8'));
  if (manifest.format !== FORMAT || manifest.formatVersion !== FORMAT_VERSION) {
    throw new BridgeError('BAD_BACKUP', `Folder ${folder}: unknown backup format`, 'backup-format');
  }
  const slots = manifest.slots.map((e) => {
    const file = path.join(folder, e.file);
    if (!fs.existsSync(file)) throw new BridgeError('BAD_BACKUP', `The backup has no file ${e.file}`, 'backup-missing-file', { file: e.file });
    const data = fs.readFileSync(file);
    if (data.length !== e.size || sha256(data) !== e.sha256) {
      throw new BridgeError('BAD_BACKUP', `File ${e.file} in the backup is damaged: the checksum does not match`, 'backup-corrupt', { file: e.file });
    }
    return { ...e, data };
  });
  return { manifest, slots };
}

module.exports = { saveBackup, listBackups, loadBackup, backupsRoot, macroFileName, FORMAT, FORMAT_VERSION };
