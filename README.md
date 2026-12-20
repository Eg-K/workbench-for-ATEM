# Workbench for ATEM

A visual editor for SuperSource layouts in the macros of Blackmagic ATEM Constellation switchers.

Workbench opens a file saved in ATEM Software Control, shows the SuperSource boxes on the frame, and exports your edits as a new XML file. You load that file back into ATEM Software Control (File → Restore, with Macros ticked). Workbench never changes the original file. It is a single web page: it opens in Safari, nothing to install.

**Bridge for ATEM** is an optional bridge program between Workbench and the switcher over the network. It reads macros from the switcher, makes backups, restores and clears slots, and watches for changes. It starts with a double-click; you work with the switcher from the **Switcher** panel inside Workbench.

Current versions: **Workbench for ATEM 0.12.3** and **Bridge for ATEM 0.12.3**. Until 0.12.2 they were called ATEM Workbench and ATEM Bridge.

> **Trial versions.** So far they have been tried only on an ATEM 2 M/E Constellation HD (protocol 2.32), in Safari on a Mac. Other models, Windows and other browsers are untested. **The bridge writes to the switcher: use it only with a switcher that is not on air, and make a backup first.** The bridge refuses to connect to a switcher marked `"onAir": true` in its settings.

Workbench for ATEM and Bridge for ATEM are an independent project. It is not affiliated with, endorsed by or supported by Blackmagic Design. ATEM and ATEM Software Control are trademarks of Blackmagic Design.

## What is in the folder

```
workbench-for-atem/
  workbench_for_atem_0.12.3.html  ← Workbench
  Start bridge.command            ← Mac: double-click to start the bridge
  Start bridge.bat                ← Windows: the same
  start-bridge.js                 ← the shared part of both launchers
  bridge_for_atem_0.12.3/         ← the bridge (instructions: README.md inside)
  tests/                          ← automated Workbench tests
  CHANGELOG.md                    ← what changed in Workbench
  LICENSE                         ← MIT
  README.md                       ← this file
  atem_bridge_data/               ← appears by itself: switcher address, backups, logs
```

New versions are added next to the old ones as new files and folders (`workbench_for_atem_0.12.4.html`, `bridge_for_atem_0.12.4/`), so you can always go back. The launcher and the bridge pick the newest version by the number.

## Getting started

### Workbench only, without a switcher

Double-click `workbench_for_atem_0.12.3.html`. It opens in Safari. Click **Open XML…** and choose a file saved in ATEM Software Control (File → Save As). If it is a full switcher state, Workbench offers to choose the `ATEM Media Pool` folder next to the file: then the stills from the media pool show in the boxes.

**Save and Export XML are different things.**
- **Save** keeps the macro only in this page. Nothing is written to disk.
- **Export XML** downloads a new file, for example `studio_edited_wb0123.xml` (from a full state — `…_macros_wb0123.xml`, macros only). The original file stays as it was. This new file is the one you load into ATEM Software Control.
- Slots that are saved but not exported yet have a yellow bar on the left in the list, and the header says "not exported". Before Open XML, New file, dropping another file, and closing the page, Workbench asks whether to export them.

**The ⧉ Program window** opens locked — it is a monitor, and it is easy to move a box there by accident. The L key unlocks it for editing.

### With a switcher, through the bridge

1. **Once:** install Node.js — the LTS installer from nodejs.org.
2. **Once, on a Mac:** allow the downloaded folder to run. In the Terminal type `xattr -dr com.apple.quarantine ` (with a space at the end), drag this folder into the Terminal window and press Enter.
3. Double-click **`Start bridge.command`** (Mac) or **`Start bridge.bat`** (Windows). The first start needs the internet: the launcher installs the bridge libraries (about a minute). Then a Terminal window with the bridge opens, and Workbench opens in a separate Safari window (the first time macOS asks whether the Terminal may control Safari — allow it). The Terminal can be minimised: link, the switcher's macro bank, backup, restore and clearing are in the **Switcher** panel on the right in Workbench.
4. **To try it without hardware:** `node start-bridge.js --demo` in this folder starts the bridge with a fake switcher.

The switcher address in the bridge settings is the Blackmagic factory default, `192.168.10.240`. If your switcher has another address, change it in `atem_bridge_data/config.json` (created at the first start) and restart the bridge. Network setup, computer sleep and Windows are covered in `bridge_for_atem_0.12.3/README.md`.

## Versions

- Each version is a separate file or folder, and they all sit side by side.
- The bridge and Workbench work together when the first two numbers match: bridge 0.12 with Workbench 0.12. The last number is for fixes and may differ.
- What changed: `CHANGELOG.md` for Workbench, `bridge_for_atem_0.12.3/CHANGELOG.md` for the bridge.

## Reporting problems

Please open an issue on GitHub (the Issues tab of this repository; a free GitHub account is needed). Include:

- the Workbench and bridge versions, your switcher model and firmware, your computer and browser;
- what you did, what you expected and what happened;
- for the bridge: the log `atem_bridge_data/logs/bridge_DATE.log`.

Do not attach XML files or logs from a switcher you use on air without checking them first: they contain your macro names, input names and the switcher's address.

## Tests (for development)

- Workbench: `cd tests`, then `npm install` and `npm test` — 306 checks in jsdom. With a real switcher file: `REAL_POOL=/path/to/file.xml npm test`. That test checks that unedited macros come out of the export unchanged, operation for operation.
- Bridge: `cd bridge_for_atem_0.12.3`, then `npm install` and `npm test` — 68 tests on a fake switcher.

## License

MIT — see `LICENSE`.
