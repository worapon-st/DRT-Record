import { api, send, ApiError, setOrg } from './api.ts'
import { appVersion, canUpdate, findUpdate, installUpdate } from './updater.ts'

/* ================= data: everything comes from the local Go server (its SQLite copy of the sheet) ================= */
const GEO = window.GEO, GEO_SHAPES = window.GEO_SHAPES

/* ================= organizations: each has its own data, sheet and colours; the logo switches between them ================= */
const ORGS = {
  drt: { moi: true, id: 'drt', name: 'ศูนย์ดำรงธรรม จังหวัดนครปฐม', alt: 'ศูนย์ดำรงธรรม 1567 จังหวัดนครปฐม', logo: 'logo-1567.png', province: false },
  ocpb: { id: 'ocpb', name: 'สำนักงานคณะกรรมการคุ้มครองผู้บริโภค (สคบ.)', alt: 'สำนักงานคณะกรรมการคุ้มครองผู้บริโภค', logo: 'logo-ocpb.png', province: true },
}
let ORG = ORGS.drt
try { ORG = ORGS[localStorage.getItem('drt-org')] || ORGS.drt } catch {}
const OTHER_PROV = 'จังหวัดอื่น'
setOrg(ORG.id)
const TODAY = new Date()
const DISTRICTS = [], SUBS = {}, TYPES = [], TC = {}, SUBT = {}, CHANNELS = [], OFFICERS = [], STATES = [], SENDERS = [], YEARS = []
// one colour per type: muted, in the navy/teal family, readable side by side (a type without its own colour takes the next)
const TCOLS = { drt: ['#3a6ea5', '#2a9d8f', '#e09f3e', '#d1495b', '#8d6e4f', '#5b9e5b', '#e07a5f', '#4a90b8', '#6b7a8f', '#a3aab6'],
  // สคบ.: warm, from the logo's red and gold, with a few cool ones to tell types apart
  ocpb: ['#c0262d', '#e0a10b', '#2a9d8f', '#e07a3a', '#8d4f3f', '#5b7fa8', '#b5577a', '#7a8f3f', '#a3743a', '#8a7f77'] }
const REC = [], DOCS = { report: [], 'extra-doc': [] }
let SET = null, LOOK = [], STATUS = null, HIDDEN = new Set(), VER = ''
const fill = (a, v) => { a.length = 0; a.push(...v) }
// keys and เลขที่ go into attributes unescaped: keep only the characters they are made of (a crafted sheet cell can't break out)
const safeKey = (s) => String(s ?? '').replace(/[^\w\-\/.:]/g, '')
const clean = (l) => l.map((r) => ({ ...r, keyId: safeKey(r.keyId), id: safeKey(r.id), ...(r.register ? { register: safeKey(r.register) } : {}) }))
// a colour goes into a style attribute: only a hex code is taken
const hex = (c) => (/^#[0-9a-f]{3,8}$/i.test(c || '') ? c : '')
const clear = (o) => { for (const k in o) delete o[k] }
const uniq = (a) => [...new Set(a.filter(Boolean))]
const lk = (kind) => LOOK.filter((l) => l.kind === kind).map((l) => l.value)
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '')
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const days = (a, b = TODAY) => Math.max(0, Math.round((b - new Date(a + 'T09:00:00')) / 864e5))
const errMsg = (e) => (e instanceof ApiError ? e.message : String(e?.message || e))

// the lists the screens use, rebuilt after every load: the sheet's lists first, then names only the records use
function derive() {
  fill(DISTRICTS, uniq([...Object.keys(GEO.seeds), ...lk('District')]))
  clear(SUBS)
  for (const d of DISTRICTS) { const l = LOOK.filter((x) => x.kind === 'SubDistrict' && x.parent === d).map((x) => x.value); SUBS[d] = l.length ? l : (GEO.seeds[d] || []).map(([t]) => t) }
  fill(TYPES, uniq([...lk('Type'), ...REC.map((r) => r.type)]))
  clear(TC); TYPES.forEach((t, i) => (TC[t] = hex(SET.typeStyles?.[t]?.color) || TCOLS[ORG.id][i % TCOLS[ORG.id].length]))
  // a sub-type sits under its type: the one the shared list gives it, and any type the records use it with
  clear(SUBT)
  const subs = uniq([...lk('SubType'), ...REC.map((r) => r.subType)]), par = subPars(), pairs = new Set(REC.filter((r) => r.type && r.subType).map((r) => r.type + '|' + r.subType))
  for (const t of TYPES) SUBT[t] = subs.filter((x) => par[x] === t || pairs.has(t + '|' + x))
  const free = subs.filter((x) => !TYPES.some((t) => SUBT[t].includes(x)))
  if (free.length) SUBT[''] = free
  fill(CHANNELS, uniq([...lk('Channel'), ...REC.map((r) => r.channel)]))
  fill(OFFICERS, lk('Officer').length ? lk('Officer') : uniq([...REC, ...DOCS.report, ...DOCS['extra-doc']].map((r) => r.officer)))
  HIDDEN = new Set(LOOK.filter((l) => l.kind === 'Officer' && l.hidden).map((l) => l.value))
  fill(STATES, lk('State').length ? lk('State') : ['รอรับเรื่อง', 'ระหว่างดำเนินการ', 'ยุติ'])
  fill(SENDERS, uniq([...DOCS.report, ...DOCS['extra-doc']].map((d) => d.sender)).sort((a, b) => a.localeCompare(b, 'th')))
  fill(YEARS, uniq([...REC, ...DOCS.report, ...DOCS['extra-doc']].map((r) => r.acceptDate.slice(0, 4)).filter((y) => /^\d{4}$/.test(y)).concat(String(TODAY.getFullYear()))).sort())
  S.off = new Set(SET.inactiveOfficers || [])
  S.pull = SET.pullMinutes || 1
  _repN = -1; _byN = -1
}
// every live item of the three registers; true when something changed since the last load
let SIG = ''
async function loadAll() {
  const q = '?sort=acceptDate&order=desc'
  const org = ORG.id
  const [recs, rep, ext, look, st] = await Promise.all([api('/records' + q), api('/docs/report' + q), api('/docs/extra-doc' + q), api('/lookups'), api('/settings')])
  if (org !== ORG.id) return false
  fill(REC, clean(recs)); fill(DOCS.report, clean(rep)); fill(DOCS['extra-doc'], clean(ext)); LOOK = look; SET = st.settings
  derive()
  const sig = [REC, DOCS.report, DOCS['extra-doc']].map((l) => l.length + ':' + l.reduce((m, r) => (r.updatedAt > m ? r.updatedAt : m), '')).join('|') + JSON.stringify(SET) + JSON.stringify(LOOK)
  const changed = sig !== SIG; SIG = sig; return changed
}
const regOf = (r) => ('state' in r ? 'record' : r.register)
const base = (rg) => (rg === 'record' ? '/records' : `/docs/${rg}`)
const enc = encodeURIComponent
const BLANK_REC = () => ({ keyId: '', id: '', key: '', acceptDate: '', receiveDate: '', channel: '', reporter: '', address: '', contact: '', description: '', district: '', subDistrict: '', respondent: '', province: '', type: '', subType: '', state: '', officer: '', remark: '', pin: '', topic: '', rev: 0, updatedAt: '' })
const BLANK_DOC = (rg) => ({ keyId: '', register: rg, id: '', acceptDate: '', bookDate: '', sender: '', bookNumber: '', description: '', ref: '', officer: '', pin: '', topic: '', rev: 0, updatedAt: '' })
// an edit on the newest local copy (so its rev is current): the fields go over what is stored
async function put(keyId, fields) {
  const cur = find(keyId); if (!cur) throw new Error('รายการนี้เปลี่ยนไปแล้ว (ถูกลบ หรือได้เลขใหม่จากชีต)')
  const r = await send('PUT', `${base(regOf(cur))}/${enc(keyId)}`, { record: { ...cur, ...fields } })
  Object.assign(cur, r) // the next edit in a row builds on this rev
  return r
}
async function del(keyId, officer, reason) {
  const cur = find(keyId); if (!cur) throw new Error('รายการนี้เปลี่ยนไปแล้ว')
  const rg = regOf(cur); await send('DELETE', `${base(rg)}/${enc(keyId)}`, { rev: cur.rev, officer, reason })
  return { rg, rev: cur.rev + 1 }
}
const restore = (keyId, rg, rev) => send('POST', `${base(rg)}/${enc(keyId)}/restore`, { rev })
const firstOfficer = () => OFFICERS.find((o) => !S.off.has(o)) || OFFICERS[0] || ''
const undoOfficer = (r) => (r.officer && (!OFFICERS.length || OFFICERS.includes(r.officer)) ? r.officer : OFFICERS[0] || r.officer)
async function saveSet(patch) { SET = await send('PUT', '/settings', { ...SET, ...patch }); derive() }
// each sub-type's type, as the shared list has it
const subPars = () => Object.fromEntries(LOOK.filter((l) => l.kind === 'SubType').map((l) => [l.value, l.parent || '']))
async function putList(kind, values, parents) { await send('PUT', `/lookups/${kind}`, { values, parents }); LOOK = await api('/lookups'); derive() }
// a write reaches the sheet about a second later (the server's own push); wait for it, briefly
async function waitPushed(ms = 12000) {
  const t0 = Date.now(), nap = (n) => new Promise((r) => setTimeout(r, n))
  await nap(1200)
  while (Date.now() - t0 < ms) {
    STATUS = await api('/sync/status')
    if (!STATUS.configured) return 'รอเชื่อมต่อชีต'
    if (!STATUS.running && !STATUS.pending) return 'ส่งแล้ว'
    if (STATUS.lastError && !STATUS.running) return 'จะลองส่งใหม่เอง'
    await nap(700)
  }
  return 'กำลังส่ง'
}

/* ================= helpers ================= */
const MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const nf = (n) => n.toLocaleString('th-TH')
const be = (y) => Number(y) + 543
const dm = (s) => { if (!isDate(s)) return esc(s || '—'); const [, m, d] = s.split('-'); return `${+d} ${MON[m - 1]}` }
const fmt = (s) => { if (!isDate(s)) return esc(s || '—'); const [y, m, d] = s.split('-'); return `${+d} ${MON[m - 1]} ${String(be(y)).slice(2)}` }
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0)
// a state the sheet adds later shows in grey
const SC = new Proxy({ 'ยุติ': ['var(--done)', 'var(--done-l)', 'var(--done-f)'], 'ระหว่างดำเนินการ': ['var(--prog)', 'var(--prog-l)', 'var(--prog-f)'], 'รอรับเรื่อง': ['var(--wait)', 'var(--wait-l)', 'var(--wait-f)'] }, { get: (o, k) => o[k] || ['var(--t3)', 'var(--muted)', 'var(--t2)'] })
const pill = (s) => `<span class="pill" style="--bgc:${SC[s][1]};--fgc:${SC[s][2]}"><span class="dot" style="background:${SC[s][0]}"></span>${esc(s)}</span>`
const LATE = 30
const PIN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 .3-.7l.4-.4A1 1 0 0 0 16 5V4a1 1 0 0 0-1-1H9a1 1 0 0 0-1 1v1a1 1 0 0 0 .3.7l.4.4A1 1 0 0 1 9 7z"/></svg>'
const isLate = (r) => r.state !== 'ยุติ' && days(r.acceptDate) > LATE
const $ = (id) => document.getElementById(id)
const reg = { record: 'เรื่องร้องเรียน', report: 'หนังสือรายงานผล', 'extra-doc': 'หนังสือเข้าอื่น' }
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const wait = (ms) => new Promise((r) => setTimeout(r, calm() ? 0 : ms))
const yearWord = () => (S.range ? rangeText() : S.year ? `ปี ${be(S.year)}` : 'ทุกปี')
const countBy = (list, f) => { const m = new Map(); for (const r of list) { const k = f(r); m.set(k, (m.get(k) || 0) + 1) } return m }
// sequential ramp for maps and grids: pale teal -> navy, the same family as the accent
const RAMPS = { drt: { light: [[238, 245, 247], [170, 214, 216], [86, 152, 178], [50, 96, 150], [27, 50, 92]], dark: [[30, 42, 58], [36, 78, 96], [52, 124, 150], [92, 168, 206], [170, 214, 245]] },
  // สคบ.: pale gold -> deep red, the logo's colours
  ocpb: { light: [[252, 246, 232], [247, 214, 140], [232, 146, 62], [190, 48, 44], [112, 18, 24]], dark: [[44, 30, 26], [98, 44, 34], [168, 62, 44], [228, 132, 58], [248, 206, 110]] } }
const dark = () => document.documentElement.dataset.theme === 'dark'
const onRamp = () => (dark() ? '#0b1220' : '#fff')
const ramp = (a) => { const RAMP = RAMPS[ORG.id][dark() ? 'dark' : 'light']; a = Math.max(0, Math.min(1, a)); const x = a * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(x)), f = x - i
  return `rgb(${RAMP[i].map((v, j) => Math.round(v + (RAMP[i + 1][j] - v) * f)).join(' ')})` }
const tint = (hex, a) => `color-mix(in srgb, ${hex} ${Math.round(8 + a * 92)}%, var(--card))`

const S = { view: 'overview', year: String(TODAY.getFullYear()), district: '', reg: 'record', q: '', st: '', sort: 'acceptDate', desc: true, limit: 60, sel: -1, open: null, edit: null, dlg: null,
  newCol: { type: '#b5835a', sub: '#c0567a' }, ren: null, tot: 'bar', pick: new Set(), range: null, mapLevel: 'sub', mapType: '', bars: 'month', pdf: null, off: new Set(), pull: 1, upd: null, last: { year: String(TODAY.getFullYear()), district: 'เมืองนครปฐม' },
  exp: new Set(), f: { type: [], subType: [], state: [], channel: [], officer: [], sender: [] } }
const FACETS = { type: ['ประเภท', () => TYPES], subType: ['ประเภทย่อย', () => [...new Set(S.f.type.flatMap((t) => SUBT[t] || []))]], state: ['สถานะ', () => STATES], channel: ['ช่องทาง', () => CHANNELS], officer: ['เจ้าหน้าที่', () => OFFICERS], sender: ['ผู้ส่ง', () => SENDERS] }
const facetsHere = () => (S.view === 'ledger' && S.reg !== 'record' ? ['sender', 'officer'] : ['type', 'subType', 'state', 'channel', 'officer'])
// the sub-types offered are those of the picked types; a picked type with none of its sub-types picked counts whole
const passSub = (r, v) => v.includes(r.subType) || !(SUBT[r.type] || []).some((x) => v.includes(x))
const passF = (r) => Object.entries(S.f).every(([k, v]) => !v.length || !(k in r) || (k === 'subType' ? passSub(r, v) : v.includes(r[k])))
const pruneSub = () => { const ok = FACETS.subType[1](); S.f.subType = S.f.subType.filter((x) => ok.includes(x)) }
const fCount = () => facetsHere().reduce((n, k) => n + S.f[k].length, 0)

/* ---- segmented switches: one sliding thumb, remembered across redraws ---- */
const THUMB = {}
function thumbs() {
  document.querySelectorAll('.seg').forEach((seg) => {
    const key = seg.dataset.seg || seg.getAttribute('aria-label') || 'x'
    const on = seg.querySelector(':scope > [aria-pressed=true]')
    let th = seg.querySelector(':scope > .thumb')
    if (!th) { th = document.createElement('span'); th.className = 'thumb'; seg.prepend(th) }
    if (!on || !on.offsetWidth) { th.style.opacity = 0; return }
    const to = { l: on.offsetLeft, w: on.offsetWidth }, from = THUMB[key]
    th.style.opacity = 1
    if (from && !th.dataset.placed && (from.l !== to.l || from.w !== to.w)) {
      th.style.transition = 'none'; th.style.left = from.l + 'px'; th.style.width = from.w + 'px'; void th.offsetWidth; th.style.transition = ''
    }
    th.style.left = to.l + 'px'; th.style.width = to.w + 'px'; th.dataset.placed = 1
    THUMB[key] = to
  })
  const t = document.querySelector('#tabs [aria-current=page]'), ul = $('ul')
  if (t) Object.assign(ul.style, { left: t.offsetLeft + 'px', width: t.offsetWidth + 'px', top: t.offsetTop + 'px', height: t.offsetHeight + 'px' })
}
// [ทั้งหมด | one ▾] — the dropdown half remembers the last one picked
const OPTS = { year: () => YEARS.map((y) => [y, String(be(y))]).reverse(), district: () => DISTRICTS.map((d) => [d, d]) }
const ALL = { year: 'ทุกปี', district: 'ทุกอำเภอ' }
const pickCtl = (k) => `<div class="seg" data-seg="${k}" data-pick="${k}" role="group" aria-label="${ALL[k]}">
  <button data-all="${k}" aria-pressed="${!S[k]}">${ALL[k]}</button>
  <span class="segsel" aria-pressed="${!!S[k]}"><select data-pickset="${k}" aria-label="เลือก">${OPTS[k]().map(([v, l]) => `<option value="${esc(v)}" ${(S[k] || S.last[k]) === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></span></div>`
const BROOM = '<svg class="broom" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19.5 3.5 12 11"/><path d="M9.2 9.6 14.4 14.8"/><path d="M9.2 9.6c-2 .4-4.6 2-5.7 4.6l-1 2.6 2.2-.4-.9 2.4 2.4-.6-.6 2.4 2.6-1c2.6-1.1 4.2-3.7 4.6-5.7"/></svg>'
const rangeBtn = () => `<button class="btn rngb ${S.range ? 'on' : ''}" id="rngb" data-act="range" aria-haspopup="dialog">${S.range ? `<span class="num">${rangeText()}</span><span class="x" data-act="rangeclear" title="ล้างช่วงวันที่" aria-label="ล้างช่วงวันที่">×</span>` : 'ช่วงวันที่'}</button>`
const STEPS = ['รอรับเรื่อง', 'ระหว่างดำเนินการ', 'ยุติ']
// a record still in the queue: nobody is assigned yet
const WAIT = 'รอรับเรื่อง'
// a reporter who asked not to be named; the older wording counts as the same
const ANON = 'ไม่ประสงค์เปิดเผยชื่อ', ANONS = [ANON, 'ไม่ประสงค์ออกนาม']
// the detail sheet's fields, laid out like the form: one box per field, the form's pairs side by side, a blank one as -
const metaCells = (rows) => `<dl class="meta">${rows.map((row) => row.map(([k, v]) => `<div class="${row.length === 1 ? 'w' : ''}"><dt>${k}</dt><dd>${v && String(v).trim() ? v : '<span class="nil">-</span>'}</dd></div>`).join('')).join('')}</dl>`
// the date-range popover's chart: the last 24 months, the chosen span in solid ink
const rangeSrc = () => (S.view === 'ledger' && S.reg !== 'record' ? DOCS[S.reg] : REC.filter((r) => (!S.district || r.district === S.district) && passF(r)))
function rangeBars() {
  const P = $('pop').querySelector('.rpop'); if (!P) return
  const f = $('r-from').value, t = $('r-to').value, [a, b] = f && t ? (f <= t ? [f, t] : [t, f]) : ['', '']
  const src = rangeSrc(), c = countBy(src, (r) => r.acceptDate.slice(0, 7)), keys = []
  for (let i = 23; i >= 0; i--) keys.push(iso(new Date(TODAY.getFullYear(), TODAY.getMonth() - i, 1)).slice(0, 7))
  const mx = Math.max(1, ...keys.map((k) => c.get(k) || 0)), lab = (k) => `${MON[+k.slice(5) - 1]} ${String(be(k.slice(0, 4))).slice(2)}`
  P.querySelector('.rbars').innerHTML = keys.map((k) => { const v = c.get(k) || 0, on = a && k >= a.slice(0, 7) && k <= b.slice(0, 7); return `<button data-rmon="${k}" class="${on ? 'on' : ''}" title="${lab(k)} · ${nf(v)} เรื่อง" aria-label="${lab(k)} ${nf(v)} เรื่อง"><i style="height:${v ? Math.max(6, (v / mx) * 100) : 0}%"></i></button>` }).join('')
  P.querySelector('.rbars-l').innerHTML = `<span>${lab(keys[0])}</span><span>${lab(keys[11])}</span><span>${lab(keys[23])}</span>`
  P.querySelector('#r-n').textContent = nf(a ? src.filter((r) => r.acceptDate >= a && r.acceptDate <= b).length : 0)
}
// quick ranges an office actually reports on; ปีงบประมาณ runs 1 Oct – 30 Sep
const QUICK = () => {
  const t = iso(TODAY), y = TODAY.getFullYear(), m = TODAY.getMonth(), p2 = (n) => String(n).padStart(2, '0'), last = (yy, mm) => iso(new Date(Date.UTC(yy, mm + 1, 0)))
  const q0 = Math.floor(m / 3) * 3, fy = m >= 9 ? y : y - 1, pm = m ? [y, m - 1] : [y - 1, 11]
  return [['เดือนนี้', `${y}-${p2(m + 1)}-01`, t], ['เดือนก่อน', `${pm[0]}-${p2(pm[1] + 1)}-01`, last(pm[0], pm[1])], ['ไตรมาสนี้', `${y}-${p2(q0 + 1)}-01`, t],
    ['30 วันล่าสุด', iso(new Date(TODAY - 29 * 864e5)), t], [`ปีงบประมาณ ${be(fy + 1)}`, `${fy}-10-01`, t < `${fy + 1}-09-30` ? t : `${fy + 1}-09-30`]]
}
function openRange() {
  const b = $('rngb').getBoundingClientRect(), r = S.range || { from: `${S.year || TODAY.getFullYear()}-01-01`, to: iso(TODAY) }
  $('pop').innerHTML = `<div class="pop rpop" style="top:${b.bottom + 8}px;left:${Math.min(b.left, innerWidth - 340)}px;width:320px" role="dialog" aria-label="ช่วงวันที่">
    <div class="rq">${QUICK().map(([l, f, t]) => `<button class="opt" data-rq="${f}|${t}" aria-pressed="${!!S.range && S.range.from === f && S.range.to === t}">${l}</button>`).join('')}</div>
    <div class="rbars" role="group" aria-label="จำนวนเรื่องรายเดือน กดแท่งเพื่อเลือกเดือน"></div><div class="rbars-l"></div>
    <p class="rsum"><b class="num" id="r-n">0</b>เรื่องในช่วงนี้</p>
    <div class="rdates"><label>ตั้งแต่<input class="field" type="date" id="r-from" value="${r.from}" max="${iso(TODAY)}"></label><label>ถึง<input class="field" type="date" id="r-to" value="${r.to}" max="${iso(TODAY)}"></label></div>
    <div class="pop-f">${S.range ? `<button class="fclear" data-act="rangeclear">${BROOM}ล้าง</button>` : '<span></span>'}<button class="btn btn-p" data-act="rangeapply">ใช้ช่วงนี้</button></div></div>`
  const P = $('pop').querySelector('.rpop')
  P.addEventListener('input', rangeBars)
  P.addEventListener('click', (e) => { const m = e.target.closest('[data-rmon]'); if (!m) return; e.stopPropagation(); const [y, mm] = m.dataset.rmon.split('-').map(Number), end = iso(new Date(y, mm, 0)); $('r-from').value = `${m.dataset.rmon}-01`; $('r-to').value = end < iso(TODAY) ? end : iso(TODAY); rangeBars() })
  rangeBars()
}
function setRange(from, to) {
  if (from > to) [from, to] = [to, from]
  S.range = { from, to }; S.year = from.slice(0, 4); $('pop').innerHTML = ''; refresh()
  const b = $('rngb'); if (b) b.outerHTML = rangeBtn()
}
const filterBtn = () => `<button class="btn fbtn" id="fbtn" data-act="filter" aria-haspopup="dialog"><span class="bars" aria-hidden="true"><i></i><i></i><i></i></span>ตัวกรอง<span id="fbadge"></span></button>`

/* ---- rolling digits ---- */
const ODO = {}
const odo = (n, key) => `<span class="odo" data-odo="${n}" data-ok="${esc(key)}" aria-label="${nf(n)}">${nf(n)}</span>`
function rollAll(root) {
  root.querySelectorAll('[data-odo]').forEach((el, idx) => {
    const n = Number(el.dataset.odo), key = el.dataset.ok, to = nf(n), from = nf(ODO[key] ?? 0)
    ODO[key] = n
    if (calm()) { el.textContent = to; return }
    const L = Math.max(to.length, from.length), F = from.padStart(L, ' '), T = to.padStart(L, ' ')
    let html = ''
    for (let i = 0; i < L; i++) {
      if (T[i] === ' ') continue
      if (!/\d/.test(T[i])) { html += `<span>${T[i]}</span>`; continue }
      const a = /\d/.test(F[i]) ? +F[i] : 0
      html += `<span class="dg"><span class="col" data-to="${T[i]}" style="transform:translateY(${-a * 1.25}em);transition-delay:${(L - i) * 25}ms">${[...'0123456789'].map((c) => `<span>${c}</span>`).join('')}</span></span>`
    }
    el.innerHTML = html
  })
  void root.offsetWidth
  root.querySelectorAll('.odo .col').forEach((c) => (c.style.transform = `translateY(${-c.dataset.to * 1.25}em)`))
}

/* ---- morph: redraw a card body with new figures; sizes, colours and order tween from the old ---- */
function morph(root, fn) {
  const old = new Map(), pos = new Map()
  root.querySelectorAll('[data-k]').forEach((e) => old.set(e.dataset.k, e.getAttribute('style') || ''))
  root.querySelectorAll('[data-flip]').forEach((e) => pos.set(e.dataset.flip, e.getBoundingClientRect().top))
  fn()
  root.classList.add('morph')
  const els = [...root.querySelectorAll('[data-k]')].filter((e) => old.has(e.dataset.k))
  els.forEach((e) => { e._n = e.getAttribute('style') || ''; e.setAttribute('style', old.get(e.dataset.k)) })
  const flips = [...root.querySelectorAll('[data-flip]')]
  flips.forEach((e) => { const p = pos.get(e.dataset.flip); if (p == null) { e.classList.add('new'); return } const dy = p - e.getBoundingClientRect().top; if (dy) { e.style.transform = `translateY(${dy}px)`; e.style.transition = 'none' } })
  void root.offsetWidth
  els.forEach((e) => e.setAttribute('style', e._n))
  flips.forEach((e) => { if (e.style.transform) { e.style.transition = 'transform .6s var(--ease)'; e.style.transform = '' } })
  root.querySelectorAll('li.new').forEach((e) => { e.style.animation = 'fade .4s var(--ease)' })
}
const spark = (v, k) => { const m = Math.max(1, ...v), X = (i) => (i * 100) / Math.max(1, v.length - 1), Y = (n) => 30 - (n / m) * 28
  return `<svg class="spark" viewBox="0 0 100 32" preserveAspectRatio="none"><path data-k="${k}" vector-effect="non-scaling-stroke" style="d:path('${v.map((n, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(n).toFixed(1)}`).join(' ')}')"/></svg>` }

/* ================= overview ================= */
const shiftY = (d, n) => `${+d.slice(0, 4) + n}${d.slice(4)}`
// a date range replaces the year; the year before it is the same range a year earlier
const inPeriod = (r, yr = S.year) => { if (S.range) { const n = (+(yr || S.year)) - (+S.year); return r.acceptDate >= shiftY(S.range.from, n) && r.acceptDate <= shiftY(S.range.to, n) } return !yr || r.acceptDate.startsWith(yr) }
const rangeText = () => { const [a, b] = [S.range.from, S.range.to].map((d) => { const [y, m, dd] = d.split('-'); return [+dd, MON[m - 1], String(be(y)).slice(2)] }); return a[2] === b[2] ? `${a[0]} ${a[1]} – ${b[0]} ${b[1]} ${b[2]}` : `${a.join(' ')} – ${b.join(' ')}` }
const scope = (yr = S.year) => REC.filter((r) => inPeriod(r, yr) && (!S.district || r.district === S.district) && passF(r))
const monthsSeries = (list, f = () => true) => {
  const keys = S.year ? MON.map((_, i) => `${S.year}-${String(i + 1).padStart(2, '0')}`) : YEARS.flatMap((y) => MON.map((_, i) => `${y}-${String(i + 1).padStart(2, '0')}`))
  const c = countBy(list.filter(f), (r) => r.acceptDate.slice(0, 7)); return keys.filter((k) => k <= iso(TODAY).slice(0, 7)).map((k) => c.get(k) || 0)
}
const st3 = (l) => [l.filter((r) => r.state === 'ยุติ').length, l.filter((r) => r.state === 'ระหว่างดำเนินการ').length, l.filter((r) => r.state === 'รอรับเรื่อง').length]

const openOf = (o) => REC.filter((r) => r.officer === o && r.state !== 'ยุติ')
const loadMap = () => countBy(REC.filter((r) => r.state !== 'ยุติ'), (r) => r.officer)
function workload() {
  const rows = OFFICERS.filter((o) => !S.off.has(o) && !HIDDEN.has(o)).map((o) => { const l = openOf(o); return { o, n: l.length, w: l.filter((r) => r.state === 'รอรับเรื่อง').length, p: l.filter((r) => r.state === 'ระหว่างดำเนินการ').length, late: l.filter(isLate).length } }).sort((a, b) => b.n - a.n)
  const mx = Math.max(1, ...rows.map((x) => x.n)), lo = Math.min(...rows.map((x) => x.n))
  return `<section class="card wlcard"><div class="card-h"><h2>งานค้างรายเจ้าหน้าที่</h2><span>เรื่องที่ยังไม่ยุติ ทุกปี · กดเพื่อดูรายการ</span></div>
    <ol class="wl">${rows.map((x, i) => `<li data-offjump="${esc(x.o)}" data-flip="w:${esc(x.o)}"><span class="nm">${esc(x.o)}</span>
      <span class="bar" data-k="w:${esc(x.o)}" style="width:${(x.n / mx) * 100}%"><i data-k="w:${esc(x.o)}p" style="--i:${i};flex-grow:${x.p};background:var(--prog)"></i><i data-k="w:${esc(x.o)}w" style="--i:${i};flex-grow:${x.w};background:var(--wait)"></i></span>
      <b>${odo(x.n, 'w:' + x.o)}</b></li>`).join('')}</ol></section>`
}
function overviewBody() {
  const y = S.year, all = !y, cut = Number(y) === TODAY.getFullYear() ? iso(TODAY).slice(5) : '12-31'
  const cur = scope(), prevAll = all ? [] : scope(String(y - 1)), prev = prevAll.filter((r) => r.acceptDate.slice(5) <= cut)
  const [closed, prog, waiting] = st3(cur), open = prog + waiting, late = cur.filter(isLate).length
  const d = cur.length - prev.length, dp = pct(Math.abs(d), prev.length)
  const cols = all ? YEARS.map((yy) => { const l = cur.filter((r) => r.acceptDate.startsWith(yy)); return { k: 'y' + yy, l: String(be(yy)), n: l.length, s: st3(l), p: null, fut: false } })
    : MON.map((m, i) => { const mm = String(i + 1).padStart(2, '0'), l = cur.filter((r) => r.acceptDate.slice(5, 7) === mm); return { k: 'm' + i, l: m, n: l.length, s: st3(l),
      p: prevAll.filter((r) => r.acceptDate.slice(5, 7) === mm).length, fut: Number(y) === TODAY.getFullYear() && i > TODAY.getMonth() } })
  const max = Math.max(1, ...cols.map((c) => Math.max(c.n, c.p || 0)))
  const types = TYPES.map((t) => { const c = cur.filter((r) => r.type === t).length, p = prev.filter((r) => r.type === t).length; return { t, c, p, ch: all || !p ? null : Math.round(((c - p) / p) * 100) } }).filter((x) => x.c).sort((a, b) => b.c - a.c)
  const tmax = Math.max(1, ...types.map((x) => x.c))
  const areas = S.district ? SUBS[S.district] : DISTRICTS, areaOf = (r) => (S.district ? r.subDistrict : r.district)
  const dist = areas.map((n) => { const l = cur.filter((r) => areaOf(r) === n); return { n, all: l.length, s: st3(l), late: l.filter(isLate).length } }).filter((x) => x.all).sort((a, b) => b.all - a.all), distTop = firstN('o:dist', dist, 8)
  const dmax = Math.max(1, ...dist.map((x) => x.all))
  const oldest = cur.filter((r) => r.state !== 'ยุติ').sort((a, b) => a.acceptDate.localeCompare(b.acceptDate)).slice(0, 6)
  const rising = types.filter((x) => x.p >= 10 && x.ch !== null).sort((a, b) => b.ch - a.ch)[0]
  const worst = dist.filter((x) => x.all >= 20).sort((a, b) => a.s[0] / a.all - b.s[0] / b.all)[0]
  const lateD = [...dist].sort((a, b) => b.late - a.late)[0], pre = S.district ? 'ต.' : 'อ.'
  const notes = [
    rising ? [TC[rising.t], `<b>${esc(rising.t)}</b> ${rising.ch >= 0 ? 'เพิ่มขึ้น' : 'ลดลง'} <b class="num">${Math.abs(rising.ch)}%</b> จากช่วงเดียวกันปีก่อน`] : types[0] && [TC[types[0].t], `<b>${esc(types[0].t)}</b> มากที่สุด <b class="num">${pct(types[0].c, cur.length)}%</b> ของทั้งหมด`],
    worst && ['var(--prog)', `<b>${pre}${esc(worst.n)}</b> ยุติแล้วน้อยที่สุด <b class="num">${pct(worst.s[0], worst.all)}%</b> ของ ${nf(worst.all)} เรื่อง`],
    late && lateD && ['var(--late)', `เรื่องเกิน ${LATE} วัน <b class="num">${nf(late)}</b> เรื่อง มากที่สุดที่ <b>${pre}${esc(lateD.n)}</b> (${nf(lateD.late)})`],
  ].filter(Boolean)
  const kpi = (i, c, jump, label, right, v, sub, series, cls = '') => `<button class="kpi ${cls}" style="--i:${i};--c:${c}" data-jump="${jump}">
      <span class="l">${label}<span class="num">${right}</span></span>
      <span class="v num">${odo(v, 'k' + i)}</span><span class="d">${sub}</span>${spark(series, 'sp' + i)}</button>`
  const seg3 = (s, k) => `<div class="w" data-k="${k}w" style="flex-grow:${s[2]}"></div><div class="p" data-k="${k}p" style="flex-grow:${s[1]}"></div><div class="c" data-k="${k}c" style="flex-grow:${s[0]}"></div>`
  return `
  <div class="kpis">
    ${kpi(0, 'var(--ink-2)', '', 'รับเรื่อง', all ? '' : `<span class="${d > 0 ? 'up' : 'down'}">${d >= 0 ? '▲' : '▼'} ${dp}%</span>`, cur.length, all ? `${YEARS.length} ปี` : `ปีก่อนช่วงเดียวกัน ${nf(prev.length)}`, monthsSeries(cur))}
    ${kpi(1, 'var(--done)', 'ยุติ', 'ยุติแล้ว', `${pct(closed, cur.length)}%`, closed, `จาก ${nf(cur.length)} เรื่อง`, monthsSeries(cur, (r) => r.state === 'ยุติ'))}
    ${kpi(2, 'var(--prog)', 'open', 'ยังไม่ยุติ', `${pct(open, cur.length)}%`, open, `รอรับ ${nf(waiting)} · ดำเนินการ ${nf(prog)}`, monthsSeries(cur, (r) => r.state !== 'ยุติ'))}
    ${kpi(3, 'var(--late)', 'late', `เกิน ${LATE} วัน`, `${pct(late, open)}%`, late, 'ของเรื่องที่ยังไม่ยุติ', monthsSeries(cur, isLate), 'late')}
  </div>
  ${(INSIGHTS = notes, '')}
  <div class="grid g-main" style="margin-bottom:12px">
    <section class="card">
      <div class="card-h"><h2>${all ? 'รับเรื่องรายปี' : 'รับเรื่องรายเดือน'}</h2></div>
      <div class="months" style="grid-template-columns:repeat(${cols.length},1fr)">${cols.map((c, i) => { const h = c.fut ? 0 : (c.n / max) * 100
        return `<div class="mcol" data-tip="${c.l} · <b>${nf(c.n)}</b> เรื่อง · ยุติ ${nf(c.s[0])} · ดำเนินการ ${nf(c.s[1])} · รอรับ ${nf(c.s[2])}${c.p != null ? ` · ปีก่อน ${nf(c.p)}` : ''}" style="--i:${i}">
          ${c.fut ? '' : `<span class="n" data-k="${c.k}n" style="bottom:calc(${h}% + 4px)">${odo(c.n, c.k)}</span>`}
          <div class="stack" data-k="${c.k}s" style="--i:${i};height:${h}%">${seg3(c.s, c.k)}</div>
          ${c.p != null ? `<div class="prev" data-k="${c.k}pv" style="bottom:${(c.p / max) * 100}%"></div>` : ''}</div>` }).join('')}</div>
      <div class="mlabels" style="grid-template-columns:repeat(${cols.length},1fr)">${cols.map((c) => `<span>${c.l}</span>`).join('')}</div>
      <div class="legend"><span><i style="background:var(--done)"></i>ยุติ</span><span><i style="background:var(--prog)"></i>ระหว่างดำเนินการ</span><span><i style="background:var(--wait)"></i>รอรับเรื่อง</span>${all ? '' : `<span><i class="dash"></i>ปี ${be(y - 1)}</span>`}</div>
    </section>
    <section class="card">
      <div class="card-h"><h2>ประเภทเรื่อง</h2><span>${all ? 'สัดส่วน' : 'เทียบปีก่อน'}</span></div>
      <ol class="rank">${firstN('o:types', types, 8).map((x, i) => `<li data-flip="t:${esc(x.t)}"><span class="nm"><span class="sw" style="background:${TC[x.t]}"></span>${esc(x.t)}</span><b>${odo(x.c, 't:' + x.t)}</b>
        <span class="chg ${x.ch > 0 ? 'up' : x.ch < 0 ? 'down' : ''}">${x.ch === null ? (all ? `${pct(x.c, cur.length)}%` : '—') : `${x.ch > 0 ? '+' : ''}${x.ch}%`}</span>
        <span class="bar"><i data-k="t:${esc(x.t)}" style="--i:${i};width:${(x.c / tmax) * 100}%;background:${TC[x.t]}"></i></span></li>`).join('')}</ol>
      ${moreBtn('o:types', types.length - 8)}
    </section>
  </div>
  <div class="grid g-3">
    <section class="card">
      <div class="card-h"><h2>${S.district ? 'รายตำบล' : 'รายอำเภอ'}</h2><span>ยุติแล้ว</span></div>
      <ol class="rank">${distTop.map((x, i) => `<li data-flip="d:${esc(x.n)}" ${S.district ? '' : `data-go-area="${esc(x.n)}"`}><span class="nm">${esc(x.n)}</span><b>${odo(x.all, 'd:' + x.n)}</b><span class="chg">${pct(x.s[0], x.all)}%</span>
        <span class="bar" data-k="d:${esc(x.n)}" style="width:${(x.all / dmax) * 100}%"><i data-k="d:${esc(x.n)}c" style="--i:${i};flex-grow:${x.s[0]};background:var(--done)"></i><i data-k="d:${esc(x.n)}p" style="--i:${i};flex-grow:${x.s[1]};background:var(--prog)"></i><i data-k="d:${esc(x.n)}w" style="--i:${i};flex-grow:${x.s[2]};background:var(--wait)"></i></span></li>`).join('')}</ol>
      ${moreBtn('o:dist', dist.length - distTop.length)}
    </section>
    <section class="card">
      <div class="card-h"><h2>ประเภท × อำเภอ</h2>${densLegend(cur)}</div>
      ${heatHTML(cur, full('o:heat') ? 99 : 7)}
      ${moreBtn('o:heat', types.length - 7)}
    </section>
    <section class="card">
      <div class="card-h"><h2>ค้างนานที่สุด</h2><span>วัน</span></div>
      <ol class="old">${oldest.map((r) => `<li><button data-open="${r.keyId}"><span class="id">${r.id}</span><span class="tp">${esc(r.topic)}<small>${esc(r.district)} · ${esc(r.state)}</small></span><span class="days">${days(r.acceptDate)}</span></button></li>`).join('') || '<li class="empty">ไม่มีเรื่องค้าง</li>'}</ol>
    </section>
  </div>
  ${workload()}`
}

/* ================= statistics (map + breakdowns) ================= */
const BOX_ALL = [14, 8, 846, 896]
function geoBox(d) {
  const n = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number), xs = n.filter((_, i) => i % 2 === 0), ys = n.filter((_, i) => i % 2 === 1)
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), pad = Math.max(x1 - x0, y1 - y0) * .05
  return [x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad]
}
let lastBox = BOX_ALL
// the point inside a shape farthest from its edges (a label sits there, not on a border); cached per path
const POLE = new Map()
function pole(d) {
  if (POLE.has(d)) return POLE.get(d)
  const rings = d.split(/(?=M)/).map((x) => { const n = (x.match(/-?\d+(\.\d+)?/g) || []).map(Number), r = []; for (let i = 0; i + 1 < n.length; i += 2) r.push([n[i], n[i + 1]]); return r }).filter((r) => r.length > 2)
  const area = (r) => Math.abs(r.reduce((a, [x, y], i) => { const [u, v] = r[(i + 1) % r.length]; return a + x * v - u * y }, 0) / 2)
  const ring = rings.sort((a, b) => area(b) - area(a))[0]
  const inside = (x, y) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c } return c }
  const edge = (x, y) => { let m = Infinity; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [ax, ay] = ring[j], [bx, by] = ring[i], dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0, ex = ax + t * dx - x, ey = ay + t * dy - y; m = Math.min(m, ex * ex + ey * ey) } return Math.sqrt(m) }
  const xs = ring.map((q) => q[0]), ys = ring.map((q) => q[1])
  let best = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, 0]
  let [x0, y0, w, h] = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]
  for (let pass = 0; pass < 3; pass++) {
    const N = 16
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) { const x = x0 + (w * i) / N, y = y0 + (h * j) / N; if (!inside(x, y)) continue; const r = edge(x, y); if (r > best[2]) best = [x, y, r] }
    w /= 4; h /= 4; x0 = best[0] - w / 2; y0 = best[1] - h / 2
  }
  POLE.set(d, best); return best
}
// a label only where it fits; Thai marks above and below take no width
const glyphs = (t) => t.replace(/[ัิ-ฺ็-๎]/g, '').length
function mapLabel(t, d, fs, minFs, weight) {
  const [x, y, r] = pole(d); let f = fs
  while (f > minFs && glyphs(t) * f * .56 > r * 2.1) f -= .5
  if (glyphs(t) * f * .56 > r * 2.4) return ''
  return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" style="font-size:${f.toFixed(1)}px;font-weight:${weight};stroke-width:${(f / 5).toFixed(2)}px">${esc(t)}</text>`
}
// one colour for density grids: darker = more, the same scale as the map
const densLegend = (list) => { const mx = Math.max(1, ...countBy(list, (r) => r.type + '|' + r.district).values()); return `<span class="dens" aria-label="สีเข้มคือมาก 0 ถึง ${nf(mx)} เรื่อง"><span class="num">0</span><i style="background:linear-gradient(90deg,${[0, .25, .5, .75, 1].map((a) => ramp(.06 + .94 * a)).join(',')})"></i><span class="num">${nf(mx)}</span></span>` }
function heatHTML(list, limit = 99) {
  const m = countBy(list, (r) => r.type + '|' + r.district), gmax = Math.max(1, ...m.values())
  const tc = countBy(list, (r) => r.type), types = TYPES.filter((t) => tc.get(t)).sort((a, b) => tc.get(b) - tc.get(a)).slice(0, limit)
  return `<div class="heat" style="grid-template-columns:minmax(110px,1.5fr) repeat(${DISTRICTS.length},minmax(0,1fr)) 48px">
    <span></span>${DISTRICTS.map((n) => `<span class="hh" title="${n}">${n.replace('เมืองนครปฐม', 'เมือง')}</span>`).join('')}<span class="hh" style="text-align:right">รวม</span>
    ${types.map((t, j) => `<span class="hl" title="${esc(t)}"><span class="tdot" style="background:${TC[t]};margin:0"></span>${esc(t)}</span>${DISTRICTS.map((n, k) => {
      const v = m.get(t + '|' + n) || 0, a = v / gmax
      return `<span class="cell" data-k="h${esc(t)}_${k}" data-tip="${esc(t)} · อ.${n} <b>${nf(v)}</b>" style="--i:${j * 8 + k};background-color:${v ? ramp(.06 + .94 * a) : 'var(--empty)'};color:${a > .42 ? onRamp() : 'var(--t2)'}">${v || ''}</span>` }).join('')}<span class="sum">${nf(tc.get(t))}</span>`).join('')}</div>`
}
// counts with closed, for the totals and the PDF value pickers
const shown = (key, n) => key !== 'subDistricts' ? n || 'ไม่ระบุ' : n.trim() === '·' ? 'ไม่ระบุ' : n.startsWith(' · ') ? `ไม่ระบุตำบล · อ.${n.slice(3)}` : n.endsWith(' · ') ? `${n.slice(0, -3)} · ไม่ระบุอำเภอ` : n.replace(' · ', ' · อ.')
const FIELD = { types: 'type', subTypes: 'subType', districts: 'district', subDistricts: (r) => `${r.subDistrict} · ${r.district}`, channels: 'channel', states: 'state', officers: 'officer' }
function counts(list, key) {
  const f = FIELD[key], m = new Map()
  for (const r of list) { const k = typeof f === 'function' ? f(r) : r[f], o = m.get(k) || { n: 0, c: 0 }; o.n++; if (r.state === 'ยุติ') o.c++; m.set(k, o) }
  let out = [...m].map(([name, o]) => ({ name, count: o.n, closed: o.c }))
  if (key === 'officers') out = out.filter((r) => !S.off.has(r.name) && !HIDDEN.has(r.name))
  return out.sort((a, b) => b.count - a.count)
}
// [key, title, what a click on a row does, how many rows]
const TOT = [['types', 'ตามประเภท', 'type'], ['subTypes', 'ตามประเภทย่อย', 'q', 10], ['districts', 'ตามอำเภอ', 'district'], ['subDistricts', 'ตามตำบล', 'sub', 10], ['channels', 'ตามช่องทาง', 'channel'], ['states', 'ตามสถานะ', 'state'], ['officers', 'ตามเจ้าหน้าที่', 'officer']]
// a shortened list ends in a button that opens the whole of it (S.exp); the PDF always prints it whole
const full = (k) => !!PRINT || S.exp.has(k)
const moreBtn = (k, n) => S.exp.has(k) ? `<button class="more" data-more="${k}" aria-expanded="true">ย่อรายการ</button>` : n > 0 ? `<button class="more" data-more="${k}" aria-expanded="false">ดูทั้งหมด (อีก ${nf(n)} รายการ)</button>` : ''
const firstN = (k, l, n) => (full(k) ? l : l.slice(0, n))
function totBlock(list, [key, title, act, limit]) {
  const all = counts(list, key), only = PRINT?.[key], rows = only ? all.filter((r) => only.has(r.name)) : firstN('t:' + key, all, limit), max = Math.max(1, ...rows.map((r) => r.count)), rest = all.slice(rows.length)
  return `<section class="card ${S.exp.has('t:' + key) ? 'wide' : ''}" data-part="t:${key}"><div class="card-h"><h2>${title}</h2><span>${nf(all.length)} รายการ</span></div><ol class="rank">${rows.map((r, i) => {
    const color = key === 'types' ? TC[r.name] : key === 'states' ? SC[r.name][0] : 'var(--ink-2)'
    const name = shown(key, r.name), k = `${key}:${esc(r.name)}`
    const click = act === 'district' ? `data-go-area="${esc(r.name)}"` : act === 'sub' ? `data-subq="${esc(r.name.split(' · ')[0])}"` : act === 'q' ? `data-subq="${esc(r.name)}"`
      : `data-pickf="${act}" data-fv="${esc(r.name)}" aria-current="${S.f[act].includes(r.name)}"`
    return `<li data-flip="${k}" ${click} data-tip="${esc(name)} · <b>${nf(r.count)}</b> เรื่อง"><span class="nm">${key === 'types' || key === 'states' ? `<span class="sw" style="background:${color}"></span>` : ''}${esc(name)}</span><b>${odo(r.count, k)}</b><span class="chg">${pct(r.count, list.length)}%</span>
      <span class="bar" data-k="${k}" style="width:${(r.count / max) * 100}%"><i data-k="${k}c" style="--i:${i};flex-grow:1;background:${color}"></i></span></li>` }).join('')}</ol>
    ${PRINT ? '' : moreBtn('t:' + key, rest.length)}</section>`
}
// the same totals as a donut: the pointed slice pops out and the middle shows its numbers
function donutBlock(list, [key, title, act, limit]) {
  const all = counts(list, key), n = full('t:' + key) ? all.length : Math.min(limit || 8, all.length), rows = all.slice(0, n), rest = all.slice(n), total = list.length || 1
  if (rest.length) rows.push({ name: `อื่น ๆ (${nf(rest.length)})`, count: rest.reduce((a, r) => a + r.count, 0), other: true })
  const col = (r, i) => r.other ? 'var(--line2)' : key === 'types' ? TC[r.name] : key === 'states' ? SC[r.name][0] : ramp(.95 - (.78 * i) / Math.max(1, n - 1))
  const P = (r, a) => `${(100 + r * Math.cos(a)).toFixed(2)},${(100 + r * Math.sin(a)).toFixed(2)}`
  let a = -Math.PI / 2
  const segs = rows.map((r, i) => {
    const sweep = (r.count / total) * Math.PI * 2, gap = rows.length > 1 ? .012 : 0, a0 = a + gap, a1 = a + sweep - gap, mid = a + sweep / 2; a += sweep
    const big = a1 - a0 > Math.PI ? 1 : 0, nm = r.other ? r.name : shown(key, r.name)
    const click = r.other ? '' : act === 'district' ? `data-go-area="${esc(r.name)}"` : act === 'sub' ? `data-subq="${esc(r.name.split(' · ')[0])}"` : act === 'q' ? `data-subq="${esc(r.name)}"` : `data-pickf="${act}" data-fv="${esc(r.name)}"`
    return { r, i, nm, click, color: col(r, i), mid, d: sweep >= Math.PI * 2 - .001 ? `M${P(80, -Math.PI / 2)} A80,80 0 1 1 ${P(80, Math.PI * 1.5 - .001)} L${P(52, Math.PI * 1.5 - .001)} A52,52 0 1 0 ${P(52, -Math.PI / 2)} Z` : `M${P(80, a0)} A80,80 0 ${big} 1 ${P(80, a1)} L${P(52, a1)} A52,52 0 ${big} 0 ${P(52, a0)} Z` }
  })
  const info = (x) => `data-dn="${esc(x.nm)}" data-dv="${nf(x.r.count)}" data-dp="${pct(x.r.count, total)}%"`
  return `<section class="card dcard ${S.exp.has('t:' + key) ? 'wide' : ''}"><div class="card-h"><h2>${title}</h2><span>${nf(all.length)} รายการ</span></div>
    <div class="donut" data-total="${nf(list.length)}">
      <svg viewBox="0 0 200 200" role="img" aria-label="${esc(title)}">${segs.map((x) => `<path class="dseg" ${x.click} data-dk="${x.i}" ${info(x)} d="${x.d}" style="--i:${x.i};fill:${x.color};--px:${(Math.cos(x.mid) * 7).toFixed(1)}px;--py:${(Math.sin(x.mid) * 7).toFixed(1)}px"/>`).join('')}</svg>
      <div class="dc" aria-live="polite"><b class="num">${nf(list.length)}</b><span>เรื่อง</span></div>
      <ol class="dl">${segs.map((x) => `<li data-dk="${x.i}" ${x.click} ${info(x)}><i style="background:${x.color}"></i><span class="nm">${esc(x.nm)}</span><b class="num">${nf(x.r.count)}</b><span class="pc num">${pct(x.r.count, total)}%</span></li>`).join('')}</ol>
    </div>${moreBtn('t:' + key, rest.length)}</section>`
}
document.addEventListener('mouseover', (e) => {
  const t = e.target.closest?.('.donut [data-dk]'), box = e.target.closest?.('.donut')
  document.querySelectorAll('.donut.hl').forEach((d) => { if (d !== box || !t) { d.classList.remove('hl'); d.querySelectorAll('.on').forEach((x) => x.classList.remove('on')); const c = d.querySelector('.dc'); c.classList.remove('sel'); c.innerHTML = `<b class="num">${esc(d.dataset.total)}</b><span>เรื่อง</span>` } })
  if (!t) return
  box.classList.add('hl'); box.querySelectorAll('[data-dk]').forEach((x) => x.classList.toggle('on', x.dataset.dk === t.dataset.dk))
  const c = box.querySelector('.dc'); c.classList.add('sel'); c.innerHTML = `<b class="num">${esc(t.dataset.dv)}</b><span class="dn">${esc(t.dataset.dn)}</span><span class="dp num">${esc(t.dataset.dp)}</span>`
})
// smooth line through the month points (Catmull-Rom as cubic Béziers)
function smooth(p) {
  if (p.length < 2) return p.length ? `M${p[0][0]},${p[0][1]}` : 'M0,100'
  let d = `M${p[0][0].toFixed(1)},${p[0][1].toFixed(1)}`
  for (let i = 0; i < p.length - 1; i++) { const a = p[i - 1] || p[i], b = p[i], c = p[i + 1], e = p[i + 2] || c
    d += ` C${(b[0] + (c[0] - a[0]) / 6).toFixed(1)},${(b[1] + (c[1] - a[1]) / 6).toFixed(1)} ${(c[0] - (e[0] - b[0]) / 6).toFixed(1)},${(c[1] - (e[1] - b[1]) / 6).toFixed(1)} ${c[0].toFixed(1)},${c[1].toFixed(1)}` }
  return d
}
function statsBody(L) {
  const list = L || scope(), one = S.district, level = one ? 'sub' : S.mapLevel, tot = list.length
  const [closed, prog, waiting] = st3(list), prevL = S.year ? scope(String(S.year - 1)) : []
  const last = S.year && +S.year === TODAY.getFullYear() ? TODAY.getMonth() : 11
  /* KPIs: the main program's four figures; each one opens the ledger already filtered */
  const tile = (i, jump, label, v, color, sub, extra = '') => `<button class="kpi" style="--i:${i};--c:${color}" data-jump="${jump}"><span class="l">${label}<span class="num">${i ? pct(v, tot) + '%' : ''}</span></span><span class="v num">${odo(v, 's' + i)}</span><span class="d">${sub}</span>${extra}</button>`
  const kbar = `<div class="kbar">${[[closed, 'var(--done)', 'c'], [prog, 'var(--prog)', 'p'], [waiting, 'var(--wait)', 'w']].map(([v, c, k]) => `<i data-k="kb${k}" style="flex-grow:${v};background:${c}"></i>`).join('')}</div>`
  /* volume: by month or by year */
  const byYear = S.bars === 'year', pool = REC.filter((r) => (!S.district || r.district === S.district) && passF(r))
  const cols = byYear ? YEARS.map((y) => { const l = pool.filter((r) => r.acceptDate.startsWith(y)); return { k: 'vy' + y, l: String(be(y)), s: st3(l), n: l.length, strong: y === S.year } })
    : MON.map((m, i) => { const l = list.filter((r) => +r.acceptDate.slice(5, 7) === i + 1); return { k: 'vm' + i, l: m, s: st3(l), n: l.length, fut: i > last, strong: false } })
  const vmax = Math.max(1, ...cols.map((c) => c.n))
  /* trend per type, this year against the last */
  const byT = (l, t) => { const a = Array(12).fill(0); for (const r of l) if (r.type === t) a[+r.acceptDate.slice(5, 7) - 1]++; return a }
  const trends = TYPES.map((t) => { const cur = byT(list, t); return { t, cur, pv: S.year ? byT(prevL, t) : null, total: cur.reduce((a, b) => a + b, 0) } }).filter((x) => x.total).sort((a, b) => b.total - a.total)
  const X = (i) => (i * 200) / 11
  /* map */
  const ml = S.mapType ? list.filter((r) => r.type === S.mapType) : list, hue = S.mapType ? TC[S.mapType] : null
  const shade = (a) => (hue ? `color-mix(in srgb, ${hue} ${Math.round(10 + 90 * a)}%, var(--card))` : ramp(.08 + .92 * a))
  const subC = countBy(ml, (r) => `${r.subDistrict} · ${r.district}`), disC = countBy(ml, (r) => r.district)
  const cells = Object.entries(GEO_SHAPES.cells).map(([key, path]) => { const [t, d] = key.split(' · '); return { key, t, d, path } }).filter((c) => !one || c.d === one)
  const val = (c) => (level === 'district' ? disC.get(c.d) : subC.get(c.key)) || 0
  const max = Math.max(1, ...cells.map(val))
  const box = one ? geoBox(GEO_SHAPES.districts[one]) : BOX_ALL, k = box[2] / 846
  const labels = one ? cells.map((c) => mapLabel(c.t, c.path, 14 * k, 8 * k, 500)).join('')
    : level === 'sub' ? cells.map((c) => (PRINT ? mapLabel(c.t, c.path, 12, 10, 500) : mapLabel(c.t, c.path, 9, 6.5, 500))).join('') // on paper: only the names big enough to read
    : DISTRICTS.map((d) => mapLabel(d, GEO_SHAPES.districts[d], 15, 11, 600)).join('')
  const rows = level === 'district' ? DISTRICTS.map((d) => [d, disC.get(d) || 0, d]) : cells.map((c) => [one ? c.t : `${c.t} · ${c.d}`, val(c), c.d])
  rows.sort((a, b) => b[1] - a[1])
  const rmax = Math.max(1, rows[0]?.[1] || 0), ranked = rows.filter((r, i) => r[1] || i < 12), top = firstN('map', ranked, 12), tcount = countBy(list, (r) => r.type)
  return `
  <div class="skpis" data-part="kpis">
    ${tile(0, '', 'เรื่องทั้งหมด', tot, 'var(--ink-2)', S.district ? `อ.${esc(S.district)}` : 'ทุกอำเภอ', kbar)}
    ${tile(1, 'ยุติ', 'ยุติแล้ว', closed, 'var(--done)', 'ของทั้งหมด')}
    ${tile(2, 'ระหว่างดำเนินการ', 'ระหว่างดำเนินการ', prog, 'var(--prog)', 'ของทั้งหมด')}
    ${tile(3, 'รอรับเรื่อง', 'รอรับเรื่อง', waiting, 'var(--wait)', 'ของทั้งหมด')}
  </div>
  <div class="grid g-map" data-part="map">
    <section class="card">
      <div class="card-h">
        <div class="crumb">${one ? `<button data-act="province">จังหวัดนครปฐม</button><span>/</span><b style="color:var(--fg)">อ.${esc(one)}</b>` : `<h2>ความหนาแน่น${level === 'district' ? 'รายอำเภอ' : 'รายตำบล'}</h2>`}</div>
        ${one ? '' : `<div class="seg" data-seg="lvl" role="group" aria-label="ระดับ">${[['district', 'อำเภอ'], ['sub', 'ตำบล']].map(([v, l]) => `<button data-set="mapLevel" data-v="${v}" aria-pressed="${S.mapLevel === v}">${l}</button>`).join('')}</div>`}
      </div>
      <div class="gtypes" role="group" aria-label="ประเภทบนแผนที่"><button class="gt" data-set="mapType" data-v="" aria-pressed="${!S.mapType}" style="--c:var(--ink)"><i></i>ทุกประเภท<b>${nf(tot)}</b></button>${TYPES.filter((t) => tcount.get(t)).sort((a, b) => tcount.get(b) - tcount.get(a)).map((t) => `<button class="gt" data-set="mapType" data-v="${esc(t)}" aria-pressed="${S.mapType === t}" style="--c:${TC[t]}"><i></i>${esc(t)}<b>${nf(tcount.get(t))}</b></button>`).join('')}</div>
      <svg class="geo" id="geo" viewBox="${lastBox.join(' ')}" role="img" aria-label="แผนที่จำนวนเรื่อง${level === 'district' ? 'รายอำเภอ' : 'รายตำบล'}">
        <path class="edge" d="${one ? GEO_SHAPES.districts[one] : Object.values(GEO_SHAPES.districts).join('')}" style="stroke-width:${(5 * k).toFixed(2)}"/>
        <g>${cells.map((c) => { const v = val(c), f = v ? shade(v / max) : 'var(--empty)'; return `<path class="cell" data-k="g${c.key}" d="${c.path}" data-cell="${esc(c.key)}" data-hov="${esc(level === 'district' ? c.d : '')}" data-tip="${esc(level === 'district' ? 'อ.' + c.d : `ต.${c.t} อ.${c.d}`)} <b>${nf(v)}</b> · ${pct(v, ml.length)}%" style="fill:${f};stroke:${f}"/>` }).join('')}</g>
        <path class="borders" d="${one ? GEO_SHAPES.districts[one] : Object.values(GEO_SHAPES.districts).join('')}" style="stroke-width:${(2.6 * k).toFixed(2)}"/>
        <path id="hov" d="M0,0" style="stroke-width:${(2 * k).toFixed(2)}"/>
        ${labels}</svg>
      <div class="ramp" style="margin-top:8px">น้อย ${[0, .25, .5, .75, 1].map((b) => `<i data-k="rp${b}" style="background:${shade(b)}"></i>`).join('')} มาก <span class="spacer"></span><span>${one ? 'กดตำบลเพื่อดูรายการ' : 'กดพื้นที่เพื่อซูม'}</span></div>
    </section>
    <section class="card">
      <div class="card-h"><h2>${level === 'district' ? 'อำเภอ' : 'ตำบล'}ที่มีเรื่องมากที่สุด</h2><span class="num">${nf(ml.length)} เรื่อง</span></div>
      <ol class="rank ${S.exp.has('map') ? 'scroll' : ''}">${top.map(([n, c, d], i) => `<li data-flip="a:${esc(n)}" data-go-area="${esc(d)}" ${one ? `data-sub="${esc(n)}"` : ''}><span class="nm">${esc(n)}</span><b>${odo(c, 'a:' + n)}</b><span class="chg">${pct(c, ml.length)}%</span>
        <span class="bar"><i data-k="a:${esc(n)}" style="--i:${i};width:${(c / rmax) * 100}%;background:${shade(.25 + .75 * c / rmax)}"></i></span></li>`).join('')}</ol>
      ${PRINT ? '' : moreBtn('map', ranked.length - top.length)}
    </section>
  </div>
  <section class="card" style="margin-bottom:12px" data-part="${byYear ? 'year' : 'month'}">
    <div class="card-h"><h2>${byYear ? 'เรื่องรับรายปี' : 'เรื่องรับรายเดือน'}</h2><div class="seg" data-seg="bars" role="group" aria-label="แสดงตาม">${[['month', 'รายเดือน'], ['year', 'รายปี']].map(([v, l]) => `<button data-set="bars" data-v="${v}" aria-pressed="${S.bars === v}">${l}</button>`).join('')}</div></div>
    <div class="months" style="grid-template-columns:repeat(${cols.length},1fr);height:200px">${cols.map((c, i) => { const h = c.fut ? 0 : (c.n / vmax) * 100
      return `<div class="mcol" data-tip="${c.l} · <b>${nf(c.n)}</b> เรื่อง · ยุติ ${nf(c.s[0])} · ดำเนินการ ${nf(c.s[1])} · รอรับ ${nf(c.s[2])}" style="--i:${i}">
        ${c.fut ? '' : `<span class="n" data-k="${c.k}n" style="bottom:calc(${h}% + 4px)${c.strong ? ';color:var(--fg);font-weight:600' : ''}">${odo(c.n, c.k)}</span>`}
        <div class="stack" data-k="${c.k}s" style="--i:${i};height:${h}%${c.strong ? ';box-shadow:0 0 0 2px var(--ink)' : ''}"><div class="w" data-k="${c.k}w" style="flex-grow:${c.s[2]}"></div><div class="p" data-k="${c.k}p" style="flex-grow:${c.s[1]}"></div><div class="c" data-k="${c.k}c" style="flex-grow:${c.s[0]}"></div></div></div>` }).join('')}</div>
    <div class="mlabels" style="grid-template-columns:repeat(${cols.length},1fr)">${cols.map((c) => `<span ${c.strong ? 'style="color:var(--fg);font-weight:600"' : ''}>${c.l}</span>`).join('')}</div>
    <div class="legend"><span><i style="background:var(--done)"></i>ยุติ</span><span><i style="background:var(--prog)"></i>ระหว่างดำเนินการ</span><span><i style="background:var(--wait)"></i>รอรับเรื่อง</span></div>
  </section>
  <section class="card" style="margin-bottom:12px" data-part="trend">
    <div class="card-h"><h2>แนวโน้มตามประเภทปัญหา</h2>${S.year ? `<span class="lg"><span><svg width="26" height="8" aria-hidden="true"><line x1="1" y1="4" x2="25" y2="4" class="l-now"/></svg>${be(S.year)}</span><span><svg width="26" height="8" aria-hidden="true"><line x1="1" y1="4" x2="25" y2="4" class="l-prev"/></svg>${be(S.year - 1)}</span></span>` : ''}</div>
    <div class="trends">${trends.map((x, j) => {
      const mx = Math.max(1, ...x.cur.slice(0, last + 1), ...(x.pv || [])), Y = (v) => 92 - (v / mx) * 78
      const d = smooth(x.cur.slice(0, last + 1).map((v, i) => [X(i), Y(v)]))
      const pt = x.pv ? x.pv.slice(0, last + 1).reduce((a, b) => a + b, 0) : 0, ch = x.pv && pt ? Math.round(((x.total - pt) / pt) * 100) : null
      const pkv = Math.max(...x.cur.slice(0, last + 1)), pk = x.cur.indexOf(pkv), gi = TYPES.indexOf(x.t)
      return `<div class="trend" data-flip="tr:${esc(x.t)}" style="--c:${TC[x.t]}">
        <div class="t-h"><span class="sw" style="background:${TC[x.t]}"></span><span class="t-n">${esc(x.t)}</span><span class="t-s">${pct(x.total, tot)}%</span></div>
        <div class="t-v"><b class="num">${odo(x.total, 'tr' + x.t)}</b>${ch === null ? '' : `<span class="${ch > 0 ? 'up' : ch < 0 ? 'down' : ''}">${ch > 0 ? '▲' : ch < 0 ? '▼' : '='} ${Math.abs(ch)}%</span>`}</div>
        <div class="t-plot"><svg viewBox="0 0 200 100" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="tg${gi}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${TC[x.t]}" stop-opacity=".28"/><stop offset="1" stop-color="${TC[x.t]}" stop-opacity="0"/></linearGradient></defs>
          ${x.pv ? `<path class="pv" data-k="tpv${esc(x.t)}" style="d:path('${smooth(x.pv.map((v, i) => [X(i), Y(v)]))}')"/>` : ''}
          <path data-k="tar${esc(x.t)}" fill="url(#tg${gi})" style="d:path('${d} L${X(last).toFixed(1)},100 L0,100 Z')"/><path class="ln" data-k="tln${esc(x.t)}" style="d:path('${d}')"/></svg>
          <span class="pk" style="left:${X(pk) / 2}%;top:${Y(pkv)}%">${nf(pkv)}</span>
          ${x.cur.map((v, i) => `<span class="hit" style="left:${Math.max(0, ((i - .5) * 100) / 11)}%;width:${100 / 11 / (i === 0 || i === 11 ? 2 : 1)}%" data-tip="${esc(x.t)} · ${MON[i]} <b>${i > last ? '—' : nf(v)}</b>${x.pv ? ` · ปี ${be(S.year - 1)} ${nf(x.pv[i])}` : ''}"></span>`).join('')}</div>
        <div class="t-ax"><span>ม.ค.</span><span>เม.ย.</span><span>ก.ค.</span><span>ต.ค.</span><span>ธ.ค.</span></div></div>` }).join('')}</div>
  </section>
  <section class="card" data-part="heat">
    <div class="card-h"><h2>ประเภทปัญหา × อำเภอ</h2>${densLegend(list)}</div>
    ${heatHTML(list)}
  </section>
  <div class="tot-h"><h2>ยอดรวม</h2><div class="seg" data-seg="tot" role="group" aria-label="แสดงเป็น">${[['bar', 'แท่ง'], ['donut', 'โดนัท']].map(([v, l]) => `<button data-set="tot" data-v="${v}" aria-pressed="${S.tot === v}">${l}</button>`).join('')}</div></div>
  <div class="totals t-${S.tot}">${TOT.map((t) => (S.tot === 'donut' ? donutBlock(list, t) : totBlock(list, t))).join('')}</div>`
}
function zoomTo(box) {
  const svg = $('geo'); if (!svg) return
  const from = lastBox, t0 = performance.now(), dur = calm() ? 0 : 650
  lastBox = box
  const step = (t) => { const p = dur ? Math.min(1, (t - t0) / dur) : 1, e = p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2
    svg.setAttribute('viewBox', from.map((v, i) => v + (box[i] - v) * e).join(' ')); if (p < 1) requestAnimationFrame(step) }
  requestAnimationFrame(step)
}

/* ================= ledger ================= */
const COLS = {
  record: [['chk', '', 40], ['id', 'เลขที่', 128], ['acceptDate', 'วันที่รับ', 84], ['topic', 'หัวข้อ', 0], ['type', 'ประเภท', 180, 'col-hide'], ['district', 'อำเภอ', 120, 'col-hide'], ['age', 'อายุ', 100, 'r'], ['state', 'สถานะ', 170]],
  report: [['chk', '', 40], ['id', 'เลขที่', 128], ['acceptDate', 'วันที่รับ', 84], ['topic', 'หัวข้อ', 0], ['bookNumber', 'หนังสือที่', 150, 'col-hide'], ['ref', 'เรื่องเลขที่', 120], ['officer', 'เจ้าหน้าที่', 170, 'col-hide']],
  'extra-doc': [['chk', '', 40], ['id', 'เลขที่', 128], ['acceptDate', 'วันที่รับ', 84], ['topic', 'หัวข้อ', 0], ['bookNumber', 'หนังสือที่', 150, 'col-hide'], ['ref', 'สิ่งที่ส่งมาด้วย', 170, 'col-hide'], ['officer', 'เจ้าหน้าที่', 170, 'col-hide']],
}
const items = () => (S.reg === 'record' ? REC : DOCS[S.reg])
const idKey = (id) => (/^\d+\/\d{4}$/.test(id) ? id.split('/').reverse().map((p, i) => (i ? p.padStart(6, '0') : p)).join('') : 'z')
const matchSt = (r) => !S.st || (S.st === 'open' ? r.state !== 'ยุติ' : S.st === 'late' ? isLate(r) : r.state === S.st)
function visible(ignoreSt) {
  const q = S.q.trim().toLowerCase()
  const l = items().filter((r) => inPeriod(r) && (S.reg !== 'record' || ignoreSt || matchSt(r))
    && (!S.district || S.reg !== 'record' || r.district === S.district) && passF(r)
    && (!q || Object.values(r).join(' ').toLowerCase().includes(q)))
  if (ignoreSt) return l
  const key = (r) => S.sort === 'age' ? (r.state === 'ยุติ' ? -1 : days(r.acceptDate)) : S.sort === 'id' ? idKey(r.id) : String(r[S.sort] ?? '')
  l.sort((a, b) => { const A = key(a), B = key(b); let c = typeof A === 'number' ? A - B : A.localeCompare(B, 'th'); if (!c) c = idKey(a.id).localeCompare(idKey(b.id)); return S.desc ? -c : c })
  // pinned items stay on top, whatever the sort
  return [...l.filter((r) => r.pin), ...l.filter((r) => !r.pin)]
}
function ledgerShell() {
  const rec = S.reg === 'record'
  return `
  <div class="head">
    <div class="seg solid" data-seg="reg" role="group" aria-label="ทะเบียน">${Object.entries(reg).map(([k, v]) => `<button data-set="reg" data-v="${k}" aria-pressed="${S.reg === k}">${v}</button>`).join('')}</div>
    <span class="spacer"></span>${pickCtl('year')}${rangeBtn()}
    <button class="btn" data-act="csv">ส่งออก CSV</button>
  </div><div id="lbody">${ledgerBody()}</div>`
}
function ledgerBody() {
  const rec = S.reg === 'record'
  return `<div class="toolbar">
    <input class="field q" id="q" type="search" placeholder="ค้นหา เลขที่ หัวข้อ ชื่อ ตำบล…  ( / )" value="${esc(S.q)}" aria-label="ค้นหา">
    <div class="seg" id="sts" data-seg="st" role="group" aria-label="สถานะ" ${rec ? '' : 'hidden'}></div>
    <span class="spacer"></span>${rec ? pickCtl('district') : ''}${filterBtn()}
  </div>
  <div class="fchips" id="fchips"></div>
  <div class="table-card"><table><colgroup>${COLS[S.reg].map(([, , w, c]) => `<col class="${c || ''}" ${w ? `style="width:${w}px"` : ''}>`).join('')}</colgroup>
    <thead><tr id="th"></tr></thead><tbody id="rows" class="enter"></tbody></table>
    <div class="foot"><span id="cnt"></span><span id="more"></span></div></div>`
}
// another register: the head stays, the table slides over from the side of the button
function switchReg(from) {
  S.pick.clear()
  const order = Object.keys(reg), dx = order.indexOf(S.reg) > order.indexOf(from) ? 40 : -40, lb = $('lbody')
  lb.innerHTML = ledgerBody(); renderRows(true); syncHead()
  if (!calm()) lb.animate([{ opacity: 0, transform: `translateX(${dx}px)` }, { opacity: 1, transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.2,.7,.2,1)' })
  setTimeout(() => $('rows')?.classList.remove('enter'), 900)
}
function renderRows(first) {
  const rec = S.reg === 'record'
  if (rec) {
    const base = visible(true), c = (f) => base.filter(f).length
    $('sts').innerHTML = [['', 'ทั้งหมด', base.length], ['รอรับเรื่อง', 'รอรับ', c((r) => r.state === 'รอรับเรื่อง')], ['ระหว่างดำเนินการ', 'ดำเนินการ', c((r) => r.state === 'ระหว่างดำเนินการ')], ['ยุติ', 'ยุติ', c((r) => r.state === 'ยุติ')], ['late', `เกิน ${LATE} วัน`, c(isLate)], ...(S.st === 'open' ? [['open', 'ยังไม่ยุติ', c((r) => r.state !== 'ยุติ')]] : [])]
      .map(([v, l, n]) => `<button data-set="st" data-v="${v}" aria-pressed="${S.st === v}">${l}<span class="c">${nf(n)}</span></button>`).join('')
  }
  const shownK = visible().slice(0, S.limit).map((r) => r.keyId), allOn = shownK.length && shownK.every((k) => S.pick.has(k))
  $('th').innerHTML = COLS[S.reg].map(([k, l, , c]) => k === 'chk' ? `<th class="chk"><label class="cbx"><input type="checkbox" data-chkall ${allOn ? 'checked' : ''} aria-label="เลือกทั้งหมดที่แสดง"></label></th>` : `<th class="${c || ''}" data-sort="${k}">${l}${S.sort === k ? `<span class="ar">${S.desc ? '↓' : '↑'}</span>` : ''}</th>`).join('')
  const list = visible(), shown = list.slice(0, S.limit)
  S.list = list
  const tb = $('rows')
  const np = list.filter((r) => r.pin).length
  tb.innerHTML = (np ? `<tr class="pinbar"><td colspan="${COLS[S.reg].length}">${PIN}ปักหมุดไว้ ${nf(np)} เรื่อง<span>อยู่บนสุดเสมอ · กดหมุดอีกครั้งเพื่อเอาออก</span></td></tr>` : '')
    + shown.map((r, i) => `<tr data-open="${r.keyId}" class="${S.sel === i ? 'sel' : ''} ${r.pin ? 'pinned' : ''} ${S.pick.has(r.keyId) ? 'picked' : ''} ${S.flash === r.keyId ? 'flash' : ''}" style="--i:${Math.min(i, 24)}">${rowCells(r)}</tr>`).join('')
    || `<tr><td colspan="${COLS[S.reg].length}" class="empty">ไม่พบรายการ</td></tr>`
  if (!first) { tb.classList.remove('fade-swap'); void tb.offsetWidth; tb.classList.add('fade-swap') }
  S.flash = null
  $('cnt').innerHTML = `${odo(list.length, 'rows')} รายการ`; rollAll($('cnt'))
  $('more').innerHTML = list.length > S.limit ? `<button class="btn btn-ghost" data-act="more">แสดงเพิ่ม ${nf(Math.min(60, list.length - S.limit))}</button>` : ''
  thumbs(); bulkBar()
}
function rowCells(r) {
  const idc = `<td class="chk" data-chkcell><label class="cbx"><input type="checkbox" data-chk="${r.keyId}" ${S.pick.has(r.keyId) ? 'checked' : ''} aria-label="เลือก ${esc(r.id || r.topic)}"></label></td><td class="id"><button class="pinb" data-pin="${r.keyId}" aria-pressed="${!!r.pin}" aria-label="${r.pin ? 'เลิกปักหมุด' : 'ปักหมุด'}" title="${r.pin ? 'เลิกปักหมุด' : 'ปักหมุดไว้บนสุด'} (P)">${PIN}</button>${r.id ? esc(r.id) : '<span style="color:var(--prog)">รอเลขรับ</span>'}</td><td class="num" style="font-size:13px" title="${fmt(r.acceptDate)}">${dm(r.acceptDate)}</td>`
  let rep
  if (S.reg === 'record') {
    const a = days(r.acceptDate), done = r.state === 'ยุติ', late = isLate(r)
    return `${idc}<td><span class="tp">${esc(r.topic)}</span><span class="sub">${esc(r.reporter)}${(rep = replies().get(r.id)) ? `<span class="rep" title="หนังสือรายงานผล ${rep.map((d) => d.id).join(', ')}">ตอบแล้ว ${esc(rep[0].id)}${rep.length > 1 ? ` +${rep.length - 1}` : ''}</span>` : ''}</span></td><td class="col-hide"><span class="tdot" style="background:${TC[r.type]}"></span>${esc(r.type)}<span class="sub" style="padding-left:14px">${esc(r.subType)}</span></td>
      <td class="col-hide">${esc(r.district || r.province)}<span class="sub">${esc(r.subDistrict)}</span></td>
      <td class="r">${done ? '<span style="color:var(--t3)">—</span>' : `<span class="age ${late ? 'late' : ''}"><i><b style="width:${Math.min(100, (a / 90) * 100)}%"></b></i>${a}</span>`}</td><td><button class="stq" data-stc="${r.keyId}" title="เปลี่ยนสถานะ" aria-haspopup="menu">${pill(r.state)}<span class="car" aria-hidden="true">▾</span></button></td>`
  }
  return `${idc}<td><span class="tp">${esc(r.topic)}</span><span class="sub">${esc(r.sender)}</span></td><td class="col-hide num" style="font-size:13px">${esc(r.bookNumber)}</td>
    <td class="${S.reg === 'report' ? 'id' : 'col-hide'}">${S.reg === 'report' && recById().get(r.ref) ? `<button class="reflink" data-open="${recById().get(r.ref).keyId}" title="เปิดเรื่อง ${esc(r.ref)}">${esc(r.ref)}</button>` : esc(r.ref)}</td><td class="col-hide">${esc(r.officer)}</td>`
}

/* ================= filter panel ================= */
function facetHTML(k) {
  const [label, vals] = FACETS[k], vs = vals(); if (!vs.length) return ''
  const all = S.view === 'ledger' ? items() : REC, c = countBy(k === 'subType' ? all.filter((r) => S.f.type.includes(r.type)) : all, (r) => r[k])
  return `<h3>${label}</h3><div class="opts">${vs.map((v) => `<button class="opt" data-f="${k}" data-fv="${esc(v)}" aria-pressed="${S.f[k].includes(v)}">${k === 'type' ? `<span class="sw" style="background:${TC[v]}"></span>` : k === 'state' ? `<span class="sw" style="background:${SC[v][0]}"></span>` : ''}${esc(v)}<b>${nf(c.get(v) || 0)}</b></button>`).join('')}</div>`
}
// the open panel's sub-types follow the types picked above them
function subFacet() { const el = document.querySelector('.pop [data-facet=subType]'); if (el) { const h = facetHTML('subType'); el.innerHTML = h; el.hidden = !h } }
function openFilter() {
  const P = $('pop')
  if (P.firstChild) return closeFilter()
  const b = $('fbtn').getBoundingClientRect()
  P.innerHTML = `<div class="pop" role="dialog" aria-label="ตัวกรอง" style="top:${b.bottom + 8}px;right:${Math.max(12, innerWidth - b.right)}px">
    ${facetsHere().map((k) => { const h = facetHTML(k); return `<div class="facet" data-facet="${k}" ${h ? '' : 'hidden'}>${h}</div>` }).join('')}
    <div class="pop-f"><button class="btn btn-ghost" data-act="fclear">${BROOM}ล้างทั้งหมด</button><button class="btn btn-p" data-act="fdone">เสร็จ</button></div></div>`
}
function closeFilter() { const p = $('pop').firstChild; if (!p) return; p.classList.add('out'); setTimeout(() => ($('pop').innerHTML = ''), 150) }

/* ================= sheet (detail / edit) + dialog ================= */
// complaint <-> reply letter, by the complaint's เลขที่ (the letter's ref)
let _rep = null, _repN = -1, _byId = null, _byN = -1
const replies = () => { if (_repN !== DOCS.report.length) { _rep = new Map(); for (const d of DOCS.report) _rep.set(d.ref, [...(_rep.get(d.ref) || []), d]); _repN = DOCS.report.length } return _rep }
const recById = () => { if (_byN !== REC.length) { _byId = new Map(REC.filter((r) => r.id).map((r) => [r.id, r])); _byN = REC.length } return _byId }
const find = (k) => REC.find((r) => r.keyId === k) || DOCS.report.find((r) => r.keyId === k) || DOCS['extra-doc'].find((r) => r.keyId === k)
function renderLayer() {
  const L = $('layer')
  renderForm()
  if (!S.open) {
    S.trail = []
    const sh = L.querySelector('.sheet')
    if (sh && !sh.classList.contains('out')) { sh.classList.add('out'); L.querySelectorAll('.scrim').forEach((s) => s.classList.add('out')); setTimeout(() => !S.open && (L.innerHTML = ''), 230) }
    return
  }
  const r = find(S.open), isRec = 'state' in r, who = S.open
  const oldBody = L.querySelector('.sheet:not(.out) .sh-b'), had = !!oldBody, same = had && oldBody.dataset.who === who, keepScroll = same ? oldBody.scrollTop : 0
  let body, foot
  if (isRec) {
    const a = days(r.acceptDate), late = isLate(r), done = r.state === 'ยุติ', span = Math.max(60, a + 10)
    const reps = replies().get(r.id) || []
    const si = STEPS.indexOf(r.state), yr = r.acceptDate.slice(0, 4), mo = +r.acceptDate.slice(5, 7) - 1
    const near = r.subDistrict ? REC.filter((x) => x.subDistrict === r.subDistrict && x.district === r.district && x.acceptDate.startsWith(yr)) : []
    const mc = MON.map((_, i) => near.filter((x) => +x.acceptDate.slice(5, 7) === i + 1).length), mmx = Math.max(1, ...mc)
    body = `${si < 0 ? `<div>${pill(r.state)}</div>` : `<ol class="stsq" aria-label="สถานะ ${esc(r.state)}" style="--c:${SC[r.state][0]}">${STEPS.map((s, i) => `<li class="${i < si ? 'done' : i === si ? 'now' : ''}"><i></i><span>${s}</span></li>`).join('')}</ol>`}
      <div><h3>${esc(r.topic)}</h3><p class="desc">${esc(r.description)}</p></div>
      ${done ? '' : `<div><p class="sec">อายุเรื่อง <span class="num" style="color:${late ? 'var(--late)' : 'var(--fg)'}">${a} วัน</span></p>
        <div class="track ${late ? 'late' : ''}"><i style="width:${(a / span) * 100}%"></i><span class="m30" style="left:${(LATE / span) * 100}%"></span></div>
        <div class="track-l"><span>รับ ${fmt(r.acceptDate)}</span><span>${LATE} วัน</span><span>วันนี้</span></div></div>`}
      ${metaCells([[['เลขที่', `<span class="num">${esc(r.id || 'รอเลขรับ')}</span>`], ['วันที่รับ', fmt(r.acceptDate)]], ...(ORG.moi ? [[['MOI ID', r.key ? `<span class="num">${esc(r.key)}</span>` : '']]] : []), [['ผู้ร้อง', esc(r.reporter)], ['ช่องทาง', esc(r.channel)]], [['ที่อยู่', esc(r.address)], ['ติดต่อ', esc(r.contact)]], [['ผู้ถูกร้อง', esc(r.respondent)]],
        r.province ? [['จังหวัด', esc(r.province)]] : [['อำเภอ', esc(r.district)], ['ตำบล', esc(r.subDistrict)]], [['ประเภท', r.type ? `<span class="tdot" style="background:${TC[r.type]}"></span>${esc(r.type)}` : ''], ['ประเภทย่อย', esc(r.subType)]], [['เจ้าหน้าที่', esc(r.officer)], ['สถานะ', esc(r.state)]], ...(r.remark ? [[['หมายเหตุ', esc(r.remark)]]] : [])])}
      ${near.length ? `<div class="near"><p class="sec">ต.${esc(r.subDistrict)} ปี ${be(yr)} <b class="num">${nf(near.length)}</b> เรื่อง · ประเภทเดียวกัน <b class="num">${nf(near.filter((x) => x.type === r.type).length)}</b></p>
        <div class="mbars">${mc.map((c, i) => `<i class="${i === mo ? 'me' : ''} ${c ? '' : 'z'}" style="--h:${c ? Math.max(10, (c / mmx) * 100) : 0}%;--i:${i}" title="${MON[i]} · ${nf(c)} เรื่อง"></i>`).join('')}</div>
        <div class="mbars-l">${MON.map((m, i) => `<span class="${i === mo ? 'me' : ''}">${m}</span>`).join('')}</div></div>` : ''}
      ${reps.length ? `<div><p class="sec"><span class="rep" style="margin:0 6px 0 0">ตอบแล้ว</span>หนังสือรายงานผล ${reps.length} ฉบับ</p><ul class="links">${reps.map((d) => `<li class="lk" data-open="${d.keyId}"><span class="id">${d.id}</span>${esc(d.bookNumber)} · ${fmt(d.acceptDate)}<span class="go">เปิด →</span></li>`).join('')}</ul></div>` : r.state === 'ยุติ' ? '<p class="sec" style="color:var(--prog)">ยุติแล้ว ยังไม่มีหนังสือรายงานผล</p>' : ''}`
    foot = `<button class="btn" data-act="edit">แก้ไข</button><span class="spacer"></span><button class="btn btn-danger" data-act="del">ลบเรื่องนี้</button>`
  } else {
    const rg = DOCS.report.includes(r) ? 'report' : 'extra-doc', of = rg === 'report' && recById().get(r.ref)
    body = `<div><span class="pill" style="--bgc:var(--ink-4);--fgc:var(--ink)">${esc(reg[rg])}</span></div><div><h3>${esc(r.topic)}</h3>${r.description ? `<p class="desc">${esc(r.description)}</p>` : ''}</div>
      ${metaCells([[['เลขที่', `<span class="num">${esc(r.id || 'รอเลขรับ')}</span>`], ['วันที่รับ', fmt(r.acceptDate)]], [['ผู้ส่ง', esc(r.sender)], ['หนังสือที่', esc(r.bookNumber)]],
        [['ลงวันที่', r.bookDate ? fmt(r.bookDate) : ''], [rg === 'report' ? 'ตอบเรื่องเลขที่' : 'สิ่งที่ส่งมาด้วย', of ? `<button class="reflink" data-open="${of.keyId}">${esc(r.ref)} · ${esc(of.topic)} →</button>` : esc(r.ref)]], [['เจ้าหน้าที่', esc(r.officer)]]])}`
    foot = `<button class="btn" data-act="edit">แก้ไข</button><span class="spacer"></span><button class="btn btn-danger" data-act="del">ลบหนังสือนี้</button>`
  }
  const title = `<span class="id" style="font-size:14px;color:var(--fg)">${esc(r.id || 'รอเลขรับ')}</span>`
  const hadDlg = !!L.querySelector('.dlg')
  L.innerHTML = `<div class="scrim" data-act="close" style="${had ? 'animation:none' : ''}"></div>
    <aside class="sheet" style="${had ? 'animation:none' : ''}" role="dialog" aria-label="รายละเอียด">
      <div class="sh-h">${S.trail?.length ? `<button class="btn btn-ghost cardback" data-act="cardback" title="กลับไปรายการก่อนหน้า">‹ ${esc(find(S.trail.at(-1))?.id || 'กลับ')}</button>` : ''}<b>${title}</b><span class="spacer"></span><button class="btn btn-ghost" data-act="printone" title="พิมพ์ หรือบันทึกเป็น PDF">พิมพ์</button>${S.open ? `<button class="btn btn-ghost ${r.pin ? 'pin-on' : ''}" data-pin="${r.keyId}">${PIN}${r.pin ? 'ปักหมุดอยู่' : 'ปักหมุด'}</button>` : ''}<button class="btn btn-ghost xbtn" data-act="close" title="ปิด (Esc)" aria-label="ปิด"></button></div>
      <div class="sh-b ${same ? '' : 'fresh'}" data-who="${esc(who)}">${body}</div><div class="sh-f">${foot}</div></aside>
    ${S.dlg ? dialogHTML(hadDlg) : ''}`
  L.querySelector('.sh-b').scrollTop = keepScroll
  thumbs()
}
// next free เลขที่ in the year of the date (the sheet still decides at push time)
const nextId = (d = iso(TODAY)) => { const y = be(d.slice(0, 4)), mx = Math.max(0, ...REC.filter((r) => r.id.endsWith('/' + y)).map((r) => +r.id.split('/')[0])); return `${String(mx + 1).padStart(4, '0')}/${y}` }
const normId = (v, d) => { const m = v.trim().match(/^(\d{1,4})(?:\/(\d{4}))?$/); return m ? `${m[1].padStart(4, '0')}/${m[2] || be(d.slice(0, 4))}` : null }
// sub-types offered for a type: its own, then the ones not yet under any type
const subOpts = (t) => uniq([...(SUBT[t] || []), ...(SUBT[''] || [])])
/* ================= the how-to at the end of Settings ================= */
const GUIDE = (app) => `<div class="guide">
  <section><h3>1. เริ่มใช้ครั้งแรก: เชื่อมต่อ Google Sheet</h3><ol>
    <li>ทำสำเนาชีตแม่แบบใน Google Drive <b>หนึ่งชีตต่อหนึ่งหน่วยงาน</b></li>
    <li>กด <b>เปลี่ยนชีต / เชื่อมต่อใหม่…</b> ด้านบน แล้ววางลิงก์ชีตกับรหัสเชื่อมต่อ</li>
    <li>กด <b>ทดสอบการเชื่อมต่อ</b> จนขึ้นว่าเชื่อมต่อได้</li>
    <li>ทุกเครื่องในหน่วยงานเดียวกันใส่ลิงก์ชีตเดียวกัน ข้อมูลจะตรงกันเองภายในราว 1 นาที</li></ol></section>
  <section><h3>2. สลับหน่วยงาน</h3><ol>
    <li>คลิกตราสัญลักษณ์มุมซ้ายบน เพื่อสลับระหว่าง ศูนย์ดำรงธรรม กับ สคบ.</li>
    <li>แต่ละหน่วยงานมีข้อมูล ชีต รายการประเภท ช่องทาง และเจ้าหน้าที่ของตัวเอง หน้าตั้งค่านี้ตั้งเฉพาะหน่วยงานที่เปิดอยู่</li>
    <li><b>อย่าใช้ชีตเดียวกันสองหน่วยงาน</b> โปรแกรมจะไม่ยอมให้ตั้ง เพราะข้อมูลและเลขที่จะปนกัน</li></ol></section>
  <section><h3>3. รับเรื่องและลงรับหนังสือ</h3><ol>
    <li>กดปุ่ม <b>+</b> มุมขวาบน แล้วเลือกด้านบนของฟอร์มว่าเป็น เรื่องร้องเรียน หนังสือรายงานผล หรือหนังสือเข้าอื่น</li>
    <li>ช่องที่ขึ้นจาง ๆ ว่า <b>ต้องกรอก</b> หรือ <b>ต้องเลือก</b> ต้องใส่ ช่องอื่นเว้นว่างได้ (บันทึกเป็น “-”)</li>
    <li>เรื่องที่สถานะ <b>รอรับเรื่อง</b> ยังไม่ต้องมอบหมายเจ้าหน้าที่ หนังสือก็เลือก “ยังไม่มอบหมาย” ไว้ก่อนได้</li>
    <li>เลขที่เว้นว่างได้ ระบบออกเลขต่อจากเลขล่าสุดในชีตให้ตอนซิงก์</li></ol></section>
  <section><h3>4. การซิงก์</h3><ol>
    <li>ทุกการบันทึกส่งเข้าชีตเองภายในไม่กี่วินาที และดึงของเครื่องอื่นมาเองตามรอบที่ตั้งไว้</li>
    <li>ปุ่มสถานะซิงก์มุมขวาบนกดเพื่อซิงก์ทันที ถ้าขึ้น “รอส่ง” แปลว่ายังส่งไม่ได้ (เช่น เน็ตหลุด) โปรแกรมจะลองใหม่เอง</li>
    <li>ถ้ามีคนแก้เรื่องเดียวกันพร้อมกัน จะขึ้น “ขัดแย้งกับชีต” ในหน้านี้ ให้เลือกว่าจะใช้ฉบับไหน ไม่มีการเขียนทับเงียบ ๆ</li></ol></section>
  <section><h3>5. เปลี่ยนไปใช้ชีตใหม่ (เช่น ขึ้นปีใหม่ หรือชีตเดิมเต็ม)</h3><ol>
    <li>ใน Google Sheet เลือก <b>ไฟล์ → ทำสำเนา</b> ชีตเดิม แล้วลบแถวข้อมูลที่ไม่ต้องการออก (เก็บหัวตารางและแท็บ database ไว้)</li>
    <li>กด <b>เปลี่ยนชีต / เชื่อมต่อใหม่…</b> แล้วใส่ลิงก์ชีตใหม่ รายการที่ยังรอส่งจะถูกส่งเข้าชีตเดิมก่อน</li>
    <li>โปรแกรมล้างข้อมูลชีตเดิมออกจากเครื่อง แล้วโหลดจากชีตใหม่ ชีตใหม่ยังไม่มีเรื่องก็ใช้ได้ เลขที่จะเริ่มนับใหม่</li>
    <li>รายการประเภท ช่องทาง อำเภอ สถานะ และเจ้าหน้าที่ ถูกส่งเข้าชีตใหม่ให้เอง ถ้าแท็บ database ของชีตใหม่ยังไม่มี</li>
    <li>เครื่องอื่นในหน่วยงานเปลี่ยนลิงก์เป็นชีตใหม่ด้วย ชีตเดิมยังอยู่ครบ ใช้เป็นสำรองได้</li></ol></section>
  <section><h3>6. รายการประเภท ช่องทาง และเจ้าหน้าที่</h3><ol>
    <li>เพิ่มด้วยช่องด้านล่างของแต่ละรายการ กดชื่อเพื่อเปลี่ยนชื่อ เรื่องเดิมที่ใช้ชื่อนั้นจะเปลี่ยนตาม</li>
    <li>ลากจุดทางซ้ายของแถว (หรือกด ↑ ↓ บนจุดนั้น) เพื่อเรียงลำดับ ตัวเลือกในแบบฟอร์มของทุกเครื่องจะเรียงตามนี้</li>
    <li>ปุ่ม × เอาออกจากตัวเลือกเท่านั้น เรื่องเดิมไม่ถูกลบ</li>
    <li>ชื่อในรายการส่งเข้าชีตให้ทุกเครื่อง ส่วนสีและสวิตช์ซ่อนเจ้าหน้าที่ใช้เฉพาะเครื่องนี้</li></ol></section>
  <section><h3>7. ลบ และเลิกทำ</h3><ol>
    <li>การลบต้องระบุเจ้าหน้าที่ผู้ลบและเหตุผล ทั้งสองถูกบันทึกในแท็บ log ของชีต</li>
    <li>ลบแล้วกด <b>เลิกทำ</b> ในแถบแจ้งเตือนได้ทันที แถวในชีตไม่ถูกลบจริง แค่ถูกทำเครื่องหมายว่าลบ</li></ol></section>
  ${app ? `<section><h3>8. อัปเดตโปรแกรม</h3><ol>
    <li>โปรแกรมตรวจหารุ่นใหม่เองทุกครั้งที่เปิด หรือกด <b>ตรวจหาอัปเดต</b> ด้านบน</li>
    <li>อัปเดตแล้วข้อมูลในเครื่องไม่หาย ทุกเครื่องได้รุ่นใหม่เมื่อเปิดโปรแกรมครั้งถัดไป</li></ol></section>` : ''}
</div>`
// the connection card's actions as tabs: pick one, read one line, press its button
const CTABS = [
  ['test', 'ทดสอบ', 'ตรวจว่าเปิดชีตที่เชื่อมไว้ได้ และอ่านแท็บข้อมูลครบ', 'ทดสอบการเชื่อมต่อ'],
  ['reconnect', 'เปลี่ยนชีต', 'ใส่ลิงก์ชีตอื่น หรือรหัสเชื่อมต่อใหม่ ชีตใหม่จะได้รายการตัวเลือกจากเครื่องนี้ไปด้วย', 'เปลี่ยนชีต / เชื่อมต่อใหม่…'],
]
function connTabs(act) {
  const on = S.ctab || 'test'
  return `<div class="ctabs"><div class="seg" data-seg="ctab" role="tablist" aria-label="การเชื่อมต่อ">${CTABS.map(([k, l]) => `<button role="tab" data-ctab="${k}" aria-pressed="${k === on}" aria-selected="${k === on}">${l}</button>`).join('')}</div>
    ${CTABS.map(([k, , p, b]) => `<div class="ctpane" data-pane="${k}" role="tabpanel"${k === on ? '' : ' hidden'}><p>${p} <a href="#s-help">ดูขั้นตอน</a></p><button class="btn${k === 'test' ? ' btn-p' : ''}" data-act="${act(k)}">${b}</button></div>`).join('')}</div>`
}
/* ================= printing items: one A4 page each, fields in the form's order ================= */
const REGNAME = { record: 'เรื่องร้องเรียน', report: 'หนังสือรายงานผล', 'extra-doc': 'หนังสือเข้าอื่น' }
const itemReg = (r) => ('state' in r ? 'record' : DOCS.report.includes(r) ? 'report' : 'extra-doc')
function itemRows(r) {
  const rg = itemReg(r), d = (v) => (v ? fmt(v) : '')
  return rg === 'record'
    ? [['เลขที่', r.id || 'รอเลขรับ'], ['วันที่รับ', d(r.acceptDate)], ['หัวข้อ', r.topic], ['รายละเอียด', r.description], ...(ORG.moi ? [['MOI ID', r.key]] : []), ['ผู้ร้อง', r.reporter], ['ช่องทาง', r.channel],
      ['ที่อยู่', r.address], ['ติดต่อ', r.contact], ['ผู้ถูกร้อง', r.respondent], ...(r.province ? [['จังหวัด', r.province]] : [['อำเภอ', r.district], ['ตำบล', r.subDistrict]]),
      ['ประเภท', r.type], ['ประเภทย่อย', r.subType], ['เจ้าหน้าที่', r.officer], ['สถานะ', r.state], ['หมายเหตุ', r.remark]]
    : [['เลขที่', r.id || 'รอเลขรับ'], ['วันที่รับ', d(r.acceptDate)], ['หัวข้อ', r.topic], ['ผู้ส่ง', r.sender], ['หนังสือที่', r.bookNumber], ['ลงวันที่', d(r.bookDate)],
      [rg === 'report' ? 'ตอบเรื่องเลขที่' : 'สิ่งที่ส่งมาด้วย', r.ref], ['รายละเอียด', r.description], ['เจ้าหน้าที่', r.officer]]
}
// draws the items into #print (logo and organization on top of each page) and opens the print dialog
function printItems(items) {
  if (!items.length) return
  const now = new Date(), when = `${now.toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' })} ${now.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.`
  $('print').innerHTML = items.map((r) => `<article class="pitem"><header class="pi-h"><img src="${ORG.logo}" alt=""><div><b>${esc(ORG.name)}</b><span>${REGNAME[itemReg(r)]}</span></div><p class="when">พิมพ์ ${when}</p></header>
    <h1>${esc(r.topic || '-')}</h1><table class="pi-t">${itemRows(r).map(([k, v]) => `<tr><th>${k}</th><td>${v ? esc(v) : '-'}</td></tr>`).join('')}</table></article>`).join('')
  toast(`พิมพ์ ${nf(items.length)} รายการ · เลือก “บันทึกเป็น PDF” ในหน้าต่างพิมพ์`)
  const imgs = [...$('print').querySelectorAll('img')]
  Promise.all(imgs.map((i) => (i.complete ? 0 : new Promise((ok) => { i.onload = i.onerror = ok })))).then(() => setTimeout(() => print(), 150))
}
/* ================= reordering a Settings list: drag a row by its grip, or ↑ ↓ on the grip ================= */
const rowKeys = (ul) => [...ul.querySelectorAll('.lrow')].map((li) => li.dataset.row.slice(li.dataset.row.indexOf('§') + 1))
// a sub-type moves only among the sub-types of its own type
const rowGroup = (li) => li.querySelector('.par select')?.value ?? li.querySelector('.par')?.textContent ?? ''
// moves a row and slides the rows it passed into their new places
function flipMove(ul, fn) {
  const rows = [...ul.querySelectorAll('.lrow')], top = new Map(rows.map((r) => [r, r.getBoundingClientRect().top]))
  fn()
  for (const r of rows) { const d = top.get(r) - r.getBoundingClientRect().top; if (d && !r.classList.contains('drag')) r.animate([{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration: 180, easing: 'cubic-bezier(.2,.8,.2,1)' }) }
}
let DRAG = null
document.addEventListener('pointerdown', (e) => {
  const g = e.target.closest('.grip'); if (!g || e.button !== 0) return
  e.preventDefault(); const li = g.closest('.lrow')
  DRAG = { li, ul: li.parentElement, kind: li.dataset.row.split('§')[0], before: rowKeys(li.parentElement) }
  li.classList.add('drag'); document.body.classList.add('dragging')
})
document.addEventListener('pointermove', (e) => {
  if (!DRAG) return
  const { li, ul } = DRAG, grp = rowGroup(li), sibs = [...ul.querySelectorAll('.lrow')].filter((r) => r !== li && rowGroup(r) === grp)
  const next = sibs.find((r) => { const b = r.getBoundingClientRect(); return e.clientY < b.top + b.height / 2 })
  const at = next || sibs.at(-1)?.nextElementSibling || null
  if (!sibs.length || at === li || at === li.nextElementSibling) return
  flipMove(ul, () => ul.insertBefore(li, at))
})
const dragEnd = () => {
  if (!DRAG) return
  const { li, ul, kind, before } = DRAG; DRAG = null
  li.classList.remove('drag'); document.body.classList.remove('dragging')
  const after = rowKeys(ul); if (after.join('\n') !== before.join('\n')) saveOrder(kind, after, before)
}
document.addEventListener('pointerup', dragEnd)
document.addEventListener('pointercancel', dragEnd)
document.addEventListener('keydown', (e) => {
  const g = e.target.closest?.('.grip'); if (!g || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
  e.preventDefault(); const li = g.closest('.lrow'), ul = li.parentElement, before = rowKeys(ul)
  const sibs = [...ul.querySelectorAll('.lrow')].filter((r) => rowGroup(r) === rowGroup(li)), j = sibs.indexOf(li) + (e.key === 'ArrowUp' ? -1 : 1)
  if (j < 0 || j >= sibs.length) return
  flipMove(ul, () => ul.insertBefore(li, e.key === 'ArrowUp' ? sibs[j] : sibs[j].nextElementSibling)); g.focus()
  saveOrder(li.dataset.row.split('§')[0], rowKeys(ul), before)
})
// the order on screen becomes the list's order, here and in the sheet's database tab at the next push
function saveOrder(kind, keys) {
  const prev = listNow(kind), shown = uniq(kind === 'sub' ? keys.map(subName) : keys), next = [...shown, ...prev.filter((x) => !shown.includes(x))]
  commit(`เรียงลำดับ${LISTS[kind].unit}ใหม่`, () => putList(LISTS[kind].kind, next), () => putList(LISTS[kind].kind, prev))
}
// a sub-type's type, picked in its row
const reparentNow = (k, to) => { const i = k.indexOf('|'); return [k.slice(i + 1), k.slice(0, i)] }
// MOI ID: the Key column (C) of the record tab, kept only by ศูนย์ดำรงธรรม
// a saved item flies to the sync button, which carries it to the sheet
const ROCKET = '<svg viewBox="0 0 24 34" width="22" height="31" aria-hidden="true"><path class="fl" d="M8.6 23h6.8L12 33z"/><path d="M12 1c5.2 4.2 7.2 10.4 6 19H6C4.8 11.4 6.8 5.2 12 1z" fill="var(--ink)"/><circle cx="12" cy="11" r="2.7" fill="#fff"/><path d="M6.2 14.5 2 23l4.6-1.4zM17.8 14.5 22 23l-4.6-1.4z" fill="var(--ink)" opacity=".7"/></svg>'
function launch(from) {
  const s = $('sync'); if (!from || !s || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const a = from.getBoundingClientRect(), b = s.getBoundingClientRect(), dot = s.querySelector('.dot')?.getBoundingClientRect() || b
  const x0 = a.left + a.width / 2, y0 = a.top + a.height / 2, x1 = dot.left + dot.width / 2, y1 = dot.top + dot.height / 2
  const xm = x0 + (x1 - x0) * 0.12, ym = Math.min(y0, y1) + (y0 - Math.min(y0, y1)) * 0.55 - 40
  const turn = Math.atan2(y1 - ym, x1 - xm) * 180 / Math.PI + 90, at = (x, y, r, k) => `translate(${x - 11}px,${y - 15}px) rotate(${r}deg) scale(${k})`
  const el = document.createElement('div'); el.className = 'rocket'; el.innerHTML = ROCKET; document.body.append(el)
  el.animate([
    { transform: at(x0, y0, 0, 0.3), opacity: 0 },
    { transform: at(x0, y0 - 18, 0, 1), opacity: 1, offset: 0.16, easing: 'cubic-bezier(.3,0,.6,1)' },
    { transform: at(xm, ym, turn, 1), opacity: 1, offset: 0.42, easing: 'cubic-bezier(.55,0,.85,.4)' },
    { transform: at(x1, y1, turn, 0.45), opacity: 1, offset: 0.96 },
    { transform: at(x1, y1, turn, 0.2), opacity: 0 },
  ], { duration: 1050, fill: 'forwards' }).onfinish = () => { el.remove(); s.classList.remove('hit'); void s.offsetWidth; s.classList.add('hit'); setTimeout(() => s.classList.remove('hit'), 700) }
}
// date boxes show the Buddhist-era year: the native box can only write CE, so its own text sits under a วว/ดด/พ.ศ. label
const beText = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); return m ? `${m[3]}/${m[2]}/${+m[1] + 543}` : '' }
function beWrap() {
  for (const i of document.querySelectorAll('input[type=date]:not([data-bew])')) {
    i.dataset.bew = '1'; const w = document.createElement('span'); w.className = 'dbe'; w.dataset.t = beText(i.value)
    i.replaceWith(w); w.append(i)
  }
}
new MutationObserver(beWrap).observe(document.body, { childList: true, subtree: true }); beWrap()
for (const ev of ['input', 'change', 'focusout']) document.addEventListener(ev, (e) => { const i = e.target; if (i.matches?.('input[type=date]') && i.parentElement?.classList.contains('dbe')) i.parentElement.dataset.t = beText(i.value) }, true)
// a blank item for the add form; switching register there keeps the date, topic and detail
function draftFor(rg, keep = {}) {
  return rg === 'record' ? { key: '', topic: '', description: '', reporter: '', address: '', contact: '', channel: '', district: '', subDistrict: '', province: '', respondent: '', type: '', subType: '', acceptDate: iso(TODAY), officer: '', state: STATES.includes(WAIT) ? WAIT : STATES[0] || '', ...keep }
    : { register: rg, topic: '', description: '', sender: '', bookNumber: '', bookDate: '', ref: '', acceptDate: iso(TODAY), officer: '', ...keep }
}
function renderForm() {
  const F = $('formL'); $('plus').classList.toggle('on', !!S.edit)
  if (!S.edit) {
    const d = F.querySelector('.fdlg')
    if (d && !d.classList.contains('out')) { d.classList.add('out'); F.querySelector('.scrim').classList.add('out'); setTimeout(() => !S.edit && (F.innerHTML = ''), 200) }
    return
  }
  const live = F.querySelector('.fdlg:not(.out)'), had = !!live, sc = live?.querySelector('.fd-b').scrollTop || 0
  let body, foot
    const e = S.edit, er = e.err || {}
    if (!e.register && e.anon === undefined) e.anon = ANONS.includes(String(e.reporter || '').trim())
    if (!e.register && e.other === undefined) e.other = ORG.province && !!e.province
    const NEED = e.register ? [] : ['topic', 'reporter']
    const sel = (k, l, list, opt0) => `<label>${l}<select class="field ${er[k] ? 'bad' : ''}" data-draft="${k}">${opt0 ? `<option value="">${opt0}</option>` : ''}${list.map((v) => { const [val, lab] = Array.isArray(v) ? v : [v, v]; return `<option value="${esc(val)}" ${e[k] === val ? 'selected' : ''}>${esc(lab)}</option>` }).join('')}</select>${er[k] ? `<span class="err">${er[k]}</span>` : ''}</label>`
    const inp = (k, l, t = 'text', list = '') => `<label>${l}<input class="field ${er[k] ? 'bad' : ''}" type="${t}" data-draft="${k}" value="${esc(e[k])}" ${NEED.includes(k) ? 'placeholder="ต้องกรอก"' : ''} ${list ? `list="${list}" autocomplete="off"` : ''}>${er[k] ? `<span class="err">${er[k]}</span>` : ''}</label>`
    const ta = (k, l, rows = 4) => `<label>${l}<textarea class="field ${er[k] ? 'bad' : ''}" rows="${rows}" data-draft="${k}">${esc(e[k])}</textarea>${er[k] ? `<span class="err">${er[k]}</span>` : ''}</label>`
    const ld = loadMap(), offs = OFFICERS.filter((o) => !S.off.has(o) || o === e.officer), least = Math.min(...offs.map((o) => ld.get(o) || 0))
    const idf = `<label>เลขที่<input class="field num ${er.id ? 'bad' : ''}" data-draft="id" value="${esc(e.id || '')}" placeholder="อัตโนมัติ · ${nextId(e.acceptDate)}" inputmode="numeric">${er.id ? `<span class="err">${er.id}</span>` : `<span class="hint">${e.keyId ? 'แก้ได้ ถ้าเลขผิด' : 'เว้นว่าง ระบบออกเลขให้ตอนซิงก์'}</span>`}</label>`
    body = e.register ? `<div class="form">
      <div class="row"><label>เลขที่<input class="field num" value="${esc(e.id || '')}" placeholder="อัตโนมัติ" disabled><span class="hint">ระบบออกเลขให้ตอนซิงก์</span></label>${inp('acceptDate', 'วันที่รับ', 'date')}</div>
      ${inp('topic', 'หัวข้อ')}
      <div class="row">${inp('sender', 'ผู้ส่ง', 'text', 'senders')}${inp('bookNumber', 'หนังสือที่')}</div>
      <div class="row">${inp('bookDate', 'ลงวันที่', 'date')}${e.register === 'report' ? inp('ref', 'ตอบเรื่องเลขที่', 'text', 'recids') : inp('ref', 'สิ่งที่ส่งมาด้วย')}</div>
      ${ta('description', 'รายละเอียด', 3)}
      ${sel('officer', 'เจ้าหน้าที่', offs, 'ยังไม่มอบหมาย')}
      <datalist id="senders">${SENDERS.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      ${e.register === 'report' ? `<datalist id="recids">${REC.filter((r) => r.id && r.state === 'ยุติ' && !replies().get(r.id)).slice(0, 300).map((r) => `<option value="${esc(r.id)}">${esc(r.topic)}</option>`).join('')}</datalist>` : ''}
    </div>` : `<div class="form">
      <div class="row">${idf}${inp('acceptDate', 'วันที่รับ', 'date')}</div>
      ${inp('topic', 'หัวข้อ')}
      ${ta('description', 'รายละเอียด')}
      ${ORG.moi ? inp('key', 'MOI ID') : ''}
      <div class="lbl">ผู้ร้อง<div class="seg" data-seg="form-anon" role="group" aria-label="ผู้ร้อง">${[['0', 'ระบุชื่อ'], ['1', ANON]].map(([v, l]) => `<button type="button" data-draft-anon="${v}" aria-pressed="${e.anon === (v === '1')}">${l}</button>`).join('')}</div></div>
      <div class="row">${e.anon ? `<label>ชื่อผู้ร้อง<input class="field" value="${ANON}" disabled></label>` : inp('reporter', 'ชื่อผู้ร้อง')}${sel('channel', 'ช่องทาง', CHANNELS, 'ต้องเลือก')}</div>
      <div class="row">${inp('address', 'ที่อยู่')}${inp('contact', 'ติดต่อ')}</div>
      ${inp('respondent', 'ผู้ถูกร้อง')}
      ${ORG.province ? `<div class="lbl">จังหวัด<div class="seg" data-seg="form-prov" role="group" aria-label="จังหวัด">${[['0', 'นครปฐม'], ['1', 'อื่น']].map(([v, l]) => `<button type="button" data-draft-prov="${v}" aria-pressed="${e.other === (v === '1')}">${l}</button>`).join('')}</div></div>` : ''}
      ${e.other ? inp('province', 'ชื่อจังหวัด') : `<div class="row">${sel('district', 'อำเภอ', DISTRICTS, 'ต้องเลือก')}${sel('subDistrict', 'ตำบล', SUBS[e.district] || [], e.district ? 'ไม่ระบุ' : 'เลือกอำเภอก่อน')}</div>`}
      <div class="row">${sel('type', 'ประเภท', TYPES, 'ต้องเลือก')}${sel('subType', 'ประเภทย่อย', subOpts(e.type), 'ไม่ระบุ')}</div>
      ${e.state === WAIT ? `<label>เจ้าหน้าที่<input class="field" value="ยังไม่ต้องมอบหมาย" disabled><span class="hint">เรื่องที่ “รอรับเรื่อง” ยังไม่ต้องมีเจ้าหน้าที่ · เลือกได้เมื่อเปลี่ยนสถานะเป็น “ระหว่างดำเนินการ”</span></label>` : sel('officer', 'เจ้าหน้าที่ (งานค้าง)', offs.map((o) => [o, `${o} (${nf(ld.get(o) || 0)})`]), 'ยังไม่มอบหมาย')}
      <div class="lbl">สถานะ<div class="seg" data-seg="form-st" role="group" aria-label="สถานะ">${STATES.map((s) => `<button type="button" data-draft-st="${esc(s)}" aria-pressed="${e.state === s}"><span class="dot" style="background:${SC[s][0]};margin-right:6px"></span>${esc(s)}</button>`).join('')}</div></div>
    </div>`
    // a new item: one switch picks the register, the form below follows it
    if (!e.keyId) body = body.replace('<div class="form">', `<div class="form"><div class="regsw"><div class="seg" data-seg="form-reg" role="group" aria-label="ลงรับเป็น">${[['record', 'เรื่องร้องเรียน'], ['report', 'หนังสือรายงานผล'], ['extra-doc', 'หนังสือเข้าอื่น']].map(([v, l]) => `<button type="button" data-draft-reg="${v}" aria-pressed="${(e.register || 'record') === v}">${l}</button>`).join('')}</div></div>`)
    foot = `<button class="btn btn-p" data-act="save">บันทึก</button><button class="btn btn-ghost" data-act="cancel">ยกเลิก</button>`
  const title = S.edit.keyId ? `แก้ไข${S.edit.register ? 'หนังสือ' : 'เรื่อง'} ${esc(S.edit.id || '')}` : S.edit.register ? `ลงรับ${reg[S.edit.register]}` : 'รับเรื่องใหม่', [ox, oy] = S.fo || [0, 0]
  F.innerHTML = `<div class="scrim" data-act="cancel" style="z-index:38;${had ? 'animation:none' : ''}"></div>
    <form class="dlg fdlg ${had ? '' : 'fresh'}" onsubmit="return false" role="dialog" aria-modal="true" aria-label="${title}" style="--ox:${ox}px;--oy:${oy}px;${had ? 'animation:none' : ''}">
      <div class="fd-h"><h2>${title}</h2><button type="button" class="btn btn-ghost xbtn" data-act="cancel" title="ปิด (Esc)" aria-label="ปิด"></button></div>
      <div class="fd-b">${body}</div><div class="acts">${foot.replace('<button class="btn btn-p" data-act="save">บันทึก</button><button class="btn btn-ghost" data-act="cancel">ยกเลิก</button>', '<span style="color:var(--t3);font-size:12px;margin-right:auto">Ctrl+Enter บันทึก</span><button type="button" class="btn btn-ghost" data-act="cancel">ยกเลิก</button><button type="button" class="btn btn-p" data-act="save">บันทึก</button>')}</div></form>`
  F.querySelector('.fd-b').scrollTop = sc
  thumbs()
  if (!had) setTimeout(() => F.querySelector('[data-draft=topic]')?.focus({ preventScroll: true }), 200)
}
function dialogHTML(had) {
  const g = S.dlg
  return `<div class="scrim" style="z-index:40;${had ? 'animation:none' : ''}" data-act="dlgclose"></div><form class="dlg" id="dlg" onsubmit="return false" style="${had ? 'animation:none' : ''}">
    <h2>${S.open && find(S.open) && !('state' in find(S.open)) ? 'ลบหนังสือนี้' : 'ลบเรื่องนี้'}</h2><p>รายการจะหายจากทะเบียน แต่ยังเก็บในชีตพร้อมชื่อผู้ลบและเหตุผล</p>
    <div class="form"><label>เจ้าหน้าที่ผู้ลบ<select class="field ${g.err?.o ? 'bad' : ''}" id="d-off"><option value="">เลือก</option>${OFFICERS.map((o) => `<option ${g.o === o ? 'selected' : ''}>${o}</option>`).join('')}</select>${g.err?.o ? `<span class="err">${g.err.o}</span>` : ''}</label>
    <label>เหตุผล<input class="field ${g.err?.w ? 'bad' : ''}" id="d-why" value="${esc(g.w)}">${g.err?.w ? `<span class="err">${g.err.w}</span>` : ''}</label></div>
    <div class="acts"><button type="button" class="btn btn-ghost" data-act="dlgclose">ยกเลิก</button><button type="button" class="btn btn-danger solid" data-act="dlgok">ลบ</button></div></form>`
}
function bulkBar() {
  let b = $('bulk'); const n = S.view === 'ledger' ? S.pick.size : 0
  if (!n) { if (b && !b.classList.contains('out')) { b.classList.add('out'); setTimeout(() => b.remove(), 200) } return }
  if (!b || b.classList.contains('out')) { b?.remove(); b = document.createElement('div'); b.id = 'bulk'; b.className = 'bulk'; b.setAttribute('role', 'toolbar'); b.setAttribute('aria-label', 'จัดการที่เลือก'); document.body.append(b) }
  const ld = loadMap()
  b.innerHTML = `<b><span class="num">${nf(n)}</span> ที่เลือก</b>
    ${S.reg === 'record' ? `<select class="field" data-bulk="state" aria-label="เปลี่ยนสถานะ"><option value="">เปลี่ยนสถานะ…</option>${STATES.map((x) => `<option value="${x}">${x}</option>`).join('')}</select>` : ''}
    <select class="field" data-bulk="officer" aria-label="มอบให้เจ้าหน้าที่"><option value="">มอบให้…</option>${OFFICERS.filter((o) => !S.off.has(o)).map((o) => `<option value="${esc(o)}">${esc(o)} (${nf(ld.get(o) || 0)})</option>`).join('')}</select>
    <button class="btn" data-act="printpick" title="หนึ่งรายการต่อหน้า">พิมพ์ PDF</button>
    <button class="btn btn-ghost" data-act="unpick">ยกเลิก</button>`
}
function toast(t, undoable) {
  document.querySelectorAll('.toast').forEach((x) => x.remove())
  const el = document.createElement('div'); el.className = 'toast'; el.innerHTML = `<span>${esc(t)}</span>${undoable ? '<button data-act="undo">เลิกทำ</button>' : ''}`
  document.body.append(el); setTimeout(() => el.remove(), 3300)
}

/* ---- undo / redo for data changes (add, edit, delete) ---- */
// writes run one at a time; each one reloads the local copy so the next one has fresh revs
const UNDO = [], REDO = []
let chain = Promise.resolve()
const queue = (fn) => (chain = chain.then(fn, fn))
function commit(label, doFn, undoFn) {
  return queue(async () => {
    try { await doFn() } catch (e) { toast(errMsg(e)); return reloadQuiet() }
    await done(label, doFn, undoFn)
  })
}
// the change already happened (a delete inside the busy popup): keep it undoable
async function done(label, doFn, undoFn) {
  UNDO.push({ label, doFn, undoFn }); if (UNDO.length > 30) UNDO.shift(); REDO.length = 0
  await loadAll().catch(() => {}); afterData(); toast(label, true)
}
async function reloadQuiet() { await loadAll().catch(() => {}); afterData() }
function urSync() {}

/* ---- back / forward through what was on screen (page, year, อำเภอ, filters, map) ---- */
const HIST = [], FWD = []
let here = null
const VNAME = { overview: 'ภาพรวม', ledger: 'ทะเบียน', stats: 'สถิติ', settings: 'ตั้งค่า' }
const snap = () => JSON.parse(JSON.stringify({ view: S.view, year: S.year, district: S.district, reg: S.reg, st: S.st, q: S.q, mapLevel: S.mapLevel, mapType: S.mapType, bars: S.bars, f: S.f, range: S.range }))
const snapName = (s) => s.view === 'settings' ? 'ตั้งค่า' : `${s.view === 'ledger' ? reg[s.reg] : VNAME[s.view]} ${s.range ? 'ช่วงวันที่' : s.year ? `ปี ${be(s.year)}` : 'ทุกปี'}${s.district ? ` · อ.${s.district}` : ''}${s.mapType && s.view === 'stats' ? ` · ${s.mapType}` : ''}`
function remember() {
  const s = snap(); if (here && JSON.stringify(here) === JSON.stringify(s)) return
  if (here) { HIST.push(here); if (HIST.length > 50) HIST.shift() }
  here = s; FWD.length = 0; navSync()
}
function navSync() {
  const b = $('back'), f = $('fwd')
  b.disabled = !HIST.length; f.disabled = !FWD.length
  b.title = HIST.length ? `ย้อนกลับ: ${snapName(HIST.at(-1))} (Alt+←)` : 'ย้อนกลับ'
  f.title = FWD.length ? `ไปข้างหน้า: ${snapName(FWD.at(-1))} (Alt+→)` : 'ไปข้างหน้า'
}
function travel(from, to) {
  if (!from.length) return
  to.push(here); here = from.pop()
  const s = JSON.parse(JSON.stringify(here)), sameView = s.view === S.view, sameReg = s.reg === S.reg
  const prev = S.view
  Object.assign(S, s); S.sel = -1; S.limit = 60
  closeFilter()
  if (sameView && S.view !== 'settings' && (S.view !== 'ledger' || sameReg)) { if (S.view === 'ledger') { $('q').value = S.q } refresh(true) }
  else { scrollTo({ top: 0, behavior: 'instant' }); render(true, prev) }
  navSync()
}
function undo() { return queue(async () => { const op = UNDO.pop(); if (!op) return; try { await op.undoFn() } catch (e) { toast(`เลิกทำไม่ได้: ${errMsg(e)}`); return reloadQuiet() } REDO.push(op); await reloadQuiet(); toast(`เลิกทำแล้ว: ${op.label}`) }) }
function redo() { return queue(async () => { const op = REDO.pop(); if (!op) return; try { await op.doFn() } catch (e) { toast(`ทำซ้ำไม่ได้: ${errMsg(e)}`); return reloadQuiet() } UNDO.push(op); await reloadQuiet(); toast(`ทำซ้ำแล้ว: ${op.label}`) }) }
function afterData() {
  if (S.open && !find(S.open)) S.open = null
  renderLayer()
  if (S.view === 'ledger') { syncHead(); renderRows() } else if (S.view === 'settings') redrawSettings(); else refresh()
  quietSync()
}

/* ---- busy popup: a clear "working… done" for actions an officer waits on ---- */
let busyOn = false
async function busy(title, steps, doneTitle, doneText) {
  if (busyOn) return; busyOn = true
  const B = $('busy')
  B.innerHTML = `<div class="busy" data-act="busyclose"><div class="busy-card" role="status" aria-live="polite">
    <div class="ring" id="ring"><svg viewBox="0 0 52 52"><circle class="track-c" cx="26" cy="26" r="24"/><circle class="arc" cx="26" cy="26" r="24"/><path class="tick" d="M16 27l7 7 13-14"/><path class="cross" d="M19 19l14 14M33 19L19 33"/></svg></div>
    <h2 id="b-t">${title}</h2><p id="b-p"><span>กรุณารอสักครู่</span></p>
    <ol class="steps">${steps.map(([l]) => `<li><span>${l}</span><b></b></li>`).join('')}</ol></div></div>`
  const lis = B.querySelectorAll('.steps li')
  for (let i = 0; i < steps.length; i++) {
    lis[i].classList.add('on'); $('b-p').innerHTML = `<span>${steps[i][0]}…</span>`
    const t0 = Date.now()
    let got
    try { got = typeof steps[i][1] === 'function' ? await steps[i][1]() : (await wait(steps[i][2] ?? 500), steps[i][1]) } catch (e) {
      lis[i].classList.replace('on', 'fail'); lis[i].querySelector('b').textContent = 'ไม่สำเร็จ'
      $('ring').classList.add('ok', 'bad'); $('b-t').textContent = 'ไม่สำเร็จ'; $('b-p').innerHTML = `<span>${esc(errMsg(e))}</span>`
      return false // stays open until clicked: the officer reads why
    }
    await wait(Math.max(0, 350 - (Date.now() - t0)))
    lis[i].classList.replace('on', 'done'); lis[i].querySelector('b').textContent = got ?? ''
  }
  $('ring').classList.add('ok'); $('b-t').textContent = doneTitle; $('b-p').innerHTML = `<span>${typeof doneText === 'function' ? doneText() : doneText}</span>`
  await wait(1400)
  closeBusy()
  return true
}
function closeBusy() { const b = $('busy').querySelector('.busy'); if (!b || !busyOn || !$('ring').classList.contains('ok')) return; b.classList.add('out'); setTimeout(() => { $('busy').innerHTML = ''; busyOn = false }, 250) }
// after a write the server pushes on its own about a second later: show it running until the next status
let kicking = false
function quietSync() { kicking = true; syncText(); setTimeout(async () => { await pollStatus(); kicking = false; syncText() }, 2500) }
function syncText() {
  const s = $('sync'), t = $('sync-t'), st = STATUS; if (!st) return
  const run = st.running || kicking, last = st.lastSync || st.lastPull, m = last ? Math.round((Date.now() - new Date(last)) / 60e3) : null
  s.classList.toggle('run', !!run && st.configured); s.classList.toggle('err', !run && !!st.lastError); s.classList.toggle('off', !st.configured)
  t.textContent = !st.configured ? 'ยังไม่เชื่อมต่อชีต' : run ? 'กำลังซิงก์…' : st.lastError ? 'ซิงก์ไม่สำเร็จ' : st.pending ? `รอส่ง ${nf(st.pending)} รายการ` : m === null ? 'ยังไม่เคยซิงก์'
    : m < 1 ? 'ซิงก์แล้วเมื่อสักครู่' : m < 60 ? `ซิงก์แล้ว ${m} นาทีที่แล้ว` : `ซิงก์แล้ว ${new Date(last).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.`
  s.title = st.lastError || 'ซิงก์กับ Google Sheet ตอนนี้'
}
// every 5 s: the sync line; new data from the sheet (or another window) redraws what is on screen
let SEEN = '', CONF = 0, CONNKEY = ''
async function pollStatus() {
  try { STATUS = await api('/sync/status') } catch { return }
  syncText()
  const seen = `${STATUS.lastPull}|${STATUS.lastSync}`
  if (SEEN && seen !== SEEN && !busyOn) { try { if (await loadAll()) afterLoad() } catch {} }
  SEEN = seen
  const n = STATUS.conflicts?.length || 0
  if (n > CONF) toast(`${nf(n)} รายการขัดแย้งกับชีต · เลือกฉบับที่หน้าตั้งค่า`)
  CONF = n
  const ck = JSON.stringify([STATUS.configured, STATUS.connection, STATUS.lastError, n])
  if (ck !== CONNKEY) { CONNKEY = ck; const c = $('conn'); if (c && !c.contains(document.activeElement)) { c.innerHTML = connCard(); thumbs() } }
}
// data changed underneath (a pull): redraw quietly, keep what is open
function afterLoad() {
  if (S.open && !find(S.open)) S.open = null
  if (!S.edit) renderLayer()
  if (S.view === 'ledger') renderRows(); else if (S.view === 'settings') redrawSettings(); else refresh(true)
}

/* ================= PDF: pick the figures (all ticked, so one click prints), optionally count only some values ================= */
const PDF_PARTS = [['kpis', 'สรุปตัวเลข'], ['month', 'เรื่องรับรายเดือน'], ['year', 'เรื่องรับรายปี'], ['trend', 'แนวโน้มตามประเภทปัญหา'], ['heat', 'ประเภทปัญหา × อำเภอ'], ['map', 'แผนที่ความหนาแน่น'], ...TOT.map(([k, t]) => ['t:' + k, 'ยอดรวม' + t])]
let PRINT = null // the values picked per total while the PDF is drawn
const pdfBlocked = () => !S.pdf.sel.size || Object.values(S.pdf.pick).some((p) => p && !p.size)
function openPdf() { const y = S.year || String(TODAY.getFullYear()); S.pdf = { sel: new Set(PDF_PARTS.map((p) => p[0])), pick: {}, per: S.range ? 'range' : 'year', month: y === String(TODAY.getFullYear()) ? iso(TODAY).slice(0, 7) : `${y}-12`, from: S.range?.from || `${y}-01-01`, to: S.range?.to || iso(TODAY) }; renderPdf(true) }
const pdfPerText = () => { const P = S.pdf; if (P.per === 'month') { const [y, m] = P.month.split('-'); return `${MON[m - 1]} ${be(y)}` } if (P.per === 'range') { const o = S.range; S.range = { from: P.from, to: P.to }; const t = rangeText(); S.range = o; return t } return yearWord() }
const pdfList = () => { const P = S.pdf, base = REC.filter((r) => (!S.district || r.district === S.district) && passF(r)); return P.per === 'month' ? base.filter((r) => r.acceptDate.startsWith(P.month)) : P.per === 'range' ? base.filter((r) => r.acceptDate >= P.from && r.acceptDate <= P.to) : scope() }
// a figure too long for one page becomes several, each with its own heading: rankings of 36 rows in two columns, 15 trends
function pages(el) {
  const ol = el.querySelector('ol.rank,.trends'), rank = ol?.matches('.rank'), one = rank ? 18 : 15, n = rank ? 36 : 15
  if (!ol || ol.children.length <= one) return [el]
  const kids = [...ol.children], count = Math.ceil(kids.length / n)
  return Array.from({ length: count }, (_, i) => {
    const c = el.cloneNode(true), o = c.querySelector('ol.rank,.trends'), part = kids.slice(i * n, (i + 1) * n)
    o.replaceChildren(...part)
    c.classList.remove('wide'); o.classList.remove('scroll')
    if (rank) { o.classList.add('long'); o.style.gridTemplateRows = `repeat(${Math.ceil(part.length / 2)},auto)` }
    if (count > 1) c.querySelector('h2').textContent += ` (${i + 1}/${count})`
    return c
  })
}
// draws the picked figures into #print, light theme, one figure per block that never splits across pages
function buildPrint(P) {
  const list = pdfList(), keep = { bars: S.bars, tot: S.tot }
  if (dark()) { printTheme = 'dark'; setTheme('light') }
  S.tot = 'bar'; PRINT = P.pick
  const draw = (bars) => { S.bars = bars; const d = document.createElement('div'); d.innerHTML = statsBody(list); return d }
  const a = draw('month'), b = draw('year')
  Object.assign(S, keep); PRINT = null
  const box = (S.district ? geoBox(GEO_SHAPES.districts[S.district]) : BOX_ALL).join(' ')
  const parts = PDF_PARTS.filter(([id]) => P.sel.has(id)).map(([id]) => (id === 'year' ? b : a).querySelector(`[data-part="${id}"]`)).filter(Boolean)
  for (const el of parts) { el.querySelectorAll('svg.geo').forEach((g) => { g.setAttribute('viewBox', box); g.removeAttribute('id') }); el.querySelectorAll('#hov').forEach((h) => h.remove()) }
  const now = new Date()
  $('print').innerHTML = `<header class="report-h"><div><h1>รายงานสถิติเรื่องร้องเรียน ${pdfPerText()}</h1><p>${esc(ORG.name)} · ${S.district ? 'อ.' + esc(S.district) : 'ทุกอำเภอ'}${fCount() ? ' · ตามตัวกรองที่เลือก' : ''} · ${nf(list.length)} เรื่อง</p></div>
    <p class="when">ออกรายงาน ${now.toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' })}<br>เวลา ${now.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.</p></header>`
    // a grid of cards (the map and its ranking) prints card by card, so no block is taller than a page
    + parts.flatMap((el) => (el.matches('.grid') ? [...el.children] : [el])).flatMap(pages).map((el) => `<div class="pfig">${el.outerHTML}</div>`).join('')
  return parts.length
}
function closeModal() { const M = $('modal'); M.querySelectorAll('.scrim,.dlg').forEach((e) => e.classList.add('out')); setTimeout(() => !S.pdf && !S.ren && (M.innerHTML = ''), 200) }
// the ตำบล choices follow the อำเภอ picked for the district totals (when that part prints only some)
const pdfDist = () => { const d = S.pdf.pick.districts; return d?.size && S.pdf.sel.has('t:districts') ? d : null }
const pdfSrc = (list, key) => { const d = key === 'subDistricts' && pdfDist(); return d ? list.filter((r) => d.has(r.district)) : list }
// a picked ตำบล whose อำเภอ is no longer picked is dropped, so the PDF never prints a choice that isn't shown
const pdfPrune = () => { const d = pdfDist(), p = S.pdf.pick.subDistricts; if (d && p) for (const v of [...p]) if (!d.has(v.split(' · ')[1] ?? '')) p.delete(v) }
function closePdf() { S.pdf = null; const M = $('modal'); M.querySelectorAll('.scrim,.dlg').forEach((e) => e.classList.add('out')); setTimeout(() => !S.pdf && (M.innerHTML = ''), 200) }
function renderPdf(fresh) {
  const M = $('modal'), list = pdfList(), P = S.pdf, sc = M.querySelector('.pdf-b')?.scrollTop || 0, still = fresh ? '' : 'animation:none'
  M.innerHTML = `<div class="scrim" data-act="pdfclose" style="z-index:40;${still}"></div>
  <div class="dlg wide" role="dialog" aria-modal="true" aria-label="ส่งออกรายงาน PDF" style="${still}">
    <h2>ส่งออกรายงาน PDF</h2>
    <div class="pdf-per"><div class="seg" data-seg="pdfper" role="group" aria-label="ช่วงเวลา">${[['year', S.range ? 'ตามหน้าจอ' : S.year ? 'ทั้งปี' : 'ทุกปี'], ['month', 'รายเดือน'], ['range', 'ช่วงวันที่']].map(([k, l]) => `<button data-pdfper="${k}" aria-pressed="${P.per === k}">${l}</button>`).join('')}</div>
      ${P.per === 'month' ? `<select class="field" id="pdf-month" aria-label="เดือน">${YEARS.slice().reverse().flatMap((y) => MON.map((m, i) => [`${y}-${String(i + 1).padStart(2, '0')}`, `${m} ${be(y)}`]).filter(([k]) => k <= iso(TODAY).slice(0, 7)).reverse()).map(([k, l]) => `<option value="${k}" ${k === P.month ? 'selected' : ''}>${l}</option>`).join('')}</select>`
        : P.per === 'range' ? `<input class="field" type="date" id="pdf-from" value="${P.from}" aria-label="ตั้งแต่"><span style="color:var(--t3)">–</span><input class="field" type="date" id="pdf-to" value="${P.to}" aria-label="ถึง">` : ''}
      <b class="num pdf-n">${nf(list.length)} เรื่อง</b></div>
    <p>สถิติ ${pdfPerText()} · ${S.district ? 'อ.' + esc(S.district) : 'ทุกอำเภอ'}${fCount() ? ' · ตามตัวกรองที่เลือก' : ''} · A4 แนวตั้ง แผนภูมิไม่ถูกตัดข้ามหน้า</p>
    <div class="pdf-b"><div class="pdf-q"><button class="fclear" data-act="pdfall">เลือกทั้งหมด</button><button class="fclear" data-act="pdfnone">ไม่เลือกเลย</button></div>
      <div class="parts">${PDF_PARTS.map(([id, l]) => {
        const key = id.startsWith('t:') ? id.slice(2) : null, on = S.pdf.sel.has(id), pick = key && S.pdf.pick[key]
        return `<div class="part ${on ? 'on' : ''}"><div class="row"><label><input type="checkbox" data-pdfp="${id}" ${on ? 'checked' : ''}>${l}</label>
          ${key && on ? `<div class="seg sm" data-seg="pf${key}" role="group" aria-label="นับ">${['ทุกค่า', 'เฉพาะที่เลือก'].map((x, i) => `<button data-pdfm="${key}" data-v="${i}" aria-pressed="${!!pick === !!i}">${x}${i && pick ? `<span class="c">${pick.size}</span>` : ''}</button>`).join('')}</div>` : ''}</div>
          ${pick && on ? `<div class="opts">${counts(pdfSrc(list, key), key).map((r) => `<button class="opt" data-pdfv="${key}" data-fv="${esc(r.name)}" aria-pressed="${pick.has(r.name)}">${esc(shown(key, r.name))}<b>${nf(r.count)}</b></button>`).join('')}</div>` : ''}</div>` }).join('')}</div></div>
    <div class="acts" style="align-items:center"><span style="color:var(--t2);font-size:13px">${nf(S.pdf.sel.size)} จาก ${PDF_PARTS.length} รายการ</span><span class="spacer"></span>
      <button class="btn btn-ghost" data-act="pdfclose">ยกเลิก</button><button class="btn btn-p" data-act="pdfgo" ${pdfBlocked() ? 'disabled' : ''}>พิมพ์ / บันทึก PDF</button></div></div>`
  M.querySelector('.pdf-b').scrollTop = sc
  thumbs()
}

/* ================= settings ================= */
const PAL = ['#3a6ea5', '#2a9d8f', '#e09f3e', '#d1495b', '#8d6e4f', '#5b9e5b', '#e07a5f', '#4a90b8', '#6b7a8f', '#b5835a', '#c0567a', '#3f8f6f']
// sub-type colours are kept per device (Settings, subTypeStyles); a sub-type without one shows its type's colour
const subCol = (t, x) => hex(SET?.subTypeStyles?.[x]?.color) || TC[t] || 'var(--t3)'
const subName = (k) => k.slice(k.indexOf('|') + 1)
const palette = (act, cur) => PAL.map((c) => `<button type="button" class="swb" data-${act}="${c}" aria-pressed="${c === cur}" style="background:${c}" aria-label="สี ${c}"></button>`).join('')
const freeCol = () => PAL.find((c) => !Object.values(TC).includes(c)) || PAL[0]
/* the three lists share one shape: [colour] name (click to rename) [extra] count × */
const LISTS = {
  type: { el: 'types', unit: 'ประเภท', kind: 'Type', items: () => (lk('Type').length ? lk('Type') : TYPES).map((t) => ({ k: t, name: t, col: TC[t], n: REC.filter((r) => r.type === t).length })) },
  sub: { el: 'subs', unit: 'ประเภทย่อย', kind: 'SubType', items: () => { const on = new Set(lk('SubType')); return Object.entries(SUBT).flatMap(([t, l]) => l.filter((x) => !on.size || on.has(x)).map((x) => ({ k: t + '|' + x, name: x, par: t, col: subCol(t, x), n: REC.filter((r) => (!t || r.type === t) && r.subType === x).length }))) } },
  chan: { el: 'chans', unit: 'ช่องทาง', kind: 'Channel', items: () => CHANNELS.map((c) => ({ k: c, name: c, n: REC.filter((r) => r.channel === c).length })) },
  off: { el: 'offs', unit: 'เจ้าหน้าที่', kind: 'Officer', items: () => OFFICERS.map((o) => ({ k: o, name: o, n: [...REC, ...DOCS.report, ...DOCS['extra-doc']].filter((r) => r.officer === o).length })) },
}
// the list as it stands, to change one name in: the sheet's, or the names in use before the first sync
const listNow = (kind) => { const L = LISTS[kind]; return lk(L.kind).length ? lk(L.kind) : kind === 'type' ? [...TYPES] : kind === 'sub' ? uniq(Object.values(SUBT).flat()) : kind === 'chan' ? [...CHANNELS] : [...OFFICERS] }
function listRows(kind, fresh) {
  return LISTS[kind].items().map((it) => `<li class="lrow ${it.k === fresh ? 'new' : ''} ${kind === 'off' && S.off.has(it.k) ? 'off' : ''}" data-row="${esc(kind + '§' + it.k)}">
    <button type="button" class="grip" title="ลากเพื่อเรียงลำดับ" aria-label="เรียงลำดับ ${esc(it.name)} (ลาก หรือกด ↑ ↓)"></button>
    ${it.col ? `<button type="button" class="swb" data-recolor="${esc(kind + '§' + it.k)}" style="background:${it.col}" aria-label="เปลี่ยนสี ${esc(it.name)}"></button>` : '<span></span>'}
    <button type="button" class="nm ren" data-rename="${esc(kind + '§' + it.k)}" title="กดเพื่อเปลี่ยนชื่อ">${esc(it.name)}</button>
    ${kind === 'sub' ? `<label class="par parsel"><span class="tdot" style="background:${it.par ? TC[it.par] : 'var(--t3)'};margin:0"></span><select data-reparent="${esc(it.k)}" aria-label="ประเภทหลักของ ${esc(it.name)}" title="เลือกเพื่อย้ายไปอยู่ใต้ประเภทอื่น"><option value="" ${it.par ? '' : 'selected'}>ไม่ระบุประเภท</option>${TYPES.map((t) => `<option value="${esc(t)}" ${t === it.par ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>` : kind === 'off' ? `<button class="tog" data-offtog="${esc(it.k)}" aria-pressed="${!S.off.has(it.k)}" aria-label="แสดง ${esc(it.name)}"></button>` : '<span></span>'}
    <span class="ct">${nf(it.n)} ${kind === 'off' ? 'รายการ' : 'เรื่อง'}</span><button type="button" class="x" data-remove="${esc(kind + '§' + it.k)}" aria-label="ลบ ${esc(it.name)}" title="เอาออกจากรายการ (เรื่องเดิมยังใช้ชื่อนี้)">×</button></li>`).join('')
}
const redrawList = (kind, fresh) => { const el = $(LISTS[kind].el); if (el) el.innerHTML = listRows(kind, fresh) }
function redrawSettings() { ['type', 'sub', 'chan', 'off'].forEach((k) => redrawList(k)); const c = $('conn'); if (c && !c.contains(document.activeElement)) c.innerHTML = connCard(); const p = $('new-sub-par'); if (p) p.innerHTML = TYPES.map((t) => `<option>${esc(t)}</option>`).join(''); thumbs() }
// the add bar under each list: a name, a colour (and for a sub-type its type), one button
const addBar = (kind) => `<div class="addtype ${kind}"><input class="field" id="new-${kind}" data-newname="${kind}" placeholder="ชื่อ${LISTS[kind].unit}ใหม่" aria-label="ชื่อ${LISTS[kind].unit}ใหม่">
  ${kind === 'sub' ? `<select class="field" id="new-sub-par" aria-label="อยู่ใต้ประเภท">${TYPES.map((t) => `<option>${esc(t)}</option>`).join('')}</select>` : ''}
  ${kind === 'off' || kind === 'chan' ? '' : `<div class="pal" role="group" aria-label="สี">${palette('newcol', S.newCol[kind])}</div>`}
  <button type="button" class="btn btn-p" data-add="${kind}">เพิ่ม${LISTS[kind].unit}</button></div>`
async function addItem(kind) {
  const i = $('new-' + kind), name = i.value.trim(), par = kind === 'sub' ? $('new-sub-par').value : ''
  const taken = kind === 'type' ? TYPES.includes(name) : kind === 'sub' ? (SUBT[par] || []).includes(name) : kind === 'chan' ? CHANNELS.includes(name) : OFFICERS.includes(name)
  if (!name || taken) { i.classList.remove('bad'); void i.offsetWidth; i.classList.add('bad'); i.focus(); return toast(taken ? `มี "${name}" อยู่แล้ว` : `ใส่ชื่อ${LISTS[kind].unit}`) }
  try {
    if (kind === 'type') await saveSet({ typeStyles: { ...SET.typeStyles, [name]: { color: S.newCol.type, icon: '' } } })
    if (kind === 'sub') await saveSet({ subTypeStyles: { ...SET.subTypeStyles, [name]: { color: S.newCol.sub, icon: '' } } })
    const vals = listNow(kind); if (kind === 'sub' || !vals.includes(name)) await putList(LISTS[kind].kind, [...vals, name], kind === 'sub' ? { [name]: par } : undefined)
  } catch (e) { return toast(errMsg(e)) }
  if (kind === 'type') S.newCol.type = freeCol()
  i.value = ''
  redrawList(kind, kind === 'sub' ? par + '|' + name : name)
  if (kind === 'type') { $('new-sub-par').innerHTML = TYPES.map((t) => `<option>${esc(t)}</option>`).join(''); document.querySelectorAll('.addtype.type [data-newcol]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.newcol === S.newCol.type)) }
  toast(`เพิ่ม${LISTS[kind].unit} "${name}" แล้ว`)
}
// rename: the name turns into a field; Enter asks first, because every record that uses the old name changes too
function startRename(btn) {
  const [kind, k] = btn.dataset.rename.split('§'), old = btn.textContent
  const inp = document.createElement('input'); inp.className = 'field ren-in'; inp.value = old; inp.dataset.renkey = btn.dataset.rename
  btn.replaceWith(inp); inp.focus(); inp.select()
  let fin = false
  const done = (ok) => { if (fin || !inp.isConnected) return; fin = true; const v = inp.value.trim(); inp.replaceWith(btn); if (ok && v && v !== old) askRename(kind, k, old, v) }
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); done(true) } if (e.key === 'Escape') { e.stopPropagation(); done(false) } })
  inp.addEventListener('blur', () => done(true))
}
const usesOf = (kind, k) => kind === 'type' ? REC.filter((r) => r.type === k) : kind === 'sub' ? REC.filter((r) => (k.startsWith('|') ? '|' : r.type + '|') + r.subType === k) : [...REC, ...DOCS.report, ...DOCS['extra-doc']].filter((r) => r.officer === k)
function askRename(kind, k, from, to) {
  const n = usesOf(kind, k).length
  S.ren = { kind, k, from, to, n }
  $('modal').innerHTML = `<div class="scrim" data-act="rencancel" style="z-index:40"></div><div class="dlg" role="alertdialog" aria-modal="true" aria-labelledby="ren-t">
    <h2 id="ren-t">เปลี่ยนชื่อ${LISTS[kind].unit}?</h2>
    <div class="ren-ft"><span>${esc(from)}</span><i>→</i><b>${esc(to)}</b></div>
    <p>${n ? `เรื่องที่ใช้ชื่อเดิม <b class="num">${nf(n)}</b> เรื่องจะเปลี่ยนเป็นชื่อใหม่ด้วย และจะส่งไปที่ Google Sheet ในการซิงก์ครั้งถัดไป` : 'ยังไม่มีเรื่องที่ใช้ชื่อนี้'} · กดเลิกทำได้ทันทีหลังเปลี่ยน</p>
    <div class="acts"><button class="btn btn-ghost" data-act="rencancel">ยกเลิก</button><button class="btn btn-p" data-act="renok">ยืนยัน เปลี่ยนชื่อ</button></div></div>`
  setTimeout(() => $('modal').querySelector('[data-act=renok]')?.focus(), 50)
}
// the server renames the list entry and every item that uses it (each one an edit, so the sheet follows);
// this device's colour and the switched-off officers follow the new name here
async function applyRename(kind, k, from, to) {
  await send('POST', `/lookups/${LISTS[kind].kind}/rename`, { from, to, type: kind === 'sub' ? k.split('|')[0] : '' })
  const ts = { ...SET.typeStyles }, ss = { ...SET.subTypeStyles }, off = [...S.off]
  if (kind === 'type') {
    if (ts[from]) { ts[to] = ts[from]; delete ts[from] }
    S.f.type = S.f.type.map((v) => (v === from ? to : v)); if (S.mapType === from) S.mapType = to
  } else if (kind === 'sub') {
    if (ss[from]) { ss[to] = ss[from]; delete ss[from] }
    S.f.subType = S.f.subType.map((v) => (v === from ? to : v))
  } else if (kind === 'chan') {
    S.f.channel = S.f.channel.map((v) => (v === from ? to : v))
  } else {
    const i = off.indexOf(from); if (i >= 0) off[i] = to
    S.f.officer = S.f.officer.map((v) => (v === from ? to : v))
  }
  await saveSet({ typeStyles: ts, subTypeStyles: ss, inactiveOfficers: off })
}
async function setColour(kind, k, c) {
  if (kind === 'type') return saveSet({ typeStyles: { ...SET.typeStyles, [k]: { icon: '', ...SET.typeStyles[k], color: c } } })
  const x = subName(k)
  return saveSet({ subTypeStyles: { ...SET.subTypeStyles, [x]: { icon: '', ...SET.subTypeStyles[x], color: c } } })
}
// the connection card: what the server says about the sheet, and the conflicts waiting on a choice
function connCard() {
  const st = STATUS || {}, s = SET || {}, c = st.conflicts || []
  const [col, word] = !st.configured ? ['var(--t3)', 'ยังไม่ได้เชื่อมต่อ'] : st.lastError ? ['var(--late)', 'ซิงก์ไม่สำเร็จ'] : ['var(--done)', 'เชื่อมต่อแล้ว']
  return `<div class="kv">
    <span>สถานะ</span><b style="display:flex;align-items:center;gap:8px;font-weight:500"><span class="dot" style="background:${col}"></span>${word} · ${s.connection === 'service' ? 'บัญชีบริการ' : 'Apps Script'}</b>
    ${st.lastError ? `<span></span><span class="err-t">${esc(st.lastError)}</span>` : ''}
    <span>Google Sheet</span><input class="field" id="set-sheet" value="${esc(s.sheetUrl || '')}" placeholder="https://docs.google.com/spreadsheets/d/…" aria-label="ลิงก์ Google Sheet">
    <span>ดึงข้อมูลจากชีตทุก</span><div><div class="seg" data-seg="pull" role="group" aria-label="ดึงข้อมูลทุก">${[1, 5, 15].map((m) => `<button data-set="pull" data-v="${m}" aria-pressed="${S.pull == m}">${m} นาที</button>`).join('')}</div></div>
    <span></span>${connTabs((k) => k)}</div>
    ${c.length ? `<div class="confl"><p><b>${nf(c.length)} รายการขัดแย้งกับชีต</b> · มีคนแก้รายการเดียวกันในชีตก่อน เลือกว่าจะใช้ฉบับไหน</p><ul>${c.map((x) => `<li><span class="id">${esc(x.record?.id || 'ใหม่')}</span><span class="tp">${esc(x.record?.topic || x.record?.description || '')}</span><button class="btn btn-ghost" data-resolve="${x.outboxId}" data-keep="sheet">ใช้ของชีต</button><button class="btn" data-resolve="${x.outboxId}" data-keep="mine">ใช้ของเครื่องนี้</button></li>`).join('')}</ul></div>` : ''}`
}
function settingsShell() {
  const sec = (id, h, p, body) => `<section class="card" id="${id}"><div class="card-h"><h2>${h}</h2></div>${p ? `<p>${p}</p>` : ''}${body}</section>`
  return `<div class="head"><h1>ตั้งค่า</h1></div><div class="set">
    <nav id="setnav"><span class="bar" id="setbar"></span><a href="#s-conn">การเชื่อมต่อ</a><a href="#s-type">ประเภทเรื่อง</a><a href="#s-sub">ประเภทย่อย</a><a href="#s-chan">ช่องทาง</a><a href="#s-off">เจ้าหน้าที่</a><a href="#s-help">วิธีใช้</a><a href="#s-app">เวอร์ชัน</a></nav>
    <div>
      ${sec('s-conn', 'การเชื่อมต่อ', '', `<div id="conn">${connCard()}</div>`)}
      ${sec('s-type', 'ประเภทเรื่อง', 'กดสีเพื่อเปลี่ยนสี · กดชื่อเพื่อเปลี่ยนชื่อ (เรื่องเดิมจะเปลี่ยนตาม)', `<ul class="lrows" id="types">${listRows('type')}</ul>${addBar('type')}`)}
      ${sec('s-sub', 'ประเภทย่อย', 'เรียงตามประเภทหลัก · กดชื่อเพื่อเปลี่ยนชื่อ', `<ul class="lrows" id="subs">${listRows('sub')}</ul>${addBar('sub')}`)}
      ${sec('s-chan', 'ช่องทาง', 'ช่องทางที่รับเรื่อง · กดชื่อเพื่อเปลี่ยนชื่อ (เรื่องเดิมจะเปลี่ยนตาม)', `<ul class="lrows" id="chans">${listRows('chan')}</ul>${addBar('chan')}`)}
      ${sec('s-off', 'เจ้าหน้าที่', 'ปิดสวิตช์เพื่อซ่อนจากตัวเลือกและสถิติบนเครื่องนี้ · กดชื่อเพื่อแก้ชื่อ', `<ul class="lrows" id="offs">${listRows('off')}</ul>${addBar('off')}`)}
      ${sec('s-help', 'วิธีใช้', '', GUIDE(true))}
      ${sec('s-app', 'เวอร์ชันโปรแกรม', 'โปรแกรมตรวจหารุ่นใหม่เองทุกครั้งที่เปิด อัปเดตแล้วข้อมูลในเครื่องไม่หาย', `<div class="kv"><span>รุ่นที่ใช้อยู่</span><b class="num" style="font-weight:500">${esc(VER || '—')}</b>
        <span></span><div style="display:flex;gap:10px;align-items:center"><button class="btn" data-act="update">ตรวจหาอัปเดต</button><span id="upd-msg" style="color:var(--t2);font-size:13px"></span></div></div>`)}
      <div style="height:40vh"></div>
    </div></div>`
}
function spy() {
  const nav = $('setnav'); if (!nav) return
  const links = [...nav.querySelectorAll('a')]
  let on = links[0]
  for (const a of links) if (document.querySelector(a.getAttribute('href')).getBoundingClientRect().top < 140) on = a
  links.forEach((a) => a.classList.toggle('on', a === on))
  const bar = $('setbar'); bar.style.top = on.offsetTop + 'px'; bar.style.height = on.offsetHeight + 'px'
}
addEventListener('scroll', () => S.view === 'settings' && spy(), { passive: true })

/* ================= screens: a fixed head, and a body that redraws ================= */
const titleText = () => S.view === 'overview' ? `ภาพรวม <span class="num">${yearWord()}</span>${S.district ? ` · อ.${esc(S.district)}` : ''}` : `สถิติ <span class="num">${yearWord()}</span>${S.district ? ` · อ.${esc(S.district)}` : ''}`
const dashHead = (extra = '') => `<div class="head"><h1 id="title">${titleText()}</h1>${S.view === 'overview' ? qhelp() : ''}<span class="spacer"></span>${pickCtl('district')}${pickCtl('year')}${rangeBtn()}${filterBtn()}${extra}</div><div class="fchips" id="fchips"></div>`
const BODY = { overview: overviewBody, stats: statsBody }
let INSIGHTS = []
const qhelp = () => `<span class="qhelp" id="qhelp" tabindex="0" role="button" aria-label="ข้อสังเกตจากตัวเลข" aria-describedby="qpop"><span class="q">?</span><span class="qn" id="qn"></span><span class="qpop" id="qpop" role="tooltip"></span></span>`
function fillInsights() {
  const q = $('qpop'); if (!q) return
  q.innerHTML = `<b class="qh">ข้อสังเกต ${yearWord()}${S.district ? ` · อ.${esc(S.district)}` : ''}</b>${INSIGHTS.map(([c, n], i) => `<div class="note" style="--i:${i};--c:${c}">${n}</div>`).join('') || '<div class="note">ไม่มีข้อสังเกต</div>'}`
  $('qn').textContent = INSIGHTS.length || ''
}
function drawBody() { $('body').innerHTML = BODY[S.view](); rollAll($('body')); thumbs(); fillInsights(); if (S.view === 'stats') zoomTo(S.district ? geoBox(GEO_SHAPES.districts[S.district]) : BOX_ALL) }
const ORDER = ['overview', 'ledger', 'stats', 'settings']
function render(anim = true, prev = S.view) {
  document.querySelectorAll('#tabs button').forEach((b) => b.setAttribute('aria-current', b.dataset.go === S.view ? 'page' : 'false')); $('here').textContent = VNAME[S.view]
  closeFilter()
  const html = document.documentElement
  html.dataset.dir = ORDER.indexOf(S.view) >= ORDER.indexOf(prev) ? 'f' : 'b'
  const go = () => {
    const v = $('view'); if (anim) scrollTo({ top: 0, behavior: 'instant' })
    if (S.view === 'ledger') { v.innerHTML = `<div class="view">${ledgerShell()}</div>`; renderRows(true); setTimeout(() => $('rows')?.classList.remove('enter'), 900) }
    else if (S.view === 'settings') { v.innerHTML = `<div class="view">${settingsShell()}</div>`; spy() }
    else { for (const k in ODO) if (!k.startsWith('rows')) ODO[k] = 0; v.innerHTML = `<div class="view">${dashHead(S.view === 'stats' ? '<button class="btn" data-act="pdf">ส่งออก PDF</button>' : '')}<div id="body"></div></div>`; drawBody() }
    syncHead(); remember()
  }
  const dx = html.dataset.dir === 'f' ? 1 : -1, tok = ++navTok
  const enter = () => $('view').firstElementChild?.animate([{ opacity: 0, transform: `translateX(${dx * 24}px)` }, { opacity: 1, transform: 'none' }], { duration: 340, easing: 'cubic-bezier(.2,.7,.2,1)' })
  const old = $('view').firstElementChild
  if (!anim || calm() || !old) { go(); if (anim) enter(); return }
  // the old page leaves first; a quick second click skips straight to the newest page
  old.animate([{ opacity: 0, transform: `translateX(${dx * -16}px)` }], { duration: 130, easing: 'ease-in', fill: 'forwards' }).finished.then(() => { if (tok !== navTok) return; go(); enter() })
}
let navTok = 0
// map: the area under the pointer (a whole อำเภอ at district level) is lifted above the map with a shadow
document.addEventListener('mouseover', (e) => {
  const c = e.target.closest?.('.geo path.cell'), h = $('hov'); if (!h) return
  if (!c) return h.classList.remove('on')
  const d = c.dataset.hov ? GEO_SHAPES.districts[c.dataset.hov] : c.getAttribute('d')
  if (h.getAttribute('d') !== d) { h.classList.remove('on'); h.setAttribute('d', d); void h.getBoundingClientRect() }
  h.style.fill = c.style.fill; h.classList.add('on')
})
/* ---- the logo switches organization: it flips, and the other one's colours spread out from it ---- */
function brandSync() {
  const b = $('brand'), img = b.querySelector('img')
  img.src = ORG.logo; img.alt = ORG.alt; b.title = `${ORG.name} · คลิกเพื่อสลับหน่วยงาน`
  const intro = document.querySelector('#intro img'); if (intro) intro.src = ORG.logo
  document.title = `ทะเบียนเรื่องร้องเรียน · ${ORG.name}`
  const fav = document.querySelector('link[rel=icon]'); if (fav) fav.href = '/' + ORG.logo
  document.documentElement.dataset.org = ORG.id
}
let switching = false
async function switchOrg() {
  if (switching || busyOn) return
  switching = true
  try { await chain } catch {}
  const prev = ORG, next = ORG.id === 'drt' ? ORGS.ocpb : ORGS.drt, h = document.documentElement, img = $('brand').querySelector('img')
  const flip = (a, b, ms, ease) => (calm() ? Promise.resolve() : img.animate([{ transform: `perspective(320px) rotateY(${a}deg)` }, { transform: `perspective(320px) rotateY(${b}deg)` }], { duration: ms, easing: ease, fill: 'forwards' }).finished)
  const half = flip(0, 90, 260, 'cubic-bezier(.55,0,.8,.3)')
  ORG = next; setOrg(next.id)
  try { await Promise.all([loadAll(), half]) } catch (e) {
    ORG = prev; setOrg(prev.id); await loadAll().catch(() => {})
    await flip(90, 0, 260, 'ease-out'); img.getAnimations().forEach((a) => a.cancel()); switching = false
    return toast(`เปิดข้อมูลของ${next.name}ไม่ได้: ${errMsg(e)}`)
  }
  try { localStorage.setItem('drt-org', next.id) } catch {}
  // what was open, the filters, undo and back/forward all belong to the other organization's data
  UNDO.length = 0; REDO.length = 0; HIST.length = 0; FWD.length = 0; here = null
  Object.assign(S, { open: null, edit: null, dlg: null, pdf: null, sel: -1, q: '', st: '', district: '', range: null, mapType: '', limit: 60, pick: new Set() })
  for (const k in S.f) S.f[k] = []
  SEEN = ''; CONF = 0; CONNKEY = ''
  const apply = () => {
    img.getAnimations().forEach((a) => a.cancel()); img.style.transform = 'perspective(320px) rotateY(-90deg)'
    brandSync(); renderLayer(); renderForm(); render(false); navSync()
  }
  const land = () => { const a = flip(-90, 0, 520, 'cubic-bezier(.3,1.4,.5,1)'); img.style.transform = ''; a.then(() => img.getAnimations().forEach((x) => x.cancel())) }
  if (document.startViewTransition && !calm() && !document.hidden) {
    const b = img.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2
    h.style.setProperty('--cx', x + 'px'); h.style.setProperty('--cy', y + 'px'); h.style.setProperty('--cr', Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) + 'px')
    h.dataset.vtheme = 1
    const vt = document.startViewTransition(apply)
    vt.ready.then(land, land); vt.finished.catch(() => {}).finally(() => { delete h.dataset.vtheme; switching = false })
  } else { apply(); land(); switching = false }
  toast(next.name)
  pollStatus()
}
$('brand').addEventListener('click', (e) => { e.preventDefault(); switchOrg() })
// same screen, new figures: only card contents change
function refresh(nav) {
  pruneSub(); subFacet()
  syncHead()
  if (!nav) remember()
  if (S.view === 'ledger') { S.limit = 60; S.sel = -1; return renderRows() }
  if (S.view === 'settings') return thumbs()
  morph($('body'), drawBody)
}
// controls in the fixed head follow the state without being redrawn (so an open dropdown stays open)
function syncHead() {
  document.querySelectorAll('.head .seg > button[data-set]').forEach((b) => b.setAttribute('aria-pressed', String(S[b.dataset.set]) === b.dataset.v))
  document.querySelectorAll('[data-pick]').forEach((seg) => {
    const k = seg.dataset.pick
    seg.querySelector('[data-all]').setAttribute('aria-pressed', !S[k])
    seg.querySelector('.segsel').setAttribute('aria-pressed', !!S[k])
    seg.querySelector('select').value = S[k] || S.last[k]
  })
  const t = $('title'); if (t && t.innerHTML !== titleText()) { t.innerHTML = titleText(); t.animate?.([{ opacity: .3, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: 'ease-out' }) }
  const n = fCount(), fb = $('fbtn')
  if (fb) { fb.classList.toggle('on', !!n); $('fbadge').innerHTML = n ? `<span class="badge">${n}</span>` : '' }
  const fc = $('fchips')
  if (fc) fc.innerHTML = facetsHere().flatMap((k) => S.f[k].map((v) => `<span class="fchip"><span>${FACETS[k][0]}:</span>${esc(v)}<button data-unf="${k}" data-fv="${esc(v)}" aria-label="เอาออก">×</button></span>`)).join('') + (n ? '<button class="fclear" data-act="fclear">' + BROOM + 'ล้างตัวกรอง</button>' : '')
  thumbs()
}
const setScope = (k, v) => { if (k === 'year') S.range = null; S[k] = v; if (v) S.last[k] = v; refresh() }
const go = (v) => { if (v === S.view) return; const prev = S.view; S.view = v; S.pick.clear(); bulkBar(); S.sel = -1; render(true, prev) }

/* ================= events ================= */
document.addEventListener('pointerdown', (e) => {
  // choosing the dropdown half while "all" is on switches to the last one used, and the list still opens
  const ss = e.target.closest('.segsel'); if (!ss) return
  const k = ss.parentElement.dataset.pick; if (!S[k]) setScope(k, S.last[k])
})
document.addEventListener('click', (e) => {
  if ($('pop').firstChild && !e.target.closest('.pop,#fbtn,.palpop,[data-recolor],.stpop,[data-stc],#rngb')) { if ($('pop').querySelector('.palpop,.stpop')) $('pop').innerHTML = ''; else closeFilter() }
  const t = e.target.closest('[data-go],[data-set],[data-act],[data-open],[data-sort],[data-jump],[data-draft-st],[data-draft-anon],[data-draft-prov],[data-draft-reg],[data-ctab],[data-cell],[data-go-area],[data-all],[data-f],[data-more],[data-unf],[data-pickf],[data-subq],[data-offtog],[data-pdfm],[data-pdfv],[data-pin],[data-recolor],[data-newcol],[data-setcol],[data-rename],[data-add],[data-chk],[data-chkall],[data-chkcell],[data-stc],[data-stset],[data-offjump],[data-rq],[data-pdfper],[data-remove],[data-resolve]')
  if (!t) return
  if (t.dataset.go) return go(t.dataset.go)
  if (t.dataset.pin) { const r = find(t.dataset.pin), k = r.keyId, old = r.pin || '', v = old ? '' : 'ปักหมุด'; S.flash = k; return commit(`${v ? 'ปักหมุด' : 'เลิกปักหมุด'} ${r.id || r.topic}`, () => put(k, { pin: v }), () => put(k, { pin: old })) }
  if (t.dataset.newcol) { const kind = t.closest('.addtype').classList.contains('sub') ? 'sub' : 'type'; S.newCol[kind] = t.dataset.newcol; return t.parentElement.querySelectorAll('.swb').forEach((b) => b.setAttribute('aria-pressed', b === t)) }
  if (t.dataset.recolor) { const b = t.getBoundingClientRect(), [kind, k] = t.dataset.recolor.split('§'); $('pop').innerHTML = `<div class="palpop" style="top:${b.bottom + 6}px;left:${b.left - 6}px"><div class="pal">${palette('setcol', kind === 'type' ? TC[k] : subCol(k.split('|')[0], subName(k)))}</div></div>`; $('pop').dataset.for = t.dataset.recolor; return }
  if (t.dataset.setcol) { const [kind, k] = $('pop').dataset.for.split('§'); $('pop').innerHTML = ''; setColour(kind, k, t.dataset.setcol).then(() => { redrawList(kind); if (kind === 'type') redrawList('sub'); toast('เปลี่ยนสีแล้ว') }, (e) => toast(errMsg(e))); return }
  if (t.dataset.rename) return startRename(t)
  if (t.dataset.chkcell !== undefined) return
  if (t.dataset.chk) { const k = t.dataset.chk; t.checked ? S.pick.add(k) : S.pick.delete(k); t.closest('tr').classList.toggle('picked', t.checked); return bulkBar() }
  if (t.dataset.chkall !== undefined) { S.list.slice(0, S.limit).forEach((r) => (t.checked ? S.pick.add(r.keyId) : S.pick.delete(r.keyId))); return renderRows() }
  if (t.dataset.stc) { const r = find(t.dataset.stc), b = t.getBoundingClientRect()
    if ($('pop').dataset.for === r.keyId && $('pop').querySelector('.stpop')) { $('pop').innerHTML = ''; $('pop').dataset.for = ''; return }
    $('pop').dataset.for = r.keyId
    $('pop').innerHTML = `<div class="stpop" role="menu" style="top:${b.bottom + 6}px;left:${Math.min(b.left, innerWidth - 230)}px">${STATES.map((x, i) => `<button role="menuitem" data-stset="${x}" aria-current="${r.state === x}" style="--i:${i}"><span class="dot" style="background:${SC[x][0]}"></span>${x}${r.state === x ? '<span class="now">ตอนนี้</span>' : ''}</button>`).join('')}</div>`; return }
  if (t.dataset.stset) { const r = find($('pop').dataset.for), k = r.keyId, v = t.dataset.stset, old = r.state; $('pop').innerHTML = ''; $('pop').dataset.for = ''; if (v === old) return; S.flash = k
    return commit(`${r.id || r.topic} → ${v}`, () => put(k, { state: v }), () => put(k, { state: old })) }
  if (t.dataset.offjump) { S.reg = 'record'; S.f = { type: [], subType: [], state: [], channel: [], officer: [t.dataset.offjump], sender: [] }; S.st = 'open'; S.q = ''; S.sort = 'age'; S.desc = true; S.range = null; S.year = ''; return go('ledger') }
  if (t.dataset.rq) { const [f, to] = t.dataset.rq.split('|'); return setRange(f, to) }
  if (t.dataset.pdfper) { S.pdf.per = t.dataset.pdfper; return renderPdf() }
  if (t.dataset.add) return addItem(t.dataset.add)
  if (t.dataset.pickf) { const a = S.f[t.dataset.pickf], v = t.dataset.fv; a.includes(v) ? a.splice(a.indexOf(v), 1) : a.push(v); return refresh() }
  if (t.dataset.subq) { S.q = t.dataset.subq; S.reg = 'record'; S.st = ''; return go('ledger') }
  if (t.dataset.offtog) { const o = t.dataset.offtog, on = S.off.has(o); on ? S.off.delete(o) : S.off.add(o); t.setAttribute('aria-pressed', on); t.closest('.lrow').classList.toggle('off', !on); saveSet({ inactiveOfficers: [...S.off] }).catch((e) => toast(errMsg(e))); return }
  if (t.dataset.remove) { const [kind, k] = t.dataset.remove.split('§'), name = kind === 'sub' ? subName(k) : k, before = listNow(kind), pars = subPars(), L = LISTS[kind]
    if (!before.includes(name)) return toast(`"${name}" ไม่ได้อยู่ในรายการของชีต`)
    return commit(`เอา "${name}" ออกจากรายการ${L.unit}`, () => putList(L.kind, before.filter((v) => v !== name)), () => putList(L.kind, before, pars)) }
  if (t.dataset.resolve) { const id = t.dataset.resolve, keep = t.dataset.keep; t.disabled = true
    return send('POST', `/sync/conflicts/${id}/resolve`, { keep }).then(async () => { toast(keep === 'sheet' ? 'ใช้ฉบับในชีตแล้ว' : 'ใช้ฉบับของเครื่องนี้แล้ว'); CONNKEY = ''; await loadAll().catch(() => {}); await pollStatus(); afterLoad() }, (e) => { t.disabled = false; toast(errMsg(e)) }) }
  if (t.dataset.pdfm) { const k = t.dataset.pdfm; S.pdf.pick[k] = t.dataset.v === '1' ? new Set() : undefined; pdfPrune(); return renderPdf() }
  if (t.dataset.pdfv) { const p = S.pdf.pick[t.dataset.pdfv], v = t.dataset.fv; p.has(v) ? p.delete(v) : p.add(v); pdfPrune(); return renderPdf() }
  if (t.dataset.all) return setScope(t.dataset.all, '')
  if (t.dataset.f) { const k = t.dataset.f, v = t.dataset.fv, a = S.f[k]; a.includes(v) ? a.splice(a.indexOf(v), 1) : a.push(v); t.setAttribute('aria-pressed', a.includes(v)); return refresh() }
  if (t.dataset.more) { const k = t.dataset.more, on = !S.exp.delete(k); if (on) S.exp.add(k); refresh(true); return on || document.querySelector(`[data-more="${k}"]`)?.closest('.card').scrollIntoView({ block: 'nearest' }) }
  if (t.dataset.unf) { const a = S.f[t.dataset.unf]; a.splice(a.indexOf(t.dataset.fv), 1); document.querySelectorAll(`.opt[data-f="${t.dataset.unf}"]`).forEach((o) => o.dataset.fv === t.dataset.fv && o.setAttribute('aria-pressed', false)); return refresh() }
  if (t.dataset.jump !== undefined) { S.st = t.dataset.jump; S.reg = 'record'; S.q = ''; S.sort = t.dataset.jump === 'late' ? 'age' : 'acceptDate'; S.desc = true; return go('ledger') }
  if (t.dataset.cell) { const [sub, d] = t.dataset.cell.split(' · '); if (!S.district) return setScope('district', d); S.q = sub; S.reg = 'record'; S.st = ''; return go('ledger') }
  if (t.dataset.goArea) { if (t.dataset.sub) { S.q = t.dataset.sub; S.reg = 'record'; S.st = ''; return go('ledger') } return setScope('district', t.dataset.goArea) }
  if (t.dataset.set === 'pull') { t.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b === t)); thumbs(); return saveSet({ pullMinutes: Number(t.dataset.v) }).then(() => toast(`ดึงข้อมูลจากชีตทุก ${t.dataset.v} นาที`), (e) => toast(errMsg(e))) }
  if (t.dataset.set && t.tagName === 'BUTTON') {
    S[t.dataset.set] = t.dataset.v
    if (t.dataset.set === 'reg') { const from = t.closest('.seg').querySelector('[aria-pressed=true]').dataset.v; S.reg = from; if (from === t.dataset.v) return; S.reg = t.dataset.v; S.st = ''; S.sort = 'acceptDate'; S.desc = true; S.limit = 60; S.sel = -1; switchReg(from); return remember() }
    return refresh()
  }
  if (t.dataset.sort) { const k = t.dataset.sort; S.desc = S.sort === k ? !S.desc : true; S.sort = k; return renderRows() }
  // a link inside the card (the complaint a letter answers, its reply letters) remembers the card it came from
  if (t.dataset.open) { const from = t.closest('.sheet') && S.open && S.open !== t.dataset.open ? S.open : null; S.trail = from ? [...(S.trail || []), from] : []; S.open = t.dataset.open; S.edit = null; if (S.view === 'ledger') { S.sel = S.list.findIndex((r) => r.keyId === S.open); renderRows() } return renderLayer() }
  if (t.dataset.ctab) { S.ctab = t.dataset.ctab; const box = t.closest('.ctabs'); box.querySelectorAll('[data-ctab]').forEach((b) => { b.setAttribute('aria-pressed', b === t); b.setAttribute('aria-selected', b === t) }); box.querySelectorAll('.ctpane').forEach((p) => { p.hidden = p.dataset.pane !== S.ctab }); thumbs(); return }
  if (t.dataset.draftReg) { const e = S.edit, rg = t.dataset.draftReg; if (!e || (e.register || 'record') === rg) return; S.edit = draftFor(rg, { topic: e.topic, description: e.description, acceptDate: e.acceptDate }); return renderForm() }
  if (t.dataset.draftProv) { S.edit.other = t.dataset.draftProv === '1'; if (S.edit.other && S.edit.province === OTHER_PROV) S.edit.province = ''; if (S.edit.err) delete S.edit.err.district; return renderForm() }
  if (t.dataset.draftAnon) { S.edit.anon = t.dataset.draftAnon === '1'; return renderForm() }
  if (t.dataset.draftSt) { const was = S.edit.state === WAIT; S.edit.state = t.dataset.draftSt; if (was !== (S.edit.state === WAIT)) return renderForm(); t.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b === t)); return thumbs() }
  const a = t.dataset.act
  if (a === 'filter') return openFilter()
  if (a === 'theme') return setTheme(dark() ? 'light' : 'dark', true)
  if (a === 'rencancel') { S.ren = null; return closeModal() }
  if (a === 'renok') { const g = S.ren; S.ren = null; closeModal(); return commit(`เปลี่ยนชื่อ "${g.from}" เป็น "${g.to}"`, () => applyRename(g.kind, g.k, g.from, g.to), () => applyRename(g.kind, g.kind === 'sub' ? g.k.split('|')[0] + '|' + g.to : g.to, g.to, g.from)) }
  if (a === 'fdone') return closeFilter()
  if (a === 'fclear') { for (const k in S.f) S.f[k] = []; document.querySelectorAll('.opt').forEach((o) => o.setAttribute('aria-pressed', false)); return refresh() }
  if (a === 'undo') return undo()
  if (a === 'redo') return redo()
  if (a === 'close') { S.open = null; S.edit = null; S.dlg = null; return renderLayer() }
  if (a === 'new' || a === 'edit') { const b = t.getBoundingClientRect(); S.fo = [b.left + b.width / 2 - innerWidth / 2, b.top + b.height / 2 - innerHeight / 2] }
  if (a === 'new' && S.edit) { S.edit = null; return renderLayer() }
  if (a === 'new') { S.edit = draftFor(S.view === 'ledger' ? S.reg : 'record'); return renderForm() }
  if (a === 'edit') { S.edit = { ...find(S.open) }; return renderLayer() }
  if (a === 'cancel') { S.edit = null; return renderForm() }
  if (a === 'save') {
    const e = S.edit, err = {}, isDoc = !!e.register, need = (k, m) => { if (!String(e[k] || '').trim()) err[k] = m }
    if (!isDoc) {
      if (e.id && e.id.trim()) { const n = normId(e.id, e.acceptDate); if (!n) err.id = 'รูปแบบ 0123/2569'; else if (REC.some((x) => x.id === n && x.keyId !== e.keyId)) err.id = `เลข ${n} มีแล้ว`; else e.id = n } else e.id = ''
      const must = { topic: 'ใส่หัวข้อ', ...(e.anon ? {} : { reporter: 'ใส่ชื่อผู้ร้อง' }), channel: 'เลือกช่องทาง', ...(e.other ? {} : { district: 'เลือกอำเภอ' }), type: 'เลือกประเภท' }
      for (const [k, m] of Object.entries(must)) if (!String(e[k] ?? '').trim()) err[k] = m
    } else { if (e.bookDate && !isDate(e.bookDate)) err.bookDate = 'เลือกวันที่' }
    if (!isDate(e.acceptDate)) err.acceptDate = 'เลือกวันที่'
    if (Object.keys(err).length) { e.err = err; return renderLayer() }
    delete e.err; S.edit = null; launch(t)
    if (e.anon) e.reporter = ANON
    if (!e.register && e.state === WAIT) e.officer = ''
    delete e.anon
    if (!e.register) { if (e.other) { e.province = String(e.province ?? '').trim() && e.province !== OTHER_PROV ? e.province.trim() : OTHER_PROV; e.district = ''; e.subDistrict = '' } else if (ORG.province) e.province = '' }
    delete e.other
    for (const k of e.register ? ['topic', 'description', 'sender', 'bookNumber'] : ['topic', 'description', 'reporter', 'address', 'contact']) if (!String(e[k] ?? '').trim()) e[k] = '-'
    const rg = isDoc ? e.register : 'record'
    if (e.keyId) {
      const rec = find(e.keyId), k = rec.keyId, skip = ['keyId', 'register', 'rev', 'updatedAt', 'deletedAt']
      const fields = Object.fromEntries(Object.keys(e).filter((x) => !skip.includes(x)).map((x) => [x, e[x]])), before = Object.fromEntries(Object.keys(fields).map((x) => [x, rec[x]]))
      S.open = k; S.flash = k
      commit(`แก้ไข ${rec.id || (isDoc ? 'หนังสือใหม่' : 'เรื่องใหม่')}`, () => put(k, fields), () => put(k, before))
    } else {
      const r = isDoc ? { ...BLANK_DOC(rg), ...e } : { ...BLANK_REC(), ...e, receiveDate: e.acceptDate }
      S.reg = rg; S.st = ''; S.q = ''; S.year = e.acceptDate.slice(0, 4); S.range = null; S.sort = 'acceptDate'; S.desc = true
      if (S.view !== 'ledger') { S.view = 'ledger'; render(false) }
      let made = null
      commit(`${isDoc ? 'ลงรับหนังสือ' : 'รับเรื่อง'} "${r.topic}"`, async () => { made = await send('POST', base(rg), { record: r }); S.open = made.keyId; S.flash = made.keyId },
        async () => { const cur = find(made.keyId); if (!cur) throw new Error('รายการนี้ได้เลขใหม่จากชีตแล้ว'); await del(made.keyId, undoOfficer(cur), 'เลิกทำการลงรับ') })
    }
    return
  }
  if (a === 'del') { S.dlg = {}; return renderLayer() }
  if (a === 'dlgclose') { S.dlg = null; return renderLayer() }
  if (a === 'dlgok') {
    const o = $('d-off').value, w = $('d-why').value.trim(), err = {}
    if (!o) err.o = 'เลือกเจ้าหน้าที่'; if (!w) err.w = 'ใส่เหตุผล'
    if (err.o || err.w) { S.dlg = { err, o, w }; return renderLayer() }
    const r = find(S.open), k = r.keyId, noun = 'state' in r ? 'เรื่อง' : 'หนังสือ'
    let gone = null
    S.dlg = null; S.open = null
    return queue(async () => {
      const ok = await busy('กำลังลบ', [['บันทึกผู้ลบและเหตุผล', async () => { gone = await del(k, o, w); return 'เสร็จ' }], ['ส่งไปที่ Google Sheet', () => waitPushed()]], 'ลบเรียบร้อย', 'กดเลิกทำได้ถ้าลบผิด')
      if (!gone) return reloadQuiet()
      if (!ok) await reloadQuiet()
      await done(`ลบ ${r.id || noun + 'ใหม่'}`, async () => { gone = await del(k, o, w) }, () => restore(k, gone.rg, gone.rev))
    })
  }
  if (a === 'sync') { let r = null
    return busy('กำลังซิงก์กับ Google Sheet', [['ส่งรายการที่ค้าง', async () => { r = await send('POST', '/sync/push'); return `${nf(r.push.pushed)} รายการ` }],
      ['ดึงข้อมูลล่าสุด', async () => { await loadAll(); return `${nf(r.pull.records + r.pull.docs)} รายการ` }], ['ตรวจรายการขัดแย้ง', async () => { await pollStatus(); return r.push.conflicts ? `${nf(r.push.conflicts)} รายการ` : 'ไม่พบ' }]],
      'ซิงก์เสร็จแล้ว', () => (r?.push.conflicts ? 'มีรายการขัดแย้ง เลือกฉบับที่หน้าตั้งค่า' : 'ข้อมูลในเครื่องตรงกับชีต')).then(() => { pollStatus(); afterLoad() }) }
  if (a === 'busyclose') return closeBusy()
  if (a === 'more') { S.limit += 60; return renderRows() }
  if (a === 'csv') { const keys = S.list.map((r) => r.keyId), rg = S.reg; let out = null
    return busy('กำลังส่งออก CSV', [['เตรียมรายการตามตัวกรอง', `${nf(keys.length)} รายการ`, 300], ['เขียนไฟล์', async () => { out = await send('POST', `${base(rg)}/export.csv`, { keys }); return `${nf(out.rows)} แถว` }]],
      'ส่งออกเสร็จแล้ว', () => `บันทึกไว้ที่ ${esc(out?.path || 'โฟลเดอร์ Downloads')}`) }
  if (a === 'pdf') return openPdf()
  if (a === 'rangeclear') { S.range = null; $('pop').innerHTML = ''; refresh(); const b = $('rngb'); if (b) b.outerHTML = rangeBtn(); return }
  if (a === 'range') return $('pop').querySelector('.rpop') ? ($('pop').innerHTML = '') : openRange()
  if (a === 'rangeapply') { const f = $('r-from').value, to = $('r-to').value; if (!f || !to) return toast('เลือกวันที่ให้ครบ'); return setRange(f, to) }
  if (a === 'unpick') { S.pick.clear(); return renderRows() }
  if (a === 'pdfclose') return closePdf()
  if (a === 'pdfall') { PDF_PARTS.forEach(([id]) => S.pdf.sel.add(id)); return renderPdf() }
  if (a === 'pdfnone') { S.pdf.sel.clear(); return renderPdf() }
  if (a === 'pdfgo') { const per = pdfPerText(), cnt = pdfList().length, n = buildPrint(S.pdf); closePdf()
    return busy('กำลังสร้าง PDF', [['คำนวณสถิติ ' + per, `${nf(cnt)} เรื่อง`, 300], ['จัดหน้า A4', `${n} แผนภูมิ`, 300]], 'พร้อมพิมพ์', 'เลือก “บันทึกเป็น PDF” ในหน้าต่างพิมพ์').then(() => setTimeout(() => print(), 200)) }
  if (a === 'printone') return printItems([find(S.open)].filter(Boolean))
  if (a === 'printpick') return printItems(S.list.filter((r) => S.pick.has(r.keyId)))
  if (a === 'cardback') { S.open = (S.trail || []).pop() || null; if (S.open && !find(S.open)) S.open = null; S.edit = null; if (S.open && S.view === 'ledger') { S.sel = S.list.findIndex((r) => r.keyId === S.open); renderRows() } return renderLayer() }
  if (a === 'back') return travel(HIST, FWD)
  if (a === 'fwd') return travel(FWD, HIST)
  if (a === 'test') { let title = ''
    return busy('กำลังทดสอบการเชื่อมต่อ', [['เปิดชีตและตรวจแท็บ', async () => { title = (await send('POST', '/sync/test')).title; return 'สำเร็จ' }]], 'เชื่อมต่อได้', () => `“${esc(title)}” พร้อมใช้งาน`) }
  if (a === 'reconnect') return openSetup(1)
  if (a === 'sheetno') { if (S.sheetAsk) S.sheetAsk.el.value = SET?.sheetUrl || ''; S.sheetAsk = null; return closeModal() }
  if (a === 'sheetyes') { const q = S.sheetAsk; S.sheetAsk = null; closeModal(); return q?.save() }
  if (a === 'reload') return location.reload()
  if (a === 'update') return checkUpdate(true)
  if (a === 'updlater') { S.upd = null; return closeModal() }
  if (a === 'updgo') return runUpdate()
  if (a === 'province') return setScope('district', '')
})
document.addEventListener('change', (e) => {
  const t = e.target
  if (t.dataset.pickset) return setScope(t.dataset.pickset, t.value)
  if (t.dataset.reparent !== undefined) { const [x, from] = reparentNow(t.dataset.reparent, t.value), to = t.value
    const set = (p) => putList('SubType', uniq([...listNow('sub'), x]), { [x]: p }).then(() => redrawSettings())
    return commit(`ย้าย "${x}" ไปอยู่ใต้${to ? ' ' + to : 'ไม่ระบุประเภท'}`, () => set(to), () => set(from)) }
  if (t.id === 'pdf-month') { S.pdf.month = t.value; return renderPdf() }
  if (t.id === 'pdf-from' || t.id === 'pdf-to') { S.pdf[t.id.slice(4)] = t.value; return renderPdf() }
  if (t.dataset.bulk && t.value) { const k = t.dataset.bulk, v = t.value, keys = [...S.pick].filter(find), before = keys.map((x) => [x, find(x)[k]]), n = keys.length
    S.pick.clear()
    return commit(`${k === 'state' ? 'เปลี่ยนสถานะ' : 'มอบให้ ' + v} ${nf(n)} ${S.reg === 'record' ? 'เรื่อง' : 'ฉบับ'}${k === 'state' ? ' → ' + v : ''}`,
      async () => { for (const x of keys) await put(x, { [k]: v }) }, async () => { for (const [x, o] of before) await put(x, { [k]: o }) }) }
  if (t.id === 'set-sheet') {
    const v = t.value.trim(), save = () => saveSet({ sheetUrl: v }).then(async () => { if (await loadAll()) afterLoad(); toast('บันทึกลิงก์ชีตแล้ว') }, (e) => toast(errMsg(e)))
    const old = sheetKey(SET?.sheetUrl), nu = sheetKey(v)
    if (!old || !nu || old === nu || !cachedCount()) return save()
    S.sheetAsk = { save, el: t }
    $('modal').innerHTML = `<div class="scrim" data-act="sheetno" style="z-index:40"></div><div class="dlg" role="alertdialog" aria-modal="true" aria-labelledby="sa-t" aria-describedby="sa-d">
      <h2 id="sa-t">เปลี่ยนชีตและล้างข้อมูลในเครื่อง?</h2><p id="sa-d">ลิงก์ใหม่ชี้ไปที่ชีตอื่น ข้อมูลที่เก็บไว้ในเครื่องนี้ <b class="num">${nf(cachedCount())}</b> รายการจะถูกล้าง แล้วโหลดจากชีตใหม่แทน ข้อมูลในชีตเดิมไม่หาย</p>
      <div class="acts"><button class="btn btn-ghost" data-act="sheetno">ยกเลิก</button><button class="btn btn-danger solid" data-act="sheetyes">ล้างและเปลี่ยนชีต</button></div></div>`
    return setTimeout(() => document.querySelector('[data-act=sheetyes]')?.focus(), 50)
  }
  if (t.dataset.pdfp) { t.checked ? S.pdf.sel.add(t.dataset.pdfp) : S.pdf.sel.delete(t.dataset.pdfp); pdfPrune(); return renderPdf() }
  if (t.dataset.draft && S.edit) {
    S.edit[t.dataset.draft] = t.value
    const dep = { district: ['subDistrict', (v) => SUBS[v] || []], type: ['subType', subOpts] }[t.dataset.draft]
    if (dep) { S.edit[dep[0]] = ''; const s = document.querySelector(`[data-draft=${dep[0]}]`); s.innerHTML = `<option value="">ไม่ระบุ</option>${dep[1](t.value).map((v) => `<option>${esc(v)}</option>`).join('')}`; s.animate?.([{ opacity: .3 }, { opacity: 1 }], 300) }
    if (S.edit.err?.[t.dataset.draft]) { delete S.edit.err[t.dataset.draft]; t.classList.remove('bad'); t.nextElementSibling?.classList.contains('err') && t.nextElementSibling.remove() }
  }
})
document.addEventListener('input', (e) => {
  if (e.target.dataset.newname) e.target.classList.remove('bad')
  if (e.target.id === 'q') { S.q = e.target.value; S.limit = 60; S.sel = -1; renderRows() }
  if (e.target.dataset.draft && S.edit && e.target.tagName !== 'SELECT') S.edit[e.target.dataset.draft] = e.target.value
})
document.addEventListener('keydown', (e) => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)
  if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); return travel(HIST, FWD) }
  if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); return travel(FWD, HIST) }
  if (e.key === 'Escape') { if (S.upd && !$('modal').querySelector('[data-act=updgo][disabled]')) { S.upd = null; return closeModal() } if (S.ren) { S.ren = null; return closeModal() } if (S.pdf) return closePdf(); if ($('pop').firstChild) return closeFilter(); if (busyOn) return closeBusy(); if (S.dlg) { S.dlg = null; return renderLayer() } if (S.edit) { S.edit = null; return renderForm() } if (S.open) { S.open = null; S.edit = null; return renderLayer() } if (typing) return e.target.blur() }
  if (e.key === 'Enter' && e.target.dataset.newname) return addItem(e.target.dataset.newname)
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && S.edit) return document.querySelector('[data-act=save]').click()
  if (typing || S.pdf) return
  if (e.key.toLowerCase() === 't' && !e.ctrlKey && !e.metaKey && !e.altKey) return setTheme(dark() ? 'light' : 'dark', true)
  if (e.key.toLowerCase() === 'p' && S.view === 'ledger' && S.sel >= 0 && !e.ctrlKey && !e.metaKey) return document.querySelector(`[data-pin="${S.list[S.sel].keyId}"]`)?.click()
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); return e.shiftKey ? redo() : undo() }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); return redo() }
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (['1', '2', '3', '4'].includes(e.key)) return go(['overview', 'ledger', 'stats', 'settings'][e.key - 1])
  if (e.key.toLowerCase() === 'n' || e.key === 'ื') { e.preventDefault(); return document.querySelector('[data-act=new]').click() }
  if (e.key.toLowerCase() === 'f' && S.view !== 'settings') { e.preventDefault(); return openFilter() }
  if (S.view !== 'ledger') return
  if (e.key === '/') { e.preventDefault(); return $('q').focus() }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault(); const n = Math.min(S.list.length, S.limit)
    S.sel = Math.max(0, Math.min(n - 1, S.sel + (e.key === 'ArrowDown' ? 1 : -1))); renderRows()
    document.querySelector('tr.sel')?.scrollIntoView({ block: 'nearest' })
    if (S.open) { S.open = S.list[S.sel].keyId; renderLayer() }
  }
  if (e.key === 'Enter' && S.sel >= 0) { S.open = S.list[S.sel].keyId; renderLayer() }
})
const tip = $('tip')
document.addEventListener('mouseover', (e) => {
  const t = e.target.closest('[data-tip]'); if (!t) return tip.classList.remove('on')
  const b = t.getBoundingClientRect(); tip.innerHTML = t.dataset.tip; tip.style.left = b.left + b.width / 2 + 'px'; tip.style.top = b.top + 'px'; tip.classList.add('on')
})
addEventListener('resize', thumbs)
// mouse side buttons go back / forward too
addEventListener('mouseup', (e) => { if (e.button === 3) travel(HIST, FWD); if (e.button === 4) travel(FWD, HIST) })
function setTheme(t, anim) {
  const h = document.documentElement
  const apply = () => {
    h.dataset.theme = t
    $('theme').setAttribute('aria-pressed', t === 'dark'); $('theme').setAttribute('aria-label', t === 'dark' ? 'ธีมมืด เปิดอยู่' : 'ธีมมืด')
    // maps and grids take their scale from the theme
    if ($('body') && (S.view === 'overview' || S.view === 'stats')) { $('body').classList.add('morph'); drawBody() }
  }
  try { localStorage.setItem('drt-theme', t) } catch {}
  if (anim && document.startViewTransition && !calm() && !document.hidden) {
    const b = $('theme').getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2
    h.style.setProperty('--cx', x + 'px'); h.style.setProperty('--cy', y + 'px'); h.style.setProperty('--cr', Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) + 'px')
    h.dataset.vtheme = 1
    const vt = document.startViewTransition(apply); vt.ready.catch(() => {}); vt.finished.catch(() => {}).finally(() => delete h.dataset.vtheme)
  } else { if (anim && !calm()) { h.classList.add('theming'); setTimeout(() => h.classList.remove('theming'), 450) } apply() }
}
// the PDF is always printed in the light theme
let printTheme = null
addEventListener('beforeprint', () => { if (dark()) { printTheme = 'dark'; setTheme('light') } })
addEventListener('afterprint', () => { if (printTheme) { setTheme(printTheme); printTheme = null } })
function menu(hide, quiet) {
  const top = document.querySelector('.top')
  top.classList.toggle('menu-off', hide)
  $('here').textContent = VNAME[S.view]
  try { localStorage.setItem('drt-menu', hide ? 'off' : 'on') } catch {}
  if (!quiet) setTimeout(thumbs, 520)
}
brandSync()
let saved = null; try { saved = localStorage.getItem('drt-theme') } catch {}
setTheme(saved || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
menu(false, true)
function reveal(cover, logo, done) {
  render(false) // the heavy drawing happens while the cover still hides it
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const r = logo.getBoundingClientRect(), c = logo.cloneNode()
    Object.assign(c.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', margin: 0, zIndex: 101, animation: 'none', pointerEvents: 'none' })
    document.body.append(c); logo.style.visibility = 'hidden'
    $('view').firstElementChild?.animate([{ opacity: 0, transform: 'translateY(14px) scale(.995)' }, { opacity: 1, transform: 'none' }], { duration: 560, delay: 180, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'backwards' })
    document.querySelector('.top').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: 120, fill: 'backwards' })
    cover.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 480, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' }).finished.then(() => { cover.getAnimations().forEach((a) => a.cancel()); done() })
    flyLogo(c, () => c.remove())
  }))
}
// the logo in the middle flies to its place in the header (start-up and the end of first-run setup)
function flyLogo(logo, done) {
  const brand = document.querySelector('.brand img'), a = logo.getBoundingClientRect(), b = brand.getBoundingClientRect()
  brand.style.opacity = 0
  logo.animate([{ transform: 'none' }, { transform: `translate(${b.left + b.width / 2 - a.left - a.width / 2}px,${b.top + b.height / 2 - a.top - a.height / 2}px) scale(${b.height / a.height})` }], { duration: 600, easing: 'cubic-bezier(.6,0,.2,1)', fill: 'forwards' })
  setTimeout(() => { brand.style.opacity = ''; done() }, 620)
}
/* ================= first run: welcome → connect the sheet → first pull ================= */
const TOKEN_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
// the spreadsheet a link points at ("" for none), as the server's Settings.SheetKey reads it
const sheetKey = (u) => (u || '').match(/\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/)?.[1] || (/^[A-Za-z0-9_-]{20,}$/.test((u || '').trim()) ? u.trim() : '')
// copies the token, then the copy button says so for a moment
function suCopy(code, msg) {
  const ok = () => {
    const b = document.querySelector('[data-su=copytoken]'); toast(msg); if (!b) return
    b.classList.remove('copied'); void b.offsetWidth; b.classList.add('copied'); b.firstElementChild.textContent = 'คัดลอกแล้ว'
    clearTimeout(b._t); b._t = setTimeout(() => { b.classList.remove('copied'); b.firstElementChild.textContent = 'คัดลอก' }, 1800)
  }
  const old = () => { try { document.execCommand('copy') ? ok() : toast('คัดลอกไม่ได้ · เลือกข้อความในช่องแล้วกด Ctrl+C') } catch { toast('คัดลอกไม่ได้ · เลือกข้อความในช่องแล้วกด Ctrl+C') } }
  return navigator.clipboard?.writeText(code).then(ok, old) ?? old()
}
// a new token settles into place letter by letter, left to right
function scramble(inp, code) {
  inp.classList.remove('flash'); void inp.offsetWidth; inp.classList.add('flash')
  if (calm()) return
  const t0 = performance.now(), dur = 520
  const f = (now) => {
    const p = Math.min(1, (now - t0) / dur), k = Math.floor(p * code.length)
    inp.value = code.slice(0, k) + Array.from(code.slice(k), () => TOKEN_ABC[(Math.random() * TOKEN_ABC.length) | 0]).join('')
    if (p < 1) requestAnimationFrame(f); else { inp.value = code; inp.select() }
  }
  requestAnimationFrame(f)
}
const SU = { step: 0, mode: 'script', busy: false }
function setupHTML() {
  const dots = `<div class="su-dots" aria-hidden="true">${[0, 1, 2].map((i) => `<i class="${i === SU.step ? 'on' : i < SU.step ? 'done' : ''}"></i>`).join('')}</div>`
  const steps = [
    `<h1>ทะเบียนเรื่องร้องเรียน</h1><p>${esc(ORG.name)}<br>รับเรื่อง ติดตามสถานะ และดูสถิติ ในเครื่องเดียว ข้อมูลทุกเครื่องใช้ Google Sheet เดียวกัน</p>
     <div class="su-acts"><button class="btn btn-p su-big" data-su="next">เริ่มตั้งค่า</button></div>`,
    `<h1>เชื่อมต่อ Google Sheet</h1><p>ใช้ชีตเดียวกับเครื่องอื่นในศูนย์ ข้อมูลจะซิงก์กันเอง</p>
     <div class="seg su-seg" data-seg="sumode" role="group" aria-label="วิธีเชื่อมต่อ">${[['script', 'Apps Script'], ['service', 'บัญชีบริการ (JSON)']].map(([k, l]) => `<button data-su-mode="${k}" aria-pressed="${SU.mode === k}">${l}</button>`).join('')}</div>
     <div class="form su-form">
       <label>ลิงก์ Google Sheet<input class="field" id="su-sheet" placeholder="https://docs.google.com/spreadsheets/d/…" value="${esc(SU.sheet || '')}"></label>
       ${SU.mode === 'script' ? `<label>ลิงก์ Web app<input class="field" id="su-url" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(SU.url || '')}"></label>
       <label>รหัสผ่าน (token)<span class="su-tok"><input class="field" id="su-token" type="password" autocomplete="off" value="" placeholder="${STATUS?.hasToken && SET?.connection === 'script' ? 'ตั้งไว้แล้ว · เว้นว่างเพื่อใช้รหัสเดิม' : ''}"><button type="button" class="btn su-copy" data-su="copytoken" title="คัดลอกรหัสในช่องนี้"><span>คัดลอก</span></button><button type="button" class="btn" data-su="gentoken" title="สุ่มรหัสใหม่และคัดลอก">สร้างรหัส</button></span><span class="su-tokhint">ตั้งชีตใหม่: กด “สร้างรหัส” แล้ววางเป็น DRT_TOKEN ใน Apps Script · เครื่องถัดไป: วางรหัสเดิม อย่าสร้างใหม่</span></label>`
         : `<label>ไฟล์กุญแจบัญชีบริการ<button type="button" class="btn su-file" data-su="file">${SU.file ? esc(SU.file) : 'เลือกไฟล์ .json'}</button></label>`}
       <ul class="su-checks" id="su-checks"></ul>
     </div>
     <div class="su-acts"><button class="btn btn-ghost" data-su="back">ย้อนกลับ</button><button class="btn btn-p" data-su="connect" ${SU.busy ? 'disabled' : ''}>ทดสอบและเชื่อมต่อ</button></div>`,
    `<h1>${SU.switched ? 'ย้ายไปชีตใหม่' : SU.reset ? 'โหลดข้อมูลใหม่จากชีต' : 'ดึงข้อมูลครั้งแรก'}</h1><p id="su-msg">${SU.switched ? 'ล้างข้อมูลชีตเดิมในเครื่องแล้ว กำลังโหลดจากชีตใหม่' : SU.reset ? 'ล้างข้อมูลเก่าในเครื่องแล้ว กำลังโหลดจากชีต' : 'กำลังโหลดข้อมูลจากชีตลงเครื่อง'}</p>
     ${SU.switched ? `<div class="su-move" id="su-move"><span class="su-sh">ชีตเดิม</span><i class="su-wire"></i><span class="su-sh new">${esc(SU.title || 'ชีตใหม่')}</span></div>` : ''}
     <div class="su-big-n num"><span id="su-n">0</span><small>เรื่อง</small></div>
     <div class="su-bar wait" id="su-barw"><i id="su-bar"></i></div>
     <ul class="su-regs" id="su-regs">${[['record', 'เรื่องร้องเรียน'], ['report', 'หนังสือรายงานผล'], ['extra-doc', 'หนังสือเข้าอื่น'], ...(SU.switched ? [['lists', 'รายการตัวเลือก (database)']] : [])].map(([k, l]) => `<li data-r="${k}"><span>${l}</span><b class="num">—</b></li>`).join('')}</ul>
     <div class="su-acts"><button class="btn btn-p su-big" data-su="enter" disabled>เข้าสู่ระบบ</button></div>`,
  ]
  return `<div class="su-card"><img class="su-logo" src="${ORG.logo}" alt="${esc(ORG.alt)}">${dots}<div class="su-step" style="--dir:${SU.dir || 1}">${steps[SU.step]}</div>
    ${SU.step < 2 ? '<button class="su-skip" data-su="skip">ตั้งค่าภายหลัง</button>' : ''}</div>`
}
// redraws the screen under the setup card with the new data (none is drawn yet at start-up)
function behind() { try { afterLoad() } catch {} }
function drawSetup() { $('setup').innerHTML = setupHTML(); thumbs(); if (SU.step === 1) setTimeout(() => $('su-sheet')?.focus(), 300) }
function showSetup() { openSetup(0) }
// opens the setup at a step; from Settings ("เชื่อมต่อใหม่") it starts at the connection, filled in from what is saved
function openSetup(step) {
  SU.step = step; SU.dir = 1; SU.mode = SET?.connection || 'script'; SU.sheet = SU.sheet || SET?.sheetUrl || ''; SU.url = SU.url || SET?.scriptUrl || ''
  const el = $('setup'); el.hidden = false; drawSetup(); document.querySelector('.brand img').style.opacity = 0
}
const cachedCount = () => REC.length + DOCS.report.length + DOCS['extra-doc'].length
// asks before a reconnect clears what this computer holds (the sheet keeps everything)
function suWarn() {
  const acts = document.querySelector('.su-step > .su-acts'); acts.hidden = true; $('su-warn')?.remove()
  acts.insertAdjacentHTML('beforebegin', `<div class="su-warn" id="su-warn" role="alertdialog" aria-labelledby="su-warn-t" aria-describedby="su-warn-d">
    <b id="su-warn-t">ล้างข้อมูลในเครื่องแล้วโหลดใหม่?</b>
    <p id="su-warn-d">การเชื่อมต่อ${SU.switched ? 'ชีตใหม่' : 'ใหม่'}จะล้างข้อมูลที่เก็บไว้ในเครื่องนี้ <b class="num">${nf(cachedCount())}</b> รายการ แล้วโหลดจาก${SU.switched ? 'ชีตใหม่' : 'ชีต'}แทน รายการที่ยังรอส่งจะถูกส่งเข้า${SU.switched ? 'ชีตเดิม' : 'ชีต'}ก่อน ข้อมูลในชีตไม่หาย</p>
    <div class="su-acts"><button class="btn btn-ghost" data-su="warnno">ยกเลิก</button><button class="btn btn-danger solid" data-su="warnyes">ล้างและเชื่อมต่อ</button></div></div>`)
  setTimeout(() => { $('su-warn')?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' }); document.querySelector('[data-su=warnyes]')?.focus({ preventScroll: true }) }, 50)
}
async function suConnect(sure) {
  const keepToken = STATUS?.hasToken && SET?.connection === 'script'
  const need = SU.mode === 'script' ? ['su-sheet', 'su-url', ...(keepToken ? [] : ['su-token'])] : ['su-sheet']
  const miss = need.map($).filter((i) => !i.value.trim())
  if (SU.mode === 'service' && !SU.fileText && !(STATUS?.clientEmail && SET?.connection === 'service')) miss.push(document.querySelector('.su-file'))
  if (miss.length) { miss.forEach((i) => { i.classList.remove('bad'); void i.offsetWidth; i.classList.add('bad') }); miss[0].focus(); return }
  SU.sheet = $('su-sheet').value.trim(); SU.url = $('su-url')?.value.trim(); const token = $('su-token')?.value.trim()
  const oldKey = sheetKey(SET?.sheetUrl) || (SET?.connection === 'script' ? (SET?.scriptUrl || '') : '')
  // a device that was connected before starts over from the sheet: its cached copy is
  // cleared before the first pull, so a sheet with empty tabs loads instead of failing
  SU.reset = !!oldKey
  SU.switched = SU.reset && oldKey !== (sheetKey(SU.sheet) || (SU.mode === 'script' ? SU.url : ''))
  if (SU.reset && cachedCount() && !sure) return suWarn()
  $('su-warn')?.remove(); document.querySelector('.su-step > .su-acts').hidden = false
  SU.busy = true
  const btn = document.querySelector('[data-su=connect]'); btn.disabled = true
  const ul = $('su-checks'); ul.innerHTML = ''
  // in a short window the newest check (or its error) stays in view
  const seen = new MutationObserver(() => ul.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: 'instant' })); seen.observe(ul, { childList: true })
  const check = async (l, fn) => {
    const li = document.createElement('li'); li.innerHTML = `<span class="sp"></span>${l}<b></b>`; ul.append(li)
    try { const ok = await fn(); li.classList.add('ok'); li.querySelector('b').textContent = ok }
    catch (e) { li.classList.add('bad'); li.querySelector('b').textContent = 'ไม่สำเร็จ'; const m = document.createElement('li'); m.className = 'msg'; m.textContent = errMsg(e); ul.append(m); throw e }
  }
  // nothing may still be waiting to be pushed when the cache is cleared
  const flush = (where) => check(`ส่งรายการที่รอส่งเข้า${where}`, async () => {
    let st = await api('/sync/status')
    if (st.conflicts?.length) throw new Error(`มี ${nf(st.conflicts.length)} รายการขัดแย้งกับ${where} เลือกฉบับที่หน้าตั้งค่าก่อน แล้วค่อยเชื่อมต่อใหม่`)
    if (!st.pending) return 'ไม่มีค้าง'
    for (let i = 0; st.pending > 0 && i < 8; i++) {
      try { await send('POST', '/sync/push') } catch (e) { if (e?.code !== 'sync_running') throw e; await new Promise((r) => setTimeout(r, 1500)) }
      st = await api('/sync/status')
    }
    if (st.pending > 0) throw new Error(`ยังส่ง ${nf(st.pending)} รายการเข้า${where}ไม่ได้ ตรวจการเชื่อมต่อแล้วลองใหม่`)
    return 'ครบแล้ว'
  })
  try {
    if (SU.switched) await flush('ชีตเดิม') // with the old connection, before it is replaced
    const was = REC.length + DOCS.report.length + DOCS['extra-doc'].length
    await check('บันทึกการเชื่อมต่อ', async () => {
      if (SU.mode === 'script') { await saveSet({ connection: 'script', scriptUrl: SU.url, sheetUrl: SU.sheet }); if (token) await send('PUT', '/settings/script-token', { token }) }
      else { if (SU.fileText) await api('/settings/key', { method: 'PUT', body: SU.fileText }); await saveSet({ connection: 'service', sheetUrl: SU.sheet }) }
      return 'เสร็จ'
    })
    let title = ''
    await check('เปิดชีตและตรวจแท็บ', async () => { title = (await send('POST', '/sync/test')).title; return 'สำเร็จ' })
    SU.title = title
    const li = document.createElement('li'); li.className = 'ok'; li.innerHTML = `<span class="sp"></span>${esc(title)}<b>พบชีต</b>`; ul.append(li)
    if (SU.reset) {
      if (!SU.switched) await flush('ชีต') // same sheet: send with the new connection
      await check(SU.switched ? 'ล้างข้อมูลชีตเดิมออกจากเครื่อง' : 'ล้างข้อมูลเก่าในเครื่อง', async () => {
        await send('POST', '/sync/reset'); await loadAll(); behind(); return `ล้าง ${nf(was)} รายการ`
      })
    }
  } catch { SU.busy = false; btn.disabled = false; return }
  await wait(500); SU.busy = false; SU.step = 2; SU.dir = 1; drawSetup(); suPull()
}
async function suPull() {
  const go = () => document.querySelector('[data-su=enter]')
  try {
    for (let i = 0; ; i++) { // the background sync may be running: wait for it, then sync
      try { await send('POST', '/sync/push'); break } catch (e) { if (e?.code !== 'sync_running' || i > 10) throw e; await new Promise((r) => setTimeout(r, 1500)) }
    }
    await loadAll(); behind(); await pollStatus()
  }
  catch (e) { $('su-msg').textContent = errMsg(e); $('su-barw')?.classList.replace('wait', 'bad'); go().disabled = false; return }
  $('su-barw').classList.remove('wait'); $('su-move')?.classList.add('done')
  const per = { record: REC.length, report: DOCS.report.length, 'extra-doc': DOCS['extra-doc'].length, lists: LOOK.filter((l) => l.kind !== 'SubDistrict').length }
  const sum = per.record + per.report + per['extra-doc'], total = Math.max(1, sum), n = $('su-n'), bar = $('su-bar'), lis = [...document.querySelectorAll('#su-regs li')]
  lis.forEach((li) => (li.dataset.n = per[li.dataset.r]))
  let items = 0, frac = 0 // items counted so far; how much of the bar is filled
  for (const li of lis) {
    // the lists row counts on its own; an empty sheet still fills the bar, a third per register
    const k = +li.dataset.n, lists = li.dataset.r === 'lists', share = lists ? 0 : sum ? k / total : 1 / 3, from = frac
    li.classList.add('run'); const b = li.querySelector('b'), t0 = performance.now(), dur = calm() ? 0 : 450 + (sum && !lists ? (k / total) * 900 : 150)
    await new Promise((res) => { const f = (now) => { const p = dur ? Math.min(1, (now - t0) / dur) : 1, e = 1 - Math.pow(1 - p, 3), v = Math.round(k * e); b.textContent = nf(v); if (!lists) n.textContent = nf(items + v); bar.style.width = (from + share * e) * 100 + '%'; p < 1 ? requestAnimationFrame(f) : res() }; requestAnimationFrame(f) })
    if (!lists) items += k
    frac += share; li.classList.replace('run', 'ok')
  }
  bar.style.width = '100%'
  $('su-msg').textContent = SU.reset && !sum ? 'ชีตใหม่ยังไม่มีเรื่อง เริ่มรับเรื่องได้เลย เลขที่จะเริ่มนับใหม่' : `พร้อมใช้งาน ข้อมูลจะซิงก์เองทุก ${S.pull} นาที`
  go().disabled = false; go().focus()
}
function closeSetup() {
  try { localStorage.setItem('drt-setup', 'done'); sessionStorage.setItem('drt-intro', '1') } catch {}
  const el = $('setup')
  reveal(el, el.querySelector('.su-logo'), () => { el.hidden = true; el.innerHTML = '' })
  if (history.replaceState && location.search.includes('setup')) history.replaceState(null, '', location.pathname)
}
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-su],[data-su-mode]'); if (!t || SU.busy) return
  if (t.dataset.suMode) { SU.sheet = $('su-sheet').value; SU.url = $('su-url')?.value ?? SU.url; SU.mode = t.dataset.suMode; return drawSetup() }
  const a = t.dataset.su
  if (a === 'next') { SU.step = 1; SU.dir = 1; return drawSetup() }
  if (a === 'gentoken') {
    // 32 random letters and digits from the system's secure random source
    const r = crypto.getRandomValues(new Uint32Array(32)), code = Array.from(r, (n) => TOKEN_ABC[n % TOKEN_ABC.length]).join(''), inp = $('su-token')
    inp.value = code; inp.type = 'text'; inp.classList.remove('bad'); inp.select()
    suCopy(code, 'คัดลอกรหัสใหม่แล้ว · วางเป็นค่า DRT_TOKEN ใน Script properties ของชีต') // copy while the click still counts
    return scramble(inp, code)
  }
  if (a === 'copytoken') {
    const inp = $('su-token'), code = inp.value.trim()
    if (!code) { inp.classList.remove('bad'); void inp.offsetWidth; inp.classList.add('bad'); inp.focus(); return toast(STATUS?.hasToken ? 'รหัสที่ตั้งไว้แล้วเก็บแบบเข้ารหัส คัดลอกไม่ได้ · ใช้รหัสจากเครื่องแรก' : 'ยังไม่มีรหัสในช่อง · กด “สร้างรหัส” หรือวางรหัสเดิม') }
    inp.type = 'text'; inp.select()
    return suCopy(code, 'คัดลอกรหัสแล้ว · วางในเครื่องถัดไป หรือเป็นค่า DRT_TOKEN ใน Apps Script')
  }
  if (a === 'back') { SU.step = 0; SU.dir = -1; return drawSetup() }
  if (a === 'file') { const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json'
    inp.onchange = async () => { const f = inp.files?.[0]; if (!f) return; SU.file = f.name; SU.fileText = await f.text(); t.textContent = f.name; t.classList.remove('bad') }
    inp.click(); return }
  if (a === 'connect') return suConnect()
  if (a === 'warnyes') return suConnect(true)
  if (a === 'warnno') { $('su-warn')?.remove(); const acts = document.querySelector('.su-step > .su-acts'); acts.hidden = false; return acts.querySelector('[data-su=connect]')?.focus() }
  if (a === 'enter' || a === 'skip') return closeSetup()
})
$('setup').addEventListener('keydown', (e) => { if (e.key === 'Enter' && SU.step === 1 && e.target.tagName === 'INPUT') { e.preventDefault(); suConnect() } })
$('setup').addEventListener('input', (e) => e.target.classList.remove('bad'))

// ---- auto-update: a popup when a new version is out; Settings has the same check as a button ----
async function checkUpdate(manual) {
  const m = () => $('upd-msg')
  if (!canUpdate()) { if (manual) toast('อัปเดตได้เฉพาะในหน้าต่างโปรแกรม'); return }
  if (manual && m()) m().textContent = 'กำลังตรวจ…'
  try {
    const u = await findUpdate()
    if (!u) { if (manual) { if (m()) m().textContent = 'เป็นรุ่นล่าสุดแล้ว'; toast('เป็นรุ่นล่าสุดแล้ว') } return }
    if (m()) m().textContent = `มีรุ่น ${u.version}`
    if (!S.pdf && !S.ren && !$('modal').innerHTML) showUpdate(u)
  } catch (e) { if (manual) { if (m()) m().textContent = 'ตรวจไม่ได้'; toast(`ตรวจหาอัปเดตไม่ได้: ${errMsg(e)}`) } }
}
function showUpdate(u) {
  S.upd = u
  $('modal').innerHTML = `<div class="scrim" data-act="updlater" style="z-index:40"></div><div class="dlg upd" role="alertdialog" aria-modal="true" aria-labelledby="upd-t">
    <h2 id="upd-t">มีโปรแกรมรุ่นใหม่</h2>
    <div class="ren-ft"><span class="num">${esc(VER)}</span><i>→</i><b class="num">${esc(u.version)}</b></div>
    ${u.body ? `<p class="upd-notes">${esc(u.body)}</p>` : ''}
    <p>ข้อมูลในเครื่องไม่หาย โปรแกรมจะปิดแล้วเปิดขึ้นใหม่เอง ไม่ต้องติดตั้งใหม่</p>
    <div class="upd-bar" id="upd-bar" hidden><i></i></div><p class="upd-p" id="upd-p" aria-live="polite"></p>
    <div class="acts"><button class="btn btn-ghost" data-act="updlater">ภายหลัง</button><button class="btn btn-p" data-act="updgo">อัปเดตเลย</button></div></div>`
  setTimeout(() => $('modal').querySelector('[data-act=updgo]')?.focus(), 50)
}
async function runUpdate() {
  const M = $('modal'), btns = M.querySelectorAll('.acts button'), bar = $('upd-bar'), p = $('upd-p')
  btns.forEach((b) => (b.disabled = true)); bar.hidden = false
  try {
    await installUpdate(S.upd, (got, total) => { bar.firstElementChild.style.width = total ? `${(got / total) * 100}%` : '40%'; p.textContent = total ? `ดาวน์โหลด ${pct(got, total)}%` : `ดาวน์โหลด ${(got / 1e6).toFixed(1)} MB` },
      () => { bar.firstElementChild.style.width = '100%'; p.textContent = 'กำลังติดตั้ง โปรแกรมจะเปิดใหม่เอง…' })
  } catch (e) { p.textContent = `อัปเดตไม่สำเร็จ: ${errMsg(e)}`; btns.forEach((b) => (b.disabled = false)) }
}

// start-up: load the local copy; first run on this computer → setup (open with ?setup to see it again); otherwise a short logo intro once per window
async function boot() {
  try { VER = await appVersion() } catch {}
  try { await loadAll(); await pollStatus() } catch (e) {
    $('view').innerHTML = `<div class="view"><section class="card" style="max-width:560px;margin:60px auto"><div class="card-h"><h2>เปิดข้อมูลในเครื่องไม่ได้</h2></div><p>${esc(errMsg(e))}</p><button class="btn btn-p" data-act="reload">ลองใหม่</button></section></div>`
    return
  }
  setInterval(pollStatus, 5000); setInterval(syncText, 15e3)
  if (canUpdate()) setTimeout(() => checkUpdate(false), 4000)
  let setupDone = false; try { setupDone = localStorage.getItem('drt-setup') === 'done' || !!STATUS?.configured; if (setupDone) localStorage.setItem('drt-setup', 'done') } catch {}
  let introSeen = false; try { introSeen = sessionStorage.getItem('drt-intro') === '1'; sessionStorage.setItem('drt-intro', '1') } catch {}
  if (!setupDone || /[?&]setup\b/.test(location.search)) return showSetup()
  if (introSeen || calm()) return render(false)
  const I = $('intro'), logo = I.querySelector('img')
  I.hidden = false; document.querySelector('.brand img').style.opacity = 0
  setTimeout(() => reveal(I, logo, () => I.remove()), 1000)
}
boot()
