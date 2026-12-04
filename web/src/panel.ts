// The detail panel beside the ledger (read, edit, new) and the delete dialog.
import { S, activeOfficers, lookup, regInfo, states, subDistrictsOf } from './state'
import type { Doc, Item, Rec } from './types'
import { LATE, typeIcon } from './ledger'
import { MON, daysSince, esc, fmtDate, fmtDateTime, icon, isISO, nf, stampNo, stateColor, stateTag } from './ui'
import garuda from './assets/garuda.png'

const $ = (id: string) => document.getElementById(id)!

export function renderPanel() {
  const p = $('panel')
  const d = S.panel
  $('main').classList.toggle('has-panel', !!d)
  if (!d) {
    p.hidden = true
    p.innerHTML = ''
    return
  }
  p.hidden = false
  // a redraw of the same form keeps its scroll; a newly opened form puts the cursor in the topic
  const stay = d.mode !== 'view' && !!p.querySelector('form'), top = p.scrollTop
  const isRec = d.reg === 'record'
  p.innerHTML = d.mode === 'view' ? (isRec ? recordView(d.rec as Rec) : docView(d.rec as Doc)) : isRec ? recordForm() : docForm()
  p.setAttribute('aria-label', `รายละเอียด${regInfo(d.reg).noun}`)
  if (stay) p.scrollTop = top
  else {
    p.scrollTop = 0
    if (d.mode !== 'view') (p.querySelector('#f-topic') as HTMLElement | null)?.focus()
  }
}

// ---- view ----------------------------------------------------------------------------------

/** Moment 1: the receiving stamp on ledger paper. */
function stampHTML(r: Item, lastRow: [string, string]) {
  if (!r.id) return `<div class="stamp blank" aria-label="ยังไม่มีเลขรับ"><div class="stamp-in">
    <div class="org">ศูนย์ดำรงธรรม<br>จังหวัดนครปฐม</div><div class="rule"></div>
    <div class="no" style="font-size:13px">รอเลขรับ</div><div class="row" style="justify-content:center">กำหนดเมื่อซิงก์ขึ้นชีต</div></div></div>`
  const date = ('receiveDate' in r && r.receiveDate) || r.acceptDate
  let when = esc(date)
  if (isISO(date)) {
    const [y, m, d] = date.split('-').map(Number)
    when = `${d} ${MON[m - 1]} ${String(y + 543).slice(2)}`
  }
  return `<div class="stamp" aria-label="ตราลงรับ เลขรับ ${esc(r.id)}"><div class="stamp-in">
    <div class="org"><img class="garuda" src="${garuda}" alt="" width="36" height="40">ศูนย์ดำรงธรรม<br>จังหวัดนครปฐม</div>
    <div class="rule"></div>
    <div class="row" style="justify-content:center">เลขรับที่</div>
    <div class="no">${esc(r.id)}</div>
    <div class="row"><span>วันที่</span><b>${when}</b></div>
    <div class="row type"><span>${lastRow[0]}</span><b>${esc(lastRow[1] || 'ไม่ระบุ')}</b></div>
  </div></div>`
}

/** Moment 2: how long a complaint has been open, against the 30-day frame. */
function trackHTML(r: Rec) {
  if (!isISO(r.acceptDate)) return ''
  const age = daysSince(r.acceptDate)
  const open = r.state !== 'ยุติ'
  const span = Math.max(60, Math.ceil(age / 15) * 15)
  const ticks = [0, 15, 30, 45, 60].filter((t) => t <= span)
  if (span > 60) ticks.push(span)
  const late = open && age > LATE
  return `<div class="track">
    <div class="track-head"><h3>อายุเรื่อง</h3>
      ${open ? `<span class="big">${nf(age)}<small>วัน นับจากวันรับเรื่อง</small></span>` : `<span class="state">${stateTag(r.state)}</span>`}</div>
    ${open ? `
    <div class="ruler" aria-hidden="true"><span class="base"></span>
      ${ticks.slice(1, -1).map((t) => `<span class="tick" style="left:${(t / span) * 100}%"></span>`).join('')}
      <span class="tick" style="left:${(LATE / span) * 100}%;background:rgba(180,83,58,.5)"></span>
      <span class="fill ${late ? 'late' : ''}" style="width:${Math.max(2, (age / span) * 100)}%"></span></div>
    <div class="ruler-labels" aria-hidden="true">${ticks.map((t) => `<span style="left:${(t / span) * 100}%">${t}</span>`).join('')}</div>
    <p class="cap">${late ? `เกินกรอบ ${LATE} วันมาแล้ว ${nf(age - LATE)} วัน` : `อีก ${nf(LATE - age)} วันถึงกรอบ ${LATE} วัน`} · ${esc(r.state || 'ไม่ระบุสถานะ')}</p>`
    : `<p class="cap" style="margin:0">เรื่องนี้ยุติแล้ว รับเรื่องเมื่อ ${esc(fmtDate(r.acceptDate))}</p>`}
  </div>`
}

const panelBar = (r: Item) => `
  <div class="panel-bar">
    <span class="title">${stampNo(r.id)}${r.id ? '' : `<span class="muted" title="รอส่งขึ้นชีต">${icon('cloud')}</span>`}</span>
    ${r.deletedAt ? '' : `<button type="button" class="btn btn-s" data-act="edit">${icon('pencil')}แก้ไข</button>`}
    <button type="button" class="btn btn-g btn-icon" data-act="closePanel" aria-label="ปิด" title="ปิด (Esc)">${icon('x')}</button>
  </div>`

function deletedParts(r: Item) {
  if (!r.deletedAt) return ['', '']
  const h = S.panel!.history[0]
  const note = `<div class="banner" role="note">ลบแล้วเมื่อ ${esc(fmtDateTime(r.deletedAt))}${h ? ` โดย ${esc(h.officer)} — ${esc(h.reason)}` : ''}</div>`
  const log = S.panel!.history.length ? `<div class="section"><h3>บันทึกการลบ</h3><ol class="log">${S.panel!.history.map((x) =>
    `<li><span class="when num">${esc(fmtDateTime(x.at))}</span><span>ลบโดย ${esc(x.officer)}<br><span class="muted">${esc(x.reason)}</span></span></li>`).join('')}</ol></div>` : ''
  return [note, log]
}

const dl = (rows: [string, string, string?][]) => `<dl class="dl">${rows.map(([k, v, pre]) =>
  `<dt>${k}</dt><dd class="${v ? '' : 'empty'}">${v ? (pre ? `<span class="type-cell">${pre}<span>${esc(v)}</span></span>` : esc(v)) : 'ไม่ระบุ'}</dd>`).join('')}</dl>`

const panelFoot = (r: Item) => `
  <div class="panel-foot">
    ${r.deletedAt ? '' : `<button type="button" class="btn btn-dg" data-act="askDelete">${icon('trash')}ลบ${regInfo(S.panel!.reg).noun}</button>`}
    <span class="note num">${r.id ? `ฉบับที่ ${nf(r.rev)}` : 'อยู่ในเครื่องนี้ · เลขที่จะได้เมื่อส่งขึ้นชีต'}</span>
  </div>`

const linkCard = (d: Doc) => `
  <button type="button" class="link-card" data-act="gotoDoc" data-v="${esc(d.keyId)}">
    ${stampNo(d.id)}<span class="cell-2"><span>${esc(d.sender || d.topic)}</span><span class="sub">หนังสือที่ ${esc(d.bookNumber || '—')} · รับ ${esc(fmtDate(d.acceptDate))}</span></span>${icon('chev-r')}
  </button>`

function recordView(r: Rec) {
  const [note, log] = deletedParts(r)
  const reps = r.id ? (S.items.report ?? []).filter((d) => d.ref === r.id) : []
  return `${panelBar(r)}
  <div class="panel-body">
    ${note}
    <div class="paper">
      <div class="lead">${stateTag(r.state)}<h2>${esc(r.topic || 'ไม่มีหัวข้อ')}</h2><p>${esc(r.description)}</p></div>
      ${stampHTML(r, ['ประเภท', r.type])}
    </div>
    ${r.deletedAt ? '' : trackHTML(r)}
    <div class="section"><h3>หนังสือรายงานผล${reps.length ? ` · ${nf(reps.length)} ฉบับ` : ''}</h3>
      ${!S.items.report ? '<p class="cap muted" style="margin:0">กำลังโหลด…</p>'
        : reps.length ? reps.map(linkCard).join('') : '<p class="cap muted" style="margin:0">ยังไม่มีหนังสือรายงานผลสำหรับเรื่องนี้</p>'}
    </div>
    <div class="section"><h3>ข้อมูลเรื่อง</h3>${dl([
      ['ผู้ร้อง', r.reporter], ['ติดต่อ', r.contact], ['ที่อยู่', r.address], ['อำเภอ', r.district], ['ตำบล', r.subDistrict], ['ช่องทาง', r.channel],
      ['วันที่รับเรื่อง', fmtDate(r.acceptDate)], ['วันที่ลงรับ', fmtDate(r.receiveDate)],
      ['ประเภท', [r.type, r.subType].filter(Boolean).join(' · '), r.type ? typeIcon(r.type, 18) : ''],
      ['เจ้าหน้าที่', r.officer], ['หมายเหตุ', r.remark], ['ปักหมุด', r.pin],
    ])}</div>
    ${log}
  </div>
  ${panelFoot(r)}`
}

export const refLabel = (reg: Doc['register']) => (reg === 'report' ? 'เรื่องเลขที่' : 'สิ่งที่ส่งมาด้วย')

function docView(d: Doc) {
  const [note, log] = deletedParts(d)
  const info = regInfo(d.register)
  let link = ''
  if (d.register === 'report') {
    const src = d.ref ? S.items.record?.find((r) => r.id === d.ref) : undefined
    link = `<div class="section"><h3>เรื่องร้องเรียนที่รายงานผล</h3>
      ${src ? `<button type="button" class="link-card" data-act="gotoRef" data-v="${esc(src.id)}">
          ${stampNo(src.id)}<span class="cell-2"><span>${esc(src.topic || src.description)}</span><span class="sub">${esc([src.reporter, src.district, src.subDistrict && `ต.${src.subDistrict}`].filter(Boolean).join(' · '))}</span></span>${stateTag(src.state)}
        </button>`
        : `<p class="cap muted" style="margin:0">${!S.items.record ? 'กำลังโหลด…' : d.ref ? `ไม่พบเรื่องเลขที่ ${esc(d.ref)} ในเครื่องนี้` : 'ยังไม่ได้ระบุเรื่องเลขที่'}</p>`}
    </div>`
  }
  return `${panelBar(d)}
  <div class="panel-body">
    ${note}
    <div class="paper">
      <div class="lead"><span class="doc-kind">${esc(info.label)}</span><h2>${esc(d.topic || d.description)}</h2>${d.topic ? `<p>${esc(d.description)}</p>` : ''}</div>
      ${stampHTML(d, ['ทะเบียน', d.register === 'report' ? 'รายงานผล' : 'หนังสือเข้า'])}
    </div>
    ${link}
    <div class="section"><h3>ข้อมูลหนังสือ</h3>${dl([
      ['ผู้ส่ง', d.sender], ['หนังสือที่', d.bookNumber], ['ลงวันที่', fmtDate(d.bookDate)], ['วันที่รับ', fmtDate(d.acceptDate)],
      [refLabel(d.register), d.ref], ['เจ้าหน้าที่', d.officer], ['ปักหมุด', d.pin],
    ])}</div>
    ${log}
  </div>
  ${panelFoot(d)}`
}

// ---- forms ---------------------------------------------------------------------------------

/** <option>s over a list; keeps a current value that isn't in it. */
const opt = (list: string[], v: string, empty = 'ไม่ระบุ') => `<option value="">${empty}</option>` +
  (v && !list.includes(v) ? [v, ...list] : list).map((o) => `<option value="${esc(o)}" ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')

function fld(name: string, label: string, type = 'text', ph = '', optional = false, extra = '') {
  const d = S.panel!.draft as unknown as Record<string, string>, e = S.panel!.errors
  return `<div><label class="label" for="f-${name}">${label}${optional ? ' <span class="opt">(ถ้ามี)</span>' : ''}</label>
    <input class="field ${e[name] ? 'invalid' : ''}" id="f-${name}" data-draft="${name}" type="${type}" value="${esc(d[name])}" placeholder="${esc(ph)}" ${extra}>${e[name] ? `<div class="err">${esc(e[name])}</div>` : ''}</div>`
}

function area(name: string, label: string, rows: number, ph = '', optional = false) {
  const d = S.panel!.draft as unknown as Record<string, string>, e = S.panel!.errors
  return `<div><label class="label" for="f-${name}">${label}${optional ? ' <span class="opt">(ถ้ามี)</span>' : ''}</label>
    <textarea class="field ${e[name] ? 'invalid' : ''}" id="f-${name}" data-draft="${name}" rows="${rows}" placeholder="${esc(ph)}">${esc(d[name])}</textarea>${e[name] ? `<div class="err">${esc(e[name])}</div>` : ''}</div>`
}

const sel = (name: string, label: string, list: string[], v: string) =>
  `<div><label class="label" for="f-${name}">${label}</label><select class="field" id="f-${name}" data-draft="${name}">${opt(list, v)}</select></div>`

function formBar() {
  const d = S.panel!, noun = regInfo(d.reg).noun
  return `<div class="panel-bar">
    <span class="title">${stampNo(d.draft.id)} ${d.mode === 'new' ? `${noun}ใหม่` : `แก้ไข${noun}`}</span>
    <button type="button" class="btn btn-g btn-icon" data-act="cancelEdit" aria-label="ยกเลิก">${icon('x')}</button>
  </div>`
}

function formFoot() {
  const d = S.panel!, noun = regInfo(d.reg).noun
  return `<div class="panel-foot">
    <button type="submit" form="item-form" class="btn btn-p">${d.mode === 'new' ? `บันทึก${noun}` : 'บันทึกการแก้ไข'}</button>
    <button type="button" class="btn btn-g" data-act="cancelEdit">ยกเลิก</button>
    <span class="note">${d.mode === 'new' ? 'ได้เลขที่เมื่อส่งขึ้นชีต' : `แก้จากฉบับที่ ${nf(d.rec.rev)}`}</span>
  </div>`
}

const saveError = () => (S.panel!.errors._ ? `<p role="alert" class="form-err">${esc(S.panel!.errors._)}</p>` : '')

function recordForm() {
  const r = S.panel!.draft as Rec
  return `${formBar()}
  <form class="panel-body form" id="item-form" data-form="item" novalidate>
    ${saveError()}
    <fieldset class="fs"><legend>เรื่อง</legend>
      ${fld('topic', 'หัวข้อ', 'text', 'เช่น กลิ่นเหม็นจากฟาร์มสุกร')}
      ${area('description', 'รายละเอียด', 4, 'ผู้ร้องแจ้งเรื่องอะไร ที่ไหน')}
    </fieldset>
    <fieldset class="fs"><legend>ผู้ร้อง</legend>
      <div class="grid2">${fld('reporter', 'ชื่อผู้ร้อง', 'text', 'หรือ ไม่ประสงค์ออกนาม')}${fld('contact', 'ติดต่อ', 'text', 'เบอร์โทรหรืออีเมล', true)}</div>
      ${fld('address', 'ที่อยู่', 'text', '', true)}
      <div class="grid2">${sel('district', 'อำเภอ', lookup('District'), r.district)}
        <div><label class="label" for="f-subDistrict">ตำบล</label><select class="field" id="f-subDistrict" data-draft="subDistrict" ${r.district || r.subDistrict ? '' : 'disabled title="เลือกอำเภอก่อน"'}>${opt(subDistrictsOf(r.district), r.subDistrict, r.district ? 'ไม่ระบุ' : 'เลือกอำเภอก่อน')}</select></div>
      </div>
    </fieldset>
    <fieldset class="fs"><legend>การรับเรื่อง</legend>
      <div class="grid2">${fld('acceptDate', 'วันที่รับเรื่อง', 'date')}${fld('receiveDate', 'วันที่ลงรับ', 'date')}</div>
      ${sel('channel', 'ช่องทาง', lookup('Channel'), r.channel)}
    </fieldset>
    <fieldset class="fs"><legend>การดำเนินการ</legend>
      <div class="grid2">
        <div><label class="label" for="f-type">ประเภท</label><div class="with-icon">${r.type ? typeIcon(r.type, 18) : ''}<select class="field ${r.type ? 'has-icon' : ''}" id="f-type" data-draft="type">${opt(lookup('Type'), r.type)}</select></div></div>
        ${sel('subType', 'ประเภทย่อย', lookup('SubType'), r.subType)}
      </div>
      <div><span class="label" id="lbl-state">สถานะ</span>
        <div class="state-pick" role="group" aria-labelledby="lbl-state">${states().map((s) => `<button type="button" data-act="formState" data-v="${esc(s)}" aria-pressed="${r.state === s}"><span class="dot" style="background:${stateColor(s)}"></span>${esc(s)}</button>`).join('')}</div></div>
      ${sel('officer', 'เจ้าหน้าที่ผู้รับผิดชอบ', activeOfficers(r.officer), r.officer)}
    </fieldset>
    <fieldset class="fs"><legend>อื่น ๆ</legend>
      ${area('remark', 'หมายเหตุ', 2, '', true)}
      ${fld('pin', 'ปักหมุดติดตาม', 'text', 'เว้นว่างถ้าไม่ต้องติดตามเป็นพิเศษ', true)}
    </fieldset>
  </form>
  ${formFoot()}`
}

/** The complaint a report letter answers, under its number field. */
export function refHint(id: string) {
  if (!id) return 'พิมพ์หรือเลือกเลขที่เรื่องร้องเรียนที่หนังสือนี้รายงานผล'
  const src = S.items.record?.find((r) => r.id === id)
  return src ? esc([src.topic || src.description, src.reporter, src.state].filter(Boolean).join(' · ')) : `ไม่พบเรื่องเลขที่ ${esc(id)} ในเครื่องนี้`
}

function docForm() {
  const d = S.panel!.draft as Doc
  const isReport = d.register === 'report'
  const senders = [...new Set((S.items[d.register] ?? []).map((x) => x.sender).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th'))
  const ids = (S.items.record ?? []).map((r) => r.id).filter(Boolean).sort().reverse()
  return `${formBar()}
  <form class="panel-body form" id="item-form" data-form="item" novalidate>
    ${saveError()}
    <fieldset class="fs"><legend>หนังสือ</legend>
      ${fld('topic', 'หัวข้อ', 'text', isReport ? 'เช่น รายงานผล: ถนนชำรุดหน้าโรงเรียน' : 'เช่น เชิญประชุมคณะทำงานศูนย์ดำรงธรรม')}
      ${area('description', 'เรื่อง (ตามหนังสือ)', 3, 'ชื่อเรื่องหรือสาระสำคัญตามหนังสือ')}
    </fieldset>
    <fieldset class="fs"><legend>ผู้ส่ง</legend>
      ${fld('sender', 'หน่วยงานผู้ส่ง', 'text', 'เช่น สำนักงานที่ดินจังหวัดนครปฐม', false, 'list="senders" autocomplete="off"')}
      <datalist id="senders">${senders.map((s) => `<option value="${esc(s)}">`).join('')}</datalist>
      <div class="grid2">${fld('bookNumber', 'หนังสือที่', 'text', 'เช่น นฐ 0017/4521')}${fld('bookDate', 'ลงวันที่', 'date')}</div>
    </fieldset>
    <fieldset class="fs"><legend>การรับหนังสือ</legend>
      <div class="grid2">${fld('acceptDate', 'วันที่รับ', 'date')}${sel('officer', 'เจ้าหน้าที่ผู้รับ', activeOfficers(d.officer), d.officer)}</div>
      ${isReport
        ? `<div><label class="label" for="f-ref">เรื่องร้องเรียนเลขที่</label>
            <input class="field mono" id="f-ref" data-draft="ref" value="${esc(d.ref)}" list="rec-ids" placeholder="เช่น 0911/2569" autocomplete="off">
            <datalist id="rec-ids">${ids.map((i) => `<option value="${esc(i)}">`).join('')}</datalist>
            <div class="hint" id="ref-hint">${refHint(d.ref)}</div></div>`
        : fld('ref', 'สิ่งที่ส่งมาด้วย', 'text', 'เช่น แบบรายงาน 1 ชุด', true)}
    </fieldset>
    <fieldset class="fs"><legend>อื่น ๆ</legend>
      ${fld('pin', 'ปักหมุดติดตาม', 'text', 'เว้นว่างถ้าไม่ต้องติดตามเป็นพิเศษ', true)}
    </fieldset>
  </form>
  ${formFoot()}`
}

/** Per-field errors for the panel's draft; empty when it can be saved. */
export function validate(): Record<string, string> {
  const d = S.panel!, r = d.draft as unknown as Record<string, string>, e: Record<string, string> = {}
  if (d.mode === 'new' && !r.topic.trim()) e.topic = 'ใส่หัวข้อสั้น ๆ'
  if (!r.description.trim()) e.description = d.reg === 'record' ? 'ใส่รายละเอียดเรื่อง' : 'ใส่เรื่องตามหนังสือ'
  if (d.reg === 'record' && !r.reporter.trim()) e.reporter = 'ใส่ชื่อผู้ร้อง หรือ ไม่ประสงค์ออกนาม'
  if (!isISO(r.acceptDate)) e.acceptDate = 'เลือกวันที่'
  for (const k of ['receiveDate', 'bookDate']) if (r[k] && !isISO(r[k])) e[k] = 'เลือกวันที่ หรือเว้นว่าง'
  return e
}

// ---- delete dialog -------------------------------------------------------------------------

export function renderDialog() {
  const root = $('dialog')
  const g = S.dialog
  if (!g || !S.panel) {
    root.innerHTML = ''
    return
  }
  const r = S.panel.rec
  const noun = regInfo(S.panel.reg).noun
  const officers = activeOfficers()
  const bad = (k: 'officer' | 'reason') => g.error && !g[k].trim()
  root.innerHTML = `
  <div class="scrim ${root.innerHTML ? 'still' : ''}" data-act="closeDialog">
    <form class="dialog" role="dialog" aria-modal="true" aria-labelledby="dl-t" data-form="delete" novalidate>
      <div><h2 id="dl-t">ลบ${noun}นี้</h2>
        <p>${noun}จะถูกทำเครื่องหมายว่าลบในชีต แถวเดิมยังอยู่ ชื่อผู้ลบและเหตุผลจะบันทึกไว้ในแท็บ log</p></div>
      <div class="what">${stampNo(r.id)}<span>${esc(r.topic || r.description)}</span></div>
      <div><label class="label" for="d-officer">เจ้าหน้าที่ผู้ลบ</label>
        ${officers.length
          ? `<select class="field ${bad('officer') ? 'invalid' : ''}" id="d-officer" data-dlg="officer">${opt(officers, g.officer, 'เลือกเจ้าหน้าที่')}</select>`
          : `<input class="field ${bad('officer') ? 'invalid' : ''}" id="d-officer" data-dlg="officer" value="${esc(g.officer)}" placeholder="ชื่อเจ้าหน้าที่ (รายชื่อจะมาจากชีตหลังซิงก์)">`}
        ${bad('officer') ? '<div class="err">เลือกชื่อเจ้าหน้าที่</div>' : ''}</div>
      <div><label class="label" for="d-reason">เหตุผล</label>
        <textarea class="field ${bad('reason') ? 'invalid' : ''}" id="d-reason" data-dlg="reason" rows="3" placeholder="เช่น บันทึกซ้ำกับ${noun}เลขที่ 0912/2569">${esc(g.reason)}</textarea>
        ${bad('reason') ? '<div class="err">ระบุเหตุผลที่ลบ</div>' : ''}</div>
      ${g.error && g.officer.trim() && g.reason.trim() ? `<p role="alert" class="form-err">${esc(g.error)}</p>` : ''}
      <div class="foot"><button type="button" class="btn btn-s" data-act="closeDialog">ยกเลิก</button>
        <button type="submit" class="btn btn-d" ${g.saving ? 'disabled' : ''}>ลบ${noun}</button></div>
    </form>
  </div>`
  if (!g.error) (root.querySelector('#d-officer') as HTMLElement | null)?.focus()
}
