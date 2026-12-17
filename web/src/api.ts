import { invoke, isTauri } from '@tauri-apps/api/core'

type Backend = { base: string; token: string }

let backend: Promise<Backend> | undefined

// Which organization's database the server reads and writes (server/orgs.go).
let org = 'drt'
export const setOrg = (o: string) => {
  org = o
}

// In Tauri the Rust shell spawns the Go sidecar and hands us its port + token.
// In a plain browser (`npm run dev` alone) point VITE_API_BASE at a manually started server.
function getBackend(): Promise<Backend> {
  backend ??= isTauri()
    ? invoke<{ port: number; token: string }>('backend_info').then((b) => ({
        base: `http://127.0.0.1:${b.port}`,
        token: b.token,
      }))
    : Promise.resolve({ base: import.meta.env.VITE_API_BASE ?? '', token: '' })
  return backend
}

// Thai text for the server's sync error codes (server/internal/api/sync.go syncFail).
const CODE_MSG: Record<string, string> = {
  not_configured: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อชีต — ตั้งค่าเว็บแอป Apps Script หรือบัญชีบริการในหน้าตั้งค่าก่อน',
  script_setup: 'เว็บแอป Apps Script ยังติดตั้งไม่ครบ — ใส่ DRT_TOKEN ใน Script properties และเพิ่มบริการ Google Sheets API',
  script_old: 'เว็บแอป Apps Script เป็นรุ่นเก่า — วางโค้ด appscript/Code.gs ชุดใหม่แทนของเดิม แล้ว Deploy → Manage deployments → แก้ไข → Version: New version',
  bad_token: 'เว็บแอปไม่รับรหัสเชื่อมต่อ — รหัสในโปรแกรมต้องตรงกับค่า DRT_TOKEN ใน Script properties ทุกตัวอักษร วางรหัสเดียวกันแล้วกด “บันทึกรหัส” อีกครั้ง',
  sheet_locked: 'มีเครื่องอื่นกำลังส่งข้อมูลอยู่ ลองใหม่ในอีกสักครู่',
  key_column: 'คอลัมน์ KeyID (A) ในชีตไม่ถูกเติมโดยสูตร — มีค่าพิมพ์ไว้ในคอลัมน์ A ใต้หัวตารางจนสูตรขึ้น #REF! ลบค่านั้นออกแล้วซิงก์ใหม่ (หยุดซิงก์ไว้ก่อนเพื่อไม่ให้ข้อมูลในเครื่องหาย)',
  sync_running:'กำลังซิงก์อยู่แล้ว รอให้เสร็จก่อน',
  pending_items: 'ยังมีรายการที่ยังไม่ได้ส่งเข้าชีตเดิม — ซิงก์ให้ครบ (หรือเลือกฉบับของรายการที่ขัดแย้ง) ก่อนเปลี่ยนชีต',
  no_access: 'เข้าชีตไม่ได้ — ตรวจที่อยู่และรหัสเชื่อมต่อ (เว็บแอปต้องเปิดให้ “Anyone”) หรือแชร์ชีตให้อีเมลบัญชีบริการเป็นผู้แก้ไข',
}

/** Error carrying the HTTP status and the server's `{error}` message. */
export class ApiError extends Error {
  status: number
  code: string // the server's sync error code, '' when none
  constructor(status: number, message: string, code = '') {
    super(message)
    this.status = status
    this.code = code
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { base, token } = await getBackend()
  // A plain browser tab on the Vite server has no backend: without this, Vite answers with
  // index.html and the error reads `Unexpected token '<'`.
  if (!base) throw new ApiError(0, 'หน้านี้เปิดในเบราว์เซอร์ ไม่ใช่หน้าต่างโปรแกรม — ใช้หน้าต่างที่ `npm run dev` เปิดให้ หรือตั้ง VITE_API_BASE ให้ชี้ไปที่เซิร์ฟเวอร์ที่รันเอง')
  const res = await fetch(base + path, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'X-DRT-Token': token, 'X-DRT-Org': org, ...init.headers },
  })
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`
    let code = ''
    try {
      const body = await res.json()
      code = typeof body?.code === 'string' ? body.code : ''
      msg = CODE_MSG[body?.code] ?? body?.error ?? msg
      if (body?.code === 'key_column') msg += ` [${body.error}]` // names the tab and row
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, msg, code)
  }
  return res.json() as Promise<T>
}

export const send = <T>(method: string, path: string, body?: unknown) =>
  api<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
