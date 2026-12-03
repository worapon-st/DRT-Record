import type { TypeStyle } from './types'

/** Escape text for HTML. Every value from the sheet or the user goes through this. */
export const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

// Type icons and swatches from the Ledger prototype (TypeIcon component).
export const TYPE_ICONS: Record<string, [string, string]> = {
  drop: ['หยดน้ำ', '<path d="M12 3.5c3 4 6 7.2 6 10.5a6 6 0 0 1-12 0c0-3.3 3-6.5 6-10.5z"/><path d="M9.5 15a2.5 2.5 0 0 0 2.5 2.5"/>'],
  cone: ['กรวยจราจร', '<path d="M10 4h4l4.5 15h-13z"/><path d="M8.2 11h7.6"/><path d="M3.5 19.5h17"/>'],
  bulb: ['หลอดไฟ', '<path d="M9.5 18h5"/><path d="M10.5 21h3"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>'],
  trash: ['ถังขยะ', '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v5"/><path d="M14 11v5"/>'],
  wave: ['เสียง', '<path d="M4 10v4"/><path d="M8 7v10"/><path d="M12 4v16"/><path d="M16 7v10"/><path d="M20 10v4"/>'],
  tree: ['ต้นไม้', '<path d="M12 21v-5"/><path d="M12 3l6 8.5h-3l3.5 4.5h-13L9 11.5H6z"/>'],
  home: ['อาคาร', '<path d="M4 11l8-7 8 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5h4v5"/>'],
  alert: ['คำเตือน', '<path d="M12 4l9 16H3z"/><path d="M12 10v4"/><path d="M12 17v.5"/>'],
}

export const SWATCHES: [string, string][] = [
  ['#3F6E8C', 'น้ำเงิน'], ['#9A6B3F', 'น้ำตาล'], ['#A97B0A', 'เหลืองอมน้ำตาล'], ['#5E7D4A', 'เขียวมอส'],
  ['#8C5A7A', 'ม่วง'], ['#3E7B78', 'เขียวอมฟ้า'], ['#A04E3C', 'อิฐ'], ['#57534E', 'เทา'],
]

export function typeIcon(kind: string, color: string, size = 16) {
  const paths = (TYPE_ICONS[kind] ?? TYPE_ICONS.alert)[1]
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${esc(color)}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" class="shrink-0">${paths}</svg>`
}

function hash(s: string) {
  let h = 0
  for (const ch of s) h = (h * 31 + ch.codePointAt(0)!) >>> 0
  return h
}

/** The configured style for a type, or a stable default picked from its name. */
export function styleFor(type: string, styles: Record<string, TypeStyle>): TypeStyle {
  const s = styles[type]
  if (s) return s
  const h = hash(type || '-')
  const icons = Object.keys(TYPE_ICONS)
  return { color: SWATCHES[h % SWATCHES.length][0], icon: icons[h % icons.length] }
}

type StateLook = { color: string; chip: string }

/** Colour for a record state (corner flag, dot and chip). Unknown states fall back to grey. */
export function stateLook(state: string): StateLook {
  if (state === 'ยุติ') return { color: '#65A30D', chip: 'bg-lime-50 text-lime-700 border-lime-200' }
  if (state.includes('ดำเนินการ')) return { color: '#CA8A04', chip: 'bg-yellow-50 text-yellow-700 border-yellow-200' }
  if (state.startsWith('ไม่') || state.includes('ยกเลิก')) return { color: '#DC2626', chip: 'bg-red-50 text-red-600 border-red-200' }
  return { color: '#78716C', chip: 'bg-stone-100 text-stone-600 border-stone-300' }
}

const thDate = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', year: 'numeric' })
const thDateTime = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' })

/** "2026-11-15" → "15 พ.ย. 2569". Unparsed sheet text is shown as-is. */
export function fmtDate(d: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return d || '—'
  const [y, m, day] = d.split('-').map(Number)
  return thDate.format(new Date(y, m - 1, day))
}

export function fmtDateTime(iso: string) {
  const t = new Date(iso)
  return isNaN(t.getTime()) ? iso : thDateTime.format(t)
}

/** Gregorian year string → Buddhist-era label used in Thai registers. */
export const be = (year: string | number) => String(Number(year) + 543)

/** A detail view's fields, one per row: label on the left, value (already HTML) on the right. */
export function fieldList(rows: [string, string][]) {
  return `<dl class="m-0 flex flex-col border-t border-stone-200">
    ${rows.map(([label, html]) => `
    <div class="grid grid-cols-[minmax(6.5rem,10rem)_minmax(0,1fr)] gap-x-6 border-b border-stone-200 py-3">
      <dt class="text-[13px] leading-[1.7] text-stone-500">${label}</dt>
      <dd class="m-0 flex min-w-0 items-start gap-2 whitespace-pre-wrap break-words text-[15px] leading-[1.6]">${html || '—'}</dd>
    </div>`).join('')}
  </dl>`
}

let toastTimer: number | undefined
export function toast(msg: string) {
  const el = document.getElementById('toast')!
  el.textContent = msg
  el.hidden = false
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (el.hidden = true), 5000)
}

export const ICON = {
  doc: '<path d="M5 3.5h11l3 3V20.5H5z"/><path d="M8.5 9h7"/><path d="M8.5 12.5h7"/><path d="M8.5 16h4"/>',
  pull: '<path d="M12 4v11"/><path d="M7 10l5 5 5-5"/><path d="M5 20h14"/>',
  push: '<path d="M12 15V4"/><path d="M7 9l5-5 5 5"/><path d="M5 20h14"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  close: '<path d="M6 6l12 12"/><path d="M18 6L6 18"/>',
  desc: '<path d="M8 4v16"/><path d="M4 16l4 4 4-4"/><path d="M14 6h6"/><path d="M14 11h4.5"/><path d="M14 16h3"/>',
  asc: '<path d="M8 20V4"/><path d="M4 8l4-4 4 4"/><path d="M14 6h3"/><path d="M14 11h4.5"/><path d="M14 16h6"/>',
  sync: '<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 20v-4h-4"/>',
  user: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/>',
  pin: '<path d="M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 0 1 13 0c0 4.9-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  tag: '<path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7l8.3 8.3-8.7 8.7z"/><circle cx="8" cy="8" r="1.3"/>',
  badge: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M9 3.5v3h6v-3"/><circle cx="12" cy="11.5" r="2"/><path d="M8.5 17c.6-1.6 1.9-2.4 3.5-2.4s2.9.8 3.5 2.4"/>',
  building: '<path d="M4 20.5h16"/><path d="M6 20.5V9l6-4.5L18 9v11.5"/><path d="M10 20.5v-5h4v5"/><path d="M9.5 11h.01"/><path d="M14.5 11h.01"/>',
  hash: '<path d="M9 4l-2 16"/><path d="M17 4l-2 16"/><path d="M4.5 9h15"/><path d="M4 15h15"/>',
  clip: '<path d="M20 11.5l-7.8 7.8a5 5 0 0 1-7.1-7.1l8.2-8.2a3.3 3.3 0 0 1 4.7 4.7l-8.2 8.2a1.7 1.7 0 0 1-2.4-2.4l7.4-7.4"/>',
  chart: '<path d="M4 20.5h16"/><rect x="5.5" y="11" width="3" height="7" rx="1"/><rect x="10.5" y="6" width="3" height="12" rx="1"/><rect x="15.5" y="9" width="3" height="9" rx="1"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
  inbox: '<path d="M3.5 13.5l2.6-8h11.8l2.6 8"/><path d="M3.5 13.5v6h17v-6h-5l-1.5 2.5h-5L7.5 13.5z"/>',
  report: '<path d="M6 3.5h8.5L19 8v12.5H6z"/><path d="M14 3.5V8h5"/><path d="M9 13l2 2 4-4"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  broom: '<path d="M19.5 3.5l-7 7"/><path d="M9.5 9.5l5 5"/><path d="M9.5 9.5c-2.5 0-4.5 1.5-5.5 4l-1.5 6 6-1.5c2.5-1 4-3 4-5.5"/><path d="M6 15l-1 3"/><path d="M9 16.5l-1 2"/>',
}

export const svg = (paths: string, size = 16, sw = 1.8) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`
