// The ledger screen of each register: bento overview, toolbar, and the sortable table.
import { S, lookup, regInfo, states, typeStyles } from './state'
import type { Doc, Item, Rec } from './types'
import {
  addDays, be, daysSince, esc, fmtDate, glyph, icon, iso, isISO, nf, shortName, stampNo, stateColor, stateTag, styleFor,
} from './ui'

const $ = (id: string) => document.getElementById(id)

/** Days after which an open complaint reads as overdue. */
export const LATE = 30
const isRec = () => S.reg === 'record'
export const yearOf = (r: Item) => (/^\d{4}-/.test(r.acceptDate) ? r.acceptDate.slice(0, 4) : '')

/** A complaint's type icon in its configured colour. */
export const typeIcon = (type: string, size = 16) => {
  const st = styleFor(type, typeStyles())
  return glyph(st.icon, st.color, size)
}

// [key, header, class, width]; col-district/col-type/col-officer step aside when the panel opens.
type Col = [string, string, string, number]
const COLS: Record<string, Col[]> = {
  record: [
    ['id', 'เลขที่', '', 112], ['acceptDate', 'วันที่รับ', 'col-date', 112], ['topic', 'หัวข้อ · ผู้ร้อง', '', 0],
    ['district', 'อำเภอ', 'col-district', 128], ['type', 'ประเภท', 'col-type', 176], ['officer', 'เจ้าหน้าที่', 'col-officer', 148],
    ['age', 'อายุเรื่อง', 'r', 88], ['state', 'สถานะ', '', 168],
  ],
  report: [
    ['id', 'เลขที่', '', 112], ['acceptDate', 'วันที่รับ', 'col-date', 112], ['topic', 'หัวข้อ · ผู้ส่ง', '', 0],
    ['bookNumber', 'หนังสือที่ · ลงวันที่', 'col-district', 176], ['ref', 'เรื่องเลขที่', '', 120], ['officer', 'เจ้าหน้าที่', 'col-officer', 148],
  ],
  'extra-doc': [
    ['id', 'เลขที่', '', 112], ['acceptDate', 'วันที่รับ', 'col-date', 112], ['topic', 'หัวข้อ · ผู้ส่ง', '', 0],
    ['bookNumber', 'หนังสือที่ · ลงวันที่', 'col-district', 196], ['ref', 'สิ่งที่ส่งมาด้วย', 'col-type', 200], ['officer', 'เจ้าหน้าที่', 'col-officer', 148],
  ],
}
export const sortKeys = () => COLS[S.reg].map(([k]) => k)

// ---- filtering and sorting (client side: every live item of the register is loaded) --------

/** "0012/2569" → "25690012" so IDs sort by year, then number; items waiting for an ID count as newest. */
const idKey = (id: string) => (/^\d+\/\d{4}$/.test(id) ? id.split('/').reverse().map((p, i) => (i ? p.padStart(6, '0') : p)).join('') : 'z') // no ID yet = newest (a letter sorts after digits in any collation)

export function visible(): Item[] {
  const f = S.f
  const q = f.q.trim().toLowerCase()
  const hay = (r: Item) => isRec()
    ? (({ id, topic, reporter, district, subDistrict, officer, description, channel, type, subType }) => [id, topic, reporter, district, subDistrict, officer, description, channel, type, subType])(r as Rec)
    : (({ id, topic, sender, bookNumber, ref, officer, description }) => [id, topic, sender, bookNumber, ref, officer, description])(r as Doc)
  const list = (S.items[S.reg] ?? []).filter((r: Item) =>
    (!f.year || yearOf(r) === f.year) &&
    (!isRec() || !f.st || (r as Rec).state === f.st) &&
    (!f.type || (isRec() ? (r as Rec).type : (r as Doc).sender) === f.type) &&
    (!f.from || r.acceptDate >= f.from) &&
    (!f.to || r.acceptDate <= f.to) &&
    (!q || hay(r).join(' ').toLowerCase().includes(q)))
  const key = (r: Item): string | number =>
    f.sort === 'age' ? ((r as Rec).state === 'ยุติ' ? -1 : daysSince(r.acceptDate))
      : f.sort === 'id' ? idKey(r.id)
      : f.sort === 'ref' && S.reg === 'report' ? idKey((r as Doc).ref)
      : String((r as Record<string, unknown>)[f.sort] ?? '')
  list.sort((a, b) => {
    const A = key(a), B = key(b)
    let c = typeof A === 'number' ? A - (B as number) : String(A).localeCompare(String(B), 'th')
    if (!c) c = idKey(a.id).localeCompare(idKey(b.id))
    return f.desc ? -c : c
  })
  return list
}

// ---- page skeleton (once per visit, so typing in search keeps focus) -----------------------

export function renderLedger() {
  const info = regInfo(S.reg)
  const f = S.f
  $('view')!.innerHTML = `
    <div id="conflicts"></div>
    <header class="page-head">
      <div class="title-row"><h1 id="page-title">${esc(info.label)} <span class="yr num" id="title-year"></span></h1></div>
      <div class="actions">
        <button type="button" class="btn btn-s" data-act="exportCsv" title="บันทึกรายการที่แสดงตามตัวกรองตอนนี้เป็นไฟล์ CSV ในโฟลเดอร์ Downloads">${icon('download')}ส่งออก CSV</button>
        <button type="button" class="btn btn-p" data-act="newItem">${icon('plus')}${info.add}</button>
      </div>
    </header>
    <div class="bento" id="figs" aria-label="ภาพรวม"></div>
    <div class="toolbar" role="search">
      <label class="search">${icon('search')}
        <input class="field" id="q" type="search" data-on="q" value="${esc(f.q)}" placeholder="${esc(info.ph)}" aria-label="ค้นหา">
        <span class="kbd" aria-hidden="true">/</span></label>
      <div class="seg" role="group" aria-label="ปี" id="years"></div>
      <div class="seg" role="group" aria-label="สถานะ" id="states" ${isRec() ? '' : 'hidden'}></div>
      <span class="spacer"></span>
      <select class="field" id="type" data-on="type" aria-label="${isRec() ? 'ประเภท' : 'ผู้ส่ง'}"></select>
      <div class="range">
        <input class="field" type="date" data-on="from" value="${esc(f.from)}" aria-label="รับตั้งแต่">
        <span>ถึง</span>
        <input class="field" type="date" data-on="to" value="${esc(f.to)}" aria-label="ถึงวันที่">
      </div>
      <button type="button" class="btn btn-s btn-icon" id="clear-sort" data-act="clearSort" aria-label="ล้างการเรียงและตัวกรอง"
        title="ล้างการเรียงและตัวกรอง (กลับไปเรียงตามวันที่รับ ล่าสุดก่อน)">${icon('broom')}</button>
    </div>
    <div class="ledger">
      <table aria-label="ทะเบียน${esc(info.label)}">
        <colgroup id="cols"></colgroup>
        <thead><tr id="thead"></tr></thead>
        <tbody id="rows"></tbody>
      </table>
      <div id="more"></div>
      <div class="table-foot"><span id="foot-l"></span>
        <span>เลือกแถวแล้วกด <span class="kbd">Enter</span> เพื่อเปิด · <span class="kbd">N</span> ${info.add}</span></div>
    </div>`
  renderConflicts()
  renderResults()
  replayFigs()
}

/** Everything that follows the data and the filters. */
export function renderResults() {
  if (S.view !== 'ledger' || !$('figs')) return
  renderHead()
  renderTable()
}

// play the tiles' cascade once when a ledger opens; filter changes redraw without it
let figsTimer: number | undefined
export function replayFigs() {
  const el = $('figs')
  if (!el) return
  el.classList.remove('ready')
  void el.offsetWidth
  clearTimeout(figsTimer)
  figsTimer = window.setTimeout(() => el.classList.add('ready'), 1400)
}

// ---- overview tiles --------------------------------------------------------------------------

function weekly(items: Item[]) {
  const now = new Date()
  return Array.from({ length: 12 }, (_, i) => {
    const end = iso(addDays(now, -7 * (11 - i))), start = iso(addDays(now, -7 * (11 - i) - 6))
    return items.filter((r) => r.acceptDate >= start && r.acceptDate <= end).length
  })
}

function weeksHTML(weeks: number[], title: string) {
  const max = Math.max(1, ...weeks)
  return `<div class="weeks" aria-label="${title} 12 สัปดาห์ล่าสุด">
    <span class="l" style="margin-bottom:8px">${title}</span>
    <div class="bars">${weeks.map((n, i) => `<span class="${i === 11 ? 'now' : ''}" style="--j:${i};height:${(n / max) * 100}%" title="${nf(n)} รายการ"></span>`).join('')}</div>
    <div class="ax"><span>12 สัปดาห์ก่อน</span><span>สัปดาห์นี้</span></div>
  </div>`
}

const vsText = (now: number, before: number, unit: string, unitBefore: string) => {
  const diff = now - before
  return `${unit} <b>${nf(now)}</b> · ${diff === 0 ? 'เท่ากับ' : diff > 0 ? `มากกว่า ${nf(diff)} จาก` : `น้อยกว่า ${nf(-diff)} จาก`}${unitBefore}`
}

/** Pinned items of the shown year, newest first; each opens its detail. */
function pinBox(items: Item[]) {
  const pinned = items.filter((r) => r.pin).sort((a, b) => b.acceptDate.localeCompare(a.acceptDate))
  return `<div class="pins">
    <div class="pins-h"><span class="l">${icon('pin')}ปักหมุดติดตาม</span><b>${nf(pinned.length)}</b></div>
    ${pinned.length ? `<ol tabindex="0" aria-label="รายการที่ปักหมุด ${nf(pinned.length)} รายการ">${pinned.map((r) => `
      <li><button type="button" data-act="open" data-v="${esc(r.keyId)}" title="${esc(r.pin)}">${stampNo(r.id)}<span class="tp">${esc(r.topic || r.description)}</span></button></li>`).join('')}</ol>`
      : '<p class="pins more" style="margin:0">ยังไม่มีรายการที่ปักหมุด</p>'}
  </div>`
}

function shareTile(label: string, n: number, total: number, color: string, i: number) {
  const p = total ? Math.round((n / total) * 100) : 0
  return `<div class="tile share" style="--i:${i}">
      <div class="head"><span class="l"><span class="dot" style="background:${color}"></span>${label}</span><span class="pct" style="color:${color}">${p}%</span></div>
      <span class="v">${nf(n)}<small>จาก ${nf(total)} เรื่อง</small></span>
      <div class="pbar" role="img" aria-label="${p}% ของเรื่องทั้งหมด"><i style="width:${p}%;background:${color}"></i></div>
    </div>`
}

const rankList = (rows: [string, number][], empty: string) => {
  const max = Math.max(1, ...rows.map(([, c]) => c))
  return `<ol>${rows.map(([n, c], j) => `<li style="--j:${j}"><span class="nm" title="${esc(n)}">${esc(n || 'ไม่ระบุ')}</span><span class="bar"><i style="width:${(c / max) * 100}%"></i></span><b>${nf(c)}</b></li>`).join('') || `<li class="muted">${empty}</li>`}</ol>`
}

const yearWord = () => (S.f.year ? ` ปี ${be(S.f.year)}` : 'ทั้งหมด')

function recordBento(inYear: Rec[], weeks: number[]) {
  const closed = inYear.filter((r) => r.state === 'ยุติ').length
  const open = inYear.length - closed
  const byState = states().filter((s) => s !== 'ยุติ').map((s) => [s, inYear.filter((r) => r.state === s).length] as const)
  const other = open - byState.reduce((a, [, n]) => a + n, 0)
  const segs: [string, number, string][] = [...byState.map(([s, n]): [string, number, string] => [s, n, stateColor(s)]),
    ...(other ? [['อื่น ๆ', other, 'var(--t3)'] as [string, number, string]] : []), ['ยุติ', closed, stateColor('ยุติ')]]
  const counts = new Map<string, number>()
  for (const r of inYear) counts.set(r.district, (counts.get(r.district) ?? 0) + 1)
  const order = lookup('District')
  const dist = [...counts].sort((a, b) => b[1] - a[1] || (order.indexOf(a[0]) >>> 0) - (order.indexOf(b[0]) >>> 0))
  return `
    <div class="tile lead" style="--i:0">
      <span class="l">เรื่องที่รับ${yearWord()}</span>
      <span class="v">${nf(inYear.length)}</span>
      <span class="d">${vsText(weeks[11], weeks[10], 'สัปดาห์นี้', 'สัปดาห์ก่อน')}</span>
      <div class="lead-weeks">${weeksHTML(weeks, 'รับเรื่องรายสัปดาห์')}</div>
      <div class="lead-bar" aria-hidden="true">${segs.map(([, n, c]) => (n ? `<span style="flex:${n};background:${c}"></span>` : '')).join('')}</div>
      <div class="lead-legend">${segs.map(([s, n, c]) => `<span><i style="background:${c}"></i>${esc(s)} <b>${nf(n)}</b></span>`).join('')}</div>
    </div>
    ${shareTile('ยังไม่ยุติ', open, inYear.length, 'var(--st-prog)', 1)}
    ${shareTile('ยุติแล้ว', closed, inYear.length, 'var(--st-done)', 2)}
    <div class="tile wide" style="--i:3">
      <div class="rank"><span class="l">เรื่องตามอำเภอ</span>${rankList(dist, 'ยังไม่มีเรื่อง')}</div>
      ${pinBox(inYear)}
    </div>`
}

function docBento(inYear: Doc[], weeks: number[]) {
  const all = S.items[S.reg] ?? []
  const now = new Date()
  const ym = iso(now).slice(0, 7), lm = iso(new Date(now.getFullYear(), now.getMonth() - 1, 1)).slice(0, 7)
  const thisMonth = all.filter((r) => r.acceptDate.startsWith(ym)).length
  const lastMonth = all.filter((r) => r.acceptDate.startsWith(lm)).length
  const counts = new Map<string, number>()
  for (const r of inYear) counts.set(r.sender, (counts.get(r.sender) ?? 0) + 1)
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 4)
  let second: string
  if (S.reg === 'report') {
    // complaints of the year that already have a result letter
    const answered = new Set((S.items.report ?? []).map((d) => d.ref).filter(Boolean))
    const recs = (S.items.record ?? []).filter((r) => r.id && (!S.f.year || yearOf(r) === S.f.year))
    const got = recs.filter((r) => answered.has(r.id)).length
    const closedNo = recs.filter((r) => r.state === 'ยุติ' && !answered.has(r.id)).length
    second = !S.items.record ? '<span class="l">เรื่องร้องเรียนที่ได้รับรายงานผล</span><span class="v">—</span>' : `
      <span class="l">เรื่องร้องเรียนที่ได้รับรายงานผล</span>
      <span class="v">${nf(got)}<small>จาก ${nf(recs.length)} เรื่อง</small></span>
      <span class="d">ยุติแล้วแต่ยังไม่มีหนังสือ <b>${nf(closedNo)}</b> เรื่อง</span>`
  } else {
    const withAttach = inYear.filter((r) => r.ref).length
    second = `<span class="l">มีสิ่งที่ส่งมาด้วย</span>
      <span class="v">${nf(withAttach)}<small>จาก ${nf(inYear.length)} ฉบับ</small></span>
      <span class="d">ไม่มีสิ่งที่ส่งมาด้วย <b>${nf(inYear.length - withAttach)}</b> ฉบับ</span>`
  }
  const pending = S.status?.pending ?? 0
  const noId = all.filter((r) => !r.id).length
  return `
    <div class="tile lead" style="--i:0">
      <span class="l">${esc(regInfo(S.reg).label)}ที่รับ${yearWord()}</span>
      <span class="v">${nf(inYear.length)}<small>ฉบับ</small></span>
      <span class="d" style="margin-top:8px">${vsText(thisMonth, lastMonth, 'เดือนนี้', 'เดือนก่อน')}</span>
      <div class="lead-weeks">${weeksHTML(weeks, 'รับหนังสือรายสัปดาห์')}</div>
    </div>
    <div class="tile" style="--i:1">${second}</div>
    <div class="tile" style="--i:2">
      <span class="l">รอส่งขึ้นชีต</span>
      <span class="v">${nf(pending)}<small>รายการ</small></span>
      <span class="d">${noId ? `ยังไม่มีเลขที่ <b>${nf(noId)}</b> ฉบับ` : pending ? 'ทุกทะเบียนรวมกัน' : 'ส่งขึ้นชีตครบแล้ว'}</span>
    </div>
    <div class="tile wide" style="--i:3">
      <div class="rank"><span class="l">ผู้ส่งบ่อยที่สุด</span>${rankList(top, 'ยังไม่มีหนังสือ')}</div>
      ${pinBox(inYear)}
    </div>`
}

function renderHead() {
  const all = S.items[S.reg]
  const f = S.f
  $('title-year')!.textContent = f.year ? be(f.year) : 'ทุกปี'
  const inYear = (all ?? []).filter((r: Item) => !f.year || yearOf(r) === f.year)
  const weeks = weekly(all ?? [])
  $('figs')!.innerHTML = !all ? '' : isRec() ? recordBento(inYear as Rec[], weeks) : docBento(inYear as Doc[], weeks)
  renderYears(all ?? [])
  if (isRec()) {
    $('states')!.innerHTML = [['', 'ทั้งหมด', inYear.length] as const, ...states().map((s) => [s, s, (inYear as Rec[]).filter((r) => r.state === s).length] as const)]
      .map(([v, l, n]) => `<button type="button" aria-pressed="${f.st === v}" data-act="pickState" data-v="${esc(v)}">${v ? `<span class="dot" style="background:${stateColor(v)}"></span>` : ''}${esc(l)}<span class="n">${nf(n)}</span></button>`).join('')
  }
  const opts = isRec()
    ? [...new Set([...lookup('Type'), ...(all as Rec[] ?? []).map((r) => r.type).filter(Boolean)])]
    : [...new Set((all as Doc[] ?? []).map((d) => d.sender).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th'))
  if (f.type && !opts.includes(f.type)) opts.unshift(f.type)
  $('type')!.innerHTML = `<option value="">${isRec() ? 'ทุกประเภท' : 'ทุกผู้ส่ง'}</option>` +
    opts.map((o) => `<option ${o === f.type ? 'selected' : ''}>${esc(o)}</option>`).join('')
}

/** Year switch: all years, or one year picked from a list (remembered while "all years" is on). */
function renderYears(all: Item[]) {
  const el = $('years')!
  const on = !!S.f.year
  if (document.activeElement?.id === 'year-pick') { // keep an open list open
    el.querySelector('.yr-pick')!.classList.toggle('on', on)
    el.querySelector('button')!.setAttribute('aria-pressed', String(!on))
    return
  }
  const years = [...new Set([String(new Date().getFullYear()), S.f.pickYear, ...all.map(yearOf).filter(Boolean)])].sort().reverse()
  el.innerHTML = `<button type="button" aria-pressed="${!on}" data-act="allYears">ทุกปี</button>
    <span class="yr-pick ${on ? 'on' : ''}"><select id="year-pick" data-on="year" aria-label="ปีที่แสดง" title="เลือกปี">${years.map((y) => `<option value="${y}" ${y === S.f.pickYear ? 'selected' : ''}>ปี ${be(y)}</option>`).join('')}</select>
      ${icon('down')}</span>`
}

// ---- table -------------------------------------------------------------------------------

export function renderTable() {
  const cols = COLS[S.reg]
  const f = S.f
  $('cols')!.innerHTML = cols.map(([, , cls, w]) => `<col class="${cls === 'r' ? '' : cls}" ${w ? `style="width:${w}px"` : ''}>`).join('')
  $('thead')!.innerHTML = cols.map(([k, l, cls]) => {
    const on = f.sort === k
    return `<th class="${cls}" ${on ? `aria-sort="${f.desc ? 'descending' : 'ascending'}"` : ''}>
      <button type="button" data-act="sortBy" data-v="${k}">${l}${on ? icon(f.desc ? 'down' : 'up', 'arr') : ''}</button></th>`
  }).join('')
  const noun = regInfo(S.reg).noun
  const dirty = f.sort !== 'acceptDate' || !f.desc || !!(f.q || f.st || f.type || f.from || f.to)
  ;($('clear-sort') as HTMLButtonElement).disabled = !dirty
  if (!S.items[S.reg]) {
    $('rows')!.innerHTML = `<tr><td colspan="${cols.length}" style="height:auto"><div class="empty-state">กำลังโหลด…</div></td></tr>`
    $('foot-l')!.textContent = ''
    $('more')!.innerHTML = ''
    return
  }
  const list = visible()
  if (!list.length) {
    const fresh = !S.status?.lastPull && !S.items[S.reg]!.length
    $('rows')!.innerHTML = `<tr><td colspan="${cols.length}" style="height:auto;white-space:normal"><div class="empty-state">
      ${fresh
        ? `<h3>ยังไม่มีข้อมูลในเครื่องนี้</h3><p style="margin:0 0 16px">ตั้งค่า Google Sheet ในหน้า “ตั้งค่า” แล้วกด “ซิงก์” หรือเริ่มบันทึก${noun}ใหม่ได้เลย</p>
           <button type="button" class="btn btn-s" data-act="view" data-v="settings">ไปที่ตั้งค่า</button>`
        : `<h3>ไม่พบ${noun}ที่ตรงกับตัวกรอง</h3><p style="margin:0 0 16px">ลองล้างคำค้นหา ขยายช่วงวันที่ หรือเลือกปีอื่น</p>
           <button type="button" class="btn btn-s" data-act="clearFilters">ล้างตัวกรอง</button>`}</div></td></tr>`
  } else {
    $('rows')!.innerHTML = list.slice(0, S.limit).map((r) => (isRec() ? recordRow(r as Rec) : docRow(r as Doc))).join('')
  }
  $('more')!.innerHTML = list.length > S.limit
    ? `<div class="show-more"><button type="button" class="btn btn-s" data-act="more">แสดงเพิ่ม (อีก ${nf(list.length - S.limit)} ${noun})</button></div>` : ''
  $('foot-l')!.innerHTML = `<span class="num">${nf(list.length)}</span> ${noun}${list.length > S.limit ? ` · แสดง ${nf(S.limit)} แรก` : ''}`
}

const pinMark = (r: Item) => (r.pin ? `<span title="ปักหมุด: ${esc(r.pin)}">${icon('pin', 'pin-mark')}</span>` : '')
const rowOpen = (r: Item) => `<tr tabindex="0" data-key="${esc(r.keyId)}" aria-selected="${S.sel === r.keyId}">`
const dateCell = (d: string) => `<td class="col-date num">${esc(isISO(d) ? fmtDate(d) : d)}</td>`

function recordRow(r: Rec) {
  const open = r.state !== 'ยุติ'
  const age = daysSince(r.acceptDate)
  return `${rowOpen(r)}
    <td>${stampNo(r.id)}</td>
    ${dateCell(r.acceptDate)}
    <td><div class="cell-2"><span class="topic">${pinMark(r)}${esc(r.topic || r.description)}</span><span class="sub">${esc([r.reporter, r.channel].filter(Boolean).join(' · '))}</span></div></td>
    <td class="col-district">${r.district ? `<div class="cell-2"><span>${esc(r.district)}</span><span class="sub">${r.subDistrict ? `ต.${esc(r.subDistrict)}` : ''}</span></div>` : '<span class="muted">—</span>'}</td>
    <td class="col-type"><div class="type-cell">${r.type ? typeIcon(r.type, 18) : ''}<div class="cell-2"><span>${esc(r.type || 'ไม่ระบุ')}</span><span class="sub">${esc(r.subType)}</span></div></div></td>
    <td class="col-officer">${esc(shortName(r.officer))}</td>
    <td class="r">${open && isISO(r.acceptDate) ? `<span class="age ${age > LATE ? 'late' : ''}">${nf(age)} วัน</span>` : '<span class="muted">—</span>'}</td>
    <td>${stateTag(r.state)}</td>
  </tr>`
}

function docRow(d: Doc) {
  let ref: string
  if (S.reg === 'report') {
    const src = d.ref ? S.items.record?.find((r) => r.id === d.ref) : undefined
    ref = d.ref ? `<button type="button" class="ref-link" data-act="gotoRef" data-v="${esc(d.ref)}" title="${src ? esc(src.topic || src.description) : 'ไม่พบเรื่องนี้ในเครื่อง'}"><span class="stamp-no">${esc(d.ref)}</span></button>` : '<span class="muted">—</span>'
  } else ref = d.ref ? esc(d.ref) : '<span class="muted">—</span>'
  return `${rowOpen(d)}
    <td>${stampNo(d.id)}</td>
    ${dateCell(d.acceptDate)}
    <td><div class="cell-2"><span class="topic">${pinMark(d)}${esc(d.topic || d.description)}</span><span class="sub">${esc(d.sender)}</span></div></td>
    <td class="col-district"><div class="cell-2"><span class="mono" style="font-size:13px">${esc(d.bookNumber)}</span><span class="sub">${esc(fmtDate(d.bookDate))}</span></div></td>
    <td class="${S.reg === 'extra-doc' ? 'col-type' : ''}">${ref}</td>
    <td class="col-officer">${esc(shortName(d.officer))}</td>
  </tr>`
}

/** Marks the open row without redrawing the table. */
export function markSelected() {
  for (const tr of document.querySelectorAll<HTMLElement>('#rows tr[data-key]'))
    tr.setAttribute('aria-selected', String(tr.dataset.key === S.sel))
}

// ---- conflicts banner ----------------------------------------------------------------------

export function renderConflicts() {
  const el = $('conflicts')
  if (!el) return
  const cs = S.status?.conflicts ?? []
  el.innerHTML = cs.length ? `
    <div role="alert" class="conflicts">
      <h2>มี ${nf(cs.length)} รายการที่ส่งขึ้นชีตไม่ได้ เพราะมีคนแก้ไขพร้อมกัน</h2>
      <p>เลือกว่าจะใช้ข้อมูลในชีต (ทิ้งการแก้ไขของเครื่องนี้) หรือใช้ของเครื่องนี้เขียนทับชีต</p>
      <ul>${cs.map((c) => `
        <li><button type="button" class="linkbtn" data-act="open" data-reg="${c.register}" data-v="${esc(c.keyId)}">${esc(regInfo(c.register).label)} ${esc(c.record.id || '(ใหม่)')} · ${esc(c.record.topic || c.record.description)}</button>
          <span class="what">${esc(c.error)}</span>
          <button type="button" class="btn btn-s" data-act="resolve" data-v="${c.outboxId}" data-keep="sheet">ใช้ข้อมูลในชีต</button>
          <button type="button" class="btn btn-s" data-act="resolve" data-v="${c.outboxId}" data-keep="mine">ใช้ของเครื่องนี้</button></li>`).join('')}</ul>
    </div>` : ''
}
