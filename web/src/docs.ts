// Cards, detail view and form for the `report` and `extra-doc` letter registers.
import { activeOfficers, type Drawer } from './state'
import type { Doc } from './types'
import { ICON, esc, fieldList, fmtDate, fmtDateTime, svg } from './ui'
import { avatar, metaItem, metaLine, pinPill, rowClass, rowRight, rowTitle } from './ledger'

/** Column H differs: the original complaint's number in `report`, the enclosures in `extra-doc`. */
export const refLabel = (reg: Doc['register']) => (reg === 'report' ? 'เลขที่เรื่องเดิม' : 'สิ่งที่ส่งมาด้วย')

export const DOC_SORTS: [string, string][] = [
  ['acceptDate', 'วันที่รับ'], ['id', 'เลขที่รับ'], ['topic', 'หัวข้อ'], ['bookDate', 'ลงวันที่'], ['sender', 'จาก'],
  ['bookNumber', 'เลขที่หนังสือ'], ['officer', 'เจ้าหน้าที่'],
]

const fields = (reg: Doc['register']): [keyof Doc, string][] => [
  ['id', 'เลขที่รับ'], ['topic', 'หัวข้อ'], ['acceptDate', 'วันที่รับ'], ['bookNumber', 'เลขที่หนังสือ'], ['bookDate', 'ลงวันที่'],
  ['sender', 'จาก (หน่วยงานผู้ส่ง)'], ['ref', refLabel(reg)], ['officer', 'เจ้าหน้าที่'], ['pin', 'ปักหมุด'],
]

export function docCard(d: Doc) {
  const title = d.topic || d.description
  return `
  <button type="button" class="${rowClass}"
    data-act="open" data-reg="${d.register}" data-v="${esc(d.keyId)}" aria-label="หนังสือ ${esc(d.id || 'ใหม่')} ${esc(title)}">
    ${avatar(`<span class="text-ink">${svg(d.register === 'report' ? ICON.report : ICON.doc, 20, 1.6)}</span>`, '#2b4a6f')}
    <span class="flex min-w-0 flex-col gap-1">
      ${rowTitle(title, d.id, pinPill(d.pin))}
      ${d.topic ? `<span class="truncate text-[14px] leading-[1.6] text-stone-600" title="${esc(d.description)}">${esc(d.description)}</span>` : ''}
      ${metaLine([
        metaItem(svg(ICON.building, 15), d.sender, 'จาก'),
        metaItem(svg(ICON.hash, 15), d.bookNumber, 'เลขที่หนังสือ'),
        metaItem(svg(ICON.clip, 15), d.ref, refLabel(d.register)),
        metaItem(svg(ICON.badge, 15), d.officer, 'เจ้าหน้าที่'),
      ])}
    </span>
    ${rowRight(d.acceptDate, 'วันที่รับ')}
  </button>`
}

export function docViewBody(dr: Drawer, history: string) {
  const d = dr.rec as Doc
  const deleted = !!d.deletedAt
  return `
  <div class="flex flex-1 flex-col gap-9 px-[clamp(24px,4vw,48px)] pb-12 pt-9">
    <div class="flex flex-col gap-4">
      <h2 class="h-title m-0 whitespace-pre-wrap text-[22px] leading-normal">${esc(d.description)}</h2>
      ${deleted ? `<p class="m-0 text-[13px] font-semibold text-red-600">ลบแล้วเมื่อ ${esc(fmtDateTime(d.deletedAt!))}</p>` : ''}
    </div>
    ${fieldList(fields(d.register).map(([k, label]) => {
      let v = String(d[k] ?? '')
      if (k === 'acceptDate' || k === 'bookDate') v = v ? fmtDate(v) : ''
      if (k === 'id' && !v) v = 'รอเลขที่ (กำหนดเมื่อส่งขึ้นชีต)'
      return [label, esc(v)]
    }))}
    ${history}
    ${deleted ? '' : `
    <div class="mt-auto flex flex-wrap gap-3 border-t border-stone-200 pt-6">
      <button type="button" class="btn btn-s" data-act="edit">แก้ไขหนังสือ</button>
      <button type="button" class="btn btn-g ml-auto text-red-600" data-act="askDelete">ลบหนังสือ</button>
    </div>`}
  </div>`
}

function input(field: keyof Doc, label: string, value: string, type = 'text', placeholder = '') {
  return `<div class="flex flex-col gap-2"><label for="f-${field}" class="label">${label}</label>
    <input id="f-${field}" type="${type}" class="field ${type === 'date' ? 'px-3' : ''}" value="${esc(value)}" data-draft="${field}" placeholder="${esc(placeholder)}"></div>`
}

export function docFormBody(dr: Drawer) {
  const d = dr.draft as Doc
  const officers = activeOfficers(d.officer)
  return `
  <form class="flex flex-1 flex-col gap-6 px-[clamp(24px,4vw,48px)] pb-12 pt-9" data-form="record" novalidate>
    <h2 class="h-title m-0 text-[22px] leading-[1.4]">${dr.mode === 'new' ? 'ลงรับหนังสือใหม่' : 'แก้ไขหนังสือ'}</h2>
    ${input('topic', 'หัวข้อ', d.topic, 'text', 'สรุปเรื่องสั้น ๆ')}
    <div class="flex flex-col gap-2">
      <label for="f-description" class="label">เรื่อง</label>
      <textarea id="f-description" class="field" rows="3" data-draft="description" placeholder="ชื่อเรื่องตามหนังสือ">${esc(d.description)}</textarea>
    </div>
    <div class="grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr))]">
      ${input('acceptDate', 'วันที่รับ', d.acceptDate, 'date')}
      ${input('bookDate', 'ลงวันที่ (วันที่ในหนังสือ)', d.bookDate, 'date')}
      ${input('sender', 'จาก (หน่วยงานผู้ส่ง)', d.sender, 'text', 'เช่น สภ.เมืองนครปฐม')}
      ${input('bookNumber', 'เลขที่หนังสือ', d.bookNumber, 'text', 'เช่น นฐ 0017.1/123')}
      ${input('ref', refLabel(d.register), d.ref, 'text', d.register === 'report' ? 'เลขที่เรื่องร้องเรียนที่รายงานผล' : 'เช่น สำเนาคำร้อง 1 ชุด')}
      <div class="flex flex-col gap-2"><label for="f-officer" class="label">เจ้าหน้าที่</label>
        <select id="f-officer" class="field" data-draft="officer">
          <option value="">— ไม่ระบุ —</option>
          ${officers.map((o) => `<option value="${esc(o)}" ${o === d.officer ? 'selected' : ''}>${esc(o)}</option>`).join('')}
        </select></div>
    </div>
    ${input('pin', 'ปักหมุด (ติดตามเป็นพิเศษ)', d.pin, 'text', 'เว้นว่างถ้าไม่ต้องติดตาม')}
    ${dr.error ? `<p role="alert" class="m-0 text-[13px] text-red-600">${esc(dr.error)}</p>` : ''}
    <div class="mt-auto flex flex-wrap gap-3 border-t border-stone-200 pt-6">
      <button type="submit" class="btn btn-p">${dr.mode === 'new' ? 'บันทึกหนังสือ' : 'บันทึกการแก้ไข'}</button>
      <button type="button" class="btn btn-s" data-act="cancelEdit">ยกเลิก</button>
    </div>
  </form>`
}
