import type { Doc, Item, LogEntry, Lookup, Rec, Register, Settings, Stats, SyncStatus } from './types'
import { today } from './ui'

/** The detail panel beside the ledger: one item read, edited or created. */
export type Panel = {
  mode: 'view' | 'edit' | 'new'
  reg: Register
  rec: Item // as loaded (its rev is what an edit is based on)
  history: LogEntry[]
  draft: Item
  errors: Record<string, string> // per field, plus `_` for the save error
}

export type Dialog = {
  officer: string
  reason: string
  error: string
  saving: boolean
}

export const PAGE = 200 // rows shown before "show more"

/** The three registers in the sheet, as named in its title rows. */
export const REGISTERS: { id: Register; label: string; noun: string; add: string; ph: string; icon: string }[] = [
  { id: 'record', label: 'เรื่องร้องเรียน', noun: 'เรื่อง', add: 'เพิ่มเรื่อง', ph: 'ค้นหาเลขที่ หัวข้อ หรือผู้ร้อง', icon: 'inbox' },
  { id: 'report', label: 'หนังสือรายงานผล', noun: 'หนังสือ', add: 'ลงรับหนังสือ', ph: 'ค้นหาเลขที่ หัวข้อ ผู้ส่ง หรือเลขที่หนังสือ', icon: 'file-check' },
  { id: 'extra-doc', label: 'หนังสือเข้าอื่น', noun: 'หนังสือ', add: 'ลงรับหนังสือ', ph: 'ค้นหาเลขที่ หัวข้อ ผู้ส่ง หรือเลขที่หนังสือ', icon: 'file' },
]
export const regInfo = (r: Register) => REGISTERS.find((x) => x.id === r)!

const thisYear = String(new Date().getFullYear())

export const S = {
  view: 'ledger' as 'ledger' | 'stats' | 'settings',
  reg: 'record' as Register,
  // Every live item of each register, loaded once and filtered here (null = not loaded yet).
  items: { record: null, report: null, 'extra-doc': null } as { record: Rec[] | null; report: Doc[] | null; 'extra-doc': Doc[] | null },
  lookups: [] as Lookup[],
  settings: null as Settings | null,
  clientEmail: '',
  status: null as SyncStatus | null,
  f: {
    year: thisYear, // '' = all years
    pickYear: thisYear, // the year in the picker, kept while "all years" is on
    q: '',
    st: '', // state (complaints)
    type: '', // type (complaints) or sender (letters)
    from: '',
    to: '',
    sort: 'acceptDate',
    desc: true,
  },
  limit: PAGE,
  sel: '' as string, // keyId of the row open in the panel
  panel: null as Panel | null,
  dialog: null as Dialog | null,
  syncing: false,
  sideOff: localStorage.getItem('drt.sideOff') === '1',
  st: {
    year: thisYear,
    district: '',
    from: '', // YYYY-MM-DD; a range replaces the year
    to: '',
    bars: 'month' as 'month' | 'year',
    data: null as Stats | null,
    prev: null as Stats | null, // the year before, for the dashed trend lines
    page: 'overview' as 'overview' | 'map',
    mapType: null as string | null, // the type the map shows; null = every type
    mapLevel: 'sub' as 'sub' | 'district', // per ตำบล, or summed per อำเภอ
  },
  // The PDF dialog: the parts ticked (stats.ts PDF_PARTS ids); pick[field] = the values ticked for a
  // field switched to "เฉพาะที่เลือก" (no entry = every value counts); last[field] keeps those ticks
  // while it is switched back to "ทั้งหมด".
  pdf: {
    open: false,
    sel: new Set<string>(['kpis', 'month', 'trend', 'heat', 'map', 'types', 'districts', 'states']),
    pick: {} as Record<string, Set<string>>,
    last: {} as Record<string, Set<string>>,
  },
}

/** Values of one lookup list from the sheet's `database` tab. */
export const lookup = (kind: string) => S.lookups.filter((l) => l.kind === kind).map((l) => l.value)

/** The ตำบล of one อำเภอ, in the sheet's order. */
export const subDistrictsOf = (district: string) =>
  S.lookups.filter((l) => l.kind === 'SubDistrict' && l.parent === district).map((l) => l.value)

/** Record states: the sheet's list, or the usual three before the first sync. */
export const states = () => {
  const l = lookup('State')
  return l.length ? l : ['รอรับเรื่อง', 'ระหว่างดำเนินการ', 'ยุติ']
}

/** Officers switched on in Settings, plus `keep` (a record's current officer) even if it's off. */
export function activeOfficers(keep = ''): string[] {
  const off = new Set(S.settings?.inactiveOfficers ?? [])
  const list = lookup('Officer').filter((o) => !off.has(o))
  if (keep && !list.includes(keep)) list.unshift(keep)
  return list
}

export const typeStyles = () => S.settings?.typeStyles ?? {}
export const subTypeStyles = () => S.settings?.subTypeStyles ?? {}

export const blankRec = (): Rec => ({
  keyId: '', id: '', key: '', acceptDate: today(), receiveDate: today(), channel: '',
  reporter: '', address: '', contact: '', description: '', district: '', subDistrict: '', type: '', subType: '',
  state: states()[0] ?? '', officer: '', remark: '', pin: '', topic: '', rev: 0, updatedAt: '',
})

export const blankDoc = (register: Doc['register']): Doc => ({
  keyId: '', register, id: '', acceptDate: today(), bookDate: '', sender: '', bookNumber: '',
  description: '', ref: '', officer: '', pin: '', topic: '', rev: 0, updatedAt: '',
})
