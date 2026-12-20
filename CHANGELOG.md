# Workbench for ATEM version history

Bridge versions are in `bridge_for_atem_X.Y.Z/CHANGELOG.md`. Workbench and the bridge work together when the first two numbers of their versions match.

## 0.12.3 — 2026-12-20 — new name: Workbench for ATEM

Works with bridge 0.12.3 (Bridge for ATEM). Works with bridge 0.12.2 too.

- **The project has a new name.** ATEM Workbench is now **Workbench for ATEM**, and ATEM Bridge is now **Bridge for ATEM**: the name no longer starts with the Blackmagic trademark. The page title, the header, the Program window and the test card say so.
- **New file names:** `workbench_for_atem_0.12.3.html`, the bridge folder `bridge_for_atem_0.12.3/`, the project folder `workbench-for-atem/`. Exported files are named `…_wb0123.xml`.
- **Nothing to move:** the data folder is still `atem_bridge_data` — the switcher address, backups and logs stay where they are. The bridge and the launcher still find files and folders with the old names (`atem_workbench_…html`, `atem_bridge_…/`), so older versions keep working side by side.
- Internal technical names stay as they were, so that versions understand each other: the `X-Atem-Bridge` header, the `AtemBridge` object, the browser storage keys and the backup format name.
- Tests: all suites, 306 checks, pass.

## 0.12.2 — 2026-12-20 — English everywhere, ready for public testing

Works with bridge 0.12.2. With bridge 0.12.1 it also works, but that bridge's log and unknown messages are in Russian.

- **The whole project is in English:** these notes, the README, the bridge (Terminal, log, web panel, error texts) and the tests. The Workbench interface was already English.
- **Launchers** are now `Start bridge.command` (Mac) and `Start bridge.bat` (Windows); Workbench's hints name them.
- **License:** MIT (`LICENSE`).
- The test data uses neutral macro and input names only.
- Exported files are named `…_wb0122.xml`.
- Tests: all suites, 306 checks, pass.

## 0.12.1 — 2026-12-14 — review fixes, the look of ATEM Software Control

Works with bridge 0.12.1. With bridge 0.12.0 it opens too, but bridge errors are in Russian, and Stop bridge does not wait for operations already running.

### Fixed: work could be lost
- **Undo (⌘Z) after moving to another slot.** An undo step now remembers which slot was open and its saved version. Before:
  - edit slot 5 → Save → slot 9 → ⌘Z took slot 5 back to the old version without the "unsaved" mark, and Export wrote the old one;
  - after Move or Save as into a used slot, ⌘Z and "Don't save" could write a copy of one macro over another.

  Now undo brings back both the slot and its saved version; if the undo concerns another slot, Workbench goes to it and says so.
- **New operations go next to the SuperSource operations, not to the end of the macro.** If a macro ended with a transition (Cut, Auto, Program), a new box used to appear on air only after the cut. Now the operation goes after the last operation of the same SuperSource, and if there are none — before the first transition or pause.
- **The "steps" mark.** If the layout in a macro changes in steps (there is a pause between box operations), a mark appears next to the name: the canvas and the table show the last step, and edits change the last step.
- **Open XML, New file and dropping another file no longer throw away what was not exported.** Save keeps a macro only in this page; if some slots are not in any exported file, Workbench asks: **Export first**, **Discard them** or **Cancel**. Such slots have a yellow bar in the list, and the header says "N slots not exported". Closing the page asks the same question, and only that one (the second, extra one is gone).
- **Values within the switcher's limits.** X from −48 to 48, Y from −27 to 27, Size from 0.07 to 1, Crop T/B from 0 to 18, Crop L/R from 0 to 32; Clip and Gain of Art from 0 to 1. Dragging, arrows and fields stop there. A value outside the limits in a loaded file is shown in red; any edit writes the nearest allowed value. These limits are not yet confirmed on a switcher.

### Fixed: everything else
- **⌘Z in an input field** undoes typing in the field, not an edit of the macro. With a dialog open, ⌘Z and the arrows do not touch the macro behind it. The arrows move a box only when the focus is not on a button or in a field.
- **One edit — one undo step.** Typing a number or a name no longer uses one step per key (a 20-letter name took half the history). While a number is being typed, no intermediate values reach the macro: typing "0.5" no longer writes Size 0 for a moment.
- **Macro name** — Latin letters, digits and signs only, up to 20 characters.
- **Clicking a box without dragging** no longer marks the macro "unsaved".
- **Move…** with unsaved edits asks first, like Copy and SS1↔2. Before, it saved silently.
- **SS1↔2** adds `SS2_` or `SS1_` to the name according to the direction (`SWAP_` if the macro sets both); a second transfer no longer gives `SS2_SS2_…`.
- **Each version has its own session.** Opening 0.11 from the panel no longer overwrites the 0.12 draft. If a file is too big to survive a page reload, Workbench says so once — before, the session silently disappeared.
- **The ⧉ Program window opens locked** — it is a monitor, and it is easy to move a box there by accident. L unlocks it.
- **Export** in Safari: the file address is released after a minute, not right after the click — the download is not cut off.
- **Switcher panel:**
  - the restore summary says "— all" only if both the name and the description were written; otherwise it says how many slots have a wrong name;
  - the list shows all backups, not the last 8;
  - a **Reload** button on the bank after the first load;
  - the reason for an error in the restore review is no longer erased right away (it was in 0.12.0 too);
  - after a restore, "Writing 1 of 1" no longer stays under the backups.

### Look — like ATEM Software Control
Based on measurements of the ASC window from 14.12.2026.
- **Colours:**
  - window background `#282828`, panels and dialogs `#2d2d2d`, separators `#474747`, labels `#dbdbdb`;
  - 25 px buttons and fields: gradient `#3e3e3e → #2a2a2a`, border `#151515`; a focused field has a `#9f5412` border;
  - a 44 px header with a `#262626 → #181818` gradient; 390 px dialogs with a triple edge and a Bold 24 px title;
  - canvas and ruler background `#181818`.
- **Font** — the system one: San Francisco on Mac, Segoe UI on Windows. No font files. Tabular figures everywhere. Section headings — Light 13 px, no capitals. A monospaced font is left only in the raw operation list. The canvas and the Program window use the same system font; the plates under labels are sized by the real text width.
- **Red only for what is dangerous and for errors:** Write to switcher, Clear slot, Clear on switcher…, Stop bridge, Don't save, Discard them — a red border and text. Save, Export, Create — an ordinary ASC button with white text. Selected items (a segment, a slot in the list and in the bank, the chosen row of the source list) — a light `#999 → #8c8c8c` fill with dark text.
- **Checkboxes** — in the style of an ASC radio button.
- **Secondary text** `#a0a0a0`, no smaller than 11 px; before it was `#5b6069` at 9–10 px — a contrast of 2.6:1. All text/background pairs were checked with a script: no lower than 4.5:1, the focus outline no lower than 3:1. One difference from the measurements: the keyboard focus outline is `#c8691c`. The ASC colour `#9f5412` gives 2.5:1 on the panel; it is kept for the field border, as in ASC.
- **Tool rows wrap in groups** (Align, Input, BG, Overlay) — a label never gets separated from its buttons.
- **The two "clears" are labelled clearly:** ✕ in the list is "Remove from file", in the panel — **Clear on switcher…**.
- **Bridge messages in English.** The bridge sends a reason code (`key`), and Workbench writes its own text from it: busy, pause, a wrong number, the reason for a drop, the reason a slot was skipped during a restore. An unknown reason is shown in the bridge's words.
- **Stop bridge** is inactive while the bridge works with the switcher (including on a command from the Terminal); "busy with the switcher" is shown next to it.
- The colours of the lamps, the green frame of the selected box, the blue guides, the yellow warnings and everything on the frame did not change: there are no measurements of the ASC Switcher page yet.

### Tests
- `t_0121.js` — 61 checks: undo after moving to another slot, Move and Save as; where new operations go; the question before Open, New and dropping a file; value limits; ⌘Z in fields and dialogs; Move through the question; the Program window locked. This suite fails on 0.12.0 — the bugs are reproduced.
- `t_look.js` — 67 checks:
  - no font files; the ASC tokens are in place;
  - red only for dangerous actions;
  - every bridge error key has a text in Workbench — the key list is taken from the bridge sources;
  - messages on screen are English.
- All suites: 306 checks. A live check in Chromium through the demo bridge at 1512×945 and 1280×800: restore, clear, Stop, Save as — no errors on the page.

### Check by hand
1. **Safari:**
   - the font is San Francisco;
   - on a 1512 px screen with the panel open, the tool rows wrap neatly;
   - Export downloads the file;
   - Open XML asks when there are slots not exported;
   - the Program window is locked, L unlocks it.
2. **Windows (Chrome or Edge):** the font is Segoe UI, nothing is cut off, checkboxes are visible.
3. **By eye next to ATEM Software Control:**
   - background and button colours;
   - the border of an unfocused field: `#070707` is a temporary value, an unfocused field has not been measured yet.

### Not done yet
- The restore confirmation is still the number of slots, not their numbers.
- Numbering in the Workbench list always starts at 0, in the panel — at `slotNumberBase`.
- The box table scrolls sideways on a 1512 px screen with the panel open.
- A box on the canvas cannot be selected with the keyboard.

## 0.12.0 — 2026-12-06 — the Switcher panel: working with the switcher from Workbench

Works with bridge 0.12.0. This is development line "A": controlling the bridge from inside Workbench. Line "B" — opening a macro straight from the switcher and writing it back — is a separate file.

### New
- **The Switcher panel** on the right — only when Workbench is opened through the bridge. The **Switcher** button with a lamp in the header shows and hides it; the choice is remembered. In the panel:
  - the lamp and the link state, the reason for the last drop, **Connect / Disconnect**;
  - a bank of the switcher's hundred slots: used ones are highlighted, the running one is outlined, one changed in ATEM Software Control flashes; the name shows on hover and under the bank;
  - **Clear…** — clear a slot on the switcher: review, typing the slot number, a backup before deleting;
  - **Back up all macros** with a progress bar, and the backup list;
  - **Restore…** — choose slots of a backup → review (into empty / over existing / already identical) → type the number of slots → write with a read-back and a report for every slot;
  - the bridge log, including actions from the browser;
  - a list of Workbench versions next to the bridge — any of them can be opened;
  - **Stop bridge…** — stop the bridge.
- Opening Workbench does not connect to the switcher: the bridge connects only when you ask (Load list, Connect, backup, review).
- If the bridge is older than Workbench, or the first two version numbers differ, the panel warns.

### Fixed
- **Dialogs centred in the window.** Save as, "Unsaved changes", Export, New file stuck to the top left corner: a general margin reset cancelled the centring.

### Tests
- `t_0120.js` — 49 panel checks with a fake bridge: nothing goes to the switcher without a typed number, a wrong number does not enable the button, the bridge gone — buttons disabled.
- All suites: 178 checks. A live check in Chromium through the demo bridge: list, backup, clear, restore, stop — no errors on the page.

### Check by hand in Safari
1. Double-click the bridge launcher — Workbench in a separate window; a second start brings that window to the front.
2. Switcher panel: Load list, a rename in ATEM Software Control flashes in the bank.
3. Clear and restore an unneeded slot; check it in ATEM Software Control.
4. Stop bridge — the panel shows "Bridge not responding" and comes back by itself after a new start.
5. The editor with the panel open: on a 1512 px screen the toolbar is one line; the box table scrolls sideways — hiding the panel makes editing easier.

## 0.11.0 — 2026-12-05 — editing in the program window, box order, overlays over the background

Works with bridge 0.11.0. No link to the switcher from Workbench itself yet — that is 0.12.

### New
- **Editing right in the program window.** In the ⧉ Program window boxes move and resize by their edges just like in the editor. On by default. Keys in the program window:
  - L — lock the window against accidental edits;
  - F or a double-click on an empty spot — full screen;
  - O — outlines and labels;
  - M — the "WORKBENCH PREVIEW" mark;
  - arrows — move, ⌘Z — undo.
- **Box order.** Drag a row number in the box table to another place — the box moves to the new number with all its settings. Box 1 is in front.
- **Symmetric crop with ⌥ (Option).** Drag the left edge — the right one changes the same way. The same for top and bottom.
- **Background separate from overlays.** The background is the test card, black or your own image. On top of it, each with its own button: EBU R 95 safe areas, the ATEM unit grid, 4:3 borders.
- **VISIBLE X / Y** by default show the visible width and height of a box in pixels. A click on the column header switches to "start → end", as before.
- **Readable source names:** "M/E 1 PGM", "Color 1", "Media Player 1 (Key)", "Input 3" instead of internal labels.
- **Color Bars** — 8 bars, as on the switcher. **Color 1 / Color 2** — the real colours of the generators from the switcher state file.
- **Boxes inherited from the switcher.** If a box is on only because it was so in the loaded state, and the macro does not set it, a note appears under the table with a **Write into the macro** button.
- Silhouettes without labels.
- The program window says "no SuperSource layout in this macro" if the macro sets no SuperSource boxes.

### Changed
- **Crop — only the way the switcher computes it.** The crop-model switch is gone: confirmed on a 2 M/E that X/Y is the centre of the uncropped source.
- **An edited box is written into the macro whole** — all parameters, not only the changed ones. The result does not depend on what was on the switcher before the macro ran.
- **XML export — saved work only.** If there are unsaved edits, Workbench asks: save, export without them, or cancel. Before, unsaved work went into the export.
- **Media pool.** The offer to choose the Media Pool folder is a bar with a button inside the page. Safari did not open the folder picker after a standard question window.
- **Nothing shifts while editing.** The "unsaved" mark is orange, inside the name field. The table has fixed column widths.
- The Open XML… button is brighter, the undo and redo arrows are horizontal.
- The source list does not go past the window edge and opens where there is more room.
- Keys work in any keyboard layout.
- The exported file name contains the Workbench version: `…_wb0110.xml`.

### Tests
- The `tests/` suite: 129 checks in jsdom — `cd tests && npm install && npm test`.
- With a real switcher file: `REAL_POOL=/path/to/file.xml npm test`. On real 2 M/E files, unedited macros come out of the export unchanged, operation for operation.

### Check by hand in Safari
Automated tests and a Chromium check do not replace this:
1. A switcher state file: the Media Pool bar, the folder button opens the picker, stills appear in the boxes.
2. The program window on a second display: dragging boxes and edges, ⌥ — symmetric, L locks, F and Esc.
3. Dragging a row number swaps boxes, ⌘Z brings them back.
4. The keys F, O, L, M and ⌘Z in a non-English keyboard layout.
5. Nothing on the page shifts while editing and when switching VISIBLE X / Y.
6. The same with Workbench opened through the bridge.

## 0.10.1 — 2026-11-26 — test card, silhouettes, program window

Works with bridge 0.2.0, like 0.10.0: compatibility with the bridge did not change.

### New
- **A test card** — the default background instead of black. The grid is drawn in ATEM units: one cell — one unit, labels every 4. The card also has:
  - EBU R 95 safe areas: action safe 93 % and graphics safe 90 %;
  - the borders of the central 4:3 area;
  - a circle, grey steps and 75 % colour bars;
  - a centre cross and marks at the frame edges.
  In the panel: **BG card / black**. Your own background image (**image…**) still covers the card. The card is only in the preview and never goes into the macro.
- **Silhouettes** in boxes without an image — the **stand-ins** checkbox:
  - a camera — a speaker silhouette with the input's long name;
  - a camera with a computer-like name (PC-1, Server A and so on) — a card with the name;
  - M/E, Color, SuperSource — a card with a readable label;
  - ColorBars — bars, Black — black;
  - a media player without a file — the old placeholder.
  Colour and shape belong to the source, not to the box: one camera in two boxes looks the same.
- **The program window** — the **⧉ Program** button. Opens a separate window with the frame only, without rulers and handles, and every edit shows there at once.
  - Drag the window to a second display and double-click it (or press F) — it goes full screen.
  - The O key turns box outlines, labels and the slot number on and off.
  - After the editor reloads, the window reconnects by itself.
  - If the browser blocked pop-ups, a message appears.

### Fixed
- **Save as** no longer leaves an unsaved edit in the original slot: the copy gets the edit, the original goes back to the saved version. Save as into the same slot works like Save.
- **The "not saved" dialog → Save as…**: after saving, the slot you were going to opens.
- **Numbers in XML** without tails: `0.57` instead of `0.5700000000000001`. About 14 % of values used to be written like that.
- **After a page reload** an unsaved edit stays marked instead of counting as saved.
- **Copy / SS1↔2 / New with all 100 slots used** show a message and do not create slot 100.
- **Guides:** a horizontal one is dragged from the top ruler, a vertical one from the left ruler.
- **The box table** shows all four boxes. Disabled ones are dimmed and have an **on** button.
- **Size arrows in px mode** work: the step is no smaller than the 0.01 grid.
- **2 M/E:** the "SS1" label has no question mark, because this switcher has no cascade. The SS1↔2 button is hidden.

### Not changed (open question)
- Unsaved edits still go into the XML export.

### Tests
- 54 checks of fixes and new features (replaced in 0.11.0 by the shared `tests/` suite).
- A real 2 M/E export still matches the source operation for operation.

### Check by hand in Safari
Automated tests do not see this:
1. The test card and silhouettes are drawn, dragging boxes does not lag.
2. ⧉ Program opens the window. It can be dragged to a second display, a double-click goes full screen, Esc leaves it. The cursor hides after 2–3 s.
3. An edit in the editor shows in the program window at once, the O key works.
4. Reloading the editor: the program window shows "reconnects by itself" and gets edits again within a second or two.
5. With the Media Pool folder: stills from the media pool are visible in the program window too. This is the least certain part when working with a file from disk.
6. The same with Workbench opened through the bridge (`localhost:8787/workbench`).

## 0.10.0 — 2026-09-25

The version this repository starts from.
