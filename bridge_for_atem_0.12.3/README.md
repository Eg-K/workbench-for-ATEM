# Bridge for ATEM 0.12.3 — trial version

A bridge program between Workbench for ATEM and an ATEM switcher. Until 0.12.2 it was called ATEM Bridge, and Workbench was called ATEM Workbench. So far it has been tried only on an ATEM 2 M/E Constellation HD used as a test switcher. The bridge reads macros, saves them to a backup and writes them back, watches the switcher, and opens Workbench in the browser at http://localhost:8787/workbench.

> **Use a switcher that is not on air.** The bridge writes to the switcher. Try it on a test switcher, and make a backup first.

**What it does:**

- shows whether the connection to the switcher is open right now, and names the reason when it drops;
- lists the macros;
- backs up all macros;
- writes a macro into a slot and checks the write by reading it back;
- restores slots from a backup;
- clears slots;
- watches the switcher for changes;
- measures the connection limit;
- shows a web panel in the browser: link state, macro bank, backup, log;
- serves Workbench at the bridge address — the newest version found next to it, and any other one by link;
- works from Workbench: the **Switcher** panel — link, the switcher's macro bank, backup, restore, clearing a slot, log, stopping the bridge.

**New in 0.12.3:** the new names — Bridge for ATEM and Workbench for ATEM, with new file and folder names (`bridge_for_atem_…/`, `workbench_for_atem_…html`). Files and folders with the old names are still found; the data folder `atem_bridge_data` did not change.

**New in 0.12.2:** everything is in English — the Terminal menu and log, the web panel, error texts and these instructions. The launchers are now called `Start bridge.command` and `Start bridge.bat`.

**Fixed in 0.12.1** (details in CHANGELOG.md):

- **Disconnect, Stop bridge, menu item 2 and Ctrl+C no longer break an operation halfway.** The connection is closed in the shared queue: whatever is already running (backup, restore, clear) finishes first. While the bridge works with the switcher, Stop bridge answers "busy", and the button in Workbench waits. Ctrl+C waits up to a minute; a second Ctrl+C quits at once.
- **The connection-limit test (item 9)** forbids other operations with the switcher while it runs — the browser gets a "busy" answer instead of opening an extra connection.
- **Disconnect during a connect** cancels the connect instead of counting it as a failure and starting a pause.
- A time limit for deleting a slot and writing a name (10 s) — a silent switcher no longer hangs the queue.
- API errors carry a `key` field — the exact reason (see the API section). Workbench writes its own text from it.
- The web panel uses the colours of ATEM Software Control, dark only.

**New in 0.12.0:**

- **The Switcher panel in Workbench.** Everything needed for working with the switcher is in the Workbench window; the Terminal can be minimised. The write test and the connection-limit test stay in the Terminal: they are rare diagnostics.
- **Restore and clear from the browser** — in two steps, as in the Terminal: the bridge reads the switcher and shows a review, the person types a number by hand (the number of slots or the slot number), and only then does the bridge write. The bridge checks the number itself as well.
- **Stopping the bridge** with a button in Workbench.
- **A separate Safari window.** The bridge opens Workbench in a new window, not as a tab. If Workbench is already open, the bridge brings that window to the front.
- **A list of Workbench versions** next to the bridge — any of them opens through the bridge.

**Not there yet:**

- writing a macro built in Workbench straight into the switcher — a separate line of development;
- converting macros to XML and back (a backup keeps the bytes exactly as the switcher gives them);
- media pool images;
- on-air switchers: if a switcher has `"onAir": true` in the settings, the bridge does not connect to it at all.

**Versions.** Bridge and Workbench numbers go together: bridge 0.12.x works with Workbench 0.12.x — the first two numbers match. Version folders sit side by side and all share one data folder, `atem_bridge_data`. **Never run two bridge versions at once:** that means two connections to the switcher. The second one sees the web panel port in use and refuses to start.

---

## 1. Preparation (once, with the internet on)

**Node.js.** Download the LTS installer from nodejs.org (.pkg for Mac, .msi for Windows) and install it. To check, in the Terminal:

```
node -v
```

It should show v18 or newer.

**Project folder.** All versions sit side by side:

```
workbench-for-atem/
  Start bridge.command            ← Mac: double-click
  Start bridge.bat                ← Windows: double-click
  start-bridge.js                 ← the shared part of both
  workbench_for_atem_0.12.3.html
  bridge_for_atem_0.12.3/         ← this version
  atem_bridge_data/               ← settings, backups, logs; appears at the first start
```

The `atem_bridge_data` folder is shared by all bridge versions. If you already have one from earlier versions, copy it here as a whole: the bridge picks up the switcher address and the backups.

**Mac: allow it to run.** macOS marks everything downloaded from the internet and does not let such files run with a double-click. Remove the mark once from the whole folder. In the Terminal type `xattr -dr com.apple.quarantine ` (with a space at the end), drag the project folder into the Terminal window and press Enter.

Another way: double-click `Start bridge.command` and get refused. Then open System Settings → Privacy & Security and click "Open Anyway" at the bottom.

**Libraries** are not included in the folder; the first start installs them itself (needs the internet, about a minute). By hand it is the same as `npm install` in the bridge folder.

## 2. Network: Mac and switcher directly by cable

You need an Ethernet cable. An ordinary one will do, no crossover needed. The addresses are set by hand, because nobody hands them out automatically in such a pair.

**Switcher.** In ATEM Setup (switcher connected by USB), in the network settings, or in the menu on the switcher's own screen.
- Address: static, for example `192.168.10.240` — the Blackmagic factory default.
- Subnet mask: `255.255.255.0`.

**Mac.** System Settings → Network → Ethernet (or a USB adapter) → Details → TCP/IP.
- Configure IPv4: Manually.
- IP address: any free address in the same network as the switcher — `192.168.10.x`, where x is from 2 to 254 and not the switcher's own number.
- Subnet mask: `255.255.255.0`.
- Router: leave empty.

**Check.** ATEM Software Control on this Mac should see the switcher. You can also run `ping` with the switcher address in the Terminal (stop with Ctrl+C).

If the switcher and the computer are connected directly and nobody set the addresses, they may agree by themselves — addresses like `169.254.x.x`. That works too: find the switcher address in ATEM Setup and enter it in the settings.

If the switcher address is different, correct it in `atem_bridge_data/config.json` (the file appears after the first start) and restart the bridge.

## 3. Starting

**Double-click** `Start bridge.command` (Mac) or `Start bridge.bat` (Windows). A Terminal window with the bridge opens, and Workbench opens in a separate Safari window. If a Workbench window is already open, the bridge brings it to the front. If the bridge is already running, the launcher only opens Workbench. The Terminal can be minimised: work with the switcher happens in the Switcher panel in Workbench. Closing the Terminal window stops the bridge.

**The first time** macOS asks: "Terminal wants to control Safari". Allow it — otherwise Workbench opens as a tab. To change the decision: System Settings → Privacy & Security → Automation → Terminal → Safari. To open in the default browser instead: `web.openIn: "default"` in the settings. The launcher starts the newest bridge version found next to it.

On a Mac, while the bridge is started this way, the computer does not go to sleep from idle. A closed laptop lid still puts it to sleep — see section 7.

**By hand from the Terminal.** Type `cd ` (with a space), drag the `bridge_for_atem_0.12.3` folder into the window and press Enter. Then:

```
node bridge.js
```

With `--open` the bridge opens Workbench in the browser itself.

The launcher can start another bridge version too: `node start-bridge.js 0.12.1` in the project folder.

**Demo mode without a switcher** — try every menu item on a fake switcher:

```
node bridge.js --demo
```

The same from the project folder: `node start-bridge.js --demo`.

**Local network permission.** The first time the switcher is reached, macOS may ask whether the Terminal may find devices on the local network. Allow it. If you refused by accident: System Settings → Privacy & Security → Local Network → turn on Terminal.

**Quitting** — item 0, Ctrl+C, Ctrl+D or the **Stop bridge…** button in Workbench. In all cases the connection is closed cleanly. Since 0.12.1 the bridge first waits for an operation already running (at most a minute); a second Ctrl+C quits at once.

## 4. What is on the screen

Above the menu there is always a status line:

- `● Connection OPEN — switcher model, closes when idle in …` — the link is up. After 10 minutes without work the bridge closes the connection by itself. The time is changed in the settings, `idleMinutes`.
- `◌ Connecting…` — connecting.
- `○ Connection CLOSED — the bridge connects by itself when needed` — no link. Any item that needs the switcher connects by itself.
- `○ Connection CLOSED — pause after the switcher did not answer, N s left` — the switcher did not answer. The bridge deliberately does not retry at once. The pauses grow: 15 s, 30 s, 1 min, 2 min, 5 min.

Events (open, closed, lost) appear in the log with the time, even while you press nothing. Everything shown on the screen is also written to `atem_bridge_data/logs/bridge_YYYY-MM-DD.log`.

If the link drops, the log shows a "Connection LOST" line with the reason:

- "the computer was inactive for N s (sleep or pause)" — the computer slept, the switcher is not to blame;
- "the switcher sent no data for N s" — the cable, the switcher's power or the network.

After a drop the bridge does **not reconnect by itself** — that way it does not breed "ghost" connections on the switcher. It connects at the next operation. If the previous connection closed less than 20 seconds ago, the bridge waits first: the switcher frees the old connection's place within up to 15 seconds.

## 5. Menu items

1. **Connect and check the link.** Shows the model, the protocol version, the number of slots, M/Es and SuperSources.
2. **Disconnect.** Closes the connection cleanly.
3. **List macros.** Shows used slots with names and descriptions, and empty ones on one line. Slot numbers start at 0, as in the XML file and in Workbench. Bitfocus Companion shows the same slots one higher; to number them as in Companion, set `"slotNumberBase": 1` in the settings.
4. **Back up all macros.** Downloads all used slots into a new folder `atem_bridge_data/backups/…`. Inside are `slots.txt` (a list for reading by eye), `manifest.json` (an inventory with checksums) and the `macro_NNN.bin` files. Such a backup is restored by the bridge byte for byte. ATEM Software Control cannot open it: that becomes possible once there is an XML converter.
5. **Write test.** Copies a macro into an **empty** slot, reads it back and compares byte for byte. Then offers to delete the copy.
6. **Restore from a backup.** Restores the chosen slots (`5,7,10-12` or `all`). Slots that already hold exactly the same thing are skipped. Before overwriting used slots, the bridge saves them in a separate backup. Every written slot is read back and compared byte for byte. If the write stops halfway, for example because the link dropped, the bridge still shows a report: which slots were written, where the error was and which were not touched.
7. **Clear a slot.** Saves a backup of the macro before deleting it.
8. **Watch.** Holds the connection open and shows macro changes, for example edits in ATEM Software Control, as well as macros starting and the link dropping. Before it starts, the bridge reminds you that the computer must not sleep. Press Enter to finish.
9. **Connection-limit test.** Opens connections one by one until the switcher stops answering, then closes them all and times how long until the switcher lets a new connection in. The switcher may freeze. For a test switcher only, with ATEM Software Control closed for the duration.

**Everything that changes the switcher (items 5, 6, 7) needs a double confirmation.** First the bridge shows a review and asks "yes/no". Then it asks you to type the slot number, or for a restore the number of slots. Before writing, the bridge checks once more that the slot has not changed since the review. If it has, the write is cancelled.

## 6. Working from Workbench, and the web panel

**The Switcher panel in Workbench** appears only if Workbench is opened through the bridge (a double-click on `Start bridge`, or the address `http://localhost:8787/workbench`). Workbench opened from disk works with files as usual. The **Switcher** button with a lamp in the Workbench header shows and hides the panel.

- **Lamp and state:** green — the switcher is connected, yellow — connecting, grey — the connection is closed, red — the bridge is not responding. Below it — the reason for the last drop.
- **Connect / Disconnect** — connect and disconnect. Opening Workbench by itself does not connect to the switcher.
- **Macros on the switcher** — a bank of a hundred slots. **Load list** loads it, connecting if needed. Used slots are highlighted, a running macro is outlined in green, a slot changed in ATEM Software Control flashes. Hover over a slot to see its name, click it to see the name and description below.
- **Clear…** under the selected slot — clear it on the switcher. The bridge shows a review and asks you to type the slot number. Before deleting, the bridge saves a backup of the macro.
- **Back up all macros** — the same as item 4 in the Terminal, with a progress bar.
- **Restore…** on a backup: choose slots → **Review…** — the bridge reads the switcher and shows what goes into empty slots, what overwrites existing ones and what is already identical → type the number of slots → **Write to switcher**. Before writing, the bridge saves a backup of the slots it overwrites; afterwards it reads every slot back and compares byte for byte.
- **Bridge log** — the bridge log. Actions from the browser are marked "⌁ Browser: …"; they show in the Terminal too.
- **Workbench versions here** — all Workbench versions next to the bridge; any of them opens through the bridge.
- **Stop bridge…** — close the connection cleanly and stop the bridge.

The confirmation key is one-time and lives 5 minutes: a wrongly typed number cancels the operation, and the review has to be opened again.

**The bridge's web panel** at `http://localhost:8787` is still there: lamp, bank, backup, log, a link to Workbench. Restore and clear are only in Workbench.

The Terminal, the Switcher panel and the web panel work with the bridge at the same time, through one queue and one connection to the switcher.

**Web access settings** — the `web` section in `atem_bridge_data/config.json`:

- `listen: "127.0.0.1"` — the panel is visible on this computer only. No password needed.
- `listen: "0.0.0.0"` — the panel is visible from the network. Then `password` is required; without it the bridge does not start. After five wrong passwords, signing in is blocked for 30 seconds. This mode has known weaknesses (the password travels over plain HTTP), so use it only on a trusted network.
- `port` — 8787 by default.
- `enabled: false` — turn web access off.
- `openIn` — how to open Workbench at start: `"safari-window"` (default) — a separate Safari window, `"default"` — the default browser.

**Protection from other sites.** The bridge accepts requests only at the address localhost. It carries out commands only if they come from its own page. A web page open in a neighbouring tab cannot order the bridge to do anything. Since 0.11 every command must carry a special mark that only the bridge client sets, and requests from other sites are refused at once. A foreign tab cannot even make the bridge connect to the switcher.

## 7. Computer sleep

Sleep breaks the link to the switcher: the computer stops answering, and the switcher closes the connection after a few seconds.

- **Mac on power, lid open.** While the bridge is started with `Start bridge.command`, the Mac does not go to sleep from idle. The screen may turn off — that does not matter.
- **Bridge started by hand** (`node bridge.js`). Open System Settings → Battery → Options (on a desktop Mac — Energy) and turn on the option that prevents automatic sleep on power when the display is off.
- **Laptop lid.** A closed lid always puts a Mac to sleep. The exception is working with an external display, keyboard and power.
- **Windows.** Settings → System → Power → "Put my device to sleep" on power → "Never".

## 8. Windows

The bridge works on Windows too, but has not been tried on real Windows yet.

1. Install Node.js LTS from nodejs.org (the .msi file), with the default options.
2. Unpack the project folder, for example into Documents.
3. The computer's network address: Settings → Network & Internet → Ethernet → IP assignment → Edit → Manual, IPv4, the same kind of numbers as in section 2.
4. Double-click `Start bridge.bat`. If Windows warns about a file from the internet, click "More info" → "Run anyway".
5. If the firewall asks about Node.js, allow access on private networks.

Workbench is designed for Safari. On Windows, open it in Chrome or Edge.

## 9. Test checklist (0.12, on a test switcher)

1. **Start.** Double-click `Start bridge.command`: the first time with the internet (libraries for a new folder). macOS asks about controlling Safari — allow it. Workbench should open in a **separate window**. Start the bridge again without closing Workbench: the window should come to the front, no new one should appear.
2. **Switcher panel:** the lamp is grey, "Not connected". **Load list** — the lamp turns green, the bank matches ATEM Software Control.
3. **Rename a macro in ATEM Software Control** — the slot in the bank flashes, the new name shows on hover.
4. **Back up all macros** — a line appears in the backup list.
5. **Clear and restore** an unneeded slot (better a copy made with item 5 in the Terminal):
   - select the slot → **Clear…** → a wrong number: the button stays inactive → the right one → **Clear slot**: the slot goes dark;
   - **Restore…** on the "before clear" line → tick this slot → **Review…** → type 1 → **Write to switcher**: "Written and verified: 1 of 1 — all", the slot is used again;
   - check it in ATEM Software Control: name, description, running it.
6. **Stop bridge…** — the Terminal shows "Stop requested from the browser", Workbench shows "Bridge not responding". Start the bridge again: the panel comes back by itself.
7. **Since 0.11:** Ctrl+D; the 20 s pause after a drop; a drop caused by pulling the cable.
8. **Since 0.12.1:**
   - during **Back up all macros**, press "2" (Disconnect) in the Terminal: the backup should finish, the disconnect comes after it;
   - during a backup, the **Stop bridge…** button in Workbench is inactive, with "busy with the switcher" next to it; after the backup it is available again;
   - start item 9 (limit test) in the Terminal and press **Reload** in Workbench while it runs: the answer is "The bridge is busy with the connection-limit test…", no extra connection;
   - **Connect** in Workbench and right away "2" in the Terminal: the connect is cancelled, without "the switcher did not answer" and without a pause.

What to send with a report: the log `atem_bridge_data/logs/bridge_DATE.log` and screenshots if something looks wrong. Remove anything private (switcher names, addresses) before posting it publicly.

## 10. If something is wrong

- **"The switcher did not answer".** Check in this order:
  - the addresses of the computer and the switcher;
  - the cable;
  - the local network permission for the Terminal;
  - whether ATEM Software Control sees the switcher.

  After that the bridge waits a pause; this is not an error.
- **An error about atem-connection at start, or "Could not install the libraries".** Connect to the internet and start again: the launcher installs the libraries. By hand — `npm install` in the bridge folder.
- **The Mac does not open `Start bridge.command`.** Remove the quarantine mark, see section 1.
- **Workbench did not open by itself.** Open `http://localhost:8787/workbench` in the browser.
- **"Connection LOST: the computer was inactive…".** That is computer sleep, see section 7.
- **"Unexpected error".** Report the text from the screen together with the log.
- **`config.json` got broken.** Delete the file; the bridge creates a new one.
- **"Port 8787 is already in use".** The bridge is already running in another Terminal window, for example another version. Close it.
- **The panel does not open.** Check that the bridge is running and the Terminal shows the line "Web panel: …". Type exactly `http://localhost:8787`, not `https://`.

## 11. Firmware

The bridge does not depend on ATEM Software Control and shows the protocol version the switcher really speaks (item 1). It has been tried with protocol 2.32 (firmware 10.2). ATEM Software Control usually wants to match the switcher firmware and may refuse to connect or offer to update the switcher. After a firmware update, run the checklist in section 9 again before relying on the bridge.

## 12. For development

- `npm test` — automated tests on a fake switcher, no real switcher needed.
- `python3 tests/tty_check.py . closed` (and `open`, `ctrlc`, `watch`) — quitting with Ctrl+D and Ctrl+C in a real terminal, demo mode. Ordinary tests do not see the terminal: a 0.11.0 bug slipped past them. Mac and Linux only.
- `bridge.js` — menu, screen, confirmations.
- `../start-bridge.js` — the launcher in the project folder: version choice, first library install, start with `--open`.
- `lib/link.js` — the link to the switcher: one connection, the operation queue, pauses, closing when idle.
- `lib/macros.js` — list, backup, write with read-back, restore, clear.
- `lib/backupStore.js` — the backup format.
- `lib/limitTest.js` — the connection-limit test.
- `lib/config.js` — settings.
- `lib/server.js` — web access: pages, API, event stream, protection, password.
- `web/panel.html` — the web panel.
- `web/bridge-client.js` — the bridge client for the browser. Workbench includes it (Switcher panel). If the page is opened from disk, there is no client, and Workbench works with files as usual.
- `tests/` — the fake switcher and the tests.

**API** (JSON answers). Every request to `/api/…`, except the event stream, must carry the header `X-Atem-Bridge: 1`. `bridge-client.js` sets it; without it the answer is 403 `BAD_CLIENT`. Since 0.11, `/api/status` has `lastLoss`: the time and reason of the last drop.

- `GET /api/status`
- `POST /api/connect`
- `POST /api/disconnect`
- `GET /api/macros`
- `POST /api/backup`
- `GET /api/backups`
- `GET /api/backups/<name>` — the slots of one backup (0.12)
- `POST /api/restore/plan` `{backup, indexes}` → a review and a one-time `token`; `POST /api/restore/execute` `{token, confirm}` — `confirm` = the number of slots (0.12)
- `POST /api/clear/plan` `{index}` → a review and a `token`; `POST /api/clear/execute` `{token, confirm}` — `confirm` = the slot number for people (0.12)
- `POST /api/shutdown` — stop the bridge (0.12)
- `GET /api/workbenches` — Workbench versions next to the bridge; `GET /workbench/<file>` — open a specific one (0.12)
- `POST /api/login`
- `GET /api/events` — the event stream (Server-Sent Events), events `status`, `log`, `macro`, `player`, `progress`.

Errors come with a readable `error` text and a `code`, for example `NO_RESPONSE` — the switcher did not answer, `PAUSED` — the bridge is waiting out a pause, `BUSY` — the bridge is busy.

Since 0.12.1 most errors also have `key` — the exact reason — and `params` with its numbers and names. Example:

```json
{ "ok": false, "code": "BAD_INPUT", "error": "Wrong number of slots typed — writing cancelled.", "key": "wrong-count" }
{ "ok": false, "code": "BUSY", "error": "Cannot clear: …", "key": "slot-busy", "params": { "why": "running" } }
```

`code` stays as before, `key` refines it. Workbench shows its own text by `key`; for an unknown `key` — the `error` text. Keys appear in other places too:
- in restore results — `reasonKey` and `params` for `busy` and `error` slots, `key` and `params` for `aborted`;
- in a review — `busyKey` (`running` or `recording`);
- in `/api/status` — `busy` (the bridge is working with the switcher right now), `key` and `params` in `lastLoss`, `protocolVersion` in `info` (for example `2.32`).

The full list of keys is in `lib/` (the third argument of `BridgeError`); the Workbench test `t_look.js` checks that each one has a text in Workbench.

Connection library: atem-connection 3.10.3, pinned exactly, as its authors recommend.
