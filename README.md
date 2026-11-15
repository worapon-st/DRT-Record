# DRT Complain Tracker

A Windows desktop app for the complaint register of a provincial Damrongdham centre (ศูนย์ดำรงธรรม).
It replaces a Google Apps Script setup. There is no hosted server: each PC keeps a local SQLite copy
and all PCs share data through one Google Sheet, which is also the backup.

The interface is in Thai. It is not tied to one agency: the complaint types, sub-types, officers,
colours and icons are all set in Settings, so another office can use it with its own sheet.

**Download:** get `DRT-Complain-Tracker_<version>_x64-setup.exe` from
[Releases](https://github.com/worapon-st/DRT-Complain-tracker/releases) and run it.
The installer is not code-signed, so Windows SmartScreen may warn on first run:
click **More info → Run anyway**. An `.msi` is also provided for IT-managed installs.

## Features

- **Ledger (ทะเบียน):** complaint records and two letter registers (หนังสือรายงานผล, หนังสือเข้าอื่น),
  one row per item, grouped by year. Search, date range, sort by any column, clear sorting.
  Add, edit and soft-delete. A delete asks for the officer and a reason and is written to the sheet's `log` tab.
- **Statistics (สถิติ):** monthly and yearly bars, trend per type, type × district heatmap, breakdowns
  by channel, state and officer. Filter by year or date range and by district.
  Export a selection of charts as an A4 PDF, or the data as CSV.
- **Settings (ตั้งค่า):** sheet connection, tab names, pull interval; edit the Type, SubType and Officer
  lists (written back to the sheet's `database` tab); colours and icons; switch officers off.
- **Sync:** automatic. Changes are pushed about a second after you save; the sheet is pulled every
  minute. A sync button in the header runs it on demand.

## How to use

### 1. Connect the sheet (once per PC)

The sheet needs the template's tabs (`record`, `report`, `extra-doc`, `database`). Open **ตั้งค่า** and
pick a connection method:

- **Apps Script web app (recommended):** the sheet owner installs `appscript/Code.gs` once.
  Step-by-step guide in Thai: [appscript/README.md](appscript/README.md). Each PC then enters the
  web-app URL and the shared code.
- **Service account:** import the service-account JSON key in Settings and share the sheet with the
  account's email as Editor.

Then paste the sheet URL, press **บันทึกการตั้งค่า**, and **ทดสอบการเชื่อมต่อ**. The first sync fills
the lists and records.

Keys and codes are encrypted with Windows DPAPI and only work for the Windows account that saved them.

### 2. Daily work

- **เพิ่มเรื่อง** opens a blank form. A new record shows "รอเลขที่" until it reaches the sheet,
  which gives it the next number for the year (e.g. `0975/2569`).
- Click a row to view it; edit from there. If someone else changed the same record first, the app
  shows a conflict and asks which version to keep. It never overwrites silently.
- Deleting asks for the officer and a reason. The record is hidden, not removed from the sheet.
- Work offline as usual: changes queue and are sent when the connection returns.

### 3. Sheet rules

- Column A (KeyID) of `record`, `report` and `extra-doc` is an array formula. Never type in it.
  If values get typed there, sync stops with a "KeyID column" message until they are cleared.
- The app adds `Rev`, `DeletedAt` and `WrittenBy` columns and creates `log` and `_sync_lock` tabs.
  Leave them in place.

## Architecture

```
┌──────────────── Tauri window (Rust shell, src-tauri/) ────────────────┐
│  Frontend: TypeScript + Tailwind (web/)                               │
│     Ledger · Statistics · Settings · PDF print                        │
│                 │ HTTP 127.0.0.1:<random port>, X-DRT-Token header    │
│  Go sidecar (server/)                                                 │
│     api/ ─ store/ (SQLite: records, docs, lookups, outbox, log)       │
│            syncer/ ─ sheets/ ── Google Sheets API or Apps Script       │
└───────────────────────────────────────────────────────────────────────┘
                                   │
                         Google Sheet (shared by all PCs)
```

- The Rust shell starts the Go backend as a sidecar with a random token. The backend listens on a
  random local port and prints it on its first stdout line, and is killed when the window closes.
- **All reads are local.** Every write updates SQLite and queues an `outbox` row in one transaction.
- **Push** takes a lock tab in the sheet, re-reads the target rows, compares `Rev` (optimistic locking,
  conflicts go to the user), allocates new IDs from the sheet's current maximum, and writes in one batch.
- **Pull** upserts rows by KeyID, skips records with unsent changes, and refuses to apply an empty read.
- Statistics are computed from SQLite; the sheet's old statistics tabs are not used.

More detail: [ARCHITECTURE.md](ARCHITECTURE.md) (original spec) and [CLAUDE.md](CLAUDE.md)
(API, sync invariants, sheet contract).

## Development

Toolchain: Node 24, Go 1.26, Rust with the `x86_64-pc-windows-gnu` host.

```bash
npm install && npm --prefix web install
npm run dev            # build the Go sidecar, then tauri dev (first run compiles Rust, ~5 min)
npm run build          # release installers in src-tauri/target/release/bundle/{nsis,msi}
cd server && go vet ./... && go test ./...
npm --prefix web run build   # TypeScript type-check + Vite build
```

The backend can run alone: `cd server && go run . -db dev.db` (auth is off without `-token`).

### Releasing

1. Bump `version` in `src-tauri/tauri.conf.json`.
2. `npm run build`.
3. Create a GitHub release and attach the `-setup.exe` and `.msi` from `src-tauri/target/release/bundle/`.

## Data and privacy

The repository holds no complaint data. The local database (`drt.db` in the app-data folder),
service-account keys, the web-app code, `.clasp.json` and CSV exports are git-ignored.
Test fixtures use made-up names.
