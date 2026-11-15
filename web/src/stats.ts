// Statistics screen: complaint-register figures from the local copy (GET /stats).
import { api } from './api'
import { S, lookup } from './state'
import type { Count, Stats } from './types'
import { be, esc, fmtDate, stateLook, styleFor, typeIcon } from './ui'

const MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
const RAMP = ['#F5F5F4', '#E7E5E4', '#D6D3D1', '#A8A29E', '#78716C', '#57534E']
const n = (v: number) => v.toLocaleString('th-TH')
const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '—')
const named = (s: string) => s || 'ไม่ระบุ'
const styles = () => S.settings?.typeStyles ?? {}
const subStyles = () => S.settings?.subTypeStyles ?? {}

const ranged = (s: Stats) => !!(s.from || s.to)

/** "ปี 2569", or the date range when one is set (it replaces the year). */
export function period(s: Stats) {
  if (!ranged(s)) return `ปี ${be(s.year)}`
  return `ช่วง ${s.from ? fmtDate(s.from) : 'เริ่มต้น'} – ${s.to ? fmtDate(s.to) : 'ล่าสุด'}`
}

export async function loadStats() {
  const { year, district, from, to } = S.st
  const q = (y: string) => {
    const p = new URLSearchParams({ year: y, district })
    if (from) p.set('from', from)
    if (to) p.set('to', to)
    return `/stats?${p}`
  }
  // The dashed "year before" lines only make sense for a whole year.
  const [cur, prev] = await Promise.all([
    api<Stats>(q(year)),
    from || to ? Promise.resolve(null) : api<Stats>(q(String(Number(year) - 1))),
  ])
  S.st.data = cur
  S.st.prev = prev?.total ? prev : null
  if (S.tab === 'stats') renderStats()
}

/** Last month with data to show: months after today in the current year are left empty. */
function lastMonth(s: Stats) {
  const now = new Date()
  return !ranged(s) && Number(s.year) === now.getFullYear() ? now.getMonth() : 11
}

const section = (title: string, note: string, body: string, extra = '') => `
  <section class="border-t border-stone-200 pt-9">
    <div class="mb-9 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div><h2 class="h-serif m-0 text-[22px] leading-[1.4]">${title}</h2>
        <p class="m-0 mt-1 text-stone-600">${note}</p></div>
      ${extra}
    </div>
    ${body}
  </section>`

function kpis(s: Stats) {
  const tile = (label: string, v: number, sub: string, color: string) => `
    <div class="flex flex-col gap-1 border border-stone-200 p-6">
      <span class="flex items-center gap-2 text-[13px] text-stone-600"><span aria-hidden="true" class="h-2 w-2" style="background:${color}"></span>${label}</span>
      <span class="h-serif text-[34px] leading-[1.2] tabular-nums">${n(v)}</span>
      <span class="text-[13px] text-stone-500">${sub}</span>
    </div>`
  return `
  <div class="grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr))]">
    ${tile('เรื่องทั้งหมด', s.total, s.district ? `อำเภอ${esc(s.district)}` : 'ทุกอำเภอ', '#57534E')}
    ${tile('ยุติแล้ว', s.closed, `${pct(s.closed, s.total)} ของทั้งหมด`, stateLook('ยุติ').color)}
    ${tile('ระหว่างดำเนินการ', s.inProgress, pct(s.inProgress, s.total), stateLook('ระหว่างดำเนินการ').color)}
    ${tile('รอรับเรื่อง', s.waiting, pct(s.waiting, s.total), stateLook('รอรับเรื่อง').color)}
  </div>`
}

function volume(s: Stats, mode = S.st.bars, withToggle = true) {
  const byMonth = mode === 'month'
  const last = lastMonth(s)
  type Bar = { label: string; total: number; closed: number; hide: boolean; strong: boolean }
  const bars: Bar[] = byMonth
    ? s.months.map((m, i) => ({ label: MON[i], total: m.total, closed: m.closed, hide: i > last, strong: false }))
    : s.years.map((y) => ({ label: be(y.year), total: y.total, closed: y.closed, hide: false, strong: !ranged(s) && y.year === s.year }))
  const max = Math.max(1, ...bars.map((b) => b.total))
  const aria = bars.filter((b) => !b.hide).map((b) => `${b.label} ${b.total} เรื่อง ยุติ ${b.closed}`).join(', ')
  const toggle = `
    <div role="group" aria-label="แสดงตาม" class="flex">
      ${([['month', 'รายเดือน'], ['year', 'รายปี']] as const).map(([v, l]) => {
        const on = S.st.bars === v
        return `<button type="button" class="chip ${on ? 'chip-on' : 'chip-off'} -ml-px" aria-pressed="${on}" data-act="statBars" data-v="${v}">${l}</button>`
      }).join('')}
    </div>`
  const legend = `<p class="m-0 mt-4 flex flex-wrap gap-x-6 gap-y-1 text-[13px] text-stone-600" aria-hidden="true">
    <span class="flex items-center gap-2"><span class="h-3 w-3 bg-stone-600"></span>ยุติแล้ว</span>
    <span class="flex items-center gap-2"><span class="h-3 w-3 bg-stone-300"></span>ยังไม่ยุติ</span></p>`
  const body = !bars.length ? `<p class="m-0 text-stone-500">ยังไม่มีข้อมูล</p>` : `
    <div role="img" aria-label="${esc(aria)}">
      <div class="flex h-[260px] items-end gap-[clamp(4px,1.2vw,16px)] border-b border-stone-400">
        ${bars.map((b) => `
        <div class="flex h-full min-w-0 flex-[1_1_0] flex-col items-center justify-end gap-1.5" title="${esc(`${b.label}: ${n(b.total)} เรื่อง · ยุติ ${n(b.closed)}`)}">
          <span class="text-[13px] leading-[1.2] tabular-nums ${b.strong ? 'font-semibold text-stone-900' : 'text-stone-600'}">${b.hide ? '' : n(b.total)}</span>
          <div class="flex w-full max-w-16 flex-col justify-end" style="height:${b.hide ? 0 : Math.max(0.5, (b.total / max) * 88)}%">
            <div class="w-full ${b.strong ? 'bg-stone-400' : 'bg-stone-300'}" style="height:${b.total ? ((b.total - b.closed) / b.total) * 100 : 0}%"></div>
            <div class="w-full ${b.strong ? 'bg-stone-900' : 'bg-stone-600'}" style="height:${b.total ? (b.closed / b.total) * 100 : 0}%"></div>
          </div>
        </div>`).join('')}
      </div>
      <div class="flex gap-[clamp(4px,1.2vw,16px)] pt-2">
        ${bars.map((b) => `<span class="min-w-0 flex-[1_1_0] overflow-hidden whitespace-nowrap text-center text-[13px] text-stone-600">${b.label}</span>`).join('')}
      </div>
    </div>${legend}`
  const note = byMonth
    ? `จำนวนเรื่องที่รับในแต่ละเดือน ${period(s)}${last < 11 ? ' (นับถึงวันนี้)' : ''}${ranged(s) ? ' (ช่วงที่ข้ามปีรวมเดือนเดียวกันไว้ด้วยกัน)' : ''}`
    : ranged(s) ? `แต่ละปีในช่วง ${period(s)}` : `ทุกปีที่มีในชีต ปี ${be(s.year)} แสดงเข้มกว่า`
  return section(byMonth ? 'เรื่องรับรายเดือน' : 'เรื่องรับรายปี', note, body, withToggle ? toggle : '')
}

function trend(s: Stats, prev: Stats | null) {
  const last = lastMonth(s)
  const prevBy = new Map((prev?.typeMonths ?? []).map((t) => [t.name, t.months]))
  const body = !s.typeMonths.length ? `<p class="m-0 text-stone-500">ยังไม่มีข้อมูล</p>` : `
    <div class="grid gap-6 [grid-template-columns:repeat(auto-fill,minmax(min(100%,240px),1fr))]">
      ${s.typeMonths.map((t) => {
        const cur = t.months
        const pv = prevBy.get(t.name) ?? []
        const max = Math.max(1, ...cur, ...pv)
        const pts = (a: number[], upto: number) =>
          a.slice(0, upto + 1).map((v, i) => `${((i * 200) / 11).toFixed(1)},${(62 - (v / max) * 56).toFixed(1)}`).join(' ')
        const total = cur.reduce((a, b) => a + b, 0)
        const ptotal = pv.slice(0, last + 1).reduce((a, b) => a + b, 0)
        const change = ranged(s) ? `${period(s)}` : !prev ? 'ไม่มีปีก่อนให้เทียบ'
          : ptotal ? `${total >= ptotal ? '+' : ''}${Math.round(((total - ptotal) / ptotal) * 100)}% จากปี ${be(Number(s.year) - 1)}` : `ปี ${be(Number(s.year) - 1)} ไม่มีเรื่องประเภทนี้`
        const st = styleFor(t.name, styles())
        const peak = cur.indexOf(Math.max(...cur))
        return `
        <div class="flex flex-col gap-3 border border-stone-200 p-6">
          <div class="flex items-center gap-2 text-[15px] font-semibold">${typeIcon(st.icon, st.color, 18)}${esc(named(t.name))}</div>
          <div class="flex flex-wrap items-baseline gap-3">
            <span class="h-serif text-[30px] leading-[1.2] tabular-nums">${n(total)}</span>
            <span class="text-[13px] text-stone-600">${change}</span>
          </div>
          <svg viewBox="0 0 200 64" preserveAspectRatio="none" role="img" class="block h-[72px] w-full"
            aria-label="${esc(`${named(t.name)}: ${total} เรื่อง ${period(s)} มากที่สุดเดือน${MON[peak]}`)}">
            <line x1="0" y1="63.5" x2="200" y2="63.5" stroke="#E7E5E4" stroke-width="1" vector-effect="non-scaling-stroke"/>
            ${pv.length ? `<polyline points="${pts(pv, 11)}" fill="none" stroke="#A8A29E" stroke-width="1.5" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/>` : ''}
            <polyline points="${pts(cur, last)}" fill="none" stroke="${esc(st.color)}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
          </svg>
          <div class="flex justify-between text-[13px] leading-normal text-stone-500"><span>ม.ค.</span><span>มิ.ย.</span><span>ธ.ค.</span></div>
        </div>`
      }).join('')}
    </div>`
  const note = prev
    ? `เส้นทึบคือปี ${be(s.year)} เส้นประคือปี ${be(Number(s.year) - 1)} การเปลี่ยนแปลงเทียบช่วงเดือนเดียวกัน`
    : `จำนวนเรื่องรายเดือน ${period(s)}`
  return section('แนวโน้มตามประเภทปัญหา', note, body)
}

function heatmap(s: Stats, forPrint = false) {
  const h = s.heat
  if (!h.types.length) return section('ประเภทปัญหา × อำเภอ', 'ยังไม่มีข้อมูล', '')
  const max = Math.max(1, ...h.counts.flat())
  // On paper the table has to fit the A4 width, so columns shrink instead of scrolling.
  const cols = forPrint
    ? `grid-template-columns:minmax(0,2fr) repeat(${h.districts.length},minmax(0,1fr)) minmax(0,0.9fr)`
    : `grid-template-columns:minmax(180px,1.6fr) repeat(${h.districts.length},minmax(72px,1fr)) minmax(72px,0.8fr)`
  const legend = `<div aria-hidden="true" class="flex items-center gap-2 text-[13px] text-stone-600">น้อย
    ${RAMP.map((c) => `<span class="h-3 w-5 border border-stone-200" style="background:${c}"></span>`).join('')}มาก</div>`
  const body = `
    <div class="overflow-x-auto border border-stone-200">
      <div role="table" aria-label="${esc(`เรื่อง${period(s)} แยกตามประเภทปัญหาและอำเภอ`)}" class="${forPrint ? 'text-[10px]' : 'text-[13px]'}" style="${forPrint ? '' : `min-width:${260 + h.districts.length * 80}px`}">
        <div role="row" class="grid border-b border-stone-200 bg-stone-100" style="${cols}">
          <span role="columnheader" class="px-4 py-3 font-semibold text-stone-600">ประเภท</span>
          ${h.districts.map((d) => `<span role="columnheader" class="px-2 py-3 text-center font-semibold leading-[1.3] text-stone-600">${esc(named(d))}</span>`).join('')}
          <span role="columnheader" class="px-4 py-3 text-right font-semibold text-stone-600">รวม</span>
        </div>
        ${h.types.map((t, i) => {
          const st = styleFor(t, styles())
          const row = h.counts[i]
          return `
          <div role="row" class="grid border-b border-stone-200" style="${cols}">
            <span role="rowheader" class="flex items-center gap-2 px-4 py-3">${typeIcon(st.icon, st.color)}${esc(named(t))}</span>
            ${row.map((v, j) => {
              const k = v === 0 ? 0 : Math.min(5, 1 + Math.floor((v / max) * 4.999))
              return `<span role="cell" title="${esc(`${named(t)} · ${named(h.districts[j])}: ${v}`)}"
                class="grid min-h-[52px] place-items-center border-2 border-stone-50 tabular-nums"
                style="background:${RAMP[k]};color:${k >= 4 ? '#FAFAF9' : '#1C1917'}">${v}</span>`
            }).join('')}
            <span role="cell" class="flex items-center justify-end px-4 py-3 font-semibold tabular-nums">${n(row.reduce((a, b) => a + b, 0))}</span>
          </div>`
        }).join('')}
      </div>
    </div>`
  return section('ประเภทปัญหา × อำเภอ', 'ช่องที่เข้มกว่าคือมีเรื่องประเภทนั้นในอำเภอนั้นมากกว่า', body, legend)
}

const grey = () => '#78716C'

/** The horizontal-bar totals, one block per breakdown. */
const TOTALS: { key: 'types' | 'subTypes' | 'districts' | 'channels' | 'states' | 'officers'; title: string; color: (c: Count) => string }[] = [
  { key: 'types', title: 'ตามประเภท', color: (c) => styleFor(c.name, styles()).color },
  { key: 'subTypes', title: 'ตามประเภทย่อย', color: (c) => (c.name in subStyles() ? subStyles()[c.name].color : grey()) },
  { key: 'districts', title: 'ตามอำเภอ', color: grey },
  { key: 'channels', title: 'ตามช่องทาง', color: grey },
  { key: 'states', title: 'ตามสถานะ', color: (c) => stateLook(c.name).color },
  { key: 'officers', title: 'ตามเจ้าหน้าที่', color: grey },
]

function totalBlock(s: Stats, t: (typeof TOTALS)[number]) {
  const rows = s[t.key]
  const max = Math.max(1, ...rows.map((r) => r.count))
  return `
    <div>
      <h3 class="m-0 mb-3 text-[15px] font-semibold leading-normal">${t.title}</h3>
      ${rows.length ? rows.map((r) => `
      <div class="grid grid-cols-[minmax(0,9.5rem)_minmax(0,1fr)_6.5rem] items-center gap-3 border-b border-stone-200 py-2 text-[13px] leading-normal"
        title="${esc(`${named(r.name)}: ${r.count} เรื่อง · ยุติ ${r.closed}`)}">
        <span class="truncate">${esc(named(r.name))}</span>
        <span aria-hidden="true" class="h-3 bg-stone-100"><span class="block h-full" style="width:${(r.count / max) * 100}%;background:${esc(t.color(r))}"></span></span>
        <span class="whitespace-nowrap text-right tabular-nums text-stone-600">${n(r.count)}  ${pct(r.count, s.total)}</span>
      </div>`).join('') : `<p class="m-0 text-[13px] text-stone-500">ยังไม่มีข้อมูล</p>`}
    </div>`
}

function totalsNote(s: Stats) {
  const off = new Set(S.settings?.inactiveOfficers ?? [])
  const hidden = S.lookups.filter((l) => l.kind === 'Officer' && (l.hidden || off.has(l.value))).length
  return `สัดส่วนจากทั้งหมด ${n(s.total)} เรื่อง ${period(s)}` +
    (hidden ? ` · ไม่แสดงเจ้าหน้าที่ ${hidden} คนที่ปิดไว้ในหน้าตั้งค่าหรือทำเครื่องหมาย OfficerHidden ในชีต` : '')
}

function totals(s: Stats) {
  const body = `
    <div class="grid gap-x-[60px] gap-y-12 [grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr))]">
      ${TOTALS.map((t) => totalBlock(s, t)).join('')}
    </div>`
  return section('ยอดรวม', totalsNote(s), body)
}

// ---- PDF report -------------------------------------------------------------------

/** What the PDF dialog offers, in report order. Each is one figure that never splits across pages. */
export const PDF_PARTS: { id: string; label: string }[] = [
  { id: 'kpis', label: 'สรุปตัวเลข (ทั้งหมด / ยุติ / ระหว่างดำเนินการ / รอรับเรื่อง)' },
  { id: 'month', label: 'เรื่องรับรายเดือน' },
  { id: 'year', label: 'เรื่องรับรายปี' },
  { id: 'trend', label: 'แนวโน้มตามประเภทปัญหา' },
  { id: 'heat', label: 'ประเภทปัญหา × อำเภอ' },
  ...TOTALS.map((t) => ({ id: t.key, label: `ยอดรวม${t.title}` })),
]

const fig = (html: string) => `<div class="pfig">${html}</div>`

/** The "choose what goes in the PDF" dialog. */
export function renderPdfDialog() {
  const root = document.getElementById('pdf')!
  const p = S.pdf
  root.hidden = !p.open
  if (!p.open) {
    root.innerHTML = ''
    return
  }
  const s = S.st.data
  root.innerHTML = `
  <div class="fixed inset-0 z-30 grid place-items-center p-6">
    <div aria-hidden="true" class="absolute inset-0 bg-stone-900/40" data-act="pdfClose"></div>
    <div role="dialog" aria-modal="true" aria-labelledby="pdf-title"
      class="relative flex max-h-full w-[min(560px,100%)] flex-col gap-6 overflow-y-auto border border-stone-300 bg-stone-50 p-[clamp(24px,4vw,36px)]">
      <div>
        <h2 id="pdf-title" class="h-serif m-0 text-[22px] leading-[1.4]">ส่งออกรายงาน PDF</h2>
        <p class="m-0 mt-2 text-stone-600">สถิติ${s ? period(s) : ''}${s?.district ? ` อำเภอ${esc(s.district)}` : ' ทุกอำเภอ'} · กระดาษ A4 แนวตั้ง
          แต่ละแผนภูมิจะไม่ถูกตัดข้ามหน้า วันที่ออกรายงานอยู่มุมขวาบน</p>
      </div>
      <fieldset class="m-0 flex flex-col gap-1 border-0 p-0">
        <legend class="label mb-2 p-0">เลือกสถิติที่ต้องการ</legend>
        ${PDF_PARTS.map((x) => `
        <label class="flex cursor-pointer items-center gap-3 py-1.5">
          <input type="checkbox" class="h-[18px] w-[18px] accent-stone-500" data-pdf="${x.id}" ${p.sel.has(x.id) ? 'checked' : ''}>
          ${esc(x.label)}
        </label>`).join('')}
      </fieldset>
      <div class="flex flex-wrap items-center gap-3">
        <button type="button" class="btn-g cursor-pointer p-0 text-[13px] underline" data-act="pdfAll">เลือกทั้งหมด</button>
        <button type="button" class="btn-g cursor-pointer p-0 text-[13px] underline" data-act="pdfNone">ไม่เลือกเลย</button>
      </div>
      <p class="m-0 text-[13px] leading-normal text-stone-500">กด “พิมพ์ / บันทึก PDF” แล้วเลือกเครื่องพิมพ์ “Microsoft Print to PDF” หรือ “Save as PDF”</p>
      <div class="flex flex-wrap justify-end gap-3">
        <button type="button" class="btn btn-s" data-act="pdfClose">ยกเลิก</button>
        <button type="button" class="btn btn-p" data-act="pdfPrint" ${p.sel.size ? '' : 'disabled'}>พิมพ์ / บันทึก PDF</button>
      </div>
    </div>
  </div>`
}

/** The printable report for the parts in `ids` (A4 portrait; see the print rules in style.css). */
export function printReport(ids: Set<string>) {
  const s = S.st.data!
  const now = new Date()
  const stamp = `ออกรายงาน ${now.toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' })} ` +
    `เวลา ${now.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.`
  const parts: string[] = []
  for (const { id } of PDF_PARTS) {
    if (!ids.has(id)) continue
    if (id === 'kpis') parts.push(fig(kpis(s)))
    else if (id === 'month' || id === 'year') parts.push(fig(volume(s, id, false)))
    else if (id === 'heat') parts.push(fig(heatmap(s, true)))
    else if (id === 'trend') {
      // Each type's small chart is its own figure, so a long list can flow over pages.
      const html = trend(s, S.st.prev)
      parts.push(html.replace(/<div class="flex flex-col gap-3 border border-stone-200 p-6">/g, '<div class="pfig flex flex-col gap-3 border border-stone-200 p-6">'))
    } else {
      const t = TOTALS.find((x) => x.key === id)!
      const note = t.key === 'officers' ? totalsNote(s) : `สัดส่วนจากทั้งหมด ${n(s.total)} เรื่อง ${period(s)}`
      parts.push(fig(section(`ยอดรวม${t.title}`, note, totalBlock(s, t).replace('<h3 class="m-0 mb-3', '<h3 class="sr-only'))))
    }
  }
  return `
  <article class="report">
    <header class="pfig mb-8 flex items-start justify-between gap-6 border-b border-stone-300 pb-4">
      <div>
        <h1 class="h-serif m-0 text-[24px] leading-[1.3]">รายงานสถิติเรื่องร้องเรียน ${period(s)}</h1>
        <p class="m-0 mt-1 text-[13px] text-stone-600">ศูนย์ดำรงธรรมจังหวัดนครปฐม · ${s.district ? `อำเภอ${esc(s.district)}` : 'ทุกอำเภอ'} · ${n(s.total)} เรื่อง</p>
      </div>
      <p class="m-0 whitespace-nowrap text-right text-[12px] text-stone-600">${esc(stamp)}</p>
    </header>
    <div class="flex flex-col gap-8">${parts.join('')}</div>
  </article>`
}

export function renderStats() {
  const main = document.getElementById('main')!
  const s = S.st.data
  const now = String(new Date().getFullYear())
  const years = [...new Set([now, S.st.year, ...S.recordYears.map((y) => y.year)])].sort((a, b) => b.localeCompare(a))
  const districts = lookup('District')
  if (S.st.district && !districts.includes(S.st.district)) districts.unshift(S.st.district)
  main.innerHTML = `
  <section aria-label="สถิติ" class="flex flex-col gap-[60px]">
    <div class="flex flex-col gap-6">
      <div>
        <h1 class="h-serif m-0 text-[clamp(30px,4vw,40px)] leading-[1.2] tracking-[-0.02em]">สถิติ${S.st.from || S.st.to ? (s ? period(s) : '') : `ปี ${be(S.st.year)}`}</h1>
        <p class="m-0 mt-3 max-w-[680px] text-[17px] leading-[1.8] text-stone-600">${s
          ? `${n(s.total)} เรื่องในทะเบียนเรื่องร้องเรียน${s.district ? ` อำเภอ${esc(s.district)}` : ''} จากข้อมูลในเครื่องนี้ (ไม่นับเรื่องที่ลบ)`
          : 'กำลังคำนวณ…'}</p>
      </div>
      <div class="flex flex-wrap items-end gap-x-9 gap-y-4">
        <button type="button" class="btn btn-p order-last ml-auto h-12" data-act="pdfOpen" ${s ? '' : 'disabled'}>ส่งออก PDF</button>
        <div role="group" aria-label="ปี" class="flex flex-wrap gap-2">
          ${years.map((y) => {
            const on = y === S.st.year && !S.st.from && !S.st.to
            return `<button type="button" class="chip ${on ? 'chip-on' : 'chip-off'}" aria-pressed="${on}" data-act="statYear" data-v="${y}">${be(y)}</button>`
          }).join('')}
        </div>
        <div class="flex min-w-[220px] flex-col gap-2">
          <label for="stat-district" class="label">อำเภอ</label>
          <select id="stat-district" class="field" data-on="statDistrict">
            <option value="">ทุกอำเภอ</option>
            ${districts.map((d) => `<option value="${esc(d)}" ${d === S.st.district ? 'selected' : ''}>${esc(d)}</option>`).join('')}
          </select>
        </div>
        <div class="flex flex-wrap items-end gap-3">
          <div class="flex w-[170px] flex-col gap-2">
            <label for="stat-from" class="label">ตั้งแต่วันที่</label>
            <input id="stat-from" type="date" class="field px-3" value="${esc(S.st.from)}" data-on="statFrom">
          </div>
          <div class="flex w-[170px] flex-col gap-2">
            <label for="stat-to" class="label">ถึงวันที่</label>
            <input id="stat-to" type="date" class="field px-3" value="${esc(S.st.to)}" data-on="statTo">
          </div>
          ${S.st.from || S.st.to ? `<button type="button" class="btn btn-g h-12 px-3 text-[13px]" data-act="statClearRange">ล้างช่วงวันที่</button>` : ''}
        </div>
      </div>
    </div>
    ${s ? kpis(s) + volume(s) + trend(s, S.st.prev) + heatmap(s) + totals(s) : ''}
  </section>`
}
