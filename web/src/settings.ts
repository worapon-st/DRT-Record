// Settings: the sheet connection (this device), and the Type, SubType and Officer lists
// (names go to the sheet's `database` tab; colours, icons and switched-off officers stay on this device).
import { S, lookup } from './state'
import type { Settings, TypeStyle } from './types'
import { SWATCHES, TYPE_ICONS, esc, fmtDateTime, glyph, icon, nf, styleFor } from './ui'

/** Unsaved edits on the settings page; null when not on it. */
export let draft: Settings | null = null
export let testMsg: { ok: boolean; text: string; busy?: boolean } | null = null

// ---- editable lists: types, sub-types, officers ---------------------------------------

export type ListKind = 'Type' | 'SubType' | 'Officer'
/** One row of a list editor: `from` is the name it had when the page opened ('' = new). */
type Entry = { from: string; name: string; style: TypeStyle }
export let lists: Record<ListKind, Entry[]> = { Type: [], SubType: [], Officer: [] }
/** The search text of each list editor. */
const search: Partial<Record<ListKind, string>> = {}

const KINDS: ListKind[] = ['Type', 'SubType', 'Officer']
const KIND: Record<ListKind, { title: string; noun: string; field: 'type' | 'subType' | 'officer'; intro: string }> = {
  Type: { title: 'ประเภทเรื่อง', noun: 'ประเภท', field: 'type', intro: 'ชื่อ สี และไอคอนของแต่ละประเภท สีและไอคอนใช้ในทะเบียนและสถิติ ตั้งแยกแต่ละเครื่อง' },
  SubType: { title: 'ประเภทย่อย', noun: 'ประเภทย่อย', field: 'subType', intro: 'ชื่อ สี และไอคอนของแต่ละประเภทย่อย ตั้งแยกแต่ละเครื่องเหมือนประเภท' },
  Officer: { title: 'เจ้าหน้าที่', noun: 'เจ้าหน้าที่', field: 'officer',
    intro: 'ปิด “ปฏิบัติงาน” ของคนที่ไม่ได้ทำงานแล้ว ชื่อจะไม่ขึ้นให้เลือกและไม่แสดงในสถิติเจ้าหน้าที่ของเครื่องนี้ (มีผลทันที) เรื่องเดิมที่ลงชื่อไว้ยังแสดงชื่อเดิมและยังนับรวมในยอดทั้งหมด' },
}
const CFG_KEYS = ['connection', 'scriptUrl', 'sheetUrl', 'recordTab', 'reportTab', 'extraDocTab', 'databaseTab', 'logTab', 'pullMinutes', 'pullOnStart'] as const
const styleMap = (kind: ListKind, s: Settings) => (kind === 'SubType' ? s.subTypeStyles ?? {} : s.typeStyles ?? {})

/** The list as the sheet has it; types used by records but missing from it are added. */
function startList(kind: ListKind): Entry[] {
  const names = [...lookup(kind)]
  if (kind !== 'Officer') {
    for (const r of S.items.record ?? []) {
      const n = kind === 'Type' ? r.type : r.subType
      if (n && !names.includes(n)) names.push(n)
    }
  }
  return names.map((n) => ({ from: n, name: n, style: { ...styleFor(n, kind === 'Officer' ? {} : styleMap(kind, draft!)) } }))
}

export function startLists() {
  lists = { Type: startList('Type'), SubType: startList('SubType'), Officer: startList('Officer') }
}

export function listAdd(kind: ListKind) {
  const n = lists[kind].length
  lists[kind].push({ from: '', name: '', style: { ...styleFor(`${kind}${n}`, {}) } })
  search[kind] = ''
}
export const listDel = (kind: ListKind, i: number) => lists[kind].splice(i, 1)
export const listStyle = (kind: ListKind, i: number, st: Partial<TypeStyle>) =>
  (lists[kind][i].style = { ...lists[kind][i].style, ...st })
export const setSearch = (kind: ListKind, q: string) => (search[kind] = q)

/** Names used more than once in a list. */
export function dupes(kind: ListKind) {
  const seen = new Set<string>(), dup = new Set<string>()
  for (const e of lists[kind]) {
    const n = e.name.trim()
    if (n) (seen.has(n) ? dup : seen).add(n)
  }
  return dup
}

/** Folds the editors into draft (renamed types keep their colour and icon, a renamed
 *  officer stays switched off) and returns the lists whose names changed, to send to
 *  the sheet's `database` tab. */
export function applyLists(): Partial<Record<ListKind, string[]>> {
  const changed: Partial<Record<ListKind, string[]>> = {}
  for (const kind of KINDS) {
    if (kind === 'Officer') {
      const off = new Set(draft!.inactiveOfficers)
      for (const e of lists.Officer) {
        const name = e.name.trim()
        if (e.from && e.from !== name && off.delete(e.from) && name) off.add(name)
      }
      draft!.inactiveOfficers = [...off]
    } else {
      const map = { ...styleMap(kind, draft!) }
      for (const e of lists[kind]) {
        const name = e.name.trim()
        if (e.from && e.from !== name) delete map[e.from]
        if (name) map[name] = e.style
      }
      if (kind === 'Type') draft!.typeStyles = map
      else draft!.subTypeStyles = map
    }
    const names = lists[kind].map((e) => e.name.trim()).filter(Boolean)
    if (names.join('\n') !== lookup(kind).join('\n')) changed[kind] = names
  }
  return changed
}

/** How many things differ from what is saved: settings, added, renamed, restyled and removed names. */
export function changes() {
  if (!draft || !S.settings) return 0
  let n = CFG_KEYS.filter((k) => draft![k] !== S.settings![k]).length
  for (const kind of KINDS) {
    const rows = lists[kind]
    n += lookup(kind).filter((x) => !rows.some((e) => e.from === x)).length
    for (const e of rows) {
      const name = e.name.trim()
      if (!e.from) { if (name) n++; continue }
      const st = kind !== 'Officer' && styleFor(e.from, styleMap(kind, S.settings))
      if (name !== e.from || (st && (st.color !== e.style.color || st.icon !== e.style.icon))) n++
    }
  }
  return n
}

export function startSettings() {
  draft = structuredClone(S.settings!)
  draft.inactiveOfficers ??= []
  draft.subTypeStyles ??= {}
  draft.typeStyles ??= {}
  testMsg = null
  token = ''
  startLists()
}

export function setTestMsg(m: typeof testMsg) {
  testMsg = m
}

/** The "copy to a new sheet" step: per-ledger limit, armed (asked to confirm), busy, result. */
export const copy: { limit: string; armed: boolean; busy: boolean; msg: { ok: boolean; text: string } | null } =
  { limit: '50', armed: false, busy: false, msg: null }

/** A token generated on this page and not saved yet (shown so it can be copied to the script). */
let token = ''
export const tokenDraft = () => token
export function newToken() {
  const b = crypto.getRandomValues(new Uint8Array(24))
  token = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
export const clearToken = () => (token = '')
export const setToken = (v: string) => (token = v.trim())

// ---- rendering -------------------------------------------------------------------------

const drop = (aria: string, face: string, panel: string) => `
  <details class="drop" data-drop><summary aria-label="${aria}">${face}${icon('down', 'chev')}</summary>
    <div class="drop-panel" role="group" aria-label="${aria}">${panel}</div></details>`

const colourDrop = (kind: ListKind, i: number, e: Entry, label: string) => drop(`สีของ ${label}`,
  `<span class="sw-dot" style="background:${esc(e.style.color)}"></span><span class="face">${SWATCHES.find(([h]) => h === e.style.color)?.[1] ?? 'สี'}</span>`,
  SWATCHES.map(([hex, n]) => `<button type="button" aria-pressed="${e.style.color === hex}" data-act="swatch" data-kind="${kind}" data-i="${i}" data-v="${hex}"><span class="sw-dot" style="background:${hex}"></span>${n}</button>`).join(''))

const iconDrop = (kind: ListKind, i: number, e: Entry, label: string) => drop(`ไอคอนของ ${label}`,
  `${glyph(e.style.icon, '#4b5565', 16)}<span class="face">${(TYPE_ICONS[e.style.icon] ?? ['ไอคอน'])[0]}</span>`,
  Object.entries(TYPE_ICONS).map(([k, [n]]) => `<button type="button" aria-pressed="${e.style.icon === k}" data-act="icon" data-kind="${kind}" data-i="${i}" data-v="${k}">${glyph(k, e.style.color, 18)}${n}</button>`).join(''))

function nameCell(kind: ListKind, i: number, e: Entry, dup: Set<string>) {
  const name = e.name.trim(), noun = KIND[kind].noun, bad = !!name && dup.has(name)
  return `<div class="nm"><input class="field ${bad ? 'invalid' : ''}" id="ln-${kind}-${i}" data-list="${kind}" data-i="${i}" value="${esc(e.name)}" placeholder="ชื่อ${noun}" aria-label="ชื่อ${noun}" autocomplete="off">
    <span class="dupmsg" ${bad ? '' : 'hidden'}>ชื่อซ้ำกับรายการอื่น</span>
    <span class="was" ${e.from && e.from !== name ? '' : 'hidden'}>เดิม: ${esc(e.from)}</span></div>`
}
const usedCell = (e: Entry, use: Map<string, number>) =>
  e.from ? `<span class="used" title="เรื่องที่ใช้ชื่อนี้">${nf(use.get(e.from) ?? 0)} เรื่อง</span>` : '<span class="used new">ใหม่</span>'
const delCell = (kind: ListKind, i: number, label: string) =>
  `<button type="button" class="btn btn-g btn-icon del" data-act="listDel" data-kind="${kind}" data-i="${i}" aria-label="ลบ ${label} ออกจากรายชื่อ" title="ลบออกจากรายชื่อ">${icon('x')}</button>`
export const initial = (n: string) => [...n.replace(/^(นางสาว|นาง|นาย|ว่าที่ร้อยตรี|ดร\.)\s*/, '')][0] ?? '?'

function styleRow(kind: ListKind, i: number, e: Entry, use: Map<string, number>, dup: Set<string>) {
  const label = esc(e.name.trim() || `${KIND[kind].noun}ใหม่`)
  return `<div class="lrow" role="listitem" style="--c:${esc(e.style.color)}">
    <span class="chipico" aria-hidden="true">${glyph(e.style.icon, e.style.color, 20)}</span>
    ${nameCell(kind, i, e, dup)}${colourDrop(kind, i, e, label)}${iconDrop(kind, i, e, label)}${usedCell(e, use)}${delCell(kind, i, label)}</div>`
}

function officerRow(i: number, e: Entry, use: Map<string, number>, dup: Set<string>, hidden: Set<string>) {
  const name = e.name.trim(), key = e.from || name, on = !draft!.inactiveOfficers.includes(key), label = esc(name || 'เจ้าหน้าที่ใหม่')
  return `<div class="lrow o ${on ? '' : 'off'}" role="listitem">
    <span class="ini" aria-hidden="true" id="ini-${i}">${esc(initial(name))}</span>
    ${nameCell('Officer', i, e, dup)}
    ${hidden.has(e.from) ? '<span class="tag" title="ทำเครื่องหมายในคอลัมน์ OfficerHidden ของชีต">ซ่อนจากสถิติ (ตั้งในชีต)</span>' : '<span></span>'}
    <label class="sw"><input type="checkbox" role="switch" data-officer="${esc(key)}" ${on ? 'checked' : ''} ${key ? '' : 'disabled'} aria-label="${label} ปฏิบัติงานอยู่">
      <span class="sw-l">${on ? 'ปฏิบัติงาน' : 'ไม่ได้ปฏิบัติงาน'}</span></label>
    ${usedCell(e, use)}${delCell('Officer', i, label)}</div>`
}

function listCard(kind: ListKind, j: number) {
  const k = KIND[kind], rows = lists[kind], dup = dupes(kind), q = (search[kind] ?? '').trim()
  const use = new Map<string, number>()
  for (const r of S.items.record ?? []) if (r[k.field]) use.set(r[k.field], (use.get(r[k.field]) ?? 0) + 1)
  const hidden = new Set(S.lookups.filter((l) => l.kind === 'Officer' && l.hidden).map((l) => l.value))
  const shown = rows.map((e, i) => [e, i] as const).filter(([e]) => !q || e.name.includes(q) || e.from.includes(q))
  return `<section class="scard" id="set-${kind}" style="--j:${j}" aria-labelledby="h-${kind}">
    <div class="scard-h"><div><h2 id="h-${kind}">${k.title}<span class="cnt">${nf(rows.filter((e) => e.name.trim()).length)}</span></h2><p>${k.intro}</p></div>
      ${rows.length > 10 ? `<label class="search lsearch">${icon('search')}<input class="field" type="search" id="lq-${kind}" data-lq="${kind}" value="${esc(search[kind] ?? '')}" placeholder="ค้นหา${k.noun}" aria-label="ค้นหา${k.noun}"></label>` : ''}</div>
    <div class="lst" role="list">${shown.map(([e, i]) => (kind === 'Officer' ? officerRow(i, e, use, dup, hidden) : styleRow(kind, i, e, use, dup))).join('')
      || `<p class="l-empty">${q ? `ไม่พบ${k.noun}ที่ตรงกับ “${esc(q)}”` : `ยังไม่มี${k.noun} ซิงก์กับชีต หรือเพิ่มเองได้เลย`}</p>`}</div>
    <div class="lfoot"><button type="button" class="btn btn-s" data-act="listAdd" data-kind="${kind}">${icon('plus')}เพิ่ม${k.noun}</button>
      <p class="hint">เขียนลงคอลัมน์ ${kind} ในแท็บ “${esc(draft!.databaseTab)}” เมื่อกดบันทึก ทุกเครื่องจึงเห็นรายชื่อเดียวกัน · เปลี่ยนชื่อแล้ว เรื่องเดิมยังแสดงชื่อเก่า (ไม่แก้ย้อนหลัง)</p></div>
  </section>`
}

const field = (id: string, label: string, key: keyof Settings, hint = '', ph = '') => `<div><label class="label" for="${id}">${label}</label>
  <input class="field" id="${id}" data-set="${key}" value="${esc(draft![key])}" placeholder="${esc(ph)}" spellcheck="false" autocomplete="off">${hint ? `<div class="hint">${hint}</div>` : ''}</div>`

function connState() {
  const st = S.status
  if (!st?.configured) return '<span class="dot" style="background:var(--st-wait)"></span>ยังเชื่อมต่อไม่ได้'
  if (st.lastError) return '<span class="dot" style="background:var(--danger)"></span>ซิงก์ไม่สำเร็จ'
  if (st.pending) return `<span class="dot" style="background:var(--st-prog)"></span>รอส่งขึ้นชีต <span class="num">${nf(st.pending)}</span> รายการ`
  const last = [st.lastSync, st.lastPull].filter(Boolean).sort().pop()
  return `<span class="dot" style="background:var(--st-done)"></span>${last ? `ซิงก์ล่าสุด ${esc(fmtDateTime(last))}` : 'ยังไม่เคยซิงก์'}`
}

function connCard() {
  const d = draft!, script = d.connection === 'script', saved = S.status?.hasToken, email = S.clientEmail
  const opts = [['script', 'เว็บแอป Apps Script', 'ติดตั้งสคริปต์ในชีตครั้งเดียว ไม่ต้องใช้ Google Cloud'],
    ['service', 'บัญชีบริการ (service account)', 'ใช้ไฟล์กุญแจ .json จาก Google Cloud']]
  const t = testMsg
  return `<section class="scard" id="set-conn" style="--j:0" aria-labelledby="h-conn">
    <div class="scard-h"><div><h2 id="h-conn">Google Sheet</h2><p>ชีตเป็นทั้งที่ซิงก์และที่สำรองข้อมูล ทุกเครื่องที่ใช้ชีตเดียวกันจะเห็นข้อมูลชุดเดียวกัน ค่าการเชื่อมต่อบันทึกในเครื่องนี้เท่านั้น</p></div>
      <span class="conn-state" role="status">${connState()}</span></div>
    <fieldset class="set-fs"><legend class="label">วิธีเชื่อมต่อ</legend><div class="conn-opts">
      ${opts.map(([v, l, h]) => `<label class="conn-opt"><input type="radio" name="connection" value="${v}" data-set="connection" ${d.connection === v ? 'checked' : ''}><span><b>${l}</b><small>${h}</small></span></label>`).join('')}
    </div></fieldset>
    <div class="set-wide">${script ? `
      ${field('set-script', 'ที่อยู่เว็บแอป (Web app URL)', 'scriptUrl', 'ได้จาก Apps Script → Deploy → Web app ลงท้ายด้วย /exec', 'https://script.google.com/macros/s/…/exec')}
      <div><label class="label" for="set-token">รหัสเชื่อมต่อ (DRT_TOKEN)</label>
        <div class="tok"><input class="field" id="set-token" data-token value="${esc(token)}" spellcheck="false" autocomplete="off"
            placeholder="${saved ? 'บันทึกไว้แล้ว วางรหัสใหม่เพื่อเปลี่ยน' : 'วางรหัสจาก Script properties หรือกดสร้างรหัสใหม่'}">
          <button type="button" class="btn btn-s" data-act="genToken">สร้างรหัสใหม่</button>
          <button type="button" class="btn btn-s" data-act="copyToken" ${token ? '' : 'disabled'}>คัดลอก</button>
          <button type="button" class="btn btn-p" data-act="saveToken" ${token ? '' : 'disabled'}>บันทึกรหัส</button></div>
        <div class="hint">${saved ? 'บันทึกรหัสไว้แล้ว เข้ารหัสกับบัญชี Windows ของเครื่องนี้ · ' : ''}เครื่องแรก: สร้างรหัส แล้วใส่ใน Apps Script → Project Settings → Script properties ชื่อ <code>DRT_TOKEN</code> · เครื่องถัดไป: วางรหัสเดียวกัน · ขั้นตอนติดตั้งอยู่ใน <code>appscript/README.md</code></div></div>`
    : `
      ${field('set-sheet', 'ที่อยู่ชีต', 'sheetUrl', 'คัดลอกจากแถบที่อยู่ของ Google Sheets', 'https://docs.google.com/spreadsheets/d/…')}
      <div><span class="label">กุญแจบัญชีบริการ</span>
        ${email
          ? `<p class="key-mail">ใช้บัญชี <code>${esc(email)}</code></p><div class="hint" style="margin:0 0 8px">แชร์ชีตให้อีเมลนี้เป็น “ผู้แก้ไข” (Editor) กุญแจถูกเข้ารหัสไว้กับบัญชี Windows ของเครื่องนี้</div>`
          : '<div class="hint" style="margin:0 0 8px">ยังไม่ได้นำเข้า เลือกไฟล์ .json ของ service account จาก Google Cloud แล้วแชร์ชีตให้อีเมลของบัญชีนั้น</div>'}
        <label class="btn btn-s">${email ? 'เปลี่ยนไฟล์กุญแจ' : 'เลือกไฟล์กุญแจ (.json)'}<input type="file" accept=".json,application/json" class="sr-only" data-file="key"></label></div>`}
    </div>
    <div class="set-sub"><h3>แท็บในชีต</h3><div class="set-fields">
      ${field('tab-rec', 'ทะเบียนเรื่องร้องเรียน', 'recordTab')}
      ${field('tab-report', 'หนังสือรายงานผล', 'reportTab', 'เว้นว่างถ้าไม่ซิงก์')}
      ${field('tab-extra', 'หนังสือเข้าอื่น', 'extraDocTab', 'เว้นว่างถ้าไม่ซิงก์')}
      ${field('tab-db', 'รายการตัวเลือก', 'databaseTab')}
      ${field('tab-log', 'ประวัติการลบ', 'logTab', 'สร้างให้อัตโนมัติถ้ายังไม่มี')}
      <div><label class="label" for="pull-every">รับข้อมูลใหม่จากชีต</label>
        <select class="field" id="pull-every" data-set="pullMinutes">${([[1, 'ทุก 1 นาที (แนะนำ)'], [5, 'ทุก 5 นาที'], [15, 'ทุก 15 นาที'], [60, 'ทุกชั่วโมง'], [0, 'เฉพาะเมื่อกดซิงก์']] as const)
          .map(([v, l]) => `<option value="${v}" ${d.pullMinutes === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    </div></div>
    <label class="sw"><input type="checkbox" role="switch" data-set="pullOnStart" ${d.pullOnStart ? 'checked' : ''}>ซิงก์กับชีตเมื่อเปิดโปรแกรม</label>
    <div class="test-line"><button type="button" class="btn btn-s" data-act="testSheet" ${t?.busy ? 'disabled' : ''}>${icon('sync')}${t?.busy ? 'กำลังทดสอบ…' : 'ทดสอบการเชื่อมต่อ'}</button>
      <span class="test-msg" role="status">${t && !t.busy ? `<span class="dot" style="background:var(${t.ok ? '--st-done' : '--danger'})"></span>${esc(t.text)}` : ''}</span></div>
    ${copyBlock()}
    <div class="note">
      <p><b>ซิงก์อัตโนมัติ</b> ทุกครั้งที่เพิ่ม แก้ไข หรือลบ โปรแกรมจะส่งขึ้นชีตทันที และรับข้อมูลของเครื่องอื่นตามรอบที่ตั้งไว้ ถ้าออฟไลน์จะลองส่งใหม่ทุก 30 วินาที ปุ่ม “ซิงก์” ที่เมนูด้านซ้ายทำทั้งส่งและรับในครั้งเดียว</p>
      <p><b>เขียนได้ทีละเครื่อง</b> ตอนส่งข้อมูล โปรแกรมจะล็อกชีตสั้น ๆ เขียน แล้วปลดล็อก ถ้ามีคนแก้เรื่องเดียวกันไปก่อน การแก้ไขของเครื่องนี้จะไม่เขียนทับ แต่จะขึ้นให้เลือกว่าจะใช้ฉบับไหน</p>
    </div>
  </section>`
}

const copyOK = () => copy.limit === '' || /^[1-9]\d*$/.test(copy.limit)

function copyBlock() {
  const c = copy
  return `<div class="set-sub" id="set-copy"><h3>ย้ายข้อมูลไปชีตใหม่</h3>
    <p class="hint" style="margin:0 0 8px">ใช้ครั้งเดียวเมื่อเปลี่ยนไปใช้ชีตใหม่ที่ยังว่าง โปรแกรมจะเขียนรายการล่าสุดของแต่ละทะเบียนจากเครื่องนี้ลงแท็บที่ยังไม่มีข้อมูล โดยคงเลขที่เดิมไว้ แท็บที่มีข้อมูลแล้วจะข้ามไป</p>
    <div class="test-line"><label class="label" for="copy-limit" style="margin:0">จำนวนต่อทะเบียน</label>
      <input class="field" id="copy-limit" data-copy-limit inputmode="numeric" style="width:96px" value="${esc(c.limit)}" placeholder="ทั้งหมด">
      <button type="button" class="btn ${c.armed ? 'btn-p' : 'btn-s'}" data-act="copySheet" ${c.busy || !copyOK() ? 'disabled' : ''}>${icon('sync')}${c.busy ? 'กำลังย้าย…' : c.armed ? 'ยืนยัน ย้ายข้อมูล' : 'ย้ายข้อมูลไปชีตนี้'}</button>
      <span class="test-msg" role="status">${c.msg ? `<span class="dot" style="background:var(${c.msg.ok ? '--st-done' : '--danger'})"></span>${esc(c.msg.text)}` : ''}</span></div>
    ${c.armed ? `<div class="hint" style="color:var(--danger)">รายการที่ไม่ได้ย้าย${c.limit ? ` (เก่ากว่า ${nf(Number(c.limit))} รายการล่าสุดของแต่ละทะเบียน)` : ''} จะหายจากเครื่องนี้หลังซิงก์ แต่ยังอยู่ในชีตเดิม · สำรองไฟล์ drt.db ไว้ก่อนถ้าไม่แน่ใจ · กดปุ่มอีกครั้งเพื่อยืนยัน</div>` : ''}
  </div>`
}

/** The limit typed: re-arm and enable the button without redrawing (keeps focus). */
export function onCopyLimit(v: string) {
  copy.limit = v.trim()
  copy.armed = false
  const b = document.querySelector<HTMLButtonElement>('[data-act="copySheet"]')
  if (b) b.disabled = copy.busy || !copyOK()
}

const saveBar = (n: number) => `<div class="savebar ${n ? 'dirty' : ''}" id="savebar">
  <span class="msg" role="status">${n ? `<span class="dot" style="background:var(--st-prog)"></span>แก้ไขแล้ว <b class="num">${nf(n)}</b> รายการ ยังไม่ได้บันทึก` : 'ค่าการเชื่อมต่อและรายชื่อจะบันทึกเมื่อกดปุ่มนี้'}</span>
  <span class="acts"><button type="button" class="btn btn-g" data-act="discardSettings" ${n ? '' : 'disabled'}>ยกเลิกการแก้ไข</button>
    <button type="button" class="btn btn-p" data-act="saveSettings" ${n ? '' : 'disabled'}>บันทึกการตั้งค่า</button></span></div>`

/** Redraws only the save bar (keeps the cursor in the field being typed in). */
export function refreshBar() {
  const b = document.getElementById('savebar')
  if (b) b.outerHTML = saveBar(changes())
}

/** A list name typed: mark duplicates and the old name without redrawing the page. */
export function onListInput(el: HTMLInputElement) {
  const kind = el.dataset.list as ListKind, i = Number(el.dataset.i)
  const e = lists[kind][i]
  e.name = el.value
  const name = e.name.trim()
  const row = el.closest('.lrow')!
  ;(row.querySelector('.was') as HTMLElement).hidden = !(e.from && e.from !== name)
  if (kind === 'Officer') document.getElementById(`ini-${i}`)!.textContent = initial(name)
  const dup = dupes(kind)
  for (const inp of document.querySelectorAll<HTMLInputElement>(`[data-list="${kind}"]`)) {
    const bad = !!inp.value.trim() && dup.has(inp.value.trim())
    inp.classList.toggle('invalid', bad)
    ;(inp.parentElement!.querySelector('.dupmsg') as HTMLElement).hidden = !bad
  }
  refreshBar()
}

// the cards rise in when the page opens, not on every redraw
let entering = false
export function enterSettings() {
  entering = true
  setTimeout(() => {
    entering = false
    document.getElementById('settings')?.classList.remove('enter')
  }, 900)
}

export function renderSettings() {
  const a = document.activeElement as HTMLInputElement | null
  const view = document.getElementById('view')!
  const focus = a && view.contains(a) && a.id ? { id: a.id, s: a.selectionStart, e: a.selectionEnd } : null
  const toc: [string, string, string][] = [['set-conn', 'Google Sheet', ''], ...KINDS.map((k): [string, string, string] => [`set-${k}`, KIND[k].title, nf(lists[k].filter((e) => e.name.trim()).length)])]
  view.innerHTML = `<div id="settings" class="settings ${entering ? 'enter' : ''}" style="display:contents">
    <header class="page-head"><div><h1>ตั้งค่า</h1>
      <p class="sub">การเชื่อมต่อ สี และไอคอนบันทึกในเครื่องนี้ รายชื่อประเภทและเจ้าหน้าที่เขียนลงชีต ทุกเครื่องจึงเห็นรายชื่อเดียวกัน</p></div></header>
    <div class="set-grid">
      <nav class="set-toc" aria-label="หัวข้อการตั้งค่า">${toc.map(([id, l, n]) => `<a href="#${id}" data-toc>${l}<span class="n">${n}</span></a>`).join('')}</nav>
      <div class="set-body">${connCard()}${listCard('Type', 1)}${listCard('SubType', 2)}${listCard('Officer', 3)}${saveBar(changes())}</div>
    </div></div>`
  if (focus) {
    const el = document.getElementById(focus.id) as HTMLInputElement | null
    if (el) {
      el.focus({ preventScroll: true })
      try { if (focus.s != null) el.setSelectionRange(focus.s, focus.e) } catch { /* not a text field */ }
    }
  }
}
