# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

GitHub repo: https://github.com/worapon-st/DRT-Record.git

## Commands

Run from the repo root unless noted. Toolchain: Node 24, Go 1.26, Rust (the `x86_64-pc-windows-gnu` host).

- `npm run dev` — builds the Go sidecar, then runs `tauri dev`: the Vite dev server on :1420 plus the desktop window. The first run compiles Rust for about 5 minutes.
- `npm run build` — builds the sidecar and a release installer (`tauri build`).
- `npm run build:sidecar` — `go build` into `src-tauri/binaries/drt-server-<rust-host-triple>.exe`. Tauri's `externalBin` needs this name. `cargo check` in `src-tauri/` fails if the file is missing, so rerun this after any Go change.
- `cd server && go vet ./... && go test ./...` — Go checks and tests. For one test: `go test ./internal/store -run TestName`.
- `cd server && go run . -db dev.db -fake-sheets` — the same, syncing with in-memory template sheets (`devfake.go`, one per web-app URL or sheet id; an address containing `seed` starts with sample records: 3 for ศูนย์ดำรงธรรม, 12 consumer complaints with ผู้ถูกร้อง for สคบ.), so setup and sheet switching can be tried without Google.
- `cd server && go run . -db dev.db` — runs the backend on its own. It prints `PORT=<n>`. Without `-token`, auth is off. `-addr 127.0.0.1:8787` fixes the port, so `VITE_API_BASE=http://127.0.0.1:8787 npm --prefix web run dev` runs the frontend in a browser.
- `npm --prefix web run build` — TypeScript type-check (`tsc`) plus the Vite build. This is the frontend's only lint for now.

When smoke-testing with curl from Git Bash on Windows, send Thai JSON from a UTF-8 file (`--data-binary @body.json`). Thai text passed inline as a command-line argument reaches the server as `????`.

## Status

Done: the scaffold, record CRUD with the change log, the `report` and `extra-doc` registers, Google Sheets sync (`server/internal/syncer`) over a service account or the Apps Script web app (`appscript/`), the Ledger, Statistics and Settings screens, automatic sync, and CSV/PDF export. The sync has only been tested against the in-memory fake (`sheets/fake.go`) and an httptest stand-in for the web app, not a real sheet or deployment. Design inputs:

- `ARCHITECTURE.md` — the spec: goals, features, tech stack. Treat it as the source of truth.
- `complain tracker desktop app.html` — the original "Ledger" UI prototype (local only, git-ignored). It defined the screens and UX; the visual style has since moved on (see "Visual style" below).
- `ux-concept/` — the standalone UX concept (mock data) that the current frontend was ported from.
- `DESIGN.md` — the "ThoughtStream" blog design system. It is unrelated to this app and is only a placeholder. Do not follow it.

Visual style: the design in `redesign_frontendv2/` (v2, `DESIGN-V2.md`) is the source of truth. `web/` is a port of it on the real API; keep the two in step and don't change the design or behaviour in `web/` alone. Plain CSS with custom properties (`web/src/style.css`, copied from the prototype plus the real-app additions at its end), no icons, light and dark themes, Sarabun and IBM Plex Mono (`@fontsource`, bundled for offline use).

## What the app is

A serverless desktop app (Tauri) that replaces a Google Apps Script. It handles complaint records for a provincial Damrongdham centre (ศูนย์ดำรงธรรม, Nakhon Pathom). The UI text is Thai. Reads come from a local SQLite cache. Every device shares data through the same Google Sheet URL, which is the sync and backup store. There is no hosted server.

## Architecture

Layout: `server/` (Go module), `web/` (Vite + TS, plain CSS), `src-tauri/` (Rust shell), `scripts/build-sidecar.mjs`.

How the shell starts the backend (`src-tauri/src/lib.rs`):
1. Setup spawns the `drt-server` sidecar with `-db <app_data_dir>/drt.db -token <uuid>`.
2. The server listens on `127.0.0.1:0` and prints `PORT=<n>` as its **first stdout line**. Keep that contract.
3. The `backend_info` Tauri command returns `{port, token}` once the port is known.
4. `web/src/api.ts` sends every request with the `X-DRT-Token` header. In a plain browser it falls back to `VITE_API_BASE`.
5. The sidecar is killed on `RunEvent::Exit`.

Organizations: the app keeps records for more than one office (`server/orgs.go`: `drt` ศูนย์ดำรงธรรม, the default, and `ocpb` สคบ.). Each has its own SQLite file next to `-db` (`drt.db`, `ocpb.db`), so its own records, lookups, settings, sheet and sync loop; the `X-DRT-Org` header picks one (missing = the first; an unknown one is refused with 400, never another organization's data). A `PUT /settings` that names a sheet or Apps Script URL another organization already uses is refused (`sheetTaken`), so two organizations never push into the same tabs; exported CSV names carry the organization (`orgLabels`). `seeds` fill an empty database with sample Type/SubType/Officer/Channel lists, not marked as edited, so a connected sheet's lists replace them. In the frontend `ORGS` (top of `app.js`) holds each one's name, logo and whether its form has the จังหวัด switch; clicking the header logo flips it and the other organization's colours (`:root[data-org=ocpb]` in `style.css`, `TCOLS`, `RAMPS`) spread out from it.

Go middleware order is `cors → auth`. The token header triggers a CORS preflight, so OPTIONS must be answered before auth. Allowed origins are listed in `server/main.go`.

`src-tauri/Cargo.toml` builds the lib as `rlib` only. With `cdylib`, linking `app_lib.dll` fails ("ld returned 5"): the MinGW linker can't export that many symbols. Don't add it back unless you move to the MSVC toolchain.

### Record API (local; nothing reaches the sheet until sync pushes the outbox)

- `GET /records?year=&from=&to=&q=&sort=&order=desc&deleted=1` — dates are `YYYY-MM-DD`. `sort` must be one of the keys in `sortColumns`, and any other value falls back to `acceptDate`. Ties sort by ID (year, then number) in the same direction, and items still waiting for an ID count as newest (`orderBy`).
- `POST /records/export.csv` and `POST /docs/:register/export.csv` take the same query (plus repeated `type=` and `state=` for records, `sender=` for letters: the ledger's client-side filters, applied by `keepIf`). They write a UTF-8-BOM CSV into the user's Downloads folder (`export/`) and return `{path, rows}`; the desktop window has no download UI of its own.
- `GET /records/:keyId` returns `{record, history}`.
- `POST /records/:keyId/restore {rev}` (and `/docs/:register/:keyId/restore`) undoes a delete made here: clears `deleted_at`, rev+1, queued as an update.
- A record's `id` may be typed on create or corrected on edit (`^\d{1,6}/\d{4}$`, not used by another live local record, else 400). The push keeps it unless the sheet already has that ID (then a create gets the next free one and an edit keeps the sheet's).
- `POST /lookups/:kind/rename {from, to, type}` (Type, SubType, Officer, Channel) renames the list entry and every live item that uses it, each as a queued edit; for SubType, `type` limits it to that type's records. Export endpoints also take a JSON body `{keys}`: exactly those items, in that order (the rows on screen).
- `POST /records` takes `{record, officer}`. `PUT /records/:keyId` takes `{record, officer, reason}`. `DELETE /records/:keyId` takes `{rev, officer, reason}` and soft-deletes.
- `GET /lookups` returns the lookup lists (empty until sync fills them). `PUT /lookups/:kind {values, parents}` replaces the `Type`, `SubType`, `Officer` or `Channel` list (Settings' list editors, `store/lookups.go`); it is marked edited, the next push writes that column of the `database` tab (`pushLists`, header found in row 1), and pulls keep the local list until then. The push merges: `lookups_base:<kind>` in `sync_state` is the list before the first unpushed edit, and `mergeList` (`syncer/lists.go`) applies only this device's changes to the sheet's current list, under the sheet lock, so two devices editing one list both keep their changes. `parents` (SubType) sets a sub-type's problem type, stored in `lookups.parent` and shared through the `SubTypeOf` column (row-aligned with `SubType`, created when needed; `shareParents` fills it once from devices upgraded from a version that kept the link per device). An officer keeps its `OfficerHidden` flag by name, and the push rewrites `OfficerHidden` row-aligned with `Officer`. Renaming doesn't touch existing records. The list order is the order of the values sent (rowid), which Settings sets by dragging a row's grip (`saveOrder`); a sub-type moves only within its type. `SubDistrict` lookups (ตำบล) carry their อำเภอ in `parent`; they live in their own `subdistricts` table keyed on (district, name), because a ตำบล name can repeat across อำเภอ (บางระกำ, ดอนตูม).
- Letter registers (`report` = หนังสือรายงานผล, `extra-doc` = หนังสือเข้าอื่น) share one `docs` table (column `register`) and the same shape of API under `/docs/:register` (list, `/years`, `/:keyId` GET/PUT/DELETE). Code lives in `store/docs.go`; the outbox row carries the register.
- `GET /stats?year=&district=&from=&to=` returns the aggregates for the Statistics screen (`store/stats.go`). A `from`/`to` date range replaces the year (months of different years add up). `geo` counts records per ตำบล label, in total and per type, for the map. Repeated `only.<field>=v` (fields in `store.OnlyColumns`: type, subType, district, subDistrict, channel, state, officer; `v` empty = not filled in; a subDistrict value is `store.SubDistrictLabel`, "ตำบล · อำเภอ", the same name `subDistricts` counts use) counts only records with one of those values; the PDF dialog's value pickers (`PDF_FILTERS` in `stats.ts`) use it to refetch narrowed figures before printing. Officers hidden in the sheet (`OfficerHidden`) or switched off in Settings (`inactiveOfficers`) are left out of the officer breakdown; their records still count in the totals.
- Errors: 400 for invalid input, 404 for not found or already deleted, 409 when the rev is stale.

Invariants that sync code must keep:
- Every write runs one transaction that updates `records` and inserts into `outbox` (via `logAndQueue`). Never write `records` outside that path. Only deletes get a `change_log` row (and so a `log`-tab row): a delete takes the item out of view, so who and why must be kept; adds and edits show in the record itself. `History` returns delete entries only.
- `rev` is optimistic locking. The client sends the rev it loaded, a mismatch returns 409, and each write increments rev. `outbox.base_rev` is the rev the edit was based on, so the push compares it with the sheet's rev.
- `CreateRecord` leaves `id` empty and creates a temporary UUID `KeyID`. The sheet push allocates the ID, and the sheet's column A formula then gives the real KeyID (see the sheet contract).
- Add and edit take no officer or reason (the frontend saves the form directly). Delete requires both (the delete dialog). Once `lookups` has Officer rows, the deleting officer must be one of them.

SQLite uses `modernc.org/sqlite` (pure Go, no cgo), one connection. The schema lives in `server/internal/store/store.go`. Schema changes go in the `migrations` list there (tracked by `PRAGMA user_version`); never edit the base schema of an existing table.

### Sync and settings API (`server/internal/api/sync.go`)

- `GET/PUT /settings` (connection `service`|`script`, sheet URL, web-app URL, tab names, pull interval, type colours/icons). An empty `reportTab`/`extraDocTab` means that register is not synced (its outbox items stay queued). `PUT /settings/key` takes the raw service-account JSON; `PUT /settings/script-token {token}` stores the web-app token (DPAPI, secret `script_token`).
- Apps Script mode: `sheets/script.go` implements the same `Client` by POSTing `{token, op, ...}` to `appscript/Code.gs`, which only proxies the advanced Sheets service (batchGet, batchUpdate, append, ensureTab, ensureGrid, title). All sync logic stays in Go. After editing `Code.gs` it must be redeployed as a new version (see `appscript/README.md`).
- `GET /sync/status`, `POST /sync/test`, `POST /sync/pull`, `POST /sync/push` (push then pull), `POST /sync/conflicts/:id/resolve {keep: "sheet"|"mine"}`. Switching sheets (`Syncer.SaveSettings`, behind `PUT /settings`): when the new settings name a different spreadsheet than a non-empty old one (`Settings.SheetKey`: the sheet id, else the web-app URL; clearing the link is not a switch), it waits for any running sync and, in one transaction, clears records, docs, change_log, the outbox and the sync times, keeping the lookups (`store.SwitchSheet`). It refuses with 409 `pending_items` while the outbox holds anything; the setup flow pushes to the old sheet first. `POST /sync/reset` (`Syncer.ClearCache`) clears the same cache without a settings change: setup calls it on every reconnect of a device that had a sheet (after pushing what is pending), so the first pull loads the sheet as it is now. Both ask first when this computer holds data (the setup's inline `su-warn` panel, and a dialog when the Settings link field names another sheet). It also sets `carry_lists`: the next `pushLists` writes this device's `store.CarryKinds` lists into the new `database` tab's missing or empty columns, once, and lists the new sheet already has win. There is no "copy data into a new sheet" feature: users duplicate the sheet in Google Sheets.
- Sync errors carry a `code` (`not_configured`, `sheet_locked`, `sync_running`, `no_access`, `bad_token`, `script_setup`, `script_old`, `key_column`, `pending_items`; `script_old` = a deployed Code.gs without an op the app calls). `web/src/api.ts` maps each code to Thai text, so add a new code in both places.

Backend layout:

```
Go sidecar (Gin)
   ├─ store/   SQLite: records, docs, lookups, change_log, outbox, sync_state, settings; stats.go aggregates
   ├─ sheets/  Client interface: Google API, Apps Script web app, in-memory fake for tests
   ├─ syncer/  pull, push outbox, sheet lock, conflicts, log append, scheduler loop; registers.go describes each tab
   ├─ secret/  DPAPI encryption of the key and web-app token (Windows)
   ├─ api/     HTTP handlers
   └─ export/  CSV files (PDF is printed by the frontend)
```

Frontend (`web/src`): no framework. `main.ts` imports the fonts, `style.css`, `geo-data.js` (sets `window.GEO`/`GEO_SHAPES`, generated from `geo.ts` + `assets/geo-shapes.json`) and `app.js`. `app.js` is the prototype's script with its mock data replaced by a data layer at the top: `loadAll()` fills `REC`, `DOCS`, the lists (`derive()`: lookups first, then names the records use; a sub-type's type comes from the lookup's `parent` and the pairs records use, colours from `settings.typeStyles`/`subTypeStyles`), and every write goes through `commit(label, doFn, undoFn)` (queued, async, then reloads), so undo/redo calls the API (`put`, `del`, `restore`). `pollStatus()` reads `/sync/status` every 5 s, drives the header sync line and reloads when `lastPull`/`lastSync` change. `busy()` steps may be async functions and show a failure state. The PDF is `buildPrint()`: the stats sections tagged `data-part`, drawn into `#print` and printed; rankings cut short on screen (`firstN`, opened by `moreBtn`, state in `S.exp`) print in full, and `pages()` splits a list too long for A4 into numbered figures (`@media print` at the end of `style.css`). `app.js` is plain JS (tsc doesn't check it; Vite bundles it); escape every value with `esc()`. `api.ts` sends requests with the token; `updater.ts` wraps the Tauri updater.

Auto-update: `tauri-plugin-updater` + `tauri-plugin-process`. The feed is `releases/latest/download/latest.json` on GitHub (`plugins.updater` in `tauri.conf.json`; `pubkey` must hold the signing key's public key before a release). On start and from Settings the app calls `check()`; installing downloads first, then calls the Rust command `stop_backend` (a running `drt-server.exe` would block the installer), installs (passive NSIS) and relaunches. `npm run release` builds with `tauri.release.conf.json` (`createUpdaterArtifacts`) and writes `release/` (installer, `.sig`, `latest.json`); `npm run version:set X.Y.Z` bumps every version field.

Decisions already made:
- The Go backend runs as a Tauri sidecar.
- Google access is either the Apps Script web app (URL + shared token) or a service-account JSON that the user imports once in Settings. Secrets are stored DPAPI-encrypted in the settings table (`secret:` key prefix), tied to the Windows account. On other OSes `secret_other.go` stores it unencrypted.
- Type and sub-type colours and icons (`typeStyles`, `subTypeStyles`; `subTypeStyles.parent` is no longer used), and which officers are switched off (`inactiveOfficers`: hidden from the pickers and the officer statistics), are saved per device, not in the sheet. The Type, SubType and Officer names are edited in Settings and written to the sheet's `database` tab (colours and icons through drop-down pickers, `<details data-drop>`; `OfficerHidden` is still set in the sheet).
- Synced tabs: `record`, `report`, `extra-doc`, the change-log tab and the lookup lists.

### Sync and race-avoidance rules

- All reads are local. Pull fetches the sheet and upserts by `KeyID`.
- Writes go to an `outbox` first, then are pushed to the sheet by `KeyID`.
- Before pushing, re-read the row. If its `rev` changed remotely, show a conflict dialog. Never overwrite silently.
- Allocate new IDs at push time from the sheet's current max ID, so two devices cannot take the same ID.
- Deletes are soft. Rows are not removed from the sheet.
- Every delete must record the officer and the reason, and append both to the change-log tab. Adds and edits are not logged.

Sync runs on its own (`Syncer.Loop`): every successful write handler calls `Syncer.Kick` (wired in `api.Register`), which pushes then pulls about 1 s later. It also pulls every `pullMinutes` (default 1) and retries pending outbox items every 30 s. The frontend polls `/sync/status` every 5 s and reloads the screen when `lastPull`/`lastSync` change. The header has one "ซิงก์" button (`POST /sync/push`, push then pull) as a manual fallback; there is no separate pull button.

How `syncer` implements these:
- Pull upserts by KeyID but skips any record that still has outbox items. It drops local rows that are missing from the sheet, including every row when a tab (whose `KeyID`/`ID` header was found) has no data rows; rows with outbox items stay.
- Push takes the `_sync_lock` tab lock (A2:B2 holds the device and expiry). It writes the lock, waits `LockWait`, then re-reads it to confirm. The lock has a 60 s TTL.
- Push then re-reads the sheet rows and sends all changes in one `BatchUpdate`.
- Sheets rejects writes past a tab's grid (a fresh template copy can be A–AC wide and 1000 rows tall). `growFor` calls `Client.EnsureGrid` before header fixes, new rows and list columns, never on a sync with nothing new.
- Column AF (WrittenBy) holds `device:outboxID`. A retry after a crash finds its own marker and does not report a conflict.
- New IDs keep the existing format (for example `0001/2569`) and count up per year; a tab with no IDs yet starts at `0001/<BE year>`.
- A record's change-log rows are appended to the `log` tab only once that record has nothing left in the outbox.
- Text is written `USER_ENTERED` with a leading `'`, so the sheet never turns it into a number or date. Dates are written the same way, as `DD-MM-YYYY` text with a CE year (`sheetDate`), which is how the sheet holds them. Never write ISO dates: Sheets would turn them into date cells with a different format. Values are read `UNFORMATTED_VALUE`. `parseDate` accepts serials, ISO dates, d/m/y with BE or CE years, and Thai month names.

## Google Sheet contract

Template: "Redesign [Template] DRT-Record" in the owner's Google Drive (its file id is kept out of the repo).

- The header row of each synced tab is found by scanning the first 12 rows for `KeyID`, `ID` in A–B (`findLayouts`); the template has it on row 5 for `record`.
- `report` / `extra-doc` tabs: A–J are KeyID, ID, AcceptDate, BookDate, Sender, BookNumber, Description, Ref, Officer, Pin; K is Topic (added by the app; `ensureLayout` writes the header if blank); the app's columns are L Rev, M DeletedAt, N WrittenBy. This column order is an assumption not yet checked against the real tabs.
- `record` tab: columns A–Q are the app's data: KeyID, ID, Key, AcceptDate, ReceiveDate, Channel, Reporter, Adress (sic), Contact, Description, District, Type, SubType, State, Officer, Remark, Pin; R is Topic (หัวข้อ, a short headline added by the app; `ensureLayout` writes the header if blank). Every ledger shows Topic as its own column.
- Column C `Key` is the MOI ID (the Interior Ministry's own complaint number). Only ศูนย์ดำรงธรรม shows it (`ORGS.drt.moi`: form, card, print); สคบ. leaves it blank.
- `KeyID` is the unique key. `ID` can repeat, so never key on `ID`.
- Column A (KeyID) is computed by an array formula in the header cell (e.g. `R20260974` for 0974/2569), in `record`, `report` and `extra-doc`. Push never writes column A: any value typed under the formula blocks it (`#REF!`), every KeyID goes blank, and a pull would then drop those records. A new row is written from column B, then A is read back and the local record, its change_log and outbox rows are re-keyed from the temporary UUID to the sheet's KeyID (the UUID is written only if A stays blank, i.e. the tab has no formula). A row with an ID but no KeyID, or a `#…` header, stops sync with `ErrKeyColumn` (code `key_column`). Crash retries find their row by the WrittenBy marker.
- Columns S–AC (Month, Year, IsClosed, IsOpen, DaysOpen, DupMOI, Issues and others) are sheet formulas. The app computes them itself and never writes them.
- The app adds three columns after them: AD Rev, AE DeletedAt and AF WrittenBy (`syncer/layout.go`). After those come the register's extra data columns (`register.extra`), kept past the formulas so nothing moves: `record` has AG SubDistrict (ตำบล) and AH Province (จังหวัด; blank = นครปฐม, set only by an organization whose form has the นครปฐม / อื่น switch, and then อำเภอ and ตำบล stay blank) and AI Respondent (ผู้ถูกร้อง, the person or business complained about). `ensureLayout` writes a blank extra header, and stops sync if the column is already headed with something else. It also creates a `log` tab (header `logHeader`) and a `_sync_lock` tab if they are missing.
- The `statistics`, `statistic-district`, `stat-each-year` and `stat-all-district` tabs are old Apps Script outputs. Recompute them from SQLite and do not sync them. Use `stat-each-year` only to check results, for example 2026: 966 total, 437 closed.
- `database` tab: the lookup lists for Type, SubType, Channel, District, SubDistrict, State, Officer and Year. Officers in the `OfficerHidden` column are excluded from statistics. `SubDistrictOf` holds each ตำบล's อำเภอ, row-aligned with `SubDistrict`; `SubTypeOf` holds each sub-type's problem type, row-aligned with `SubType`. When the tab has no `SubDistrict` column, `ensureLayout` appends both columns filled with the 106 ตำบล of Nakhon Pathom (`syncer/subdistricts.go`); after that the sheet's list is used as is.
- The closed state is `ยุติ`. Other states include `รอรับเรื่อง` and `ระหว่างดำเนินการ`.

## Feature requirements to keep in mind

- Record list: a table, current year by default (or all years). State is shown as a coloured pill. Click a row for the detail panel. Search, date range, sort per column, asc/desc.
- Statistics: monthly and yearly vertical bars, trend per problem type, type × district heatmap, horizontal bars for every stat.
- Export: A4 portrait PDF with checkbox selection of stats. No figure may split across pages, and the export date goes in the top-right. Also export CSV.
- Settings: sheet URL, type name/colour/icon, officer names, pull interval.
