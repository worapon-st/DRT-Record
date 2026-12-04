import type { TypeStyle } from './types'

/** Escape text for HTML. Every value from the sheet or the user goes through this. */
export const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** Thai number formatting. */
export const nf = (n: number) => n.toLocaleString('th-TH')

// ---- icons ------------------------------------------------------------------------

// Lucide-style line icons (1.5 stroke), defined once as an SVG sprite and drawn with icon().
const SYMBOLS: Record<string, string> = {
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  'file-check': '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="m9 15 2 2 4-4"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 13h4M10 17h4"/>',
  chart: '<path d="M3 3v18h18"/><path d="M8 17v-5M13 17V8M18 17v-9"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  sync: '<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  printer: '<path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 14h12v8H6z"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  pencil: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  'chev-r': '<path d="m9 18 6-6-6-6"/>',
  broom: '<path d="M19.5 3.5l-7 7"/><path d="M9.5 9.5l5 5"/><path d="M9.5 9.5c-2.5 0-4.5 1.5-5.5 4l-1.5 6 6-1.5c2.5-1 4-3 4-5.5"/><path d="M6 15l-1 3"/><path d="M9 16.5l-1 2"/>',
}

/** The icon sprite and the ink-grain filter used by the receiving stamp; inserted once into <body>. */
export const SPRITE = `
<svg width="0" height="0" style="position:absolute" aria-hidden="true">
  <filter id="ink" x="-5%" y="-5%" width="110%" height="110%">
    <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="n"/>
    <feDisplacementMap in="SourceGraphic" in2="n" scale="1.6" result="d"/>
    <feTurbulence type="fractalNoise" baseFrequency="0.035 0.06" numOctaves="2" seed="3" result="blot"/>
    <feColorMatrix in="blot" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -0.8 1.5" result="mask"/>
    <feComposite in="d" in2="mask" operator="in"/>
  </filter>
  ${Object.entries(SYMBOLS).map(([id, p]) => `<symbol id="i-${id}" viewBox="0 0 24 24">${p}</symbol>`).join('')}
</svg>`

export const icon = (id: string, extra = '') => `<svg class="i ${extra}" aria-hidden="true"><use href="#i-${id}"/></svg>`

// ---- type icons and colours (per device, Settings) ---------------------------------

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

/** An icon from TYPE_ICONS drawn in a colour. */
export function glyph(kind: string, color: string, size = 16) {
  const paths = (TYPE_ICONS[kind] ?? TYPE_ICONS.alert)[1]
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${esc(color)}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="flex:none">${paths}</svg>`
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

// ---- states, stamps -----------------------------------------------------------------

/** Colour of a record state; unknown states are grey. */
export function stateColor(state: string) {
  if (state === 'ยุติ') return 'var(--st-done)'
  if (state.includes('ดำเนินการ')) return 'var(--st-prog)'
  if (state.startsWith('รอ')) return 'var(--st-wait)'
  return 'var(--t3)'
}

/** The state as a faded box in its own colour. */
export const stateTag = (s: string) =>
  `<span class="state box" style="--c:${stateColor(s)}"><span class="dot"></span>${esc(s || 'ไม่ระบุ')}</span>`

/** The signature: every เลขที่ sits in a small stamped box (dashed while waiting for the sheet). */
export const stampNo = (id: string) =>
  id ? `<span class="stamp-no">${esc(id)}</span>` : `<span class="stamp-no pending">รอเลขที่</span>`

// ---- dates --------------------------------------------------------------------------

export const MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
export const isISO = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d)

/** "2026-11-15" → "15 พ.ย. 2569". Unparsed sheet text is shown as-is. */
export function fmtDate(d: string) {
  if (!isISO(d)) return d || ''
  const [y, m, day] = d.split('-').map(Number)
  return `${day} ${MON[m - 1]} ${y + 543}`
}

const thDateTime = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' })
export function fmtDateTime(iso: string) {
  const t = new Date(iso)
  return isNaN(t.getTime()) ? iso : thDateTime.format(t)
}

/** Local date as YYYY-MM-DD. */
export const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const today = () => iso(new Date())
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 864e5)

/** Days from an ISO date to today (0 for unparsed dates). */
export function daysSince(d: string) {
  if (!isISO(d)) return 0
  const [y, m, day] = d.split('-').map(Number)
  const now = new Date()
  return Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(y, m - 1, day)) / 864e5)
}

/** Gregorian year string → Buddhist-era label used in Thai registers. */
export const be = (year: string | number) => String(Number(year) + 543)

/** "นางสาวกานดา ศรีสุข" → "กานดา ศรีสุข". */
export const shortName = (n: string) => n.replace(/^(นางสาว|นาง|นาย)/, '')

// ---- toast --------------------------------------------------------------------------

let toastTimer: number | undefined
export function toast(msg: string) {
  const el = document.getElementById('toast')!
  el.innerHTML = `<div class="toast" role="status">${esc(msg)}</div>`
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (el.innerHTML = ''), 5000)
}
