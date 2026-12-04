// Mirrors the Go JSON shapes in server/internal/store and server/internal/syncer.

export type Rec = {
  keyId: string
  id: string // empty until the sheet push assigns one
  key: string
  acceptDate: string // YYYY-MM-DD (or raw sheet text when it couldn't be parsed)
  receiveDate: string
  channel: string
  reporter: string
  address: string
  contact: string
  description: string
  district: string
  subDistrict: string // ตำบล (sheet column AG)
  type: string
  subType: string
  state: string
  officer: string
  remark: string
  pin: string
  topic: string // short headline (sheet column R)
  rev: number
  updatedAt: string
  deletedAt?: string
}

export type Register = 'record' | 'report' | 'extra-doc'

/** A letter in the `report` or `extra-doc` register (sheet columns A–J). */
export type Doc = {
  keyId: string
  register: 'report' | 'extra-doc'
  id: string // empty until the sheet push assigns one
  acceptDate: string
  bookDate: string
  sender: string
  bookNumber: string
  description: string
  ref: string // RootNumber in `report`, Attach in `extra-doc`
  officer: string
  pin: string
  topic: string // short headline (sheet column K)
  rev: number
  updatedAt: string
  deletedAt?: string
}

export type Item = Rec | Doc

export type LogEntry ={ id: number; keyId: string; action: string; officer: string; reason: string; at: string }
/** parent: a SubDistrict's อำเภอ (a ตำบล name can repeat across อำเภอ). */
export type Lookup = { kind: string; value: string; hidden: boolean; parent?: string }
export type YearCount = { year: string; count: number }
export type TypeStyle = { color: string; icon: string }

export type Settings = {
  connection: 'script' | 'service'
  scriptUrl: string
  sheetUrl: string
  recordTab: string
  reportTab: string // '' = not synced
  extraDocTab: string // '' = not synced
  logTab: string
  databaseTab: string
  pullMinutes: number
  pullOnStart: boolean
  typeStyles: Record<string, TypeStyle>
  subTypeStyles: Record<string, TypeStyle>
  inactiveOfficers: string[] // switched off on this device: not offered in the pickers
}

export type Conflict = { outboxId: number; register: Register; keyId: string; op: string; error: string; record: Item }

export type SyncStatus = {
  configured: boolean
  connection: 'script' | 'service'
  clientEmail: string
  hasToken: boolean
  pending: number
  conflicts: Conflict[]
  lastPull: string
  lastSync: string
  lastError: string
  running: boolean
}

export type Count = { name: string; count: number; closed: number }
export type MonthStat = { total: number; closed: number; inProgress: number; waiting: number }

/** GET /stats — complaint-register figures for one year (server/internal/store/stats.go). */
export type Stats = {
  year: string
  district: string
  from: string // a date range, when set, replaces the year
  to: string
  total: number
  closed: number
  inProgress: number
  waiting: number
  months: MonthStat[] // 12
  years: { year: string; total: number; closed: number }[]
  states: Count[]
  types: Count[]
  subTypes: Count[]
  districts: Count[]
  subDistricts: Count[] // named "ตำบล · อำเภอ"
  channels: Count[]
  officers: Count[]
  typeMonths: { name: string; months: number[] }[]
  heat: { types: string[]; districts: string[]; counts: number[][] }
  /** Records per ตำบล ("ตำบล · อำเภอ"), in total and per type; records without a ตำบล are left out. */
  geo: { all: Record<string, number>; byType: Record<string, Record<string, number>> }
}
