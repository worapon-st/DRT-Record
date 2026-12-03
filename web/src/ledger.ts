import { S, PAGE, activeOfficers, lookup, regInfo, type Drawer } from './state'
import type { Doc, Item, Rec } from './types'
import { ICON, be, esc, fieldList, fmtDate, fmtDateTime, stateLook, styleFor, svg, typeIcon } from './ui'
import { DOC_SORTS, docCard, docFormBody, docViewBody } from './docs'

const $ = (id: string) => document.getElementById(id)!

export const SORTS: [string, string][] = [
  ['acceptDate', 'วันที่รับเรื่อง'], ['id', 'เลขที่'], ['topic', 'หัวข้อ'], ['reporter', 'ผู้ร้อง'], ['district', 'อำเภอ'],
  ['type', 'ประเภท'], ['state', 'สถานะ'], ['officer', 'เจ้าหน้าที่'],
]

const styles = () => S.settings?.typeStyles ?? {}
const subStyles = () => S.settings?.subTypeStyles ?? {}

// ---- page skeleton (rendered once per visit, so typing in search keeps focus) ----

export const sortsFor = () => (S.reg === 'record' ? SORTS : DOC_SORTS)

export function renderLedger() {
  const f = S.f
  const isRec = S.reg === 'record'
  const info = regInfo(S.reg)
  $('main').innerHTML = `
  <section aria-label="ทะเบียน${info.label}" class="flex flex-col gap-6">
    <div id="conflicts"></div>
    <div class="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div>
        <p class="m-0 text-[13px] font-semibold text-stone-500">ทะเบียน</p>
        <h1 class="h-title m-0 text-[30px] leading-[1.25]">${info.label}</h1>
      </div>
      <div class="flex flex-wrap gap-3">
        <button type="button" class="btn btn-s" data-act="exportCsv" title="บันทึกรายการที่แสดงตามตัวกรองตอนนี้เป็นไฟล์ CSV ในโฟลเดอร์ Downloads">ส่งออก CSV</button>
        <button type="button" class="btn btn-p" data-act="newRecord">${svg(ICON.plus, 16, 2)}${isRec ? 'เพิ่มเรื่อง' : 'ลงรับหนังสือ'}</button>
      </div>
    </div>
    <div class="panel flex flex-col gap-4 p-4">
      <div class="flex flex-wrap items-end gap-3">
        <div class="flex min-w-0 flex-[1_1_300px] flex-col gap-1.5">
          <label for="rec-search" class="label">ค้นหา</label>
          <div class="relative">
            <span class="pointer-events-none absolute inset-y-0 left-3 grid place-items-center text-stone-400">${svg(ICON.search, 18)}</span>
            <input id="rec-search" type="search" class="field pl-10" value="${esc(f.q)}" data-on="q"
              placeholder="${isRec ? 'เลขที่ หัวข้อ ผู้ร้อง รายละเอียด อำเภอ หรือเจ้าหน้าที่' : 'เลขที่ หัวข้อ เรื่อง ผู้ส่ง เลขที่หนังสือ หรือเจ้าหน้าที่'}">
          </div>
        </div>
        <div class="flex max-w-[190px] flex-[1_1_150px] flex-col gap-1.5">
          <label for="rec-from" class="label">${isRec ? 'รับเรื่องตั้งแต่' : 'รับหนังสือตั้งแต่'}</label>
          <input id="rec-from" type="date" class="field" value="${esc(f.from)}" data-on="from">
        </div>
        <div class="flex max-w-[190px] flex-[1_1_150px] flex-col gap-1.5">
          <label for="rec-to" class="label">ถึง</label>
          <input id="rec-to" type="date" class="field" value="${esc(f.to)}" data-on="to">
        </div>
        <div class="flex max-w-[300px] flex-[1_1_220px] flex-col gap-1.5">
          <label for="rec-sort" class="label">เรียงตาม</label>
          <div class="flex gap-2">
            <select id="rec-sort" class="field min-w-0 flex-1" data-on="sort">
              ${sortsFor().map(([v, l]) => `<option value="${v}" ${v === f.sort ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
            <button type="button" id="sort-dir" class="btn-s grid h-11 w-11 shrink-0 cursor-pointer place-items-center rounded-lg"
              data-act="flipDir"></button>
            <button type="button" class="btn-s grid h-11 w-11 shrink-0 cursor-pointer place-items-center rounded-lg" data-act="clearSort"
              aria-label="ล้างการเรียงและตัวกรอง" title="ล้างการเรียงและตัวกรอง (กลับไปเรียงตามวันที่รับ ล่าสุดก่อน)">${svg(ICON.broom, 18)}</button>
          </div>
        </div>
      </div>
      <div id="chips" class="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-stone-100 pt-4"></div>
    </div>
  </section>
  <div id="results" class="mt-10 flex flex-col gap-12"></div>`
  renderSortDir()
  renderConflicts()
  renderResults()
}

export function renderSortDir() {
  const label = S.f.desc ? 'มากไปน้อย (ล่าสุดก่อน)' : 'น้อยไปมาก (เก่าสุดก่อน)'
  const b = document.getElementById('sort-dir')
  if (b) {
    b.innerHTML = svg(S.f.desc ? ICON.desc : ICON.asc, 18)
    b.setAttribute('aria-label', label)
    b.title = label
  }
}

const chip = (on: boolean, act: string, value: string, label: string) =>
  `<button type="button" class="chip ${on ? 'chip-on' : 'chip-off'} flex items-center gap-2" aria-pressed="${on}"
     data-act="${act}" data-v="${esc(value)}">${label}</button>`

function renderChips() {
  const el = document.getElementById('chips')
  if (!el) return
  const now = String(new Date().getFullYear())
  const years = S.years.map((y) => y.year)
  if (!years.includes(now)) years.unshift(now)
  if (S.f.year && !years.includes(S.f.year)) years.push(S.f.year)
  years.sort((a, b) => b.localeCompare(a))
  const types = S.reg !== 'record' ? [] : [...new Set([...lookup('Type'), ...S.records.map((r) => r.type).filter(Boolean)])]
  el.innerHTML = `
    <div role="group" aria-label="ปี" class="flex flex-wrap items-center gap-2">
      <span class="mr-1 text-[13px] text-stone-500">ปี</span>
      ${years.map((y) => chip(S.f.year === y, 'pickYear', y, `${be(y)}`)).join('')}
      ${chip(S.f.year === '', 'pickYear', '', 'ทุกปี')}
    </div>
    <div role="group" aria-label="ประเภท" class="flex flex-wrap items-center gap-2 ${types.length ? '' : 'hidden'}">
      <span class="mr-1 text-[13px] text-stone-500">ประเภท</span>
      ${types.map((t) => {
        const st = styleFor(t, styles())
        const on = S.f.types.has(t)
        return chip(on, 'toggleType', t, `${typeIcon(st.icon, on ? '#FAFAF9' : st.color, 14)}${esc(t)}`)
      }).join('')}
    </div>`
}

// ---- results ----------------------------------------------------------------------

function visible(): Item[] {
  if (S.reg !== 'record') return S.docs
  return S.f.types.size ? S.records.filter((r) => S.f.types.has(r.type)) : S.records
}

const yearOf = (r: Item) => (/^\d{4}-/.test(r.acceptDate) ? r.acceptDate.slice(0, 4) : '')

export function renderResults() {
  renderChips()
  const el = document.getElementById('results')
  if (!el) return
  const recs = visible()
  const isRec = S.reg === 'record'
  const noun = regInfo(S.reg).noun
  if (!recs.length) {
    const fresh = !S.status?.lastPull && !(isRec ? S.records : S.docs).length && !S.f.q && !S.f.from && !S.f.to
    el.innerHTML = `
      <div class="panel flex flex-col items-start gap-3 p-10">
        <span class="grid h-12 w-12 place-items-center rounded-full bg-ink-soft text-ink">${svg(fresh ? ICON.inbox : ICON.search, 22, 1.6)}</span>
        <h2 class="h-title m-0 text-[20px] leading-[1.4]">${fresh ? 'ยังไม่มีข้อมูลในเครื่องนี้' : `ไม่พบ${noun}ที่ตรงกับตัวกรอง`}</h2>
        <p class="m-0 max-w-[560px] text-stone-600">${fresh
          ? `ตั้งค่า Google Sheet ในหน้า “ตั้งค่า” แล้วกด “ซิงก์” หรือเริ่มบันทึก${noun}ใหม่ได้เลย`
          : 'ลองล้างคำค้นหา ขยายช่วงวันที่ หรือเลือกปีอื่น'}</p>
        ${fresh ? `<button type="button" class="btn btn-s mt-2" data-act="tab" data-v="settings">ไปที่ตั้งค่า</button>`
                : `<button type="button" class="btn btn-s mt-2" data-act="clearFilters">ล้างตัวกรอง</button>`}
      </div>`
    return
  }
  const groups = new Map<string, Item[]>()
  for (const r of recs) {
    const y = yearOf(r)
    if (!groups.has(y)) groups.set(y, [])
    groups.get(y)!.push(r)
  }
  el.innerHTML = [...groups].map(([y, list]) => {
    const n = S.shown[y] ?? PAGE
    const open = isRec ? (list as Rec[]).filter((r) => r.state !== 'ยุติ').length : 0
    const render = (r: Item) => (isRec ? card(r as Rec) : docCard(r as Doc))
    return `
    <section aria-label="ปี ${y ? be(y) : 'ไม่ระบุ'}">
      <div class="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <h2 class="h-serif m-0 text-[clamp(44px,5vw,64px)] leading-none tracking-[-0.03em] text-stone-900">${y ? be(y) : 'ไม่ระบุปี'}</h2>
        <p class="m-0 flex flex-wrap items-center gap-2 text-[13px] text-stone-600">
          <span class="pill border-stone-200 bg-white text-stone-700">${list.length.toLocaleString('th-TH')} ${noun}</span>
          ${isRec ? `<span class="pill border-amber-200 bg-amber-50 text-amber-800">ยังไม่ยุติ ${open.toLocaleString('th-TH')}</span>` : ''}
          ${y ? `<span class="text-stone-500">ค.ศ. ${y}</span>` : ''}</p>
      </div>
      <div class="flex flex-col gap-2">
        ${list.slice(0, n).map(render).join('')}
      </div>
      ${list.length > n ? `<div class="mt-6 flex justify-center"><button type="button" class="btn btn-s" data-act="more" data-v="${y}">แสดงเพิ่ม (${(list.length - n).toLocaleString('th-TH')} ${noun})</button></div>` : ''}
    </section>`
  }).join('')
}

// ---- rows: a white card per item, title line, meta line with icons, date on the right ----

/** The shell shared by record and letter rows. */
export const rowClass = 'group relative grid w-full cursor-pointer grid-cols-[44px_minmax(0,1fr)] items-center gap-x-4 gap-y-3 overflow-hidden rounded-xl border border-stone-200/80 bg-white px-5 py-4 text-left text-stone-900 shadow-[0_1px_2px_rgba(28,25,23,0.04)] transition-[border-color,box-shadow] hover:border-stone-300 hover:shadow-[0_6px_20px_rgba(28,25,23,0.07)] md:grid-cols-[44px_minmax(0,1fr)_auto]'

/** The round badge on the left of a row, tinted with the item's colour. */
export const avatar = (inner: string, color: string) =>
  `<span aria-hidden="true" class="grid h-11 w-11 place-items-center rounded-full" style="background:${esc(color)}1a">${inner}</span>`

/** Title, then the ID after a hairline, then any pills. */
export const rowTitle = (title: string, id: string, pills: string) => `
  <span class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
    <span class="min-w-0 max-w-full truncate text-[16px] font-semibold leading-[1.5]" title="${esc(title)}">${esc(title) || '—'}</span>
    <span class="border-l border-stone-200 pl-3 text-[13px] tabular-nums ${id ? 'text-stone-500' : 'text-stone-400'}">${id ? esc(id) : 'รอเลขที่'}</span>
    ${pills}
  </span>`

export const pinPill = (pin: string) =>
  pin ? `<span class="pill border-ink/20 bg-ink-soft text-ink" title="${esc(pin)}">ปักหมุด</span>` : ''

/** One icon + text in the meta line; empty values are left out. */
export const metaItem = (icon: string, text: string, title = '') =>
  text ? `<span class="meta" ${title ? `title="${esc(title)}"` : ''}>${icon}<span class="truncate">${esc(text)}</span></span>` : ''

export const metaLine = (items: string[]) =>
  `<span class="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1">${items.join('')}</span>`

/** The date column on the right, with a chevron that darkens on hover. */
export const rowRight = (date: string, label: string) => `
  <span class="flex items-center gap-4 max-md:col-start-2 max-md:justify-between">
    <span class="md:text-right"><span class="block text-[14px] tabular-nums text-stone-800">${esc(fmtDate(date))}</span>
      <span class="block text-[12px] text-stone-500">${label}</span></span>
    <span aria-hidden="true" class="text-stone-300 transition-colors group-hover:text-stone-600">${svg(ICON.chevron, 18)}</span>
  </span>`

function card(r: Rec) {
  const st = stateLook(r.state)
  const ty = styleFor(r.type, styles())
  const sub = styleFor(r.subType, subStyles())
  const title = r.topic || r.description
  return `
  <button type="button" class="${rowClass}"
    data-act="open" data-reg="record" data-v="${esc(r.keyId)}" aria-label="เรื่อง ${esc(r.id || 'ใหม่')} ${esc(title)}">
    <span aria-hidden="true" class="absolute right-0 top-0 h-4 w-4 [clip-path:polygon(0_0,100%_0,100%_100%)]" style="background:${st.color}"></span>
    ${avatar(typeIcon(ty.icon, ty.color, 20), ty.color)}
    <span class="flex min-w-0 flex-col gap-1">
      ${rowTitle(title, r.id, `<span class="pill ${st.chip}"><span aria-hidden="true" class="h-1.5 w-1.5 rounded-full" style="background:${st.color}"></span>${esc(r.state) || 'ไม่ระบุสถานะ'}</span>${pinPill(r.pin)}`)}
      ${r.topic ? `<span class="truncate text-[14px] leading-[1.6] text-stone-600" title="${esc(r.description)}">${esc(r.description)}</span>` : ''}
      ${metaLine([
        r.type ? `<span class="meta">${typeIcon(ty.icon, ty.color, 15)}<span class="truncate">${esc(r.type)}</span></span>` : metaItem(svg(ICON.tag, 15), 'ไม่ระบุประเภท'),
        r.subType ? `<span class="meta">${typeIcon(sub.icon, sub.color, 15)}<span class="truncate">${esc(r.subType)}</span></span>` : '',
        metaItem(svg(ICON.user, 15), r.reporter, 'ผู้ร้อง'),
        metaItem(svg(ICON.pin, 15), r.district, 'อำเภอ'),
        metaItem(svg(ICON.badge, 15), r.officer, 'เจ้าหน้าที่'),
      ])}
    </span>
    ${rowRight(r.acceptDate, 'วันที่รับเรื่อง')}
  </button>`
}

// ---- conflicts banner -------------------------------------------------------------

export function renderConflicts() {
  const el = document.getElementById('conflicts')
  if (!el) return
  const cs = S.status?.conflicts ?? []
  el.innerHTML = cs.length ? `
    <div role="alert" class="border border-red-200 bg-red-50 p-6">
      <h2 class="m-0 text-[15px] font-semibold text-red-700">มี ${cs.length} รายการที่ส่งขึ้นชีตไม่ได้ เพราะมีคนแก้ไขพร้อมกัน</h2>
      <p class="m-0 mt-1 text-[13px] text-stone-600">เลือกว่าจะใช้ข้อมูลในชีต (ทิ้งการแก้ไขของเครื่องนี้) หรือใช้ของเครื่องนี้เขียนทับชีต</p>
      <ul class="m-0 mt-4 list-none p-0">
        ${cs.map((c) => `
        <li class="flex flex-wrap items-center gap-3 border-t border-red-200 py-3 text-[13px]">
          <button type="button" class="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold underline" data-act="open" data-reg="${c.register}" data-v="${esc(c.keyId)}">${esc(regInfo(c.register).label)} ${esc(c.record.id || '(ใหม่)')} · ${esc('reporter' in c.record ? c.record.reporter : c.record.sender || c.record.description)}</button>
          <span class="min-w-0 flex-1 text-stone-600">${esc(c.error)}</span>
          <button type="button" class="btn btn-s px-4 py-2 text-[13px]" data-act="resolve" data-v="${c.outboxId}" data-keep="sheet">ใช้ข้อมูลในชีต</button>
          <button type="button" class="btn btn-s px-4 py-2 text-[13px]" data-act="resolve" data-v="${c.outboxId}" data-keep="mine">ใช้ของเครื่องนี้</button>
        </li>`).join('')}
      </ul>
    </div>` : ''
}

// ---- drawer -----------------------------------------------------------------------

const FIELDS: [keyof Rec, string][] = [
  ['id', 'เลขที่'], ['topic', 'หัวข้อ'], ['acceptDate', 'วันที่รับเรื่อง'], ['receiveDate', 'วันที่ลงรับ'], ['channel', 'ช่องทาง'],
  ['reporter', 'ผู้ร้อง'], ['contact', 'ติดต่อ'], ['address', 'ที่อยู่'], ['district', 'อำเภอ'],
  ['type', 'ประเภท'], ['subType', 'ประเภทย่อย'], ['officer', 'เจ้าหน้าที่ผู้รับผิดชอบ'], ['remark', 'หมายเหตุ'], ['pin', 'ปักหมุด'],
]

const ACTIONS: Record<string, string> = { create: 'บันทึกเรื่อง', update: 'แก้ไข', delete: 'ลบ' }

export function renderDrawer() {
  const root = $('drawer')
  const d = S.drawer
  root.hidden = !d
  if (!d) {
    root.innerHTML = ''
    return
  }
  const { noun, label } = regInfo(d.reg)
  const heading = d.mode === 'new' ? `${label} · ${noun}ใหม่` : `${label} · เลขที่ ${esc(d.rec.id || '(รอเลขที่)')}`
  const isRec = d.reg === 'record'
  root.innerHTML = `
  <div class="fixed inset-0 z-20 flex justify-end">
    <button type="button" aria-label="ปิด" class="absolute inset-0 cursor-default border-0 bg-stone-900/30" data-act="closeDrawer"></button>
    <aside aria-label="${heading}" class="relative flex h-full w-[min(600px,100%)] flex-col overflow-y-auto rounded-l-2xl bg-white shadow-[-24px_0_64px_rgba(28,25,23,0.16)]">
      <div class="sticky top-0 z-10 flex h-16 items-center justify-between gap-3 border-b border-stone-100 bg-white/95 px-[clamp(24px,4vw,40px)] backdrop-blur">
        <span class="text-[13px] font-semibold tabular-nums">${heading}</span>
        <button type="button" class="btn-g grid h-10 w-10 cursor-pointer place-items-center" aria-label="ปิด" data-act="closeDrawer">${svg(ICON.close, 18)}</button>
      </div>
      ${d.mode === 'view' ? (isRec ? viewBody(d) : docViewBody(d, historyBlock(d))) : isRec ? formBody(d) : docFormBody(d)}
    </aside>
  </div>`
  if (d.mode !== 'view') (document.getElementById('f-topic') as HTMLInputElement | null)?.focus()
}

/** Who deleted the item and why: only deletes are logged. Empty for an item still in use. */
function historyBlock(d: Drawer) {
  if (!d.history.length) return ''
  return `
    <div class="border-t border-stone-200 pt-6">
      <h3 class="m-0 mb-3 text-[15px] font-semibold">บันทึกการลบ</h3>
      <ol class="m-0 list-none p-0">
        ${d.history.map((h) => `
        <li class="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-3 border-b border-stone-200 py-3 text-[13px] leading-[1.6]">
          <span class="tabular-nums text-stone-500">${esc(fmtDateTime(h.at))}</span>
          <span><span class="block">${esc(ACTIONS[h.action] ?? h.action)}${h.reason && h.reason !== 'created' ? ` — ${esc(h.reason)}` : ''}</span>
            <span class="text-stone-600">โดย ${esc(h.officer)}</span></span>
        </li>`).join('')}</ol>
    </div>`
}

function viewBody(d: Drawer) {
  const r = d.rec as Rec
  const st = stateLook(r.state)
  const ty = styleFor(r.type, styles())
  const deleted = !!r.deletedAt
  return `
  <div class="flex flex-1 flex-col gap-9 px-[clamp(24px,4vw,48px)] pb-12 pt-9">
    <div class="flex flex-col gap-4">
      <span class="pill self-start px-3 py-1 text-[13px] ${st.chip}">${esc(r.state || 'ไม่ระบุสถานะ')}</span>
      <h2 class="h-title m-0 whitespace-pre-wrap text-[22px] leading-normal">${esc(r.description)}</h2>
      ${deleted ? `<p class="m-0 text-[13px] font-semibold text-red-600">ลบแล้วเมื่อ ${esc(fmtDateTime(r.deletedAt!))}</p>` : ''}
    </div>
    ${fieldList(FIELDS.map(([k, label]) => {
      let v = String(r[k] ?? '')
      if (k === 'acceptDate' || k === 'receiveDate') v = v ? fmtDate(v) : ''
      if (k === 'id' && !v) v = 'รอเลขที่ (กำหนดเมื่อส่งขึ้นชีต)'
      const sub = styleFor(r.subType, subStyles())
      const icon = !v ? '' : k === 'type' ? typeIcon(ty.icon, ty.color, 18) : k === 'subType' ? typeIcon(sub.icon, sub.color, 18) : ''
      return [label, v ? `${icon}<span class="min-w-0">${esc(v)}</span>` : '']
    }))}
    ${historyBlock(d)}
    ${deleted ? '' : `
    <div class="mt-auto flex flex-wrap gap-3 border-t border-stone-200 pt-6">
      <button type="button" class="btn btn-s" data-act="edit">แก้ไขเรื่อง</button>
      <button type="button" class="btn btn-g ml-auto text-red-600" data-act="askDelete">ลบเรื่อง</button>
    </div>`}
  </div>`
}

/** <select> over a lookup list; keeps an existing value that isn't in the list. */
function select(field: keyof Rec, label: string, kind: string, value: string, allowEmpty = true) {
  const opts = kind === 'Officer' ? activeOfficers() : lookup(kind)
  if (value && !opts.includes(value)) opts.unshift(value)
  return `<div class="flex flex-col gap-2"><label for="f-${field}" class="label">${label}</label>
    <select id="f-${field}" class="field" data-draft="${field}">
      ${allowEmpty ? `<option value="">— ไม่ระบุ —</option>` : ''}
      ${opts.map((o) => `<option value="${esc(o)}" ${o === value ? 'selected' : ''}>${esc(o)}</option>`).join('')}
    </select></div>`
}

function input(field: keyof Rec, label: string, value: string, type = 'text', placeholder = '') {
  return `<div class="flex flex-col gap-2"><label for="f-${field}" class="label">${label}</label>
    <input id="f-${field}" type="${type}" class="field ${type === 'date' ? 'px-3' : ''}" value="${esc(value)}" data-draft="${field}" placeholder="${esc(placeholder)}"></div>`
}

function formBody(d: Drawer) {
  const r = d.draft as Rec
  return `
  <form class="flex flex-1 flex-col gap-6 px-[clamp(24px,4vw,48px)] pb-12 pt-9" data-form="record" novalidate>
    <h2 class="h-title m-0 text-[22px] leading-[1.4]">${d.mode === 'new' ? 'บันทึกเรื่องใหม่' : 'แก้ไขเรื่อง'}</h2>
    ${input('topic', 'หัวข้อ', r.topic, 'text', 'สรุปเรื่องสั้น ๆ เช่น กลิ่นเหม็นจากโรงงาน')}
    <div class="flex flex-col gap-2">
      <label for="f-description" class="label">รายละเอียดเรื่อง</label>
      <textarea id="f-description" class="field" rows="4" data-draft="description" placeholder="ผู้ร้องแจ้งเรื่องอะไร ที่ไหน">${esc(r.description)}</textarea>
    </div>
    <div class="grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr))]">
      ${input('acceptDate', 'วันที่รับเรื่อง', r.acceptDate, 'date')}
      ${input('receiveDate', 'วันที่ลงรับ', r.receiveDate, 'date')}
      ${input('reporter', 'ผู้ร้อง', r.reporter, 'text', 'ชื่อผู้แจ้งเรื่อง')}
      ${input('contact', 'ติดต่อ', r.contact, 'text', 'เบอร์โทร / อีเมล')}
      ${select('channel', 'ช่องทาง', 'Channel', r.channel)}
      ${select('district', 'อำเภอ', 'District', r.district)}
      ${select('type', 'ประเภท', 'Type', r.type)}
      ${select('subType', 'ประเภทย่อย', 'SubType', r.subType)}
      ${select('state', 'สถานะ', 'State', r.state)}
      ${select('officer', 'เจ้าหน้าที่ผู้รับผิดชอบ', 'Officer', r.officer)}
    </div>
    ${input('address', 'ที่อยู่', r.address)}
    <div class="flex flex-col gap-2">
      <label for="f-remark" class="label">หมายเหตุ</label>
      <textarea id="f-remark" class="field" rows="2" data-draft="remark">${esc(r.remark)}</textarea>
    </div>
    ${input('pin', 'ปักหมุด (ติดตามเป็นพิเศษ)', r.pin, 'text', 'เว้นว่างถ้าไม่ต้องติดตาม')}
    ${d.error ? `<p role="alert" class="m-0 text-[13px] text-red-600">${esc(d.error)}</p>` : ''}
    <div class="mt-auto flex flex-wrap gap-3 border-t border-stone-200 pt-6">
      <button type="submit" class="btn btn-p">${d.mode === 'new' ? 'บันทึกเรื่อง' : 'บันทึกการแก้ไข'}</button>
      <button type="button" class="btn btn-s" data-act="cancelEdit">ยกเลิก</button>
    </div>
  </form>`
}

// ---- officer + reason dialog ------------------------------------------------------

export function renderDialog() {
  const root = $('dialog')
  const g = S.dialog
  root.hidden = !g
  if (!g) {
    root.innerHTML = ''
    return
  }
  const officers = activeOfficers()
  const noun = regInfo(S.drawer?.reg ?? 'record').noun
  const title = { create: `บันทึก${noun}ใหม่`, update: 'บันทึกการแก้ไข', delete: `ลบ${noun}นี้` }[g.kind]
  const body = {
    create: 'เลือกเจ้าหน้าที่ผู้บันทึก',
    update: 'การแก้ไขทุกครั้งต้องระบุผู้แก้ไขและเหตุผล',
    delete: `${noun}จะถูกทำเครื่องหมายว่าลบในชีต (ไม่ลบแถวทิ้ง) พร้อมบันทึกผู้ลบและเหตุผลไว้ในแท็บ log`,
  }[g.kind]
  const needReason = g.kind !== 'create'
  root.innerHTML = `
  <div class="fixed inset-0 z-30 grid place-items-center p-6">
    <div aria-hidden="true" class="absolute inset-0 bg-stone-900/40"></div>
    <form role="dialog" aria-modal="true" aria-labelledby="cf-title" data-form="confirm" novalidate
      class="relative flex w-[min(520px,100%)] flex-col gap-6 rounded-2xl bg-white p-[clamp(24px,4vw,36px)] shadow-[0_24px_64px_rgba(28,25,23,0.2)]">
      <div>
        <h2 id="cf-title" class="h-title m-0 text-[22px] leading-[1.4]">${title}</h2>
        <p class="m-0 mt-2 text-stone-600">${body}</p>
      </div>
      <div class="flex flex-col gap-2">
        <label for="cf-officer" class="label">${g.kind === 'delete' ? 'เจ้าหน้าที่ผู้ลบ' : g.kind === 'update' ? 'เจ้าหน้าที่ผู้แก้ไข' : 'เจ้าหน้าที่ผู้บันทึก'}</label>
        ${officers.length
          ? `<select id="cf-officer" class="field" data-dlg="officer">
               <option value="">เลือกเจ้าหน้าที่</option>
               ${officers.map((o) => `<option value="${esc(o)}" ${o === g.officer ? 'selected' : ''}>${esc(o)}</option>`).join('')}
             </select>`
          : `<input id="cf-officer" class="field" data-dlg="officer" value="${esc(g.officer)}" placeholder="ชื่อเจ้าหน้าที่ (รายชื่อจะมาจากชีตหลังซิงก์)">`}
      </div>
      <div class="flex flex-col gap-2">
        <label for="cf-reason" class="label">เหตุผล${needReason ? '' : ' (ไม่บังคับ)'}</label>
        <textarea id="cf-reason" class="field" rows="3" data-dlg="reason"
          placeholder="${g.kind === 'delete' ? 'เช่น บันทึกซ้ำกับเรื่องเลขที่ …' : 'เช่น ปรับสถานะหลังได้รับรายงานผล'}">${esc(g.reason)}</textarea>
        <span class="text-[13px] leading-normal text-stone-500">บันทึกพร้อมชื่อเจ้าหน้าที่ในแท็บประวัติ (log) ของชีต</span>
      </div>
      ${g.error ? `<p role="alert" class="m-0 text-[13px] text-red-600">${esc(g.error)}</p>` : ''}
      <div class="flex flex-wrap justify-end gap-3">
        <button type="button" class="btn btn-s" data-act="closeDialog">ยกเลิก</button>
        <button type="submit" class="btn ${g.kind === 'delete' ? 'btn-d' : 'btn-p'}" ${g.saving ? 'disabled' : ''}>
          ${g.kind === 'delete' ? `ลบ${noun}` : 'บันทึก'}</button>
      </div>
    </form>
  </div>`
  ;(document.getElementById('cf-officer') as HTMLElement | null)?.focus()
}
