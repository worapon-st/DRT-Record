// Statistics screen: complaint-register figures from the local copy (GET /stats), and the PDF report.
import { api } from './api'
import { S, lookup, typeStyles } from './state'
import type { Count, Stats } from './types'
import { typeIcon } from './ledger'
import { MON, be, esc, fmtDate, icon, nf, stateColor, styleFor } from './ui'
import { GEO, GEO_SHAPES, type GeoCell, geoBox, geoCells } from './geo'

const pctOf = (p: number, w: number) => (w ? `${Math.round((p / w) * 100)}%` : '—')
const named = (v: string) => v || 'ไม่ระบุ'
const isRanged = (s: Stats) => !!(s.from || s.to)
// Heatmap steps toward the ink accent: the busiest cells read as the darkest ink.
const RAMP = ['#f3f5f8', '#e1e8f0', '#c3d0de', '#8fa5be', '#56739a', '#2b4a6f']

/** "ปี 2569", or the date range when one is set (it replaces the year). */
export const period = (s: Stats) =>
  !isRanged(s) ? `ปี ${be(s.year)}` : `ช่วง ${s.from ? fmtDate(s.from) : 'เริ่มต้น'} – ${s.to ? fmtDate(s.to) : 'ล่าสุด'}`

/** The month to mark, and the last month with data: months after today in the current year stay empty. */
const thisMonthIdx = (s: Stats) => (!isRanged(s) && Number(s.year) === new Date().getFullYear() ? new Date().getMonth() : -1)
const lastMonthIdx = (s: Stats) => (!isRanged(s) && Number(s.year) === new Date().getFullYear() ? new Date().getMonth() : 11)

/** The screen's figures and the year before (only for a whole year); `only` narrows both (`only.<field>` params). */
async function fetchStats(only: [string, string][] = []): Promise<[Stats, Stats | null]> {
  const { year, district, from, to } = S.st
  const q = (y: string) => {
    const p = new URLSearchParams({ year: y, district })
    if (from) p.set('from', from)
    if (to) p.set('to', to)
    for (const [k, v] of only) p.append(`only.${k}`, v)
    return `/stats?${p}`
  }
  const [cur, prev] = await Promise.all([
    api<Stats>(q(year)),
    from || to ? Promise.resolve(null) : api<Stats>(q(String(Number(year) - 1))),
  ])
  return [cur, prev?.total ? prev : null]
}

export async function loadStats() {
  ;[S.st.data, S.st.prev] = await fetchStats()
  if (S.view === 'stats') renderStats()
}

const scard = (title: string, note: string, body: string, extra = '') => `
  <section class="scard"><div class="scard-h"><div><h2>${title}</h2><p>${note}</p></div>${extra}</div>${body}</section>`

/** Where the figures come from: the screen's อำเภอ, or (in the PDF) the อำเภอ ticked in its filter. */
function areaLabel(s: Stats, forPrint = false) {
  if (s.district) return `อำเภอ${esc(s.district)}`
  const pick = forPrint ? S.pdf.pick.district : undefined
  if (!pick) return 'ทุกอำเภอ'
  const names = [...pick].map((d) => (d ? d : 'ไม่ระบุอำเภอ'))
  return names.length <= 3 ? `อำเภอ${esc(names.join(', '))}` : `${nf(names.length)} อำเภอที่เลือก`
}

function sKpis(s: Stats, forPrint = false) {
  const tile = (label: string, v: number, sub: string, color: string, extra = '', cls = '') => `
    <div class="tile ${cls}"><span class="l"><span class="dot" style="background:${color}"></span>${label}</span>
      <span class="v num">${nf(v)}</span><span class="d">${sub}</span>${extra}</div>`
  const bar = s.total ? `<div class="k-bar" aria-hidden="true">${([[s.closed, 'ยุติ'], [s.inProgress, 'ระหว่างดำเนินการ'], [s.waiting, 'รอรับเรื่อง']] as const)
    .map(([v, st]) => (v ? `<i style="flex:${v};background:${stateColor(st)}"></i>` : '')).join('')}</div>` : ''
  return `<div class="s-kpis">
    ${tile('เรื่องทั้งหมด', s.total, areaLabel(s, forPrint), 'var(--ink)', bar, 'k-lead')}
    ${tile('ยุติแล้ว', s.closed, `${pctOf(s.closed, s.total)} ของทั้งหมด`, stateColor('ยุติ'))}
    ${tile('ระหว่างดำเนินการ', s.inProgress, `${pctOf(s.inProgress, s.total)} ของทั้งหมด`, stateColor('ระหว่างดำเนินการ'))}
    ${tile('รอรับเรื่อง', s.waiting, `${pctOf(s.waiting, s.total)} ของทั้งหมด`, stateColor('รอรับเรื่อง'))}
  </div>`
}

function sVolume(s: Stats, mode = S.st.bars, withToggle = true) {
  const byMonth = mode === 'month', last = lastMonthIdx(s), cur = thisMonthIdx(s)
  const bars = byMonth
    ? s.months.map((m, i) => ({ label: MON[i], total: m.total, closed: m.closed, hide: i > last, strong: cur === i }))
    : s.years.map((y) => ({ label: be(y.year), total: y.total, closed: y.closed, hide: false, strong: !isRanged(s) && y.year === s.year }))
  const max = Math.max(1, ...bars.map((b) => b.total))
  const aria = bars.filter((b) => !b.hide).map((b) => `${b.label} ${b.total} เรื่อง ยุติ ${b.closed}`).join(', ')
  const toggle = `<div class="seg" role="group" aria-label="แสดงตาม">${([['month', 'รายเดือน'], ['year', 'รายปี']] as const)
    .map(([v, l]) => `<button type="button" data-act="statBars" data-v="${v}" aria-pressed="${S.st.bars === v}">${l}</button>`).join('')}</div>`
  const body = !bars.length ? '<p class="s-empty">ยังไม่มีข้อมูล</p>' : `
    <div><div class="vbars" role="img" aria-label="${esc(aria)}" style="--n:${bars.length}">
      ${bars.map((b, j) => `
      <div class="vb ${b.strong ? 'strong' : ''}" title="${esc(`${b.label}: ${nf(b.total)} เรื่อง · ยุติ ${nf(b.closed)}`)}">
        <div class="vb-plot"><span class="vb-n">${b.hide ? '' : nf(b.total)}</span>
          <div class="vb-col" style="--j:${j};height:${b.hide ? 0 : Math.max(0.5, (b.total / max) * 88)}%">
            <i class="open" style="height:${b.total ? ((b.total - b.closed) / b.total) * 100 : 0}%"></i><i class="done" style="height:${b.total ? (b.closed / b.total) * 100 : 0}%"></i></div></div>
        <span class="vb-l">${b.label}</span>
      </div>`).join('')}
    </div>
    <p class="s-legend" aria-hidden="true"><span><i style="background:#4f78b0"></i>ยุติแล้ว</span><span><i style="background:#e3e7ed"></i>ยังไม่ยุติ</span>${byMonth && cur >= 0 ? '<span><i style="background:var(--ink)"></i>เดือนนี้</span>' : ''}</p></div>`
  const note = byMonth
    ? `จำนวนเรื่องที่รับในแต่ละเดือน ${period(s)}${last < 11 ? ' (นับถึงวันนี้)' : ''}${isRanged(s) ? ' (ช่วงที่ข้ามปีรวมเดือนเดียวกันไว้ด้วยกัน)' : ''}`
    : isRanged(s) ? `แต่ละปีในช่วง ${period(s)}` : `ทุกปีที่มีในชีต ปี ${be(s.year)} แสดงด้วยสีน้ำเงินเข้ม`
  return scard(byMonth ? 'เรื่องรับรายเดือน' : 'เรื่องรับรายปี', note, body, withToggle ? toggle : '')
}

/** A smooth line through the month points (Catmull-Rom as cubic Béziers), kept inside the plot. */
function smoothPath(pts: [number, number][]) {
  if (pts.length < 2) return pts.length ? `M${pts[0][0]},${pts[0][1]}` : ''
  const cl = (y: number) => Math.min(96, Math.max(4, y)).toFixed(1)
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2
    d += ` C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)},${cl(p1[1] + (p2[1] - p0[1]) / 6)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)},${cl(p2[1] - (p3[1] - p1[1]) / 6)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`
  }
  return d
}

function sTrend(s: Stats, prev: Stats | null, forPrint = false) {
  const last = lastMonthIdx(s), cmp = !!prev && !isRanged(s)
  const prevBy = new Map((prev?.typeMonths ?? []).map((t) => [t.name, t.months]))
  const py = be(Number(s.year) - 1)
  const body = !s.typeMonths.length ? '<p class="s-empty">ยังไม่มีข้อมูล</p>' : `
    <div class="trend-grid">${s.typeMonths.map((t, j) => {
      const cur = t.months, pv = cmp ? prevBy.get(t.name) ?? [] : []
      const max = Math.max(1, ...cur.slice(0, last + 1), ...pv)
      const X = (i: number) => (i * 200) / 11, Y = (v: number) => 96 - (v / max) * 76
      const line = cur.slice(0, last + 1).map((v, i): [number, number] => [X(i), Y(v)])
      const d = smoothPath(line)
      const total = cur.reduce((a, b) => a + b, 0)
      const ptotal = pv.slice(0, last + 1).reduce((a, b) => a + b, 0)
      const pct = ptotal ? Math.round(((total - ptotal) / ptotal) * 100) : null
      const change = !cmp ? `<span class="t-note">${prev || isRanged(s) ? esc(period(s)) : 'ไม่มีปีก่อนให้เทียบ'}</span>`
        : pct === null ? `<span class="t-note">ปี ${py} ไม่มีเรื่องประเภทนี้</span>`
        : `<span class="t-chg ${pct > 0 ? 'up' : pct < 0 ? 'down' : ''}">${pct > 0 ? '▲' : pct < 0 ? '▼' : '='} ${Math.abs(pct)}%</span><span class="t-note">จากช่วงเดียวกันปี ${py}</span>`
      const st = styleFor(t.name, typeStyles())
      const peakV = Math.max(...cur.slice(0, last + 1)), peak = cur.indexOf(peakV)
      const at = (x: number, y: number) => `left:${(x / 2).toFixed(2)}%;top:${y.toFixed(2)}%`
      const gid = `tg${j}${forPrint ? 'p' : ''}`
      const hits = forPrint ? '' : cur.slice(0, 12).map((v, i) => `
          <span class="hc ${i < 2 ? 'l' : i > 9 ? 'r' : ''}" style="left:${(((i - 0.5) * 100) / 11).toFixed(2)}%;width:${(100 / 11).toFixed(2)}%">
            <span class="tip"><b>${MON[i]}</b> ${i <= last ? `${nf(v)} เรื่อง` : 'ยังไม่ถึง'}${pv.length ? `<span>ปี ${py}: ${nf(pv[i] || 0)}</span>` : ''}</span></span>`).join('')
      return `
      <div class="trend ${forPrint ? 'pfig' : ''}" style="--c:${st.color};--j:${j}">
        <div class="t-head"><span class="chipico" aria-hidden="true">${typeIcon(t.name, 18)}</span>
          <span class="t-name">${esc(named(t.name))}</span><span class="t-share" title="สัดส่วนจากทั้งหมด">${pctOf(total, s.total)}</span></div>
        <div class="t-v"><b>${nf(total)}</b>${change}</div>
        <div class="t-plot" role="img" aria-label="${esc(`${named(t.name)}: ${total} เรื่อง ${period(s)} มากที่สุดเดือน${MON[peak]} ${peakV} เรื่อง`)}">
          <svg viewBox="0 0 200 100" preserveAspectRatio="none" aria-hidden="true">
            <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${st.color}" stop-opacity=".26"/><stop offset="1" stop-color="${st.color}" stop-opacity="0"/></linearGradient></defs>
            <line x1="0" y1="58" x2="200" y2="58" class="grid"/><line x1="0" y1="20" x2="200" y2="20" class="grid"/>
            <line x1="0" y1="99.5" x2="200" y2="99.5" class="base"/>
            ${pv.length ? `<path d="${smoothPath(pv.map((v, i): [number, number] => [X(i), Y(v)]))}" class="prev"/>` : ''}
            <g class="cur">${line.length > 1 ? `<path d="${d} L${X(line.length - 1).toFixed(1)},100 L0,100 Z" fill="url(#${gid})"/>` : ''}
            <path d="${d}" class="ln" stroke="${st.color}"/></g>
          </svg>
          ${peakV ? `<span class="pk" style="${at(X(peak), Y(peakV))}"><i></i><b>${nf(peakV)}</b></span>` : ''}
          ${line.length && last !== peak ? `<span class="endpt" style="${at(X(last), Y(cur[last]))}"></span>` : ''}
          ${hits}
        </div>
        <div class="axis"><span>ม.ค.</span><span>เม.ย.</span><span>ก.ค.</span><span>ต.ค.</span><span>ธ.ค.</span></div>
      </div>`
    }).join('')}</div>`
  const note = cmp
    ? `ยอดรายเดือนปี ${be(s.year)} (เส้นสี) เทียบปี ${py} (เส้นประ) · จุดเด่นคือเดือนที่มากที่สุด${forPrint ? '' : ' · ชี้ที่กราฟเพื่อดูแต่ละเดือน'}`
    : `จำนวนเรื่องรายเดือน ${period(s)} · จุดเด่นคือเดือนที่มากที่สุด`
  const legend = cmp ? `<p class="s-legend" aria-hidden="true"><span><i style="background:var(--ink)"></i>ปี ${be(s.year)}</span><span><i class="dash"></i>ปี ${py}</span><span><b class="t-chg up">▲</b> มากขึ้น</span><span><b class="t-chg down">▼</b> น้อยลง</span></p>` : ''
  return scard('แนวโน้มตามประเภทปัญหา', note, body, legend)
}

function sHeat(s: Stats, forPrint = false) {
  const h = s.heat
  if (!h.types.length) return scard('ประเภทปัญหา × อำเภอ', 'ยังไม่มีข้อมูล', '')
  const max = Math.max(1, ...h.counts.flat())
  // on paper the table has to fit the A4 width, so columns shrink instead of scrolling
  const cols = forPrint
    ? `grid-template-columns:minmax(0,2fr) repeat(${h.districts.length},minmax(0,1fr)) minmax(0,.9fr)`
    : `grid-template-columns:minmax(180px,1.6fr) repeat(${h.districts.length},minmax(72px,1fr)) minmax(72px,.8fr)`
  const legend = `<div class="ramp" aria-hidden="true">น้อย ${RAMP.map((c) => `<i style="background:${c}"></i>`).join('')} มาก</div>`
  const body = `
    <div class="heat-wrap"><div class="heat" role="table" aria-label="${esc(`เรื่อง${period(s)} แยกตามประเภทปัญหาและอำเภอ`)}" style="${forPrint ? 'font-size:10px' : `min-width:${260 + h.districts.length * 80}px`}">
      <div class="hr hh" role="row" style="${cols}"><span role="columnheader">ประเภท</span>${h.districts.map((d) => `<span role="columnheader">${esc(named(d))}</span>`).join('')}<span role="columnheader">รวม</span></div>
      ${h.types.map((t, i) => {
        const row = h.counts[i]
        return `<div class="hr" role="row" style="${cols}">
          <span class="th" role="rowheader">${typeIcon(t)}<span>${esc(named(t))}</span></span>
          ${row.map((v, j) => {
            const k = v === 0 ? 0 : Math.min(5, 1 + Math.floor((v / max) * 4.999))
            return `<span class="cell" role="cell" title="${esc(`${named(t)} · ${named(h.districts[j])}: ${v}`)}" style="background:${RAMP[k]};color:${k >= 4 ? '#fff' : 'var(--t1)'}">${v ? nf(v) : ''}</span>`
          }).join('')}
          <span class="sum" role="cell">${nf(row.reduce((a, b) => a + b, 0))}</span></div>`
      }).join('')}
    </div></div>`
  return scard('ประเภทปัญหา × อำเภอ', 'ช่องที่เข้มกว่าคือมีเรื่องประเภทนั้นในอำเภอนั้นมากกว่า', body, legend)
}

type TotalKey = 'types' | 'subTypes' | 'districts' | 'subDistricts' | 'channels' | 'states' | 'officers'
/** The horizontal-bar totals, one block per breakdown. */
const TOTALS: { key: TotalKey; title: string; icon?: boolean; color?: (c: Count) => string; solid?: boolean; limit?: number }[] = [
  { key: 'types', title: 'ตามประเภท', icon: true },
  { key: 'subTypes', title: 'ตามประเภทย่อย' },
  { key: 'districts', title: 'ตามอำเภอ' },
  // 106 ตำบล: the busiest only, the rest summed in a note
  { key: 'subDistricts', title: 'ตามตำบล', limit: 12 },
  { key: 'channels', title: 'ตามช่องทาง' },
  // a state is closed or not by itself: one solid bar in its colour
  { key: 'states', title: 'ตามสถานะ', color: (c) => stateColor(c.name), solid: true },
  { key: 'officers', title: 'ตามเจ้าหน้าที่' },
]
/** Rank colours: the top item orange, 2nd–3rd blue, the rest light grey (rows arrive sorted by count). */
const RANK = { top: '#d9822b', near: '#4f78b0', rest: '#b9c1cc' }
const rankColor = (j: number) => (j === 0 ? RANK.top : j < 3 ? RANK.near : RANK.rest)

function totalBlock(s: Stats, t: (typeof TOTALS)[number], withTitle = true) {
  const all = s[t.key] ?? [], rows = t.limit ? all.slice(0, t.limit) : all, max = Math.max(1, ...rows.map((r) => r.count))
  const rest = all.slice(rows.length), restN = rest.reduce((n, r) => n + r.count, 0)
  return `<div class="tot">${withTitle ? `<h3>${t.title}</h3>` : ''}
    ${rows.length ? rows.map((r, j) => `
    <div class="tot-row" style="--j:${j};--c:${t.color ? t.color(r) : rankColor(j)}" title="${esc(`${named(r.name)}: ${r.count} เรื่อง · ยุติ ${r.closed} · ยังไม่ยุติ ${r.count - r.closed}`)}">
      <span class="nm">${t.icon && r.name ? typeIcon(r.name, 18) : ''}<span>${esc(named(r.name))}</span></span>
      <span class="tr" aria-hidden="true"><span class="fill" style="width:${(r.count / max) * 100}%">${t.solid ? '<i class="done" style="flex:1"></i>' : `<i class="done" style="flex:${r.closed}"></i><i class="open" style="flex:${r.count - r.closed}"></i>`}</span></span>
      <span class="ct"><b>${nf(r.count)}</b><span>${pctOf(r.count, s.total)}</span></span>
    </div>`).join('') : '<p class="s-empty">ยังไม่มีข้อมูล</p>'}
    ${rest.length ? `<p class="cap muted tot-more">และอีก ${nf(rest.length)} รายการ รวม ${nf(restN)} เรื่อง</p>` : ''}</div>`
}

function totalsNote(s: Stats) {
  const off = new Set(S.settings?.inactiveOfficers ?? [])
  const hidden = S.lookups.filter((l) => l.kind === 'Officer' && (l.hidden || off.has(l.value))).length
  return `สัดส่วนจากทั้งหมด ${nf(s.total)} เรื่อง ${period(s)}` +
    (hidden ? ` · ไม่แสดงเจ้าหน้าที่ ${nf(hidden)} คนที่ปิดไว้ในหน้าตั้งค่าหรือทำเครื่องหมาย OfficerHidden ในชีต` : '')
}

const totLegend = `<p class="s-legend tot-legend" aria-hidden="true"><span><i style="background:${RANK.top}"></i>อันดับ 1</span><span><i style="background:${RANK.near}"></i>อันดับ 2–3</span><span><i style="background:${RANK.rest}"></i>อันดับอื่น</span><span><i class="lg-done"></i>ยุติแล้ว</span><span><i class="lg-open"></i>ยังไม่ยุติ</span><span>ความยาวแท่งคือจำนวนทั้งหมด</span></p>`
const sTotals = (s: Stats) => scard('ยอดรวม', totalsNote(s), `<div class="totals">${TOTALS.map((t) => totalBlock(s, t)).join('')}</div>`, totLegend)

// the figures fade and grow in when the screen opens; a year or filter change only swaps the numbers
let entering = false
let enterTimer: number | undefined
export function enterStats() {
  entering = true
  clearTimeout(enterTimer)
  enterTimer = window.setTimeout(() => {
    entering = false
    document.getElementById('stats')?.classList.remove('enter')
  }, 1600)
}

export function renderStats() {
  const view = document.getElementById('view')!
  const s = S.st.data
  const ranged = !!(S.st.from || S.st.to)
  const now = String(new Date().getFullYear())
  const years = [...new Set([now, S.st.year, ...(S.items.record ?? []).map((r) => r.acceptDate.slice(0, 4))])]
    .filter((y) => /^\d{4}$/.test(y)).sort((a, b) => b.localeCompare(a))
  const districts = lookup('District')
  if (S.st.district && !districts.includes(S.st.district)) districts.unshift(S.st.district)
  const focus = document.activeElement?.id
  view.innerHTML = `<div id="stats" class="stats ${entering ? 'enter' : ''}" style="display:contents">
    <header class="page-head">
      <div><h1>สถิติ <span class="yr num">${ranged ? (s ? esc(period(s)) : '') : be(S.st.year)}</span></h1>
        <p class="sub">${s ? `${nf(s.total)} เรื่องในทะเบียนเรื่องร้องเรียน${s.district ? ` อำเภอ${esc(s.district)}` : ''} จากข้อมูลในเครื่องนี้ (ไม่นับเรื่องที่ลบ)` : 'กำลังคำนวณ…'}</p></div>
      <div class="actions"><div class="seg s-pages" role="group" aria-label="หน้าสถิติ">${([['overview', 'ภาพรวม'], ['map', 'แผนที่']] as const).map(([v, l]) =>
          `<button type="button" data-act="statPage" data-v="${v}" aria-pressed="${S.st.page === v}">${l}</button>`).join('')}</div>
        <button type="button" class="btn btn-p" data-act="pdfOpen" ${s ? '' : 'disabled'}>${icon('printer')}ส่งออก PDF</button></div>
    </header>
    <div class="s-tools" role="search" aria-label="ช่วงของสถิติ">
      <div class="seg" role="group" aria-label="ปี">
        <span class="yr-pick ${ranged ? '' : 'on'}"><select id="s-year" data-on="statYear" aria-label="ปีที่แสดง" title="เลือกปี">${years.map((y) => `<option value="${y}" ${y === S.st.year ? 'selected' : ''}>ปี ${be(y)}</option>`).join('')}</select>
          ${icon('down')}</span></div>
      <select class="field" id="s-district" data-on="statDistrict" aria-label="อำเภอ"><option value="">ทุกอำเภอ</option>${districts.map((d) => `<option value="${esc(d)}" ${d === S.st.district ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select>
      <div class="range"><input class="field" type="date" id="s-from" data-on="statFrom" aria-label="ตั้งแต่วันที่" value="${esc(S.st.from)}"><span>ถึง</span><input class="field" type="date" id="s-to" data-on="statTo" aria-label="ถึงวันที่" value="${esc(S.st.to)}"></div>
      ${ranged ? '<button type="button" class="btn btn-g" data-act="statClearRange">ล้างช่วงวันที่</button>' : ''}
    </div>
    ${!s ? '' : S.st.page === 'map' ? sMap(s) : sKpis(s) + sVolume(s) + sTrend(s, S.st.prev) + sHeat(s) + sTotals(s)}
  </div>`
  if (focus) (document.getElementById(focus) as HTMLElement | null)?.focus()
}

// ---- the map page: complaints per ตำบล (or อำเภอ) on a schematic map of Nakhon Pathom ----

const MAP_STEPS = [16, 34, 54, 76, 100] // % of the colour mixed into white, light to dark
const binOf = (v: number, max: number) => (v ? Math.min(5, Math.max(1, Math.ceil((v / max) * 5))) : 0)
const shade = (v: number, max: number, hex: string) => (v ? `color-mix(in srgb, ${hex} ${MAP_STEPS[binOf(v, max) - 1]}%, #fff)` : '#eef1f5')
const mapHex = (type: string | null) => (type == null ? '#2b4a6f' : styleFor(type, typeStyles()).color)

/** Counts for the map: per ตำบล ("ตำบล · อำเภอ"), or summed per อำเภอ when level is 'district'. */
function geoCounts(s: Stats, type: string | null, level: 'sub' | 'district') {
  const src = new Map(Object.entries((type == null ? s.geo?.all : s.geo?.byType[type]) ?? {}))
  if (level !== 'district') return src
  const m = new Map<string, number>()
  for (const [k, v] of src) {
    const d = k.split(' · ')[1]
    m.set(d, (m.get(d) ?? 0) + v)
  }
  return m
}

function geoSvg(s: Stats, type: string | null, level: 'sub' | 'district', big: boolean) {
  const all = geoCells(), counts = geoCounts(s, type, level), hex = mapHex(type)
  // one อำเภอ picked: draw only its ตำบล, framed to fill the map, with each ตำบล named
  const one = s.district && GEO_SHAPES.districts[s.district] ? s.district : null
  const cells = one ? all.cells.filter((c) => c.d === one) : all.cells
  const borders = one ? GEO_SHAPES.districts[one] : all.borders
  const box = one ? geoBox(borders) : [14, 8, 846, 896], k = box[2] / 846
  const val = (c: GeoCell) => counts.get(level === 'district' ? c.d : c.key) ?? 0
  const max = Math.max(1, ...cells.map(val))
  const names = one && big ? (GEO.seeds[one] ?? []).map(([t, x, y]) => {
    const v = counts.get(`${t} · ${one}`) ?? 0
    return `<text x="${x}" y="${y}" class="tl${v / max > 0.55 ? ' on' : ''}" style="font-size:${(14 * k).toFixed(1)}px;stroke-width:${(3.5 * k).toFixed(1)}px">${esc(t)}</text>`
  }).join('') : ''
  const label = `แผนที่จำนวนเรื่อง${type == null ? '' : `ประเภท${named(type)}`} ${period(s)}`
  return `<svg class="geo${one ? ' one' : ''}" viewBox="${box.join(' ')}" ${big ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"'}>
    <g class="cells ${level === 'district' ? 'dis' : ''}">${cells.map((c) => {
      const v = val(c), f = shade(v, max, hex)
      return `<path d="${c.path}" style="fill:${f}${level === 'district' ? `;stroke:${f}` : ''}"${big ? ` data-geo="${esc(c.key)}" data-v="${v}"` : ''}/>`
    }).join('')}</g>
    <path class="borders" d="${borders}"/>
    ${big ? '<path class="hl" d=""/>' : ''}
    ${names}${!one ? Object.entries(GEO.labels).map(([d, [x, y]]) => `<text x="${x}" y="${y}" class="dl">${esc(d)}</text>`).join('') : ''}
  </svg>`
}

function geoLegend(s: Stats, type: string | null, level: 'sub' | 'district') {
  const counts = geoCounts(s, type, level), hex = mapHex(type)
  const max = Math.max(1, ...[...counts].filter(([key]) => !s.district || key === s.district || key.endsWith(` · ${s.district}`)).map(([, v]) => v))
  const bins = MAP_STEPS.map((_, i) => [Math.floor((i * max) / 5) + 1, Math.floor(((i + 1) * max) / 5)]).filter(([lo, hi]) => hi >= lo)
  return `<div class="geo-legend" aria-hidden="true"><span><i style="background:#eef1f5"></i>0</span>${bins.map(([lo, hi]) =>
    `<span><i style="background:${shade(hi, max, hex)}"></i>${lo === hi ? nf(lo) : `${nf(lo)}–${nf(hi)}`}</span>`).join('')}</div>`
}

/** The map card. forPrint drops the pickers (the printed map shows the type picked on screen). */
function sMap(s: Stats, forPrint = false) {
  const { mapType: type, mapLevel: level } = S.st
  const counts = geoCounts(s, type, level)
  const total = [...counts.values()].reduce((a, b) => a + b, 0)
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8), tmax = Math.max(1, ...top.map(([, v]) => v))
  const unit = level === 'district' ? 'อำเภอ' : 'ตำบล'
  const typeRows: [string | null, number][] = [[null, s.total], ...s.types.map((t): [string, number] => [t.name, t.count])]
  const tmaxAll = Math.max(1, ...s.types.map((t) => t.count))
  const pick = forPrint ? '' : `
      <div class="seg" role="group" aria-label="ระดับพื้นที่">${([['sub', 'รายตำบล'], ['district', 'รายอำเภอ']] as const).map(([v, l]) =>
        `<button type="button" data-act="mapLevel" data-v="${v}" aria-pressed="${level === v}">${l}</button>`).join('')}</div>`
  const typeList = forPrint ? '' : `
      <div class="geo-types" role="group" aria-label="ประเภทที่แสดงบนแผนที่">${typeRows.map(([n, c]) => `
        <button type="button" class="gt" data-act="mapType" data-v="${n == null ? '*' : esc(n)}" aria-pressed="${type === n}" style="--c:${mapHex(n)}">
          ${n == null ? '<span class="gt-all"></span>' : typeIcon(n, 16)}<span class="gt-n">${n == null ? 'ทุกประเภท' : esc(named(n))}</span>
          <span class="gt-c">${nf(c)}</span>${n == null ? '' : `<span class="gt-bar"><i style="width:${(c / tmaxAll) * 100}%"></i></span>`}</button>`).join('')}</div>`
  const body = `
    <div class="geo-wrap">
      <div class="geo-map">${geoSvg(s, type, level, true)}<div class="geo-tip" hidden></div>${geoLegend(s, type, level)}</div>
      <div class="geo-side">
        ${pick}
        <div class="geo-top"><h3>${unit}ที่มีเรื่องมากที่สุด${type == null ? '' : ` · ${esc(named(type))}`}</h3>
          ${top.length ? `<ol>${top.map(([k, v], i) => `<li style="--c:${mapHex(type)}"><span class="rk">${i + 1}</span><span class="nm">${esc(level === 'district' ? k : `ต.${k.replace(' · ', ' อ.')}`)}</span>
            <span class="bar"><i style="width:${(v / tmax) * 100}%"></i></span><b class="num">${nf(v)}</b></li>`).join('')}</ol>` : '<p class="s-empty">ยังไม่มีเรื่องที่ระบุตำบล</p>'}</div>
        ${typeList}
      </div>
    </div>`
  const missing = s.total - (s.geo ? Object.values(s.geo.all).reduce((a, b) => a + b, 0) : 0)
  const note = `${nf(total)} เรื่อง${type == null ? '' : `ประเภท${esc(named(type))}`} ${esc(period(s))} · สีเข้มคือมีเรื่องมาก${missing > 0 ? ` · ไม่นับ ${nf(missing)} เรื่องที่ยังไม่ระบุตำบล` : ''} · ขอบเขตลอกจากแผนที่ตำบลของจังหวัด${forPrint ? '' : ' · ชี้ที่แผนที่เพื่อดูจำนวน'}`
  return scard(`ความหนาแน่นของเรื่องร้องเรียน${level === 'district' ? 'รายอำเภอ' : 'รายตำบล'}`, note, body)
}

/** Hover on the map: the name and count under the pointer, and its outline drawn above every border. */
export function geoHover(ev: MouseEvent) {
  const tip = document.querySelector<HTMLElement>('#stats .geo-tip')
  if (!tip || !S.st.data) return
  const p = (ev.target as Element).closest?.('.geo path[data-geo]') as SVGPathElement | null
  const hl = document.querySelector('#stats .geo .hl')
  if (!p) {
    tip.hidden = true
    hl?.setAttribute('d', '')
    return
  }
  const [t, d] = p.dataset.geo!.split(' · '), v = Number(p.dataset.v), byD = S.st.mapLevel === 'district'
  const tot = [...geoCounts(S.st.data, S.st.mapType, S.st.mapLevel).values()].reduce((a, b) => a + b, 0)
  tip.innerHTML = `<b>${byD ? `อ.${esc(d)}` : `ต.${esc(t)}`}</b>${byD ? '' : `<span>อ.${esc(d)}</span>`}<em>${nf(v)} เรื่อง · ${pctOf(v, tot)}</em>`
  const box = p.closest('.geo-map')!.getBoundingClientRect()
  tip.style.left = `${ev.clientX - box.left}px`
  tip.style.top = `${ev.clientY - box.top}px`
  tip.hidden = false
  hl?.setAttribute('d', byD ? GEO_SHAPES.districts[d] ?? '' : p.getAttribute('d') ?? '')
}

// ---- PDF report: pick the figures, optionally count only some values, print A4 portrait ----

export const PDF_PARTS: { id: string; label: string }[] = [
  { id: 'kpis', label: 'สรุปตัวเลข (ทั้งหมด / ยุติ / ระหว่างดำเนินการ / รอรับเรื่อง)' },
  { id: 'month', label: 'เรื่องรับรายเดือน' },
  { id: 'year', label: 'เรื่องรับรายปี' },
  { id: 'trend', label: 'แนวโน้มตามประเภทปัญหา' },
  { id: 'heat', label: 'ประเภทปัญหา × อำเภอ' },
  { id: 'map', label: 'แผนที่ความหนาแน่นรายตำบล (ตามประเภทและระดับที่เลือกในหน้าแผนที่)' },
  ...TOTALS.map((t) => ({ id: t.key, label: `ยอดรวม${t.title}` })),
]

/** Fields the PDF can be narrowed to (keys match the server's store.OnlyColumns); each sits under its total. */
export const PDF_FILTERS: { key: string; part: TotalKey; label: string; counts: (s: Stats) => Count[] }[] = [
  { key: 'type', part: 'types', label: 'ประเภท', counts: (s) => s.types },
  { key: 'subType', part: 'subTypes', label: 'ประเภทย่อย', counts: (s) => s.subTypes },
  { key: 'district', part: 'districts', label: 'อำเภอ', counts: (s) => s.districts },
  { key: 'subDistrict', part: 'subDistricts', label: 'ตำบล', counts: (s) => s.subDistricts ?? [] },
  { key: 'channel', part: 'channels', label: 'ช่องทาง', counts: (s) => s.channels },
  { key: 'state', part: 'states', label: 'สถานะ', counts: (s) => s.states },
  { key: 'officer', part: 'officers', label: 'เจ้าหน้าที่', counts: (s) => s.officers },
]

/** The values offered for one field: those in the current figures ('' = not filled in), then
 *  officers from the list (hidden officers are missing from the officer counts). */
export function filterValues(key: string): string[] {
  const f = PDF_FILTERS.find((x) => x.key === key)!
  const vals = S.st.data ? f.counts(S.st.data).map((c) => c.name) : []
  if (key === 'officer') for (const o of lookup('Officer')) if (!vals.includes(o)) vals.push(o)
  return vals
}

/** The ticked values of every field switched to "เฉพาะที่เลือก", as `only.<field>` params. */
export function pdfOnly(): [string, string][] {
  const out: [string, string][] = []
  for (const { key } of PDF_FILTERS) for (const v of S.pdf.pick[key] ?? []) out.push([key, v])
  return out
}

/** Nothing ticked, or a field switched to "เฉพาะที่เลือก" with no value ticked, would print an empty report. */
export const pdfBlocked = () => !S.pdf.sel.size || PDF_FILTERS.some((f) => S.pdf.pick[f.key]?.size === 0)

const onlyNote = () => PDF_FILTERS.filter((f) => S.pdf.pick[f.key]).map((f) =>
  `${f.label}: ${S.pdf.pick[f.key].size ? [...S.pdf.pick[f.key]].map(named).join(', ') : 'ไม่มี'}`).join(' · ')

function filterPicker(f: (typeof PDF_FILTERS)[number] | undefined) {
  if (!f) return ''
  const vals = filterValues(f.key)
  if (!vals.length) return ''
  const pick = S.pdf.pick[f.key]
  const counts = new Map((S.st.data ? f.counts(S.st.data) : []).map((c) => [c.name, c.count]))
  const sw = ([['all', 'ทั้งหมด'], ['pick', 'เฉพาะที่เลือก']] as const).map(([m, l]) =>
    `<button type="button" data-act="pdfOnlyMode" data-v="${f.key}" data-m="${m}" aria-pressed="${(m === 'pick') === !!pick}">${l}</button>`).join('')
  return `
    <div class="flt${pick ? ' on' : ''}" data-k="${f.key}">
      <div class="flt-head"><span>นับ${f.label}${pick ? `<em class="${pick.size ? '' : 'none'}">${pick.size ? `เลือก ${nf(pick.size)} จาก ${nf(vals.length)}` : 'ยังไม่ได้เลือก'}</em>` : ''}</span>
        <div class="seg" role="group" aria-label="${esc(f.label)}">${sw}</div></div>
      ${pick ? `
      <div class="linkrow"><button type="button" class="linkbtn" data-act="pdfOnlyAll" data-v="${f.key}">เลือกทั้งหมด</button><button type="button" class="linkbtn" data-act="pdfOnlyNone" data-v="${f.key}">ไม่เลือกเลย</button></div>
      <div class="vals">${vals.map((v) => `
        <label><input type="checkbox" data-pdf-only="${f.key}" value="${esc(v)}" ${pick.has(v) ? 'checked' : ''}><span>${esc(named(v))}</span>${counts.has(v) ? `<span class="c">${nf(counts.get(v)!)}</span>` : ''}</label>`).join('')}</div>` : ''}
    </div>`
}

/** The "choose what goes in the PDF" dialog (in #dialog). */
export function renderPdfDialog() {
  const root = document.getElementById('dialog')!
  if (!S.pdf.open) {
    root.innerHTML = ''
    return
  }
  const s = S.st.data
  // a redraw on every tick keeps the scroll position and the focus
  const scroll = root.querySelector('.dialog')?.scrollTop ?? 0
  const redraw = !!root.querySelector('#pdf-t')
  const f = document.activeElement as HTMLElement | null
  const focusKey = !f || !root.contains(f) ? ''
    : f.dataset.act === 'pdfOnlyMode' ? `button[data-v="${f.dataset.v}"][data-m="${f.dataset.m}"]`
    : !(f instanceof HTMLInputElement) ? ''
    : f.dataset.pdf ? `input[data-pdf="${f.dataset.pdf}"]` : `input[data-pdf-only="${f.dataset.pdfOnly}"][value="${CSS.escape(f.value)}"]`
  root.innerHTML = `
  <div class="scrim${redraw ? ' still' : ''}" data-act="pdfClose">
    <div class="dialog wide" role="dialog" aria-modal="true" aria-labelledby="pdf-t">
      <div><h2 id="pdf-t">ส่งออกรายงาน PDF</h2>
        <p>สถิติ${s ? period(s) : ''}${s?.district ? ` อำเภอ${esc(s.district)}` : ' ทุกอำเภอ'} · กระดาษ A4 แนวตั้ง แต่ละแผนภูมิจะไม่ถูกตัดข้ามหน้า วันที่ออกรายงานอยู่มุมขวาบน</p></div>
      <fieldset class="checks"><legend>เลือกสถิติที่ต้องการ</legend>
        <p class="hint" style="margin:0 0 8px">ใต้ยอดรวมแต่ละหัวข้อ เลือกได้ว่าจะนับทุกค่าหรือเฉพาะค่าที่ติ๊กไว้ ค่าที่เลือกมีผลกับทุกแผนภูมิและยอดรวมในรายงาน (ตัวเลขข้างชื่อคือจำนวนเรื่องตอนนี้)</p>
        ${PDF_PARTS.map((x) => `<label><input type="checkbox" data-pdf="${x.id}" ${S.pdf.sel.has(x.id) ? 'checked' : ''}>${esc(x.label)}</label>${filterPicker(PDF_FILTERS.find((f) => f.part === x.id))}`).join('')}
        <div class="linkrow" style="margin-top:4px"><button type="button" class="linkbtn" data-act="pdfAll">เลือกทั้งหมด</button><button type="button" class="linkbtn" data-act="pdfNone">ไม่เลือกเลย</button></div>
      </fieldset>
      <p class="hint" style="margin:0">กด “พิมพ์ / บันทึก PDF” แล้วเลือกเครื่องพิมพ์ “Microsoft Print to PDF” หรือ “Save as PDF”</p>
      <div class="foot"><button type="button" class="btn btn-s" data-act="pdfClose">ยกเลิก</button>
        <button type="button" class="btn btn-p" data-act="pdfPrint" ${pdfBlocked() ? 'disabled' : ''}>${icon('printer')}พิมพ์ / บันทึก PDF</button></div>
    </div>
  </div>`
  root.querySelector('.dialog')!.scrollTop = scroll
  if (focusKey) (root.querySelector(focusKey) as HTMLElement | null)?.focus({ preventScroll: true })
}

/** The figures for the PDF: the screen's, or fetched again narrowed to the ticked values. */
export async function pdfStats(): Promise<[Stats, Stats | null]> {
  const only = pdfOnly()
  return only.length || PDF_FILTERS.some((f) => S.pdf.pick[f.key]) ? fetchStats(only) : [S.st.data!, S.st.prev]
}

/** The printable report for the ticked parts (A4 portrait; see the print rules in style.css). */
export function printReport(ids: Set<string>, s: Stats, prev: Stats | null) {
  const note = onlyNote()
  const now = new Date()
  const stampAt = `ออกรายงาน ${now.toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' })} เวลา ${now.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.`
  const fig = (html: string) => `<div class="pfig">${html}</div>`
  const parts: string[] = []
  for (const { id } of PDF_PARTS) {
    if (!ids.has(id)) continue
    if (id === 'kpis') parts.push(fig(sKpis(s, true)))
    else if (id === 'month' || id === 'year') parts.push(fig(sVolume(s, id, false)))
    else if (id === 'heat') parts.push(fig(sHeat(s, true)))
    else if (id === 'map') parts.push(fig(sMap(s, true)))
    else if (id === 'trend') parts.push(sTrend(s, prev, true)) // each type's chart is its own figure, so a long list can flow over pages
    else {
      const t = TOTALS.find((x) => x.key === id)!
      parts.push(fig(scard(`ยอดรวม${t.title}`, t.key === 'officers' ? totalsNote(s) : `สัดส่วนจากทั้งหมด ${nf(s.total)} เรื่อง ${period(s)}`, totalBlock(s, t, false))))
    }
  }
  return `
  <article class="report">
    <header class="report-h pfig">
      <div><h1>รายงานสถิติเรื่องร้องเรียน ${period(s)}</h1>
        <p>ศูนย์ดำรงธรรมจังหวัดนครปฐม · ${areaLabel(s, true)} · ${nf(s.total)} เรื่อง</p>
        ${note ? `<p>เฉพาะ ${esc(note)}</p>` : ''}</div>
      <p class="when">${esc(stampAt)}</p>
    </header>
    ${parts.join('')}
  </article>`
}
