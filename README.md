<p align="center"><img src="src-tauri/icons/128x128@2x.png" width="112" alt="DRT Complain Tracker icon"></p>

<h1 align="center">DRT Complain Tracker</h1>

<p align="center">A Windows desktop app for the complaint register of a provincial Damrongdham centre (ศูนย์ดำรงธรรม).</p>

It replaces a Google Apps Script setup. There is no hosted server:
- each PC keeps a local copy in SQLite;
- all PCs share data through one Google Sheet, which is also the backup.

The interface is in Thai. It is not tied to one agency: the complaint types, sub-types, officers, colours and icons are all set in Settings, so another office can use it with its own sheet.

![The overview: this year's intake, closed, open and overdue, monthly bars and types](docs/screenshots/overview.png)

## Screenshots

All screenshots use made-up test data.

| | |
|---|---|
| ![The complaint register: search, state tabs and the table](docs/screenshots/ledger.png) | ![A complaint open beside the table](docs/screenshots/record.png) |
| **Register.** Search, state tabs with counts, filters, sortable columns, bulk changes. | **Item detail.** Its age against the 30-day line; pin, edit or delete. |
| ![Statistics: headline numbers and the density map](docs/screenshots/statistics.png) | ![Map of complaints per ตำบล](docs/screenshots/map.png) |
| **Statistics.** Headline numbers, map, monthly and yearly bars, trends, heatmap, totals. | **Map.** Complaints per ตำบล or อำเภอ, for all types or one type. |
| ![Choosing the figures for the PDF report](docs/screenshots/pdf-dialog.png) | ![First page of a PDF report](docs/screenshots/pdf-report.png) |
| **PDF report.** Tick the figures; a year, a month or a date range. | **Printed report.** A4 portrait, export date top-right, no figure split across pages. |
| ![Settings: connection, lists and version](docs/screenshots/settings.png) | ![The overview in the dark theme](docs/screenshots/overview-dark.png) |
| **Settings.** Sheet connection, type, sub-type and officer lists, version and updates. | **Dark theme.** Press `T` or the switch in the header. |

A full sample report (made-up data) is in [examples/report-2569.pdf](examples/report-2569.pdf).

## Install

1. Download `DRT-Complain-Tracker_<version>_x64-setup.exe` from [Releases](https://github.com/worapon-st/DRT-Complain-tracker/releases/latest).
2. Double-click it and follow the steps. No admin rights are needed for a "just me" install.
3. The installer is not code-signed, so the first time Windows SmartScreen may say "Windows protected your PC". Click **More info → Run anyway**.

You need Windows 10 or 11 (64-bit). Everything else is inside the installer, including the backend and WebView2, which comes with Windows.

IT teams that install software across many PCs can use the `.msi` from the same release instead.

### Updates

From version 1.1 the app updates itself, so nobody has to download or reinstall anything. A PC on 1.0.x has no updater yet, so it needs the 1.1 installer once.

**For the people using the app:**
1. Open the app as usual. A few seconds after it starts, it checks for a newer version.
2. If there is one, a popup shows the new version number and what changed.
3. Press **อัปเดตเลย** (update now). A bar shows the download; then the app closes, installs the new version and opens again by itself (about a minute). Press **ภายหลัง** (later) to keep working; the popup comes back the next time the app starts.
4. To check by hand: **ตั้งค่า → เวอร์ชันโปรแกรม → ตรวจหาอัปเดต**. It says "เป็นรุ่นล่าสุดแล้ว" when there is nothing new.

Records, settings and the sheet connection stay as they are. Changes not yet sent to the sheet are kept and sent after the restart.

**วิธีอัปเดต (สำหรับเจ้าหน้าที่)**
1. เปิดโปรแกรมตามปกติ ถ้ามีรุ่นใหม่ จะมีหน้าต่าง “มีโปรแกรมรุ่นใหม่” ขึ้นมาเอง
2. กด **อัปเดตเลย** รอให้ดาวน์โหลดเสร็จ โปรแกรมจะปิดแล้วเปิดขึ้นใหม่เอง ไม่ต้องติดตั้งใหม่ ข้อมูลไม่หาย
3. ถ้ายังไม่สะดวก กด **ภายหลัง** ครั้งหน้าที่เปิดโปรแกรมจะถามอีก
4. ตรวจเองได้ที่ **ตั้งค่า → เวอร์ชันโปรแกรม → ตรวจหาอัปเดต**

How the maintainer publishes an update is under [Releasing an update](#releasing-an-update).

## Features

**Header**
- Four tabs: ภาพรวม (overview), ทะเบียน (registers), สถิติ (statistics) and ตั้งค่า (settings), with back and forward.
- The sync line shows the sheet's state: syncing, items waiting to be sent, the last sync, or an error. Click it to sync now.
- A light and a dark theme, and **+** to receive a new complaint.

**Overview (ภาพรวม)**
- Intake, closed, open and overdue (over 30 days) for the year, an อำเภอ or a date range, each with its trend line.
- Monthly intake, open work per officer, the items open longest, problem types and a type × อำเภอ grid. Click a figure to open the matching items.

**Registers (ทะเบียน)**
- Complaint records (เรื่องร้องเรียน) and two letter registers: หนังสือรายงานผล and หนังสือเข้าอื่น.
- One table per register, filtered on screen: search, year or date range, state, type, channel, officer or sender, and sort by any column.
- Click a row to open it beside the table. Change its state or pin it straight from the row, or select several rows to change their state or officer at once.
- Add and edit in a form. A complaint can be given its เลขที่ by hand (it must be free in the sheet), otherwise the sheet numbers it. Its ตำบล list follows the chosen อำเภอ, and its sub-types follow the type.
- A delete asks who is deleting and why. The item is hidden, never removed from the sheet, and the reason is written to the sheet's `log` tab.
- **Undo and redo** (`Ctrl+Z`, `Ctrl+Y`) for every change, including a delete.
- Export what the table shows as CSV to the Downloads folder.

**Statistics (สถิติ)**
- Headline numbers, monthly and yearly bars, a trend per problem type, and a type × อำเภอ heatmap.
- A density map of Nakhon Pathom per ตำบล or อำเภอ, for all types or one type.
- Totals by type, sub-type, อำเภอ, ตำบล, channel, state and officer, as bars or donuts.

**PDF report**
- Tick the figures, choose a year, a month or a date range, and optionally show only some values in a total. It prints A4 portrait with the export date top-right, and no figure splits across pages.

**Settings (ตั้งค่า)**
- The sheet connection: status, sheet link, how often to pull, test, connect again, and a one-time move to a new sheet.
- Items that conflict with the sheet, with a choice of which version to keep.
- The Type, SubType and Officer lists. Renaming one renames every item that uses it; the lists are written back to the sheet's `database` tab.
- A colour per type and sub-type, and officers switched off on this PC.
- The installed version and the update check.

**Sync**
- Automatic. A change is sent about a second after you save, and the sheet is read every minute (adjustable).
- If the network is down, changes queue and are sent when it returns.

**Keyboard**
- `1`–`4`: the tabs. `Alt+←` `Alt+→`: back and forward. `T`: theme.
- In a register: `/` search, `N` new item, `↑` `↓` move, `Enter` open, `P` pin, `Esc` close.
- `Ctrl+Z` undo, `Ctrl+Y` redo, `Ctrl+Enter` save a form.

## First-time setup

### 1. Prepare the sheet (once)

- Use a copy of the template sheet. It has the `record`, `report`, `extra-doc` and `database` tabs.
- **Apps Script web app** is the recommended connection. The sheet owner pastes [appscript/Code.gs](appscript/Code.gs) into the sheet's Apps Script project and deploys it as a web app. The step-by-step guide in Thai is in [appscript/README.md](appscript/README.md).
- After updating `Code.gs`, deploy it as a **new version**. Version 1.0 of the app needs `Code.gs` VERSION 2. An older deployment shows the message "เว็บแอป Apps Script เป็นรุ่นเก่า".
- **Service account** is the alternative. Create a service-account key in Google Cloud and share the sheet with the account's email as Editor.

### 2. Connect each PC

The first start opens a short setup:
1. Choose the connection method (Apps Script or service account).
2. Paste the sheet link, the web-app URL and the shared code (or pick the `.json` key).
3. Press **ทดสอบและเชื่อมต่อ**. The app saves the connection, opens the sheet and reads every register.

To change it later: **ตั้งค่า → เชื่อมต่อใหม่…**. The first sync fills the lists and the records. Codes and keys are encrypted with Windows DPAPI, so they only work for the Windows account that saved them.

### 3. Moving to a new, empty sheet

Do this on one PC that already has the data:
1. Connect it to the new sheet.
2. Open **ตั้งค่า → ย้ายไปชีตใหม่…** and confirm.

Items keep their numbers. Tabs that already have data are skipped.

Items that are not copied disappear from that PC after the next sync, but they stay in the old sheet. Back up `drt.db` first if unsure.

## Daily use

- **New item:** press **+** (or `N` in a register). Without a typed เลขที่ it waits for the sheet, which gives it the next number for the year, for example `0975/2569`.
- **Edit:** open an item and press **แก้ไข**.
- **Conflicts:** if someone else changed the same item first, the app asks which version to keep. It never overwrites silently.
- **Delete:** choose the officer and give a reason.

## Sheet rules

- **Column A (KeyID)** of `record`, `report` and `extra-doc` is an array formula. Never type in it. If something is typed there, sync stops with a "KeyID column" message until it is cleared.
- **Columns the app writes:**

  | Tab | Columns | Contents |
  |---|---|---|
  | `record` | A–Q | the record |
  | `record` | R | Topic (หัวข้อ) |
  | `record` | AD–AF | Rev, DeletedAt, WrittenBy |
  | `record` | AG | SubDistrict (ตำบล) |
  | `report`, `extra-doc` | A–J | the letter |
  | `report`, `extra-doc` | K | Topic |
  | `report`, `extra-doc` | L–N | Rev, DeletedAt, WrittenBy |

  Columns S–AC of `record` are the sheet's own formulas, and the app never writes them.
- **Created by the app:** the `log` and `_sync_lock` tabs. If the `database` tab has no ตำบล list, the app also adds the `SubDistrict` and `SubDistrictOf` columns with the 106 ตำบล of Nakhon Pathom. Leave all of these in place.
- **New template copies** can be narrower than the app needs. The app widens the tab itself.

## Architecture

```
┌──────────────── Tauri window (Rust shell, src-tauri/) ────────────────┐
│  Frontend: plain JS/TS + CSS (web/), the redesign_frontendv2 design   │
│     Overview · Registers · Statistics · Settings · PDF · updater      │
│                 │ HTTP 127.0.0.1:<random port>, X-DRT-Token header    │
│  Go sidecar (server/)                                                 │
│     api/ ─ store/ (SQLite: records, docs, lookups, outbox, log)       │
│            syncer/ ─ sheets/ ── Google Sheets API or Apps Script       │
└───────────────────────────────────────────────────────────────────────┘
                                   │
                         Google Sheet (shared by all PCs)
```

- **Startup:** the Rust shell starts the Go backend as a sidecar with a random token. The backend listens on a random local port and prints it on its first stdout line. It is stopped when the window closes.
- **All reads are local.** Every write updates SQLite and queues an `outbox` row in one transaction.
- **Push:**
  1. Takes a lock tab in the sheet and re-reads the target rows.
  2. Compares `Rev` (optimistic locking). A mismatch goes to the user as a conflict.
  3. Numbers new items from the sheet's current maximum.
  4. Writes everything in one batch.
- **Pull** updates rows by KeyID. It skips items with unsent changes and refuses to apply an empty read.
- **Statistics** and the map are computed from SQLite. The PDF is printed by the window itself (`window.print()`).

More detail: [ARCHITECTURE.md](ARCHITECTURE.md) is the original spec, and [CLAUDE.md](CLAUDE.md) covers the API, sync invariants and the sheet contract.

## Development

Toolchain: Node 24, Go 1.26, Rust with the `x86_64-pc-windows-gnu` host.

```bash
npm install && npm --prefix web install
npm run dev            # build the Go sidecar, then tauri dev (first run compiles Rust, ~5 min)
npm run build          # release installers in src-tauri/target/release/bundle/{nsis,msi}
cd server && go vet ./... && go test ./...
npm --prefix web run build   # TypeScript type-check + Vite build
```

The backend can run on its own: `cd server && go run . -db dev.db`. Auth is off without `-token`. To use the frontend in a browser, give the backend a fixed port and point Vite at it:

```bash
cd server && go run . -db dev.db -addr 127.0.0.1:8787
VITE_API_BASE=http://127.0.0.1:8787 npm --prefix web run dev   # then open http://localhost:1420
```

The screens live in `web/src/app.js`, ported from `redesign_frontendv2/index.html`; `redesign_frontendv2/` stays as the design reference with sample data.

If `npm run dev` fails with "Access is denied" or "Port 1420 is already in use", a previous run is still alive. Stop it with `Stop-Process -Name drt-server` and close the old dev server.

### Releasing an update

Installed apps update from the GitHub release feed (`releases/latest/download/latest.json`). Each release must be signed with the project's updater key.

**Once: make the signing key.** Keep the private key out of the repo and backed up: an app installed with one key only accepts updates signed with it.

```bash
npx tauri signer generate -w ~/.tauri/drt-updater.key
```

Paste the printed public key into `plugins.updater.pubkey` in `src-tauri/tauri.conf.json` and commit it.

**Each release:**

1. `npm run version:set 1.2.0` (sets `package.json`, `tauri.conf.json` and `Cargo.toml`), then commit.
2. Build the signed installer and `latest.json` into `release/`:

   ```powershell
   $env:TAURI_SIGNING_PRIVATE_KEY = "$HOME\.tauri\drt-updater.key"
   $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "<the key's password>"
   npm run release -- "สิ่งที่เปลี่ยนในรุ่นนี้"
   ```

3. Tag the commit `v1.2.0`, push it, and create the GitHub release with the three files from `release/`. The script prints the `gh release create` command.

Every installed app shows the update popup the next time it starts.

## Data and privacy

The repository holds no complaint data. These are git-ignored:
- the local database (`drt.db` in the app-data folder);
- service-account keys;
- `.clasp.json`;
- CSV exports.

Test fixtures and the example PDFs use made-up names.
