import './style.css'
import { api, send, ApiError } from './api'
import { S, PAGE, activeOfficers, blankDoc, blankRec, regInfo } from './state'
import type { Doc, Item, LogEntry, Lookup, Rec, Register, Settings, SyncStatus, YearCount } from './types'
import { ICON, esc, fmtDateTime, svg, toast } from './ui'
import { renderConflicts, renderDialog, renderDrawer, renderLedger, renderResults, renderSortDir, sortsFor } from './ledger'
import {
  applyLists, clearToken, draft, listAdd, listDel, listName, listStyle, newToken, renderSettings, setTestMsg, setToken,
  startLists, startSettings, tokenDraft, type ListKind,
} from './settings'
import { PDF_PARTS, loadStats, printReport, renderPdfDialog, renderStats } from './stats'

/** API base path of a register's items. */
const base = (reg: Register) => (reg === 'record' ? '/records' : `/docs/${reg}`)

document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
  <div class="min-h-screen">
    <header id="header" class="sticky top-0 z-10 border-b border-stone-200 bg-stone-50"></header>
    <main id="main" class="mx-auto max-w-[1440px] px-[clamp(16px,4vw,48px)] pb-[120px] pt-12"></main>
    <div id="drawer" hidden></div>
    <div id="dialog" hidden></div>
    <div id="pdf" hidden></div>
    <div id="toast" role="status" hidden
      class="fixed bottom-6 left-[clamp(16px,4vw,48px)] z-40 max-w-[min(420px,calc(100%-32px))] bg-stone-900 px-[18px] py-3 text-[13px] leading-normal text-stone-50"></div>
  </div>`
// The PDF report is laid out here and is the only thing printed (style.css @media print).
const printRoot = document.body.appendChild(document.createElement('div'))
printRoot.id = 'print'

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e))

// ---- header -----------------------------------------------------------------------

function syncLine(): [string, string] {
  const st = S.status
  if (!st) return ['#A8A29E', 'กำลังเชื่อมต่อ…']
  if (S.syncing || st.running) return ['#CA8A04', 'กำลังซิงก์กับชีต…']
  if (!st.configured) return ['#A8A29E', 'ยังไม่ได้ตั้งค่าชีต']
  if (st.lastError) return ['#DC2626', 'ซิงก์ไม่สำเร็จ']
  const last = [st.lastSync, st.lastPull].filter(Boolean).sort().pop()
  return ['#65A30D', last ? `ซิงก์ล่าสุด ${fmtDateTime(last)}` : 'ยังไม่เคยซิงก์']
}

function renderHeader() {
  const tabs: [typeof S.tab, string][] = [['ledger', 'ทะเบียน'], ['stats', 'สถิติ'], ['settings', 'ตั้งค่า']]
  const [dot, text] = syncLine()
  const pending = S.status?.pending ?? 0
  const busy = S.syncing || !!S.status?.running
  const err = S.status?.lastError
  document.getElementById('header')!.innerHTML = `
  <div class="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-12 px-[clamp(16px,4vw,48px)]">
    <div class="flex h-[72px] items-center gap-3 text-stone-500">${svg(ICON.doc, 22, 1.6)}
      <span class="h-serif text-[22px] leading-none tracking-[-0.01em] text-stone-900">ทะเบียนร้องเรียน</span></div>
    <nav aria-label="เมนูหลัก" class="order-3 flex h-[52px] flex-[1_1_100%] gap-9 overflow-x-auto border-t border-stone-200 md:order-none md:h-[72px] md:flex-[1_1_auto] md:border-t-0">
      ${tabs.map(([id, label]) => {
        const on = S.tab === id
        return `<button type="button" data-act="tab" data-v="${id}" ${on ? 'aria-current="page"' : ''}
          class="-mb-px h-full cursor-pointer whitespace-nowrap border-0 border-b-2 bg-transparent p-0 text-[15px] hover:text-stone-900
          ${on ? 'border-stone-500 font-semibold text-stone-900' : 'border-transparent text-stone-500'}">${label}</button>`
      }).join('')}
    </nav>
    <div class="ml-auto flex h-[72px] items-center gap-3">
      <span role="status" class="hidden items-center gap-2 whitespace-nowrap text-[13px] text-stone-600 md:flex" ${err ? `title="${esc(err)}"` : ''}>
        <span aria-hidden="true" class="h-2 w-2" style="background:${dot}"></span>${esc(text)}</span>
      <button type="button" class="btn btn-s px-4 py-2 text-[13px]" data-act="sync" ${busy ? 'disabled' : ''}
        title="ส่งรายการที่ยังไม่ขึ้นชีต แล้วรับข้อมูลล่าสุดจากชีต">${svg(ICON.sync)}${pending ? `ซิงก์ (${pending} รอส่ง)` : 'ซิงก์'}</button>
    </div>
  </div>`
}

// ---- data -------------------------------------------------------------------------

async function loadRecords() {
  const f = S.f
  const p = new URLSearchParams({ sort: f.sort, order: f.desc ? 'desc' : 'asc' })
  if (f.year) p.set('year', f.year)
  if (f.q) p.set('q', f.q)
  if (f.from) p.set('from', f.from)
  if (f.to) p.set('to', f.to)
  const reg = S.reg
  const list = await api<Item[]>(`${base(reg)}?${p}`)
  if (reg !== S.reg) return // switched register while loading
  if (reg === 'record') S.records = list as Rec[]
  else S.docs = list as Doc[]
  if (S.tab === 'ledger') renderResults()
}

async function loadMeta() {
  const [years, recordYears, lookups, st] = await Promise.all([
    api<YearCount[]>(`${base(S.reg)}/years`),
    api<YearCount[]>('/records/years'),
    api<Lookup[]>('/lookups'),
    api<{ settings: Settings; clientEmail: string }>('/settings'),
  ])
  S.years = years
  S.recordYears = recordYears
  S.lookups = lookups
  S.settings = st.settings
  S.clientEmail = st.clientEmail
}

let lastSeen = ''
async function refreshStatus() {
  S.status = await api<SyncStatus>('/sync/status')
  renderHeader()
  renderConflicts()
  // A background sync (scheduler or another tab) brought new data: reload what's shown.
  const seen = `${S.status.lastPull}|${S.status.lastSync}`
  if (lastSeen && seen !== lastSeen) await reloadAll()
  lastSeen = seen
}

async function reloadAll() {
  await loadMeta()
  await loadRecords()
  if (S.tab === 'settings' && draft) renderSettings()
  if (S.tab === 'stats') await loadStats()
  // A record open for reading shows the synced version (e.g. its new ID); one being edited is left alone.
  const d = S.drawer
  // A new record gets the sheet's KeyID on its first push, so its old key 404s: close it.
  if (d && d.mode === 'view' && d.rec.keyId && !S.dialog)
    await openRecord(d.reg, d.rec.keyId).catch((e) => {
      if (e instanceof ApiError && e.status === 404 && S.drawer === d) {
        S.drawer = null
        renderDrawer()
      }
    })
}

/** After a write the backend pushes within a few seconds: look again soon so the new ID and status show. */
function watchPush() {
  for (const ms of [2500, 6000, 12000]) setTimeout(() => refreshStatus().catch(() => {}), ms)
}

function show(tab: typeof S.tab) {
  S.tab = tab
  renderHeader()
  if (tab === 'ledger') renderLedger()
  else if (tab === 'stats') {
    renderStats()
    loadStats().catch((e) => toast(errMsg(e)))
  } else {
    startSettings()
    renderSettings()
  }
  window.scrollTo(0, 0)
}

// ---- record actions ---------------------------------------------------------------

async function openRecord(reg: Register, keyId: string) {
  try {
    const { record, history } = await api<{ record: Item; history: LogEntry[] }>(`${base(reg)}/${encodeURIComponent(keyId)}`)
    S.drawer = { mode: 'view', reg, rec: record, history, draft: { ...record }, error: '' }
    renderDrawer()
  } catch (e) {
    toast(errMsg(e))
  }
}

function validateDraft(reg: Register, r: Item): string {
  if (reg === 'record') {
    const rec = r as Rec
    if (!rec.description.trim() || !rec.reporter.trim()) return 'กรอกรายละเอียดเรื่องและชื่อผู้ร้องก่อนบันทึก'
  } else if (!r.description.trim()) return 'กรอกชื่อเรื่องของหนังสือก่อนบันทึก'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.acceptDate)) return reg === 'record' ? 'เลือกวันที่รับเรื่อง' : 'เลือกวันที่รับหนังสือ'
  return ''
}

async function switchRegister(reg: Register) {
  if (reg === S.reg) return
  S.reg = reg
  S.shown = {}
  S.f.types = new Set()
  if (!sortsFor().some(([k]) => k === S.f.sort)) S.f.sort = 'acceptDate'
  renderLedger()
  S.years = await api<YearCount[]>(`${base(reg)}/years`)
  await loadRecords()
}

/** Writes the drawer's item. Adds and edits need no officer or reason: only deletes are logged. */
async function saveItem(kind: 'create' | 'update' | 'delete', actor = { officer: '', reason: '' }) {
  const d = S.drawer!
  const path = base(d.reg)
  const noun = regInfo(d.reg).noun
  let keyId = d.rec.keyId
  if (kind === 'create') keyId = (await send<Item>('POST', path, { record: d.draft })).keyId
  else if (kind === 'update') await send('PUT', `${path}/${encodeURIComponent(keyId)}`, { record: { ...d.draft, rev: d.rec.rev } })
  else await send('DELETE', `${path}/${encodeURIComponent(keyId)}`, { rev: d.rec.rev, ...actor })
  const where = S.status?.configured ? ' กำลังส่งขึ้นชีต…' : ''
  toast({ create: `บันทึก${noun}แล้ว`, update: 'บันทึกการแก้ไขแล้ว', delete: `ลบ${noun}แล้ว` }[kind] + where)
  if (kind === 'delete') {
    S.drawer = null
    renderDrawer()
  } else await openRecord(d.reg, keyId)
  await Promise.all([loadRecords(), loadMeta().then(renderResults), refreshStatus()])
  watchPush()
}

/** The item changed on this device (e.g. a sync) while the form was open: show the new copy. */
async function staleCopy(e: unknown) {
  if (!(e instanceof ApiError && e.status === 409)) return false
  const d = S.drawer!
  toast('รายการนี้เพิ่งถูกอัปเดตจากชีต — โหลดฉบับล่าสุดแล้ว กรุณาแก้ไขอีกครั้ง')
  await openRecord(d.reg, d.rec.keyId)
  return true
}

let saving = false
async function submitForm() {
  const d = S.drawer!
  d.error = validateDraft(d.reg, d.draft)
  if (d.error) return renderDrawer()
  if (saving) return
  saving = true
  try {
    await saveItem(d.mode === 'new' ? 'create' : 'update')
  } catch (e) {
    if (!(await staleCopy(e))) {
      d.error = errMsg(e)
      renderDrawer()
    }
  } finally {
    saving = false
  }
}

/** The delete dialog: officer and reason are required and go to the log tab. */
async function confirmDialog() {
  const g = S.dialog!
  g.officer = g.officer.trim()
  g.reason = g.reason.trim()
  if (!g.officer) g.error = 'เลือกเจ้าหน้าที่ผู้ลบ'
  else if (!g.reason) g.error = 'ระบุเหตุผลที่ลบ'
  else g.error = ''
  if (g.error) return renderDialog()
  g.saving = true
  renderDialog()
  try {
    await saveItem('delete', { officer: g.officer, reason: g.reason })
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
  renderHeader()
  try {
    const r = await send<{
      push: { pushed: number; conflicts: number }
      pull: { records: number; docs: number; unparsedDates: number }
    }>('POST', '/sync/push')
    const th = (v: number) => v.toLocaleString('th-TH')
    toast(`ซิงก์แล้ว${r.push.pushed ? ` · ส่ง ${th(r.push.pushed)} รายการ` : ''}` +
      ` · ในชีต ${th(r.pull.records)} เรื่อง ${th(r.pull.docs)} หนังสือ` +
      (r.push.conflicts ? ` · ${th(r.push.conflicts)} รายการขัดแย้งกับชีต ต้องเลือกฉบับ` : '') +
      (r.pull.unparsedDates ? ` · ${th(r.pull.unparsedDates)} เรื่องอ่านวันที่ไม่ได้` : ''))
  } catch (e) {
    toast(errMsg(e))
  } finally {
    S.syncing = false
    await reloadAll().catch(() => {})
    await refreshStatus().catch(() => {})
  }
}

// ---- events -----------------------------------------------------------------------

let searchTimer: number | undefined

const actions: Record<string, (el: HTMLElement) => void | Promise<void>> = {
  tab: (el) => show(el.dataset.v as typeof S.tab),
  sync: () => runSync(),
  clearSort: () => {
    Object.assign(S.f, { sort: 'acceptDate', desc: true, q: '', from: '', to: '', types: new Set() })
    renderLedger()
    loadRecords()
  },
  flipDir: () => {
    S.f.desc = !S.f.desc
    renderSortDir()
    loadRecords()
  },
  pickYear: (el) => {
    S.f.year = el.dataset.v!
    S.shown = {}
    loadRecords()
  },
  toggleType: (el) => {
    const t = el.dataset.v!
    if (!S.f.types.delete(t)) S.f.types.add(t)
    renderResults()
  },
  more: (el) => {
    const y = el.dataset.v!
    S.shown[y] = (S.shown[y] ?? PAGE) + PAGE * 3
    renderResults()
  },
  clearFilters: () => {
    Object.assign(S.f, { q: '', from: '', to: '', types: new Set() })
    renderLedger()
    loadRecords()
  },
  open: (el) => openRecord((el.dataset.reg as Register) ?? 'record', el.dataset.v!),
  pickReg: (el) => switchRegister(el.dataset.v as Register),
  newRecord: () => {
    const r: Item = S.reg === 'record' ? blankRec() : blankDoc(S.reg)
    S.drawer = { mode: 'new', reg: S.reg, rec: r, history: [], draft: { ...r }, error: '' }
    renderDrawer()
  },
  statYear: (el) => {
    S.st.year = el.dataset.v!
    S.st.from = S.st.to = '' // a year chip means the whole year
    renderStats()
    return loadStats()
  },
  statBars: (el) => {
    S.st.bars = el.dataset.v as 'month' | 'year'
    renderStats()
  },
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
  edit: () => {
    const d = S.drawer!
    d.mode = 'edit'
    d.draft = { ...d.rec }
    renderDrawer()
  },
  cancelEdit: () => {
    const d = S.drawer!
    if (d.mode === 'new') S.drawer = null
    else d.mode = 'view'
    renderDrawer()
  },
  closeDrawer: () => {
    S.drawer = null
    renderDrawer()
  },
  askDelete: () => {
    // Pre-fill the signer with the item's officer, unless that officer is switched off.
    const own = S.drawer!.rec.officer
    S.dialog = { kind: 'delete', officer: activeOfficers().includes(own) ? own : '', reason: '', error: '', saving: false }
    renderDialog()
  },
  closeDialog: () => {
    S.dialog = null
    renderDialog()
  },
  resolve: async (el) => {
    const keep = el.dataset.keep!
    if (keep === 'mine' && !confirm('เขียนทับข้อมูลในชีตด้วยฉบับของเครื่องนี้?')) return
    try {
      await send('POST', `/sync/conflicts/${el.dataset.v}/resolve`, { keep })
      await runSync()
    } catch (e) {
      toast(errMsg(e))
    }
  },
  statClearRange: () => {
    S.st.from = S.st.to = ''
    renderStats()
    return loadStats()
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
    inputs[inputs.length - 1]?.focus()
  },
  listDel: (el) => {
    listDel(el.dataset.kind as ListKind, Number(el.dataset.i))
    renderSettings()
  },
  testSheet: async () => {
    setTestMsg({ ok: true, text: 'กำลังทดสอบ…' })
    renderSettings()
    try {
      await saveSettings(false)
      const r = await send<{ title: string }>('POST', '/sync/test')
      setTestMsg({ ok: true, text: `เชื่อมต่อได้: “${r.title}”` })
    } catch (e) {
      setTestMsg({ ok: false, text: errMsg(e) })
    }
    renderSettings()
  },
  saveSettings: () => saveSettings(true),
  exportCsv: async () => {
    const f = S.f
    const p = new URLSearchParams({ sort: f.sort, order: f.desc ? 'desc' : 'asc' })
    if (f.year) p.set('year', f.year)
    if (f.q) p.set('q', f.q)
    if (f.from) p.set('from', f.from)
    if (f.to) p.set('to', f.to)
    if (S.reg === 'record') for (const t of f.types) p.append('type', t)
    const r = await send<{ path: string; rows: number }>('POST', `${base(S.reg)}/export.csv?${p}`)
    toast(`ส่งออก ${r.rows.toLocaleString('th-TH')} รายการแล้ว — ${r.path}`)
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
  pdfPrint: () => {
    if (!S.st.data || !S.pdf.sel.size) return
    printRoot.innerHTML = printReport(S.pdf.sel)
    S.pdf.open = false
    renderPdfDialog()
    // Let the report lay out (and fonts load) before the print dialog snapshots it.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      window.print()
      printRoot.innerHTML = ''
    }))
  },
}

async function saveSettings(announce: boolean) {
  try {
    const changed = applyLists()
    S.settings = await send<Settings>('PUT', '/settings', draft)
    // Renamed, added or removed types go to the sheet's `database` tab on the next push.
    for (const [kind, values] of Object.entries(changed)) await send('PUT', `/lookups/${kind}`, { values })
    if (Object.keys(changed).length) {
      S.lookups = await api<Lookup[]>('/lookups')
      startLists()
      renderSettings()
      watchPush()
    }
    if (announce) toast(Object.keys(changed).length ? 'บันทึกการตั้งค่าแล้ว กำลังส่งรายชื่อขึ้นชีต…' : 'บันทึกการตั้งค่าแล้ว')
    await refreshStatus()
  } catch (e) {
    toast(errMsg(e))
    throw e
  }
}

document.addEventListener('click', (e) => {
  // A drop-down picker closes when clicking anywhere outside it.
  for (const d of document.querySelectorAll<HTMLDetailsElement>('details[data-drop][open]'))
    if (!d.contains(e.target as Node)) d.open = false
  const el = (e.target as Element).closest<HTMLElement>('[data-act]')
  if (!el || !actions[el.dataset.act!]) return
  e.preventDefault()
  Promise.resolve(actions[el.dataset.act!](el)).catch((err) => toast(errMsg(err)))
})

document.addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement
  if (el.dataset.on === 'q') {
    S.f.q = el.value
    clearTimeout(searchTimer)
    searchTimer = window.setTimeout(loadRecords, 250)
  } else if (el.dataset.draft && S.drawer) {
    ;(S.drawer.draft as Record<string, unknown>)[el.dataset.draft] = el.value
  } else if (el.dataset.dlg && S.dialog) {
    S.dialog[el.dataset.dlg as 'officer' | 'reason'] = el.value
  } else if (el.dataset.list) {
    listName(el.dataset.list as ListKind, Number(el.dataset.i), el.value)
  } else if (el.dataset.token !== undefined) {
    setToken(el.value)
    // Enable or disable the copy / save buttons without re-rendering (keeps focus in the field).
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-act="copyToken"],[data-act="saveToken"]')) b.disabled = !tokenDraft()
  } else if (el.dataset.set && draft && el.type !== 'checkbox' && el.type !== 'radio' && el.tagName !== 'SELECT') {
    ;(draft as Record<string, unknown>)[el.dataset.set] = el.value
  }
})

document.addEventListener('change', async (e) => {
  const el = e.target as HTMLInputElement
  if (el.dataset.on === 'from' || el.dataset.on === 'to' || el.dataset.on === 'sort') {
    S.f[el.dataset.on] = el.value
    loadRecords()
  } else if (el.dataset.pdf) {
    if (el.checked) S.pdf.sel.add(el.dataset.pdf)
    else S.pdf.sel.delete(el.dataset.pdf)
    renderPdfDialog()
  } else if (el.dataset.officer !== undefined && draft && S.settings) {
    // Takes effect at once (not on "save settings"); only this list is saved.
    const name = el.dataset.officer
    const off = new Set(draft.inactiveOfficers)
    if (el.checked) off.delete(name)
    else off.add(name)
    draft.inactiveOfficers = [...off]
    try {
      S.settings = await send<Settings>('PUT', '/settings', { ...S.settings, inactiveOfficers: draft.inactiveOfficers })
      toast(el.checked ? `${name} ปฏิบัติงาน — แสดงในรายชื่อให้เลือกและในสถิติ` : `${name} ไม่ได้ปฏิบัติงาน — ไม่แสดงในรายชื่อให้เลือกและในสถิติ`)
    } catch (err) {
      toast(errMsg(err))
    }
    renderSettings()
  } else if (el.dataset.on === 'statFrom' || el.dataset.on === 'statTo') {
    S.st[el.dataset.on === 'statFrom' ? 'from' : 'to'] = el.value
    renderStats()
    loadStats().catch((err) => toast(errMsg(err)))
  } else if (el.dataset.on === 'statDistrict') {
    S.st.district = el.value
    loadStats().catch((err) => toast(errMsg(err)))
  } else if (el.dataset.draft && S.drawer) {
    ;(S.drawer.draft as Record<string, unknown>)[el.dataset.draft] = el.value
  } else if (el.dataset.dlg && S.dialog) {
    S.dialog[el.dataset.dlg as 'officer' | 'reason'] = el.value
  } else if (el.dataset.set && draft) {
    const k = el.dataset.set
    ;(draft as Record<string, unknown>)[k] = k === 'pullOnStart' ? el.checked : k === 'pullMinutes' ? Number(el.value) : el.value
    if (k === 'connection') renderSettings() // swaps the fields shown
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
  if (form === 'record' && S.drawer) {
    submitForm()
  } else if (form === 'confirm') {
    confirmDialog()
  }
})

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return
  if (S.pdf.open) actions.pdfClose(document.body)
  else if (S.dialog) actions.closeDialog(document.body)
  else if (S.drawer) actions.closeDrawer(document.body)
})

// ---- start ------------------------------------------------------------------------

async function start() {
  renderHeader()
  document.getElementById('main')!.innerHTML = `<p class="text-stone-500">กำลังเปิดข้อมูล…</p>`
  try {
    await loadMeta()
    await refreshStatus()
    renderLedger()
    await loadRecords()
  } catch (e) {
    document.getElementById('main')!.innerHTML =
      `<p role="alert" class="text-red-600">เชื่อมต่อส่วนจัดการข้อมูลไม่ได้: ${esc(errMsg(e))}</p>`
    return
  }
  // The backend syncs on its own (after each write and every pull interval); this notices
  // when it has and reloads what's on screen.
  setInterval(() => refreshStatus().catch(() => {}), 5_000)
}

start()
