import './style.css'
import { api, send, ApiError } from './api'
import { S, PAGE, REGISTERS, activeOfficers, blankDoc, blankRec, regInfo, subDistrictsOf } from './state'
import type { Item, LogEntry, Lookup, Rec, Register, Settings, SyncStatus } from './types'
import { SPRITE, esc, fmtDateTime, icon, nf, toast } from './ui'
import { markSelected, renderConflicts, renderLedger, renderResults, renderTable, sortKeys, visible, yearOf } from './ledger'
import { refHint, renderDialog, renderPanel, validate } from './panel'
import {
  applyLists, changes, clearToken, draft, dupes, enterSettings, listAdd, listDel, listStyle, newToken, onListInput,
  refreshBar, renderSettings, setSearch, setTestMsg, copy, onCopyLimit, setToken, startSettings, tokenDraft, type ListKind,
} from './settings'
import { PDF_PARTS, enterStats, filterValues, geoHover, loadStats, pdfBlocked, pdfStats, printReport, renderPdfDialog, renderStats } from './stats'
import logo from './assets/logo-1567.png'

/** API base path of a register's items. */
const base = (reg: Register) => (reg === 'record' ? '/records' : `/docs/${reg}`)
const $ = (id: string) => document.getElementById(id)!

document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
  <div class="app ${S.sideOff ? 'side-off' : ''}" id="shell">
    <aside class="side" id="side" aria-label="เมนู"></aside>
    <div class="main" id="main">
      <section class="work" id="view"></section>
      <aside class="panel" id="panel" hidden></aside>
    </div>
  </div>
  <div id="dialog"></div>
  <div id="toast"></div>`
document.body.insertAdjacentHTML('afterbegin', SPRITE)
// The PDF report is laid out here and is the only thing printed (style.css @media print).
const printRoot = document.body.appendChild(document.createElement('div'))
printRoot.id = 'print'
// after the sidebar's entrance, hand its transform back to the collapse transition
setTimeout(() => $('shell').classList.add('ready'), 900)

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e))

// ---- sidebar ----------------------------------------------------------------------

function renderSide() {
  const item = (act: string, v: string, ic: string, label: string, key: number, extra = '') =>
    `<button type="button" class="nav-item" data-act="${act}" data-v="${v}" title="${label} ( ${key} )">${icon(ic)}<span class="lbl">${label}</span>${extra}</button>`
  $('side').innerHTML = `
    <div class="brand">
      <img class="brand-mark" src="${logo}" alt="">
      <span class="brand-txt"><b>ทะเบียนร้องเรียน</b><span>ศูนย์ดำรงธรรม จังหวัดนครปฐม</span></span>
    </div>
    <nav class="nav-group" aria-label="ทะเบียน"><span class="nav-label">ทะเบียน</span>
      ${REGISTERS.map((r, i) => item('navReg', r.id, r.icon, r.label, i + 1, r.id === 'record' ? '<span class="count num" id="nav-count" title="เรื่องปีนี้ที่ยังไม่ยุติ"></span>' : '')).join('')}
    </nav>
    <nav class="nav-group" aria-label="รายงาน"><span class="nav-label">รายงาน</span>${item('view', 'stats', 'chart', 'สถิติ', 4)}</nav>
    <nav class="nav-group" aria-label="ระบบ"><span class="nav-label">ระบบ</span>${item('view', 'settings', 'gear', 'ตั้งค่า', 5)}</nav>
    <div class="sync">
      <span class="sync-line" id="sync-line" role="status"></span>
      <button type="button" class="btn btn-s" id="sync-btn" data-act="sync" title="ส่งรายการที่ยังไม่ขึ้นชีต แล้วรับข้อมูลล่าสุดจากชีต">${icon('sync')}<span>ซิงก์</span></button>
    </div>
    <button type="button" class="nav-item side-toggle" id="side-toggle" data-act="toggleSide" aria-controls="side">${icon('menu')}<span class="lbl">ย่อเมนู</span></button>`
  updateSide()
}

function syncLine(): [string, string] {
  const st = S.status
  if (!st) return ['var(--t3)', 'กำลังเชื่อมต่อ…']
  if (S.syncing || st.running) return ['var(--st-prog)', 'กำลังซิงก์กับชีต…']
  if (!st.configured) return ['var(--t3)', 'ยังไม่ได้ตั้งค่าชีต']
  if (st.lastError) return ['var(--danger)', 'ซิงก์ไม่สำเร็จ']
  if (st.pending) return ['var(--st-prog)', `รอส่งขึ้นชีต ${nf(st.pending)} รายการ`]
  const last = [st.lastSync, st.lastPull].filter(Boolean).sort().pop()
  return ['var(--st-done)', last ? `ซิงก์ล่าสุด ${fmtDateTime(last)}` : 'ยังไม่เคยซิงก์']
}

/** The parts of the sidebar that change: current page, open count, sync state, collapse. */
function updateSide() {
  for (const b of document.querySelectorAll<HTMLElement>('.side .nav-item[data-v]')) {
    const on = b.dataset.act === 'navReg' ? S.view === 'ledger' && S.reg === b.dataset.v : S.view === b.dataset.v
    b.toggleAttribute('aria-current', on)
    if (on) b.setAttribute('aria-current', 'page')
  }
  const now = String(new Date().getFullYear())
  const open = S.items.record?.filter((r) => yearOf(r) === now && r.state !== 'ยุติ').length
  $('nav-count').textContent = open ? nf(open) : ''
  const [dot, text] = syncLine()
  const err = S.status?.lastError
  $('sync-line').innerHTML = `<span class="dot" style="background:${dot}"></span><span class="t">${esc(text)}</span>`
  $('sync-line').title = err ?? ''
  const btn = $('sync-btn') as HTMLButtonElement
  const busy = S.syncing || !!S.status?.running
  btn.disabled = busy
  btn.querySelector('span')!.textContent = busy ? 'กำลังซิงก์' : 'ซิงก์'
  const t = $('side-toggle')
  t.setAttribute('aria-expanded', String(!S.sideOff))
  t.title = `${S.sideOff ? 'ขยายเมนู' : 'ย่อเมนู'} ( [ )`
  t.querySelector('.lbl')!.textContent = S.sideOff ? 'ขยายเมนู' : 'ย่อเมนู'
}

// ---- data -------------------------------------------------------------------------

/** Every live item of a register (the ledger filters and sorts them here). */
async function loadItems(reg: Register) {
  S.items[reg] = await api<Item[]>(`${base(reg)}?sort=acceptDate&order=desc`) as never
}

async function loadMeta() {
  const [lookups, st] = await Promise.all([
    api<Lookup[]>('/lookups'),
    api<{ settings: Settings; clientEmail: string }>('/settings'),
  ])
  S.lookups = lookups
  S.settings = st.settings
  S.clientEmail = st.clientEmail
}

/** Loads a register the first time it is needed, then redraws what shows it. */
async function ensure(reg: Register) {
  if (S.items[reg]) return
  await loadItems(reg)
  afterLoad()
}

function afterLoad() {
  updateSide()
  if (S.view === 'ledger') keepRowFocus(renderResults)
  if (S.panel?.mode === 'view') renderPanel()
}

/** Redraws the table without losing the keyboard's place in it. */
function keepRowFocus(draw: () => void) {
  const key = (document.activeElement as HTMLElement | null)?.dataset?.key
  draw()
  if (key) (document.querySelector(`#rows tr[data-key="${CSS.escape(key)}"]`) as HTMLElement | null)?.focus({ preventScroll: true })
}

let lastSeen = ''
async function refreshStatus() {
  S.status = await api<SyncStatus>('/sync/status')
  updateSide()
  renderConflicts()
  // A background sync (scheduler or another tab) brought new data: reload what's shown.
  const seen = `${S.status.lastPull}|${S.status.lastSync}`
  if (lastSeen && seen !== lastSeen) await reloadAll()
  lastSeen = seen
}

async function reloadAll() {
  await loadMeta()
  const loaded = REGISTERS.map((r) => r.id).filter((r) => S.items[r])
  await Promise.all(loaded.map(loadItems))
  afterLoad()
  if (S.view === 'stats') await loadStats()
  // An item open for reading shows the synced version (e.g. its new ID); one being edited is left alone.
  const d = S.panel
  // A new item gets the sheet's KeyID on its first push, so its old key 404s: close it.
  if (d && d.mode === 'view' && d.rec.keyId && !S.dialog)
    await openItem(d.reg, d.rec.keyId, false).catch((e) => {
      if (e instanceof ApiError && e.status === 404 && S.panel === d) closePanel()
    })
}

/** After a write the backend pushes within a few seconds: look again soon so the new ID and status show. */
function watchPush() {
  for (const ms of [2500, 6000, 12000]) setTimeout(() => refreshStatus().catch(() => {}), ms)
}

// ---- screens ----------------------------------------------------------------------

function show(view: typeof S.view) {
  if (view !== 'ledger') {
    S.panel = null
    S.sel = ''
    renderPanel()
  }
  S.dialog = null
  S.pdf.open = false
  renderDialog()
  S.view = view
  updateSide()
  if (view === 'ledger') renderLedger()
  else if (view === 'stats') {
    enterStats()
    renderStats()
    loadStats().catch((e) => toast(errMsg(e)))
    ensure('record').catch(() => {}) // the year list
  } else if (S.settings) {
    enterSettings()
    startSettings()
    renderSettings()
  } else showConnError()
  window.scrollTo(0, 0)
}

async function navReg(reg: Register) {
  if (reg !== S.reg) {
    S.reg = reg
    S.panel = null
    S.sel = ''
    Object.assign(S.f, { st: '', type: '', q: '', sort: 'acceptDate', desc: true })
    S.limit = PAGE
    renderPanel()
  } else if (S.view === 'ledger') return
  show('ledger')
  await ensure(reg)
  if (reg === 'report') await ensure('record') // the complaint each letter answers
}

function closePanel() {
  S.panel = null
  S.sel = ''
  S.dialog = null
  renderDialog()
  renderPanel()
  markSelected()
}

// ---- item actions -----------------------------------------------------------------

async function openItem(reg: Register, keyId: string, focusPanel = true) {
  const { record, history } = await api<{ record: Item; history: LogEntry[] }>(`${base(reg)}/${encodeURIComponent(keyId)}`)
  S.panel = { mode: 'view', reg, rec: record, history, draft: { ...record }, errors: {} }
  S.sel = keyId
  markSelected()
  renderPanel()
  if (focusPanel) $('panel').querySelector<HTMLElement>('[data-act="edit"],[data-act="closePanel"]')?.focus({ preventScroll: true })
  // the letters a complaint got, or the complaint a letter answers
  if (reg === 'record') ensure('report').catch(() => {})
  if (reg === 'report') ensure('record').catch(() => {})
}

/** Opens an item of another register (or this one), showing its year in the ledger. */
async function goto(reg: Register, find: (r: Item) => boolean, missing: string) {
  await ensure(reg)
  const r = (S.items[reg] as Item[]).find(find)
  if (!r) return toast(missing)
  if (S.reg !== reg || S.view !== 'ledger') await navReg(reg)
  if (S.f.year && yearOf(r) !== S.f.year) {
    S.f.year = S.f.pickYear = yearOf(r)
  }
  Object.assign(S.f, { st: '', type: '', q: '', from: '', to: '' })
  renderLedger()
  await openItem(reg, r.keyId)
  const i = visible().findIndex((x) => x.keyId === r.keyId)
  if (i >= S.limit) {
    S.limit = i + 1
    renderTable()
  }
  document.querySelector(`#rows tr[data-key="${CSS.escape(r.keyId)}"]`)?.scrollIntoView({ block: 'nearest' })
}

/** Writes the panel's item. Adds and edits need no officer or reason: only deletes are logged. */
async function saveItem(kind: 'create' | 'update' | 'delete', actor = { officer: '', reason: '' }) {
  const d = S.panel!
  const path = base(d.reg)
  const noun = regInfo(d.reg).noun
  let keyId = d.rec.keyId
  if (kind === 'create') keyId = (await send<Item>('POST', path, { record: d.draft })).keyId
  else if (kind === 'update') await send('PUT', `${path}/${encodeURIComponent(keyId)}`, { record: { ...d.draft, rev: d.rec.rev } })
  else await send('DELETE', `${path}/${encodeURIComponent(keyId)}`, { rev: d.rec.rev, ...actor })
  const where = S.status?.configured ? ' กำลังส่งขึ้นชีต…' : ''
  toast({ create: `บันทึก${noun}แล้ว`, update: 'บันทึกการแก้ไขแล้ว', delete: `ลบ${noun} ${d.rec.id || 'ใหม่'} แล้ว` }[kind] + where)
  await loadItems(d.reg)
  if (kind === 'delete') closePanel()
  else {
    if (kind === 'create') {
      // show the new item: its year, no state filter
      const y = d.draft.acceptDate.slice(0, 4)
      if (S.f.year && /^\d{4}$/.test(y)) S.f.year = S.f.pickYear = y
      S.f.st = ''
    }
    await openItem(d.reg, keyId, false)
  }
  afterLoad()
  await refreshStatus()
  watchPush()
}

/** The item changed on this device (e.g. a sync) while the form was open: show the new copy. */
async function staleCopy(e: unknown) {
  if (!(e instanceof ApiError && e.status === 409)) return false
  const d = S.panel!
  toast('รายการนี้เพิ่งถูกอัปเดตจากชีต — โหลดฉบับล่าสุดแล้ว กรุณาแก้ไขอีกครั้ง')
  await openItem(d.reg, d.rec.keyId)
  return true
}

let saving = false
async function submitItem() {
  const d = S.panel!
  d.errors = validate()
  if (Object.keys(d.errors).length) {
    renderPanel()
    $('panel').querySelector<HTMLElement>('.invalid')?.focus()
    return
  }
  if (saving) return
  saving = true
  try {
    await saveItem(d.mode === 'new' ? 'create' : 'update')
  } catch (e) {
    if (!(await staleCopy(e))) {
      d.errors = { _: errMsg(e) }
      renderPanel()
    }
  } finally {
    saving = false
  }
}

/** The delete dialog: officer and reason are required and go to the log tab. */
async function confirmDelete() {
  const g = S.dialog!
  g.error = !g.officer.trim() || !g.reason.trim() ? 'missing' : ''
  if (g.error) return renderDialog()
  g.saving = true
  renderDialog()
  try {
    await saveItem('delete', { officer: g.officer.trim(), reason: g.reason.trim() })
    S.dialog = null
    renderDialog()
  } catch (e) {
    g.saving = false
    if (await staleCopy(e)) {
      S.dialog = null
      renderDialog()
      return
    }
    g.error = errMsg(e)
    renderDialog()
  }
}

// ---- sync actions -----------------------------------------------------------------

/** The one sync button: send what's waiting, then take the sheet's latest (POST /sync/push). */
async function runSync() {
  S.syncing = true
  updateSide()
  try {
    const r = await send<{
      push: { pushed: number; conflicts: number }
      pull: { records: number; docs: number; unparsedDates: number }
    }>('POST', '/sync/push')
    toast(`ซิงก์แล้ว${r.push.pushed ? ` · ส่ง ${nf(r.push.pushed)} รายการ` : ''}` +
      ` · ในชีต ${nf(r.pull.records)} เรื่อง ${nf(r.pull.docs)} หนังสือ` +
      (r.push.conflicts ? ` · ${nf(r.push.conflicts)} รายการขัดแย้งกับชีต ต้องเลือกฉบับ` : '') +
      (r.pull.unparsedDates ? ` · ${nf(r.pull.unparsedDates)} เรื่องอ่านวันที่ไม่ได้` : ''))
  } catch (e) {
    toast(errMsg(e))
  } finally {
    S.syncing = false
    await reloadAll().catch(() => {})
    await refreshStatus().catch(() => {})
  }
}

async function saveSettings(announce: boolean) {
  const bad = (['Type', 'SubType', 'Officer'] as ListKind[]).find((k) => dupes(k).size)
  if (bad) {
    document.getElementById(`set-${bad}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    toast('มีชื่อซ้ำในรายชื่อ แก้ก่อนบันทึก')
    throw new Error('duplicate names')
  }
  try {
    const changed = applyLists()
    S.settings = await send<Settings>('PUT', '/settings', draft)
    // Renamed, added or removed names go to the sheet's `database` tab on the next push.
    for (const [kind, values] of Object.entries(changed)) await send('PUT', `/lookups/${kind}`, { values })
    if (Object.keys(changed).length) {
      S.lookups = await api<Lookup[]>('/lookups')
      watchPush()
    }
    startSettings()
    renderSettings()
    if (announce) toast(Object.keys(changed).length ? `บันทึกแล้ว · รายชื่อจะเขียนลงแท็บ “${S.settings.databaseTab}” ในการซิงก์รอบถัดไป` : 'บันทึกการตั้งค่าแล้ว')
    await refreshStatus()
  } catch (e) {
    toast(errMsg(e))
    throw e
  }
}

// ---- events -----------------------------------------------------------------------

const actions: Record<string, (el: HTMLElement) => void | Promise<void>> = {
  view: (el) => show(el.dataset.v as typeof S.view),
  navReg: (el) => navReg(el.dataset.v as Register),
  sync: () => runSync(),
  toggleSide: () => {
    S.sideOff = !S.sideOff
    localStorage.setItem('drt.sideOff', S.sideOff ? '1' : '0')
    $('shell').classList.toggle('side-off', S.sideOff)
    updateSide()
  },
  // ledger
  sortBy: (el) => {
    const k = el.dataset.v!
    S.f.desc = S.f.sort === k ? !S.f.desc : true
    S.f.sort = k
    renderTable()
  },
  allYears: () => {
    S.f.year = ''
    S.limit = PAGE
    renderResults()
  },
  pickState: (el) => {
    S.f.st = el.dataset.v!
    S.limit = PAGE
    renderResults()
  },
  clearSort: () => {
    Object.assign(S.f, { sort: 'acceptDate', desc: true, q: '', st: '', type: '', from: '', to: '' })
    renderLedger()
  },
  clearFilters: () => {
    Object.assign(S.f, { q: '', st: '', type: '', from: '', to: '' })
    renderLedger()
  },
  more: () => {
    S.limit += PAGE * 2
    renderTable()
  },
  open: (el) => {
    const reg = (el.dataset.reg as Register) ?? S.reg
    if (reg !== S.reg) return goto(reg, (r) => r.keyId === el.dataset.v, 'ไม่พบรายการนี้ในเครื่อง')
    return openItem(reg, el.dataset.v!)
  },
  gotoRef: (el) => goto('record', (r) => r.id === el.dataset.v, `ไม่พบเรื่องเลขที่ ${el.dataset.v} ในเครื่องนี้`),
  gotoDoc: (el) => goto('report', (r) => r.keyId === el.dataset.v, 'ไม่พบหนังสือนี้ในเครื่อง'),
  newItem: () => {
    if (S.view !== 'ledger') return
    const r: Item = S.reg === 'record' ? blankRec() : blankDoc(S.reg)
    S.panel = { mode: 'new', reg: S.reg, rec: r, history: [], draft: { ...r }, errors: {} }
    S.sel = ''
    markSelected()
    renderPanel()
  },
  exportCsv: async () => {
    const f = S.f
    const p = new URLSearchParams({ sort: sortKeys().includes(f.sort) && f.sort !== 'age' ? f.sort : 'acceptDate', order: f.desc ? 'desc' : 'asc' })
    if (f.year) p.set('year', f.year)
    if (f.q) p.set('q', f.q)
    if (f.from) p.set('from', f.from)
    if (f.to) p.set('to', f.to)
    if (f.type) p.set(S.reg === 'record' ? 'type' : 'sender', f.type)
    if (f.st && S.reg === 'record') p.set('state', f.st)
    const r = await send<{ path: string; rows: number }>('POST', `${base(S.reg)}/export.csv?${p}`)
    toast(`ส่งออก ${nf(r.rows)} รายการแล้ว — ${r.path}`)
  },
  resolve: async (el) => {
    const keep = el.dataset.keep!
    if (keep === 'mine' && !confirm('เขียนทับข้อมูลในชีตด้วยฉบับของเครื่องนี้?')) return
    await send('POST', `/sync/conflicts/${el.dataset.v}/resolve`, { keep })
    await runSync()
  },
  // panel
  closePanel: () => closePanel(),
  edit: () => {
    const d = S.panel!
    d.mode = 'edit'
    d.draft = { ...d.rec }
    d.errors = {}
    renderPanel()
  },
  cancelEdit: () => {
    const d = S.panel!
    if (d.mode === 'new') return closePanel()
    d.mode = 'view'
    d.errors = {}
    renderPanel()
  },
  formState: (el) => {
    // update in place: no redraw, focus stays on the pressed button
    ;(S.panel!.draft as Rec).state = el.dataset.v!
    for (const b of el.parentElement!.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === el))
  },
  askDelete: () => {
    // Pre-fill the signer with the item's officer, unless that officer is switched off.
    const own = S.panel!.rec.officer
    S.dialog = { officer: activeOfficers().includes(own) ? own : '', reason: '', error: '', saving: false }
    renderDialog()
  },
  closeDialog: () => {
    S.dialog = null
    renderDialog()
  },
  // statistics
  statBars: (el) => {
    S.st.bars = el.dataset.v as 'month' | 'year'
    renderStats()
  },
  statPage: (el) => {
    S.st.page = el.dataset.v as 'overview' | 'map'
    enterStats()
    renderStats()
    window.scrollTo(0, 0)
  },
  mapLevel: (el) => {
    S.st.mapLevel = el.dataset.v as 'sub' | 'district'
    renderStats()
  },
  // the type's button again, or "ทุกประเภท", shows every type
  mapType: (el) => {
    const v = el.dataset.v!
    S.st.mapType = v === '*' || S.st.mapType === v ? null : v
    renderStats()
  },
  statClearRange: () => {
    S.st.from = S.st.to = ''
    renderStats()
    return loadStats()
  },
  pdfOpen: () => {
    S.pdf.open = true
    renderPdfDialog()
  },
  pdfClose: () => {
    S.pdf.open = false
    renderPdfDialog()
  },
  pdfAll: () => {
    S.pdf.sel = new Set(PDF_PARTS.map((x) => x.id))
    renderPdfDialog()
  },
  pdfNone: () => {
    S.pdf.sel = new Set()
    renderPdfDialog()
  },
  pdfOnlyMode: (el) => {
    const k = el.dataset.v!
    if (el.dataset.m === 'pick') S.pdf.pick[k] ??= S.pdf.last[k] ?? new Set(filterValues(k))
    else if (S.pdf.pick[k]) {
      S.pdf.last[k] = S.pdf.pick[k]
      delete S.pdf.pick[k]
    }
    renderPdfDialog()
  },
  pdfOnlyAll: (el) => {
    S.pdf.pick[el.dataset.v!] = new Set(filterValues(el.dataset.v!))
    renderPdfDialog()
  },
  pdfOnlyNone: (el) => {
    S.pdf.pick[el.dataset.v!] = new Set()
    renderPdfDialog()
  },
  pdfPrint: async () => {
    if (!S.st.data || pdfBlocked()) return
    const [s, prev] = await pdfStats()
    printRoot.innerHTML = printReport(S.pdf.sel, s, prev)
    S.pdf.open = false
    renderPdfDialog()
    // Let the report lay out (and fonts load) before the print dialog snapshots it.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      window.print()
      printRoot.innerHTML = ''
    }))
  },
  // settings
  genToken: () => {
    newToken()
    renderSettings()
  },
  copyToken: async () => {
    await navigator.clipboard.writeText(tokenDraft())
    toast('คัดลอกรหัสแล้ว — นำไปวางใน Script properties ชื่อ DRT_TOKEN')
  },
  saveToken: async () => {
    await send('PUT', '/settings/script-token', { token: tokenDraft() })
    clearToken()
    toast('บันทึกรหัสแล้ว')
    await refreshStatus()
    renderSettings()
  },
  swatch: (el) => {
    listStyle(el.dataset.kind as ListKind, Number(el.dataset.i), { color: el.dataset.v! })
    renderSettings()
  },
  icon: (el) => {
    listStyle(el.dataset.kind as ListKind, Number(el.dataset.i), { icon: el.dataset.v! })
    renderSettings()
  },
  listAdd: (el) => {
    const kind = el.dataset.kind as ListKind
    listAdd(kind)
    renderSettings()
    const inputs = document.querySelectorAll<HTMLInputElement>(`[data-list="${kind}"]`)
    const last = inputs[inputs.length - 1]
    last?.focus({ preventScroll: true })
    last?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  },
  listDel: (el) => {
    listDel(el.dataset.kind as ListKind, Number(el.dataset.i))
    renderSettings()
  },
  testSheet: async () => {
    setTestMsg({ ok: true, text: '', busy: true })
    renderSettings()
    try {
      if (changes()) await saveSettings(false)
      const r = await send<{ title: string }>('POST', '/sync/test')
      setTestMsg({ ok: true, text: `เชื่อมต่อได้: “${r.title}”` })
    } catch (e) {
      setTestMsg({ ok: false, text: errMsg(e) })
    }
    renderSettings()
  },
  copySheet: async () => {
    if (!copy.armed) { // first click asks; the warning shows under the button
      copy.armed = true
      copy.msg = null
      renderSettings()
      return
    }
    copy.armed = false
    copy.busy = true
    renderSettings()
    try {
      if (changes()) await saveSettings(false)
      const r = await send<{
        queued: Record<string, number>; skipped: string[] | null
        push: { pushed: number; conflicts: number }
      }>('POST', '/sync/copy', { limit: Number(copy.limit) || 0 })
      const q = REGISTERS.map((g) => `${g.label} ${nf(r.queued[g.id] ?? 0)}`).join(' · ')
      copy.msg = { ok: !r.push.conflicts, text: `ย้ายแล้ว ${nf(r.push.pushed)} รายการ (${q})` +
        (r.skipped?.length ? ` · ข้ามแท็บที่มีข้อมูลแล้ว: ${r.skipped.join(', ')}` : '') +
        (r.push.conflicts ? ` · ${nf(r.push.conflicts)} รายการขัดแย้งกับชีต` : '') }
    } catch (e) {
      copy.msg = { ok: false, text: errMsg(e) }
    }
    copy.busy = false
    await reloadAll().catch(() => {})
    await refreshStatus().catch(() => {})
    renderSettings()
  },
  saveSettings: () => saveSettings(true),
  discardSettings: () => {
    startSettings()
    renderSettings()
    toast('ยกเลิกการแก้ไขแล้ว')
  },
}

document.addEventListener('click', (e) => {
  const target = e.target as Element
  // A drop-down picker closes when clicking anywhere outside it.
  for (const d of document.querySelectorAll<HTMLDetailsElement>('details[data-drop][open]'))
    if (!d.contains(target)) d.open = false
  const toc = target.closest<HTMLAnchorElement>('[data-toc]')
  if (toc) {
    e.preventDefault()
    document.querySelector(toc.getAttribute('href')!)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    return
  }
  const el = target.closest<HTMLElement>('[data-act]')
  if (el && actions[el.dataset.act!]) {
    // a dialog's backdrop closes it; a click inside the dialog bubbles up to it and must not
    if (el.classList.contains('scrim') && target !== el) return
    e.preventDefault()
    Promise.resolve(actions[el.dataset.act!](el)).catch((err) => toast(errMsg(err)))
    return
  }
  const row = target.closest<HTMLElement>('#rows tr[data-key]')
  if (row) openItem(S.reg, row.dataset.key!).catch((err) => toast(errMsg(err)))
})

// the year list: picking it while "all years" is on switches back to that year first
document.addEventListener('mousemove', (e) => {
  if (S.view === 'stats' && S.st.page === 'map') geoHover(e)
})

document.addEventListener('mousedown', (e) => {
  if ((e.target as Element).closest('#years .yr-pick') && !S.f.year) {
    S.f.year = S.f.pickYear
    $('year-pick').focus()
    renderResults()
  }
})

let searchTimer: number | undefined

document.addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement
  if (el.dataset.on === 'q') {
    S.f.q = el.value
    S.limit = PAGE
    clearTimeout(searchTimer)
    searchTimer = window.setTimeout(renderTable, 120)
  } else if (el.dataset.draft && S.panel) {
    ;(S.panel.draft as Record<string, unknown>)[el.dataset.draft] = el.value
    if (el.id === 'f-ref') $('ref-hint').innerHTML = refHint(el.value.trim())
  } else if (el.dataset.dlg && S.dialog) {
    S.dialog[el.dataset.dlg as 'officer' | 'reason'] = el.value
  } else if (el.dataset.list) {
    onListInput(el)
  } else if (el.dataset.lq) {
    setSearch(el.dataset.lq as ListKind, el.value)
    renderSettings()
  } else if (el.dataset.copyLimit !== undefined) {
    onCopyLimit(el.value)
  } else if (el.dataset.token !== undefined) {
    setToken(el.value)
    // Enable or disable the copy / save buttons without re-rendering (keeps focus in the field).
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-act="copyToken"],[data-act="saveToken"]')) b.disabled = !tokenDraft()
  } else if (el.dataset.set && draft && el.type !== 'checkbox' && el.type !== 'radio' && el.tagName !== 'SELECT') {
    ;(draft as Record<string, unknown>)[el.dataset.set] = el.value
    refreshBar()
  }
})

document.addEventListener('change', async (e) => {
  const el = e.target as HTMLInputElement
  const on = el.dataset.on
  if (on === 'from' || on === 'to' || on === 'type') {
    S.f[on] = el.value
    S.limit = PAGE
    renderTable()
  } else if (on === 'year') {
    S.f.year = S.f.pickYear = el.value
    S.limit = PAGE
    renderResults()
  } else if (on === 'statYear') {
    S.st.year = el.value
    S.st.from = S.st.to = '' // a year means the whole year
    renderStats()
    loadStats().catch((err) => toast(errMsg(err)))
  } else if (on === 'statFrom' || on === 'statTo') {
    S.st[on === 'statFrom' ? 'from' : 'to'] = el.value
    renderStats()
    loadStats().catch((err) => toast(errMsg(err)))
  } else if (on === 'statDistrict') {
    S.st.district = el.value
    loadStats().catch((err) => toast(errMsg(err)))
  } else if (el.dataset.pdfOnly) {
    const pick = (S.pdf.pick[el.dataset.pdfOnly] ??= new Set())
    if (el.checked) pick.add(el.value)
    else pick.delete(el.value)
    renderPdfDialog()
  } else if (el.dataset.pdf) {
    if (el.checked) S.pdf.sel.add(el.dataset.pdf)
    else S.pdf.sel.delete(el.dataset.pdf)
    renderPdfDialog()
  } else if (el.dataset.draft && S.panel) {
    ;(S.panel.draft as Record<string, unknown>)[el.dataset.draft] = el.value
    if (el.id === 'f-type') { // redraw the type icon
      renderPanel()
      $('f-type').focus()
    } else if (el.id === 'f-district') { // offer this อำเภอ's ตำบล
      const r = S.panel.draft as Rec
      if (r.subDistrict && !subDistrictsOf(r.district).includes(r.subDistrict)) r.subDistrict = ''
      renderPanel()
      $('f-district').focus()
    }
  } else if (el.dataset.dlg && S.dialog) {
    S.dialog[el.dataset.dlg as 'officer' | 'reason'] = el.value
  } else if (el.dataset.officer !== undefined && draft && S.settings) {
    // Takes effect at once (not on "save settings"); only this list is saved.
    const name = el.dataset.officer
    const off = new Set(draft.inactiveOfficers)
    if (el.checked) off.delete(name)
    else off.add(name)
    draft.inactiveOfficers = [...off]
    try {
      S.settings = await send<Settings>('PUT', '/settings', { ...S.settings, inactiveOfficers: draft.inactiveOfficers })
      toast(el.checked ? `${name} กลับมาปฏิบัติงาน` : `${name} ไม่ขึ้นให้เลือกและไม่แสดงในสถิติเจ้าหน้าที่ของเครื่องนี้แล้ว`)
    } catch (err) {
      toast(errMsg(err))
    }
    renderSettings()
  } else if (el.dataset.set && draft) {
    const k = el.dataset.set
    ;(draft as Record<string, unknown>)[k] = k === 'pullOnStart' ? el.checked : k === 'pullMinutes' ? Number(el.value) : el.value
    if (k === 'connection') {
      setTestMsg(null)
      renderSettings() // swaps the fields shown
    } else refreshBar()
  } else if (el.dataset.file === 'key' && el.files?.[0]) {
    try {
      const text = await el.files[0].text()
      const r = await api<{ clientEmail: string }>('/settings/key', { method: 'PUT', body: text })
      S.clientEmail = r.clientEmail
      toast('นำเข้ากุญแจแล้ว — อย่าลืมแชร์ชีตให้อีเมลของบัญชีบริการ')
      renderSettings()
      await refreshStatus()
    } catch (err) {
      toast(err instanceof ApiError && err.status === 400
        ? 'ไฟล์นี้ไม่ใช่กุญแจ service account — ดาวน์โหลดไฟล์ .json แบบ JSON key จาก Google Cloud'
        : errMsg(err))
    }
  }
})

document.addEventListener('submit', (e) => {
  e.preventDefault()
  const form = (e.target as HTMLElement).dataset.form
  if (form === 'item' && S.panel) submitItem()
  else if (form === 'delete' && S.dialog) confirmDelete()
})

// Keyboard: 1–3 registers, 4 statistics, 5 settings, [ collapses the menu; in a ledger
// / searches, N adds, ↑↓ move between rows, Enter opens, Esc closes.
document.addEventListener('keydown', (e) => {
  const active = document.activeElement as HTMLElement | null
  const typing = !!active && /INPUT|TEXTAREA|SELECT/.test(active.tagName)
  const plain = !e.ctrlKey && !e.metaKey && !e.altKey
  if (e.key === 'Escape') {
    if (S.pdf.open) actions.pdfClose(document.body)
    else if (S.dialog) actions.closeDialog(document.body)
    else if (S.panel) S.panel.mode === 'view' ? closePanel() : actions.cancelEdit(document.body)
    return
  }
  if (typing || !plain || $('dialog').innerHTML) return
  if (['1', '2', '3'].includes(e.key)) navReg(REGISTERS[Number(e.key) - 1].id).catch((err) => toast(errMsg(err)))
  else if (e.key === '4') show('stats')
  else if (e.key === '5') show('settings')
  else if (e.key === '[') actions.toggleSide(document.body)
  else if (S.view !== 'ledger') return
  else if (e.key === '/') {
    e.preventDefault()
    $('q').focus()
  } else if ((e.key === 'n' || e.key === 'N') && S.panel?.mode !== 'new' && S.panel?.mode !== 'edit') {
    e.preventDefault()
    actions.newItem(document.body)
  } else if (e.key === 'Enter' && active?.dataset.key) {
    openItem(S.reg, active.dataset.key).catch((err) => toast(errMsg(err)))
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const rows = [...document.querySelectorAll<HTMLElement>('#rows tr[data-key]')]
    const i = rows.indexOf(active!)
    const next = rows[Math.min(rows.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))]
    if (next) {
      e.preventDefault()
      next.focus()
    }
  }
})

// ---- start ------------------------------------------------------------------------

/** Why the backend could not be reached at start-up, shown again on any screen that needs it. */
let connError = ''
function showConnError() {
  $('view').innerHTML = `<p role="alert" class="conn-err">เชื่อมต่อส่วนจัดการข้อมูลไม่ได้: ${esc(connError || 'ยังโหลดการตั้งค่าไม่ได้')}</p>`
}

async function start() {
  renderSide()
  renderLedger()
  try {
    await loadMeta()
    await refreshStatus()
    await loadItems('record')
    afterLoad()
  } catch (e) {
    connError = errMsg(e)
    showConnError()
    return
  }
  // The backend syncs on its own (after each write and every pull interval); this notices
  // when it has and reloads what's on screen.
  setInterval(() => refreshStatus().catch(() => {}), 5_000)
}

start()
