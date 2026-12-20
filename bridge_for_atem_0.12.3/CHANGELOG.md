# Bridge for ATEM version history

## 0.12.3 — 2026-12-20 — new name: Bridge for ATEM

Works with Workbench 0.12.3 (Workbench for ATEM). Works with Workbench 0.12.2 too.

- **The bridge has a new name:** ATEM Bridge is now **Bridge for ATEM**, and ATEM Workbench is now **Workbench for ATEM**. The Terminal, the web panel and the settings file say so.
- **New names of files and folders:** the bridge folder `bridge_for_atem_0.12.3/`, Workbench `workbench_for_atem_X.Y.Z.html`. The bridge serves and lists both `workbench_for_atem_…html` and the older `atem_workbench_…html`; the launcher finds both `bridge_for_atem_…/` and the older `atem_bridge_…/` folders.
- **The data folder is still `atem_bridge_data`:** the switcher address, backups and logs are picked up as before. Backups keep their format name, so older backups restore as usual.
- Internal technical names stay as they were: the `X-Atem-Bridge` header, the `AtemBridge` client object, the session cookie.
- 68 automated tests, all passing; the Terminal exit check passes under Node 22.

## 0.12.2 — 2026-12-20 — English everywhere, ready for public testing

Works with Workbench 0.12.2.

- **Everything is in English:** the Terminal menu and log, the web panel, error texts, the settings file comments, the README and this history. Workbench writes its own texts by `key`, as before; the bridge's `error` text is now English too.
- **Answers in the Terminal:** "yes" or "y" to continue, "all" to choose all slots.
- **Slot numbers** are written as `#47` (the old versions used a numero sign).
- **The settings file** created at the first start has its notes under `_comment` and `_fields`. An older `config.json` keeps working as it is.
- **The demo switcher** uses neutral macro names.
- **Launchers** in the project folder are now `Start bridge.command` (Mac) and `Start bridge.bat` (Windows). If a bridge is already running, the launcher only opens Workbench instead of starting a second bridge.
- The README no longer carries notes about particular switchers; the switcher address in examples is the Blackmagic factory default.
- 68 automated tests, all passing; the Terminal exit check (`tests/tty_check.py`) passes under Node 22.

## 0.12.1 — 2026-12-14 — operations are not broken off, exact error reasons

Works with Workbench 0.12.1.

- **Disconnect, Stop bridge, menu item 2 and Ctrl+C no longer break an operation halfway.**
  - The connection used to be closed bypassing the queue. For example, Disconnect in Workbench during a backup started from the Terminal broke off writing a slot.
  - Now closing waits in the shared queue: whatever is already running finishes first.
  - `POST /api/shutdown` answers `BUSY` (`busy-operation`) while the bridge works with the switcher.
  - Ctrl+C and item 0 wait for the operation up to a minute; a second Ctrl+C quits at once.
- **The connection-limit test (item 9) takes the switcher over.** While it holds up to 12 connections, operations from the browser get `BUSY` (`locked`). Before, the browser could open one more connection and spoil the test result.
- **Disconnect during a connect.**
  - Disconnecting while the bridge waits 20 s before connecting now cancels the connect. Before, it happened anyway.
  - Disconnecting during the connect itself no longer logs "the switcher did not answer", no longer counts a failure and no longer starts a pause.
  - Every attempt has its own number, so a "connected" state without a connection can no longer appear.
- **A time limit** of 10 s for deleting a slot and writing the name and description. A silent switcher no longer hangs the queue.
- **The conflict check for restore and clear** compares the slot description too, not only the name and data.
- **The restore summary** in the Terminal says "all" only if the names were written too; otherwise it says how many slots have a wrong name.
- **Reason keys for errors.** Error answers now carry `key` (the exact reason) and `params`; `code` and `error` did not change. Workbench writes its own text by `key`. Keys also appear:
  - on slots in restore results — `reasonKey`;
  - in a review — `busyKey`;
  - in `lastLoss` — the reason for a drop;
  - in `/api/status` — `busy` and `info.protocolVersion`.

  The list is in the README, API section.
- **A wrong address** (`%E0%A4%A` and the like) — answer 400, not "unexpected error".
- **Settings are checked:** `idleMinutes` from 0.5 to 240, `connectTimeoutSeconds` from 2 to 60, `limitTestMax` from 1 to 50. Before, `idleMinutes: 0` closed the connection after every operation, and the bridge waited 20 s before the next one.
- **Workbench versions** are read from disk only when a file changed, not on every status event.
- **The backup list** in the API is complete.
- **The separate Safari window** is found both at `/workbench/<file>` and through `127.0.0.1`.
- **The web panel** uses the colours of ATEM Software Control: dark theme only, system font, 25 px buttons and fields, sign-in in the style of an ASC dialog.
- 68 automated tests (10 added): Disconnect and Stop during an operation, cancelling a connect during the pause and during the connect, the limit test with a request from the browser, error keys and a wrong address, a changed description between review and clear, the Workbench version cache, settings checks, a failed name during restore. The time limit for deleting and writing the name is not covered by a separate test.

## 0.12.0 — 2026-12-06 — working from Workbench, a separate Safari window

Works with Workbench 0.12.0 (Switcher panel). Workbench 0.11 also opens with this bridge, but has no panel.

- **Restore from a backup and clearing a slot from the browser.** Two steps, as in the Terminal: `…/plan` reads the switcher and returns a review and a one-time key (valid 5 minutes); `…/execute` takes the key and the number the person typed: the number of slots or the slot number. The bridge checks the number itself; a wrong one cancels the operation and burns the key. All the earlier checks are in place: conflict (the slot changed after the review), busy (the macro is running), backup of what gets overwritten, read-back.
- **Stopping the bridge from the browser** (`POST /api/shutdown`) — the Stop bridge button in Workbench. The connection is closed cleanly.
- **Backup details** (`GET /api/backups/<name>`): slots, names, sizes — for choosing in Workbench. The name is checked against the backup list; other folders are not reachable.
- **Workbench versions:** `GET /api/workbenches` — all files next to the bridge; `/workbench/<file>` — open a specific one. A variant marked `APP_VARIANT` (an alternative line of development) never becomes the main one: `/workbench` opens the main line.
- **A separate Safari window at start** (Mac). The bridge opens Workbench in a new window through AppleScript; if a Workbench window is already open, it brings it to the front. The first time, macOS asks "Terminal wants to control Safari"; if refused — a tab as before, and a hint where to allow it. Setting `web.openIn`: `"safari-window"` (default) or `"default"`.
- **Actions from the browser** ("⌁ Browser: …") now show in the Workbench panel log too, not only in the Terminal.
- The bridge web panel: a note at the bottom says that restore and clear are in Workbench.
- 58 automated tests (7 added) and a Terminal exit check (`tests/tty_check.py`) under Node 22 and 24.

## 0.11.1 — 2026-12-06 — quitting with Ctrl+D under Node 24

- **Ctrl+D no longer crashes the bridge.** Under Node 24 the bridge crashed with `ERR_USE_AFTER_CLOSE`: after the input was closed it printed the prompt once more, and Node 24 forbids that. The connection was not closed cleanly either. Now the bridge says "Input closed — quitting cleanly.", closes the connection and quits. Under Node 22 and earlier there was no error, which is why 0.11.0 passed its checks.
- `tests/tty_check.py` — a check of quitting with Ctrl+D and Ctrl+C in a real terminal: with the connection closed and open, and while watching. Checked under Node 22 and Node 24.
- Otherwise as 0.11.0. Works with Workbench 0.11.0.

## 0.11.0 — 2026-12-05 — start with a double-click, reasons for drops

The version number is now shared with Workbench: bridge 0.11 works with Workbench 0.11, the first two numbers match. Numbers 0.3–0.10 were skipped.

- **Launcher** in the project folder for Mac and Windows. It finds the newest bridge version, installs the libraries at the first start, starts the bridge and opens Workbench. On a Mac it keeps the computer from idle sleep while the bridge runs.
- The `--open` option: open Workbench in the browser after the start.
- **The version folder comes without `node_modules`.** macOS blocked a helper module of the library downloaded inside an archive. `npm install` installs the libraries; the launcher does it by itself.
- **The reason for a drop in the log:** "the computer was inactive for N s (sleep or pause)" or "the switcher sent no data for N s", plus the library's message. The last drop is also visible in `/api/status` (`lastLoss`).
- **A 20 s pause before a new connection** if the previous one closed just now: the switcher frees the place within up to 15 s.
- **Ctrl+D** (end of input) always quits cleanly. Before, with the connection closed, the bridge hung.
- **Restore from a backup:** if the write stops halfway, the report is shown anyway — what was written, where the error was, what was not touched.
- **Watching (item 8):** a reminder about computer sleep. The "Press Enter…" line no longer merges with the log.
- **Item 1:** the protocol version without the "firmware 9.6" label — the label was misleading.
- **Slot numbers start at 0 by default,** as in XML and in Workbench.
- **Workbench at `/workbench`:** the newest version is chosen by the number inside the file, not by the file name.
- **Protection:** `/api/…` commands are accepted only with the `X-Atem-Bridge` header, which the bridge client sets, and are refused from other sites. A foreign browser tab can no longer even make the bridge connect to the switcher.
- **Instructions:** starting with a double-click, computer sleep, Windows.
- 51 automated tests (7 added).

## 0.2.0 — 2026-10-20 — access from the browser

- A web panel at the bridge address (by default http://localhost:8787): a link-state lamp, a bank of 100 macros as buttons, slot details, backup with progress, the backup list, the log. Light and dark themes, narrow screens.
- An API for Workbench (`/api/status`, `/api/macros`, `/api/backup`, `/api/backups`, `/api/connect`, `/api/disconnect`) and a permanent event stream `/api/events` (Server-Sent Events): state, log, progress, macro changes on the switcher.
- `web/bridge-client.js` — a ready client for including in Workbench.
- The bridge serves the Workbench file at `/workbench` (the newest `atem_workbench…html` next to the bridge folders, or the file from the settings).
- Protection: 127.0.0.1 only by default; a Host check (DNS rebinding); commands only from its own page and only as JSON; a password is required if the bridge listens on the network; a lock after 5 wrong passwords.
- A second bridge instance does not start (port in use) — two bridges would mean two connections to the switcher.
- From the browser in 0.2 — reading and backup only; writing comes in later versions together with confirmations in Workbench.
- A new `web` section in the settings; a settings file from 0.1.0 is picked up without changes.
- Removed a stray empty `{lib,tests}` folder.
- 44 automated tests (10 web access tests added).

## 0.1.0 — 2026-10-20 — first trial version

Working from the Terminal, test switcher only (2 M/E HD), Mac.

- A connection status line (open / connecting / closed / pause) and an event log with times; the log is copied to a file.
- Connecting on demand, closing when idle (10 min by default), watch mode keeps the connection open.
- The switcher did not answer — a pause of 15 s → 30 s → 1 → 2 → 5 min instead of repeated attempts. A dropped link — no reconnecting by itself (the library's built-in retries, which would breed "ghosts", are silenced).
- All operations with the switcher go through one queue and one connection.
- An on-air switcher (`onAir: true`) — connecting is not allowed.
- Macro list; backup of all macros (bytes + an inventory with checksums); restoring chosen slots; a write test into an empty slot; clearing a slot.
- Everything that changes the switcher: a review + typing the slot number (double confirmation), a conflict check before writing, a backup of what gets overwritten, a byte-for-byte read-back.
- A workaround for an atem-connection 3.10.3 bug: macro names and descriptions with non-Latin letters got garbled because the length was counted in characters instead of bytes.
- A connection-limit test and a measurement of how long places take to free up.
- Demo mode `--demo` on a fake switcher.
- Settings, backups and logs live in a shared `atem_bridge_data` folder next to the version folders.
- 34 automated tests on a fake switcher.
