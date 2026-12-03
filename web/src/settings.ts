import { S, lookup } from './state'
import type { Settings, TypeStyle } from './types'
import { ICON, SWATCHES, TYPE_ICONS, esc, styleFor, svg, typeIcon } from './ui'

/** Unsaved edits on the settings page; null when not on it. */
export let draft: Settings | null = null
export let testMsg: { ok: boolean; text: string } | null = null

// ---- editable lists: types, sub-types, officers ---------------------------------------

export type ListKind = 'Type' | 'SubType' | 'Officer'
/** One row of a list editor: `from` is the name it had when the page opened ('' = new). */
type Entry = { from: string; name: string; style: TypeStyle }
export let lists: Record<ListKind, Entry[]> = { Type: [], SubType: [], Officer: [] }

const KINDS: ListKind[] = ['Type', 'SubType', 'Officer']
const styleMap = (kind: ListKind, s: Settings) => (kind === 'SubType' ? s.subTypeStyles : s.typeStyles)

/** The list as the sheet has it; types used by records but missing from it are added. */
function startList(kind: ListKind): Entry[] {
  const names = [...lookup(kind)]
  if (kind !== 'Officer') {
    const used = kind === 'Type' ? S.records.map((r) => r.type) : S.records.map((r) => r.subType)
    for (const n of used) if (n && !names.includes(n)) names.push(n)
  }
  return names.map((n) => ({ from: n, name: n, style: { ...styleFor(n, kind === 'Officer' ? {} : styleMap(kind, draft!)) } }))
}

export function startLists() {
  lists = { Type: startList('Type'), SubType: startList('SubType'), Officer: startList('Officer') }
}

export function listAdd(kind: ListKind) {
  const n = lists[kind].length
  lists[kind].push({ from: '', name: '', style: { ...styleFor(`${kind}${n}`, {}) } })
}
export const listDel = (kind: ListKind, i: number) => lists[kind].splice(i, 1)
export const listName = (kind: ListKind, i: number, v: string) => (lists[kind][i].name = v)
export const listStyle = (kind: ListKind, i: number, st: Partial<TypeStyle>) =>
  (lists[kind][i].style = { ...lists[kind][i].style, ...st })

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

/** A drop-down picker (closed until clicked; picking re-renders the page, which closes it). */
const drop = (label: string, face: string, panel: string) => `
  <details class="relative" data-drop>
    <summary class="flex h-11 cursor-pointer list-none items-center gap-2 rounded-lg border border-stone-200 bg-white px-3 text-[13px] hover:border-stone-500 [&::-webkit-details-marker]:hidden"
      aria-label="${label}">${face}<span aria-hidden="true" class="text-stone-500">▾</span></summary>
    <div class="absolute right-0 z-20 mt-1 rounded-xl border border-stone-200 bg-white p-2 shadow-[0_12px_32px_rgba(28,25,23,0.14)]">${panel}</div>
  </details>`

function colourDrop(kind: ListKind, i: number, st: TypeStyle, label: string) {
  const name = SWATCHES.find(([hex]) => hex === st.color)?.[1] ?? 'สี'
  return drop(`สีของ ${label}: ${name}`,
    `<span class="h-4 w-4 rounded-full" style="background:${esc(st.color)}"></span><span class="w-[86px] truncate text-left">${name}</span>`,
    `<div role="group" aria-label="เลือกสีของ ${label}" class="grid w-[300px] grid-cols-2 gap-1">
      ${SWATCHES.map(([hex, n]) => `<button type="button" aria-pressed="${st.color === hex}"
        class="flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg border px-2 py-1.5 text-left text-[13px] ${st.color === hex ? 'border-stone-500 bg-stone-200' : 'border-transparent bg-transparent hover:bg-stone-100'}"
        data-act="swatch" data-kind="${kind}" data-i="${i}" data-v="${hex}"><span class="h-4 w-4 shrink-0 rounded-full" style="background:${hex}"></span>${n}</button>`).join('')}
    </div>`)
}

function iconDrop(kind: ListKind, i: number, st: TypeStyle, label: string) {
  const name = TYPE_ICONS[st.icon]?.[0] ?? 'ไอคอน'
  return drop(`ไอคอนของ ${label}: ${name}`,
    `${typeIcon(st.icon, '#57534E', 18)}<span class="w-[72px] truncate text-left">${name}</span>`,
    `<div role="group" aria-label="เลือกไอคอนของ ${label}" class="grid w-[300px] grid-cols-2 gap-1">
      ${Object.entries(TYPE_ICONS).map(([k, [n]]) => `<button type="button" aria-pressed="${st.icon === k}"
        class="flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg border px-2 py-1.5 text-left text-[13px] ${st.icon === k ? 'border-stone-500 bg-stone-200' : 'border-transparent bg-transparent hover:bg-stone-100'}"
        data-act="icon" data-kind="${kind}" data-i="${i}" data-v="${k}">${typeIcon(k, st.color, 18)}${n}</button>`).join('')}
    </div>`)
}

const delBtn = (kind: ListKind, i: number, label: string) => `
  <button type="button" class="btn-g grid h-11 w-11 shrink-0 cursor-pointer place-items-center text-red-600" aria-label="ลบ ${label} ออกจากรายชื่อ"
    title="ลบออกจากรายชื่อ" data-act="listDel" data-kind="${kind}" data-i="${i}">${svg(ICON.close, 16)}</button>`

const nameInput = (kind: ListKind, i: number, e: Entry, noun: string) => `
  <div class="flex min-w-[160px] flex-[1_1_200px] flex-col gap-1">
    <input id="list-${kind}-${i}" type="text" class="field h-11" value="${esc(e.name)}" data-list="${kind}" data-i="${i}"
      placeholder="ชื่อ${noun}" aria-label="ชื่อ${noun}">
    ${e.from && e.from !== e.name.trim() ? `<span class="text-[12px] text-stone-500">เดิม: ${esc(e.from)}</span>` : ''}
  </div>`

function listSection(kind: ListKind, title: string, noun: string, intro: string, rows: string) {
  return `
    <section class="panel flex flex-col gap-6 p-6 md:p-8">
      <div>
        <h2 class="h-title m-0 text-[20px] leading-[1.4]">${title}</h2>
        <p class="m-0 mt-2 max-w-[680px] text-stone-600">${intro}</p>
        <p class="m-0 mt-2 max-w-[680px] text-[13px] leading-[1.7] text-stone-500">รายชื่อจะเขียนลงคอลัมน์ ${kind} ในแท็บ “${esc(draft!.databaseTab)}”
          ของชีตเมื่อกด “บันทึกการตั้งค่า” ทุกเครื่องจึงเห็นรายชื่อเดียวกัน · เปลี่ยนชื่อแล้ว เรื่องเดิมยังแสดงชื่อเก่า (ไม่แก้ย้อนหลัง)</p>
      </div>
      <div class="border-t border-stone-200">
        ${rows || `<p class="py-6 text-stone-500">ยังไม่มี${noun} — ซิงก์กับชีต หรือเพิ่มเองได้เลย</p>`}
      </div>
      <button type="button" class="btn btn-s self-start" data-act="listAdd" data-kind="${kind}">${svg(ICON.plus, 16, 2)}เพิ่ม${noun}</button>
    </section>`
}

function styleEditor(kind: 'Type' | 'SubType', title: string, noun: string) {
  const rows = lists[kind].map((e, i) => {
    const label = esc(e.name || `${noun}ใหม่`)
    return `
    <div class="flex flex-wrap items-start gap-3 border-b border-stone-200 py-3">
      <div class="grid h-11 w-11 shrink-0 place-items-center rounded-full" style="background:${esc(e.style.color)}1a">${typeIcon(e.style.icon, e.style.color, 20)}</div>
      ${nameInput(kind, i, e, noun)}
      ${colourDrop(kind, i, e.style, label)}
      ${iconDrop(kind, i, e.style, label)}
      ${delBtn(kind, i, label)}
    </div>`
  }).join('')
  return listSection(kind, title, noun, `ตั้งชื่อ สี และไอคอนของ${noun}แต่ละรายการ สีและไอคอนตั้งแยกแต่ละเครื่อง`, rows)
}

function officerEditor() {
  const off = new Set(draft!.inactiveOfficers)
  const hidden = new Set(S.lookups.filter((l) => l.kind === 'Officer' && l.hidden).map((l) => l.value))
  const rows = lists.Officer.map((e, i) => {
    const name = e.name.trim()
    const key = e.from || name
    const on = !off.has(key)
    const label = esc(name || 'เจ้าหน้าที่ใหม่')
    return `
    <div class="flex flex-wrap items-start gap-3 border-b border-stone-200 py-3 ${on ? '' : 'text-stone-400'}">
      <span aria-hidden="true" class="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[15px] font-semibold ${on ? 'bg-stone-200 text-stone-600' : 'bg-stone-100 text-stone-400'}">${esc([...name][0] ?? '?')}</span>
      ${nameInput('Officer', i, e, 'เจ้าหน้าที่')}
      <label class="flex h-11 cursor-pointer items-center gap-2 rounded-lg border border-stone-200 px-3 text-[13px] ${key ? '' : 'pointer-events-none opacity-50'}">
        <input type="checkbox" role="switch" class="h-[18px] w-[18px] accent-stone-500" data-officer="${esc(key)}" ${on ? 'checked' : ''} ${key ? '' : 'disabled'}
          aria-label="${label} ปฏิบัติงานอยู่">
        <span class="w-[92px] ${on ? 'text-lime-700' : 'text-stone-500'}">${on ? 'ปฏิบัติงาน' : 'ไม่ได้ปฏิบัติงาน'}</span>
      </label>
      ${hidden.has(e.from) ? `<span class="flex h-11 items-center text-[13px] text-stone-500" title="ทำเครื่องหมายใน OfficerHidden ของชีต">ซ่อนจากสถิติ (ในชีต)</span>` : ''}
      ${delBtn('Officer', i, label)}
    </div>`
  }).join('')
  return listSection('Officer', 'เจ้าหน้าที่', 'เจ้าหน้าที่',
    `เพิ่ม แก้ชื่อ หรือลบเจ้าหน้าที่ได้ที่นี่ ปิด “ปฏิบัติงาน” ของคนที่ไม่ได้ทำงานแล้ว ชื่อนั้นจะไม่ขึ้นให้เลือกและไม่แสดงในสถิติของเครื่องนี้
     (มีผลทันที ตั้งแยกแต่ละเครื่อง) เรื่องเดิมที่ลงชื่อไว้ยังแสดงชื่อเหมือนเดิมและยังนับรวมในยอดทั้งหมด`, rows)
}

export function startSettings() {
  draft = structuredClone(S.settings!)
  draft.inactiveOfficers ??= []
  draft.subTypeStyles ??= {}
  testMsg = null
  token = ''
  startLists()
}

export function setTestMsg(m: typeof testMsg) {
  testMsg = m
}

/** A token generated on this page and not saved yet (shown so it can be copied to the script). */
let token = ''
export const tokenDraft = () => token
export function newToken() {
  const b = crypto.getRandomValues(new Uint8Array(24))
  token = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export const clearToken = () => (token = '')
export const setToken = (v: string) => (token = v.trim())

function scriptFields() {
  const saved = S.status?.hasToken
  return `
    ${field('script-url', 'ที่อยู่เว็บแอป (Web app URL)', 'scriptUrl',
      'ได้จาก Apps Script → Deploy → Web app ลงท้ายด้วย /exec', 'https://script.google.com/macros/s/…/exec')}
    <div class="flex flex-col gap-2">
      <label for="script-token" class="label">รหัสเชื่อมต่อ (DRT_TOKEN)</label>
      <div class="flex flex-wrap items-center gap-3">
        <input id="script-token" type="text" class="field min-w-0 flex-[1_1_320px] font-mono text-[13px]" spellcheck="false" autocomplete="off"
          value="${esc(token)}" data-token placeholder="${saved ? 'บันทึกไว้แล้ว — วางรหัสใหม่เพื่อเปลี่ยน' : 'วางรหัสที่ตั้งใน Script properties หรือกดสร้างรหัส'}">
        <button type="button" class="btn btn-s px-4 py-2 text-[13px]" data-act="genToken">สร้างรหัสใหม่</button>
        <button type="button" class="btn btn-s px-4 py-2 text-[13px]" data-act="copyToken" ${token ? '' : 'disabled'}>คัดลอก</button>
        <button type="button" class="btn btn-p px-4 py-2 text-[13px]" data-act="saveToken" ${token ? '' : 'disabled'}>บันทึกรหัส</button>
      </div>
      <span class="text-[13px] leading-normal text-stone-500">${saved ? 'บันทึกรหัสไว้แล้ว (เข้ารหัสกับบัญชี Windows ของเครื่องนี้) · ' : ''}
        เครื่องแรก: สร้างรหัส แล้วนำไปใส่ใน Apps Script → Project Settings → Script properties ชื่อ <code>DRT_TOKEN</code>
        · เครื่องถัดไป: วางรหัสเดียวกัน</span>
    </div>
    <p class="m-0 max-w-[680px] text-[13px] leading-[1.7] text-stone-500">ไฟล์สคริปต์อยู่ที่ <code>appscript/Code.gs</code> ในโปรแกรม
      ขั้นตอนติดตั้งอยู่ใน <code>appscript/README.md</code> ทุกเครื่องใช้ที่อยู่เว็บแอปและรหัสเดียวกัน</p>`
}

function serviceFields() {
  const email = S.clientEmail
  return `
    ${field('sheet-url', 'ที่อยู่ชีต', 'sheetUrl', 'ทุกคนที่ใช้ที่อยู่นี้จะอ่านและเขียนข้อมูลชุดเดียวกัน', 'https://docs.google.com/spreadsheets/d/…')}
    <div class="flex flex-col gap-2">
      <span class="label">กุญแจบัญชีบริการ (service account)</span>
      ${email
        ? `<p class="m-0">ใช้บัญชี <code class="break-all rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[13px]">${esc(email)}</code></p>
           <p class="m-0 text-[13px] text-stone-500">แชร์ชีตให้อีเมลนี้เป็น “ผู้แก้ไข” (Editor) — กุญแจถูกเข้ารหัสไว้กับบัญชี Windows ของเครื่องนี้</p>`
        : `<p class="m-0 text-[13px] text-stone-500">ยังไม่ได้นำเข้า เลือกไฟล์ .json ของ service account จาก Google Cloud แล้วแชร์ชีตให้อีเมลของบัญชีนั้น</p>`}
      <label class="btn btn-s self-start">
        ${email ? 'เปลี่ยนไฟล์กุญแจ' : 'เลือกไฟล์กุญแจ (.json)'}
        <input type="file" accept=".json,application/json" class="sr-only" data-file="key">
      </label>
    </div>`
}

const field = (id: string, label: string, key: keyof Settings, help = '', placeholder = '') => `
  <div class="flex flex-col gap-2">
    <label for="${id}" class="label">${label}</label>
    <input id="${id}" type="text" class="field" value="${esc(draft![key])}" data-set="${key}" placeholder="${esc(placeholder)}">
    ${help ? `<span class="text-[13px] leading-normal text-stone-500">${help}</span>` : ''}
  </div>`

export function renderSettings() {
  const d = draft!
  document.getElementById('main')!.innerHTML = `
  <section aria-label="ตั้งค่า" class="flex max-w-[920px] flex-col gap-6">
    <div>
      <p class="m-0 text-[13px] font-semibold text-stone-500">ระบบ</p>
      <h1 class="h-title m-0 text-[30px] leading-[1.25]">ตั้งค่า</h1>
      <p class="m-0 mt-1 max-w-[680px] text-[15px] leading-[1.7] text-stone-600">ค่าเหล่านี้บันทึกในเครื่องนี้เท่านั้น ทุกเครื่องที่ต้องการใช้ข้อมูลชุดเดียวกันต้องใช้ที่อยู่ชีตเดียวกัน</p>
    </div>

    <section class="panel flex flex-col gap-6 p-6 md:p-8">
      <h2 class="h-title m-0 text-[20px] leading-[1.4]">Google Sheet</h2>
      <fieldset class="m-0 flex flex-col gap-3 border-0 p-0">
        <legend class="label mb-2 p-0">วิธีเชื่อมต่อ</legend>
        ${([['script', 'เว็บแอป Apps Script (ที่อยู่ URL)', 'ติดตั้งสคริปต์ในชีตครั้งเดียว ไม่ต้องใช้ Google Cloud'],
            ['service', 'บัญชีบริการ (service account)', 'ใช้ไฟล์กุญแจ .json จาก Google Cloud']] as const).map(([v, l, help]) => `
        <label class="flex cursor-pointer items-start gap-3">
          <input type="radio" name="connection" value="${v}" class="mt-1 h-[18px] w-[18px] accent-stone-500" data-set="connection" ${d.connection === v ? 'checked' : ''}>
          <span><span class="block">${l}</span><span class="block text-[13px] text-stone-500">${help}</span></span>
        </label>`).join('')}
      </fieldset>
      ${d.connection === 'script' ? scriptFields() : serviceFields()}
      <div class="grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr))]">
        ${field('tab-rec', 'แท็บทะเบียนเรื่องร้องเรียน', 'recordTab')}
        ${field('tab-report', 'แท็บหนังสือรายงานผล', 'reportTab', 'เว้นว่างถ้าไม่ซิงก์')}
        ${field('tab-extra', 'แท็บหนังสือเข้าอื่น', 'extraDocTab', 'เว้นว่างถ้าไม่ซิงก์')}
        ${field('tab-db', 'แท็บรายการตัวเลือก', 'databaseTab')}
        ${field('tab-log', 'แท็บประวัติการแก้ไข', 'logTab', 'สร้างให้อัตโนมัติถ้ายังไม่มี')}
        <div class="flex flex-col gap-2">
          <label for="pull-every" class="label">รับข้อมูลใหม่จากชีต</label>
          <select id="pull-every" class="field" data-set="pullMinutes">
            ${[[1, 'ทุก 1 นาที (แนะนำ)'], [5, 'ทุก 5 นาที'], [15, 'ทุก 15 นาที'], [60, 'ทุกชั่วโมง'], [0, 'เฉพาะเมื่อกดซิงก์']]
              .map(([v, l]) => `<option value="${v}" ${d.pullMinutes === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </div>
      </div>
      <label class="flex cursor-pointer items-center gap-2.5">
        <input type="checkbox" class="h-[18px] w-[18px] accent-stone-500" data-set="pullOnStart" ${d.pullOnStart ? 'checked' : ''}>
        ซิงก์กับชีตเมื่อเปิดโปรแกรม
      </label>

      <div class="flex flex-wrap items-center gap-x-6 gap-y-3">
        <button type="button" class="btn btn-s" data-act="testSheet">ทดสอบการเชื่อมต่อ</button>
        <span role="status" class="flex items-center gap-2 text-[13px] text-stone-600">
          ${testMsg ? `<span aria-hidden="true" class="h-2 w-2 ${testMsg.ok ? 'bg-lime-600' : 'bg-red-600'}"></span>${esc(testMsg.text)}` : ''}
        </span>
      </div>
      <div class="max-w-[680px] rounded-xl bg-ink-soft/60 p-5">
        <p class="m-0 mb-3 text-[15px] leading-[1.7] text-stone-600">ซิงก์อัตโนมัติ: ทุกครั้งที่เพิ่ม แก้ไข หรือลบ โปรแกรมจะส่งขึ้นชีตทันที
          และรับข้อมูลของเครื่องอื่นตามรอบที่ตั้งไว้ ถ้าออฟไลน์จะลองส่งใหม่ทุก 30 วินาที ปุ่ม “ซิงก์” ด้านบนทำทั้งส่งและรับในครั้งเดียว</p>
        <p class="m-0 text-[15px] leading-[1.7] text-stone-600">เขียนได้ทีละเครื่อง: ตอนส่งข้อมูล โปรแกรมจะล็อกชีตสั้น ๆ เขียน แล้วปลดล็อก
          ถ้าระหว่างนั้นมีคนแก้เรื่องเดียวกันไปก่อน การแก้ไขของเครื่องนี้จะไม่เขียนทับ แต่จะขึ้นให้เลือกว่าจะใช้ฉบับไหน</p>
      </div>
    </section>

    ${styleEditor('Type', 'ประเภทเรื่อง', 'ประเภท')}
    ${styleEditor('SubType', 'ประเภทย่อย', 'ประเภทย่อย')}

    ${officerEditor()}

    <div class="panel sticky bottom-4 flex flex-wrap items-center justify-between gap-3 p-4">
      <span class="text-[13px] text-stone-500">ค่าเชื่อมต่อและรายชื่อจะบันทึกเมื่อกดปุ่มนี้</span>
      <button type="button" class="btn btn-p" data-act="saveSettings">บันทึกการตั้งค่า</button>
    </div>
  </section>`
}
