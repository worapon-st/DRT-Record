# Frontend v2: design direction (prototype)

Open `index.html` in a browser (or the `redesign-v2` entry in `.claude/launch.json`, a static server on :4173).
Mock data, no backend. Today is fixed at 13 ธ.ค. 2569. Nothing in `web/` changes until this design is approved.
`geo.js` is generated from `web/src/geo.ts` + `web/src/assets/geo-shapes.json`; `logo-1567.png` is copied from `web/src/assets`.

## Round 2

- Top bar: the 1567 logo replaces the text name (click = ภาพรวม). Tabs: ภาพรวม · ทะเบียน · สถิติ · ตั้งค่า (keys 1–4), with a sliding underline.
- Every segmented switch has one sliding thumb. The year switch is ทุกปี · 2567 · 2568 · 2569 on every screen and shared between them; ทุกปี turns the monthly chart into yearly bars.
- Changing a filter on the same screen no longer replays the entrance: bars, heat cells and map areas tween from their old size and colour, and numbers count from the old value.
- Sync, CSV, PDF, connection test and delete show a centre popup: a spinner, each step ticked off with its result, then a green tick and auto-close.
- Settings: the side menu stays on screen while scrolling and marks the section in view.
- Form: picking a status, อำเภอ or ประเภท updates in place, so the form keeps its scroll position.
- New สถิติ screen: a frequency map of Nakhon Pathom by อำเภอ or ตำบล. Click an อำเภอ to zoom into its ตำบล (named); click a ตำบล to open its complaints. Beside it the top areas, then channel, sub-type, officer, and a type × month grid.

## What changes

| v1 | v2 |
|---|---|
| Sidebar with 5 icon items | Top bar with 3 text tabs: ภาพรวม · ทะเบียน · ตั้งค่า |
| Statistics is its own screen, ledger has a bento above the table | One **ภาพรวม** home screen holds every figure; the ledger is just the table |
| Three registers in the menu | One **ทะเบียน** tab, a segmented switch for เรื่องร้องเรียน / รายงานผล / หนังสือเข้าอื่น |
| Lucide icons everywhere, per-type icons and colours | **No icons.** Text, numbers, one status dot. Type colours dropped: one ink ramp |
| Paper stamp header, garuda, stamped เลขที่ boxes | Plain mono เลขที่, a small status pill |
| Date range, type select, year seg, broom button always visible | Search, status segment (with counts) and year. Type is a plain select. Date range left out of the toolbar for now |
| Detail panel squeezes the table | Sheet slides over the table from the right, table keeps its columns |
| Hint text under the table, long notes under each chart | No hint text. Keys are in the tab titles (tooltip) |

## Round 3

- Colour, same tone: each type has its own muted colour (table dot, rank bars, heat rows, filter chips, Settings). States: ยุติ teal, ระหว่างดำเนินการ amber, รอรับเรื่อง slate, overdue rose. Monthly bars are stacked by state. Maps use one teal-to-navy ramp.
- Active tab is a solid navy pill that slides; the register switch and Settings menu use the same solid pill.
- อำเภอ and ปี are one control each: `[ทุกอำเภอ | อำเภอ ▾]`, `[ทุกปี | ปี ▾]`. The dropdown half remembers the last choice.
- Changing year, อำเภอ or a filter redraws only the card contents: the header never reloads, numbers roll digit by digit from the old value, bars and colours slide, ranked rows glide to their new place.
- ตัวกรอง (three-line button, key F) on ภาพรวม, ทะเบียน and สถิติ: multi-select ประเภท, สถานะ, ช่องทาง, เจ้าหน้าที่ (ผู้ส่ง for letters), each with its count. Active filters show as removable chips under the header.
- Undo / redo (↶ ↷, Ctrl+Z / Ctrl+Y) for add, edit and delete; the toast after each change also offers เลิกทำ. In the real app, undoing a delete needs a restore (un-delete) call on the backend, and undoing an add is a delete.

## Round 4 (fewer clicks)

- ‹ › in the top bar step back and forward through what was on screen: page, register, year, อำเภอ, filters, map type, map level. Also Alt+← / Alt+→ and the mouse side buttons. Undoing a data change moved to the toast's เลิกทำ and Ctrl+Z.
- Density grids (ประเภท × อำเภอ) use one colour scale for every cell, the same scale as the map, with a รวม column.
- Cards, trend tiles and list rows lift a little under the pointer.
- Settings lists show one item per line with its record count; officers have an on/off switch (one click) instead of chips.
- ส่งออก PDF opens a picker like the main program: every figure ticked by default (one click prints), and each ยอดรวม can count all values or only the ones picked.
- Changing page slides the new page in from the side of the tab you went to; changing register keeps the head and slides only the table.
- สถิติ shows the main program's figures: four KPIs (ทั้งหมด with a status bar, ยุติ, ระหว่างดำเนินการ, รอรับเรื่อง), the map with one chip per type (the map recolours in that type's colour), monthly/yearly bars, a trend tile per type against last year, ประเภทปัญหา × อำเภอ, and the seven ยอดรวม blocks (ตำบล and ประเภทย่อย show the top 10 plus "และอีก N").
- Few clicks: a KPI opens the ledger already filtered; a type, channel, status or officer row in ยอดรวม toggles that filter; a อำเภอ row zooms; a ตำบล or ประเภทย่อย row opens the ledger searched for it.

## Round 5

- Dark / light theme: a switch in the top bar (key T). The sun slides over and becomes a moon; colours fade instead of snapping. Every colour is a token, and maps and grids use a scale made for each theme. It starts from the Windows setting and remembers the choice per device.
- Settings → ประเภทเรื่อง: type a name, pick one of 12 colours, press เพิ่มประเภท (or Enter). Click any type's colour to change it from the same palette.
- Pin (the sheet's Pin column): a pin in every row (shows on hover, key P on the selected row) and in the detail panel. Pinned items stay on top under a red banner with a count, on a light red row with a red edge. Pinning can be undone like any change.

## Round 6

- First open in a window: the logo appears in the middle with a short loading line, then flies into its place in the header while the page comes in.
- Background: soft colour washes under a fine grain (an SVG noise layer), in both themes.
- Theme change: the new theme spreads out in a circle from the switch (View Transitions). PDF/print always uses the light theme (the app switches to light just for printing and back after).
- Ledger: the empty strip on the right is gone (the red banner spanned more columns than the table has). A row lifts and casts a shadow under the pointer.
- New complaint is a round (+) button. The form opens as a dialog in the middle of the window, growing out of the button that opened it; the + turns into a red × while it is open. Ctrl+Enter saves. Editing from the detail panel opens the same dialog over it.
- Clicking the logo folds the page tabs away (and back); the current page name shows beside the logo while they are hidden. Key [ does the same, and the choice is remembered.

## Round 7

- Hidden menu: pointing at the logo (or the page name next to it) slides the tabs out; pick one and they fold away again. Clicking the logo still pins them open or hidden.
- A row under the pointer casts a shadow above and below, so it stands off the rows around it.
- The overview's three insight lines moved behind one (?) next to the title, with a red count. Point at it (or tab to it) to read them.
- Settings: ประเภท, ประเภทย่อย and เจ้าหน้าที่ share one list. Each has an add bar (a sub-type picks its type and its own colour). Click a name to rename it; a confirm dialog shows old → new and how many records change with it. The rename can be undone.

## Round 8

- The (?) insight card now opens above the KPI cards, not behind them.
- Menu: no clicks. It starts folded, showing only the current page name; pointing at the logo or the name unfolds the tabs (a left-to-right reveal, buttons following one by one), and they fold back a quarter second after the pointer leaves. Key [ keeps them open.
- Ledger dates show DD/MM only (the เลขที่ already carries the year); the full date is in the cell's tooltip.

## Round 9 (features)

- Status in one step: the status pill in each ledger row is a button; it opens a 3-item menu under it. The change is a normal edit (synced to the sheet) and can be undone.
- Bulk: a checkbox column in every register; ticking rows brings up a bar at the bottom: change status (complaints) or assign an officer, for all ticked rows at once. One undo reverts the batch.
- Officer workload: a card on the overview with open cases per officer (waiting / in progress, how many past 30 days, "ว่างสุด" on the least loaded); a click opens the ledger filtered to that officer's open cases. The form's officer picker shows each officer's open count too.
- Report period: the PDF dialog picks the whole year (or the screen's range), one month, or a date range, and shows how many cases that covers.
- Date range: "ช่วงวันที่" next to the year on the overview, statistics and ledger, with quick picks (this month, last month, this quarter, last 30 days, ปีงบประมาณ). Year-on-year figures compare with the same range a year earlier. Picking a year clears it.
- Reply letters: a complaint answered by a หนังสือรายงานผล shows "ตอบแล้ว <letter no.>" in its row and lists the letters (clickable) in its panel; a closed case without one says so. In the report register the เรื่องเลขที่ opens the complaint.
- เลขที่ in the form: blank means automatic (the placeholder shows the next number); typing one (e.g. 12 → 0012/2569) is checked for format and duplicates. Editing a record can correct its เลขที่.

Backend notes for the port: a typed เลขที่ must be reserved at push like copied items are, and changing a เลขที่ changes the sheet's KeyID formula, so the record must be re-keyed after the push.

## Round 10

- First run on a computer: a setup screen (welcome → connect Google Sheet by Apps Script URL + token or a service-account JSON, with live checks → first pull counting records per register) before the app opens; "ตั้งค่าภายหลัง" skips it. After that, only the short logo intro once per window. Open `/?setup` to see it again.
- Workload card: name, bar and count only. Officer pickers read "name (open cases)".
- Ledger dates read "22 ก.พ." (no year; the เลขที่ has it).
- The menu is static: the tabs are always shown, and the selected tab's highlight no longer slides.

## Round 11

- Page switch no longer uses a View Transition (it snapshotted the whole, very tall page, which stuttered). The old page fades out in 130 ms, the new one is drawn while nothing shows, then slides in over 340 ms. Only opacity and transform animate. A second click mid-switch goes straight to the newest page.
- First start (setup and the logo intro): the app is drawn underneath while the cover still hides it. The cover then only fades, a copy of the logo flies to the header, and the page and header ease in under it.

## Round 12

- Map: at อำเภอ level only district outlines show (no ตำบล lines inside); at ตำบล level a ตำบล's edge shows only under the pointer. The area under the pointer (the whole อำเภอ at district level) lifts above the map with a drop shadow, like a ledger row.
- Switches inside cards (อำเภอ/ตำบล, รายเดือน/รายปี) show the chosen side in solid ink.
- Trend card: a small line legend (solid = this year, dashed = last year) instead of a sentence. Heat grids: a colour scale from 0 to the largest cell instead of words.
- Totals cards: one bar per row for the total; only ตามสถานะ is coloured by state.
- (?) insight card: the button no longer grows under the pointer (that moved its edge and re-opened the card), the gap to the card is bridged, and closing waits 0.12 s.
- Easter egg: clicking the logo plays a soft chime (Web Audio, no files) and throws a few sparks, climbing a note per click; five quick clicks spin the logo, set off confetti and show "ศูนย์ดำรงธรรม 1567 · ยินดีรับใช้ประชาชน".

## Round 13

- Map labels sit at the inside centre of each shape (the point farthest from its edges, `pole()`), vertically centred, so they no longer land on a border. At ตำบล level every ตำบล is named; a name that cannot fit its shape shrinks, and is left out only if it still does not fit.
- Totals: a แท่ง / โดนัท switch over the seven totals cards. A donut shows the top eight items (ten for ตำบล and ประเภทย่อย), with the rest folded into "อื่น ๆ"; pointing at a slice or a legend row pops that slice out with a shadow, fades the rest, and the centre shows its name, count and share. Clicks filter exactly as the bars do. ตามประเภท and ตามสถานะ keep their own colours; the rest use the ink ramp.

## Insight first

The home screen answers what a centre head asks each morning:

1. **How many this year, and is it rising?** Count against the same period last year.
2. **How much is closed?** Closure rate.
3. **What is stuck?** Open, and **over 30 days** in red. Every KPI is a button that opens the ledger with that filter.
4. **When?** Monthly bars (closed solid, open light) with last year's level as a tick.
5. **What is rising?** Types ranked, each with its change against last year.
6. **Where?** อำเภอ ranked with closure rate, and a type × อำเภอ heatmap.
7. **What to chase today?** The six oldest open complaints, one click to open.
8. Three generated one-line notes (ข้อสังเกต) that name the biggest change.

## Motion (simple, one job each)

- Numbers count up when a screen opens.
- Bars grow from zero with a short stagger; sparklines draw once.
- Table rows slide in on the first draw only; filter changes swap with no motion, so typing stays calm.
- The detail sheet slides in, the dialog scales in, a saved row flashes once.
- Tab switches crossfade (View Transitions when the WebView supports them).
- Everything rests under `prefers-reduced-motion`.

## Look (shadcn/ui language, plain CSS)

Zinc neutrals, 1px borders, 8px radius, soft shadow on raised layers only. Sarabun for text,
IBM Plex Mono for figures and เลขที่. One accent, ink navy `#1f3b63`. State colours: ยุติ green,
ระหว่างดำเนินการ amber, รอรับเรื่อง grey, overdue red text.

When it is approved, it ports into `web/src` as the same `render*` structure: `style.css` is replaced,
`ledger.ts` loses the bento, `stats.ts` becomes the overview, the sidebar and `SPRITE` icons go.
shadcn/ui and Motion are React libraries; the app has no framework, so v2 copies their look and
timing in plain CSS rather than adding React.
