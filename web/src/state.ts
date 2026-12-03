import type { Doc, Item, LogEntry, Lookup, Rec, Register, Settings, Stats, SyncStatus, YearCount } from './types'

export type Drawer = {
  mode: 'view' | 'edit' | 'new'
  reg: Register
  rec: Item // as loaded (its rev is what an edit is based on)
  history: LogEntry[]
  draft: Item
  error: string
}

export type Dialog = {
  kind: 'create' | 'update' | 'delete'
  officer: string
  reason: string
  error: string
  saving: boolean
}

export const PAGE = 60 // cards per year before "show more"

/** The three registers in the sheet, as named in its title rows. */
export const REGISTERS: { id: Register; label: string; noun: string }[] = [
  { id: 'record', label: 'เรื่องร้องเรียน', noun: 'เรื่อง' },
  { id: 'report', label: 'หนังสือรายงานผล', noun: 'หนังสือ' },
  { id: 'extra-doc', label: 'หนังสือเข้าอื่น', noun: 'หนังสือ' },
]
export const regInfo = (r: Register) => REGISTERS.find((x) => x.id === r)!

export const S = {
  tab: 'ledger' as 'ledger' | 'stats' | 'settings',
  reg: 'record' as Register,
  records: [] as Rec[],
  docs: [] as Doc[],
  years: [] as YearCount[], // of the register shown
  recordYears: [] as YearCount[], // of the complaint register, for the statistics year chips
  lookups: [] as Lookup[],
  settings: null as Settings | null,
  clientEmail: '',
  status: null as SyncStatus | null,
  f: {
    year: String(new Date().getFullYear()), // ARCHITECTURE.md: current year by default; '' = all years
    q: '',
    from: '',
    to: '',
    sort: 'acceptDate',
    desc: true,
    types: new Set<string>(),
  },
  shown: {} as Record<string, number>,
  drawer: null as Drawer | null,
  dialog: null as Dialog | null,
  syncing: false,
  st: {
    year: String(new Date().getFullYear()),
    district: '',
    from: '', // YYYY-MM-DD; a range replaces the year
    to: '',
    bars: 'month' as 'month' | 'year',
    data: null as Stats | null,
    prev: null as Stats | null, // the year before, for the dashed trend lines
  },
  // The PDF export dialog: open, and the report parts ticked (stats.ts PDF_PARTS ids).
  // off: per drop-down field (stats.ts PDF_FILTERS keys), the values left unticked: records with them aren't counted.
  pdf: { open: false, sel: new Set<string>(['kpis', 'month', 'trend', 'heat', 'types', 'districts', 'states']), off: {} as Record<string, Set<string>> },
}

/** Values of one lookup list from the sheet's `database` tab. */
export const lookup = (kind: string) => S.lookups.filter((l) => l.kind === kind).map((l) => l.value)

/** Officers switched on in Settings, plus `keep` (a record's current officer) even if it's off. */
export function activeOfficers(keep = ''): string[] {
  const off = new Set(S.settings?.inactiveOfficers ?? [])
  const list = lookup('Officer').filter((o) => !off.has(o))
  if (keep && !list.includes(keep)) list.unshift(keep)
  return list
}

const today = () => new Date().toISOString().slice(0, 10)

export const blankRec = (): Rec => ({
  keyId: '', id: '', key: '', acceptDate: today(), receiveDate: '', channel: '',
  reporter: '', address: '', contact: '', description: '', district: '', type: '', subType: '',
  state: lookup('State')[0] ?? '', officer: '', remark: '', pin: '', topic: '', rev: 0, updatedAt: '',
})

export const blankDoc = (register: Doc['register']): Doc => ({
  keyId: '', register, id: '', acceptDate: today(), bookDate: '', sender: '', bookNumber: '',
  description: '', ref: '', officer: '', pin: '', topic: '', rev: 0, updatedAt: '',
})
