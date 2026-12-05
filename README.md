<p align="center"><img src="src-tauri/icons/128x128@2x.png" width="112" alt=""></p>

<h1 align="center">DRT Complain Tracker</h1>

<p align="center">A Windows desktop app for the complaint register of a provincial Damrongdham centre (ศูนย์ดำรงธรรม).</p>

It replaces a Google Apps Script setup. There is no hosted server:
- each PC keeps a local copy in SQLite;
- all PCs share data through one Google Sheet, which is also the backup.

The interface is in Thai. It is not tied to one agency: the complaint types, sub-types, officers, colours and icons are all set in Settings, so another office can use it with its own sheet.

![The complaint register: overview, filters and the table](docs/screenshots/ledger.png)

## Screenshots

All screenshots use made-up test data.

| | |
|---|---|
| ![A complaint open in the side panel, with its receiving stamp](docs/screenshots/record.png) | ![Statistics: headline numbers and monthly intake](docs/screenshots/statistics.png) |
| **Item detail.** Click a row to open it beside the table; edit or delete from here. | **Statistics.** Headline numbers, monthly and yearly intake, trends, heatmap and totals. |
| ![Map of complaints per ตำบล](docs/screenshots/map.png) | ![Choosing the figures for the PDF report](docs/screenshots/pdf-dialog.png) |
| **Map.** Complaints per ตำบล or อำเภอ, for all types or one type. | **PDF report.** Tick the figures, or count only some values. |
| ![First page of a PDF report](docs/screenshots/pdf-report.png) | ![The map page of a PDF report](docs/screenshots/pdf-map.png) |
| **Printed report.** A4 portrait, numbered figures, export date top-right. | **Map in the report.** With the ตำบล ranked underneath. |

![Settings: the Google Sheet connection](docs/screenshots/settings.png)

**Settings.** Connect the Google Sheet, name the tabs, set how often to pull, and edit the type and officer lists.

## Install

1. Download `DRT-Complain-Tracker_1.0.0_x64-setup.exe` from [Releases](https://github.com/worapon-st/DRT-Complain-tracker/releases/latest).
2. Double-click it and follow the steps. No admin rights are needed for a "just me" install.
3. The installer is not code-signed, so the first time Windows SmartScreen may say "Windows protected your PC". Click **More info → Run anyway**.

You need Windows 10 or 11 (64-bit). Everything else is inside the installer, including the backend and WebView2, which comes with Windows.

IT teams that install software across many PCs can use the `.msi` from the same release instead.

## Features

**Registers (ทะเบียน)**
- Complaint records (เรื่องร้องเรียน) and two letter registers: หนังสือรายงานผล and หนังสือเข้าอื่น.
- Each register opens on an overview: items this year, weekly intake, open vs closed, and pinned items.
- The table below it is filtered on screen:
  - search across every field;
  - filter by year, date range, type, state or sender;
  - sort by any column.
- Click a row to open it in a side panel. Add, edit and delete from the panel.
- A complaint records its อำเภอ and ตำบล; the ตำบล list follows the chosen อำเภอ.
- A delete asks who is deleting and why. The item is hidden, never removed from the sheet, and the reason is written to the sheet's `log` tab.
- Any register can be exported as CSV to the Downloads folder.

**Statistics (สถิติ)**
- Monthly and yearly bars, a trend chart per problem type against last year, and a type × อำเภอ heatmap.
- Totals by type, sub-type, อำเภอ, ตำบล, channel, state and officer.
- Filter by year or date range, and by อำเภอ.
- **Map (แผนที่):** shades each ตำบล or อำเภอ of Nakhon Pathom by complaint count, for all types or one type. Point at an area to see its count.

**PDF report**
- Tick the figures you want and print an A4 portrait report: numbered figures, the export date top-right, page numbers, and no figure split across pages.
- It can count only some values, for example only two problem types or one อำเภอ. Every figure in the report then uses those records.
- Sample reports made from test data are in [examples/](examples).

**Settings (ตั้งค่า)**
- The sheet connection, tab names and how often to pull.
- The Type, SubType and Officer lists, which are written back to the sheet's `database` tab.
- A colour and icon per type, and officers switched off on this PC.
- A one-time "move to a new sheet" step.

**Sync**
- Automatic. A change is sent about a second after you save, and the sheet is read every minute (adjustable).
- The **ซิงก์** button in the sidebar runs it on demand.
- If the network is down, changes queue and are sent when it returns.

**Keyboard**
- `1`–`3`: open a register.
- `4`: statistics. `5`: settings. `[`: collapse the sidebar.
- In a register: `/` search, `N` new item, `↑` `↓` move, `Enter` open, `Esc` close.

## First-time setup

### 1. Prepare the sheet (once)

- Use a copy of the template sheet. It has the `record`, `report`, `extra-doc` and `database` tabs.
- **Apps Script web app** is the recommended connection. The sheet owner pastes [appscript/Code.gs](appscript/Code.gs) into the sheet's Apps Script project and deploys it as a web app. The step-by-step guide in Thai is in [appscript/README.md](appscript/README.md).
- After updating `Code.gs`, deploy it as a **new version**. Version 1.0 of the app needs `Code.gs` VERSION 2. An older deployment shows the message "เว็บแอป Apps Script เป็นรุ่นเก่า".
- **Service account** is the alternative. Create a service-account key in Google Cloud and share the sheet with the account's email as Editor.

### 2. Connect each PC

1. Open **ตั้งค่า**.
2. Choose the connection method.
3. Paste the web-app URL and the shared code (or import the `.json` key).
4. Press **บันทึกการตั้งค่า**, then **ทดสอบการเชื่อมต่อ**.

The first sync fills the lists and the records. Codes and keys are encrypted with Windows DPAPI, so they only work for the Windows account that saved them.

### 3. Moving to a new, empty sheet

Do this on one PC that already has the data:
1. Connect it to the new sheet.
2. Open **ตั้งค่า → ย้ายข้อมูลไปชีตใหม่**.
3. Leave the amount blank to copy everything, then press the button twice to confirm.

Items keep their numbers. Tabs that already have data are skipped.

Items that are not copied disappear from that PC after the next sync, but they stay in the old sheet. Back up `drt.db` first if unsure.

## Daily use

- **New item:** press **เพิ่มเรื่อง** (or **ลงรับหนังสือ**). It shows "รอเลขที่" until it reaches the sheet, which gives it the next number for the year, for example `0975/2569`.
- **Edit:** open an item and edit it in the side panel.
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
│  Frontend: TypeScript + plain CSS (web/)                              │
│     Registers · Statistics · Map · Settings · PDF print               │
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

The backend can run on its own: `cd server && go run . -db dev.db`. Auth is off without `-token`.

If `npm run dev` fails with "Access is denied" or "Port 1420 is already in use", a previous run is still alive. Stop it with `Stop-Process -Name drt-server` and close the old dev server.

### Releasing

1. Bump `version` in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`.
2. Run `npm run build`.
3. Tag the commit `vX.Y.Z`.
4. Create a GitHub release and attach the `-setup.exe` and `.msi` from `src-tauri/target/release/bundle/`. Rename the spaces in their names to dashes (`DRT-Complain-Tracker_X.Y.Z_x64-setup.exe`).

## Data and privacy

The repository holds no complaint data. These are git-ignored:
- the local database (`drt.db` in the app-data folder);
- service-account keys;
- `.clasp.json`;
- CSV exports.

Test fixtures and the example PDFs use made-up names.
