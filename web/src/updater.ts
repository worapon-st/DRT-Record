// Auto-update (tauri-plugin-updater): the app checks the GitHub release feed on start and
// from Settings. Installing stops the Go sidecar first (its .exe would block the installer),
// then the passive installer replaces the app and it relaunches; drt.db is left alone.
import { invoke, isTauri } from '@tauri-apps/api/core'
import type { Update } from '@tauri-apps/plugin-updater'

export const canUpdate = () => isTauri()

export async function appVersion(): Promise<string> {
  if (!isTauri()) return 'dev'
  const { getVersion } = await import('@tauri-apps/api/app')
  return getVersion()
}

/** The newer release, or null when this is the latest. */
export async function findUpdate(): Promise<Update | null> {
  const { check } = await import('@tauri-apps/plugin-updater')
  return check()
}

export async function installUpdate(u: Update, progress: (got: number, total: number) => void, installing: () => void) {
  let got = 0, total = 0
  await u.download((e) => {
    if (e.event === 'Started') total = e.data.contentLength ?? 0
    else if (e.event === 'Progress') { got += e.data.chunkLength; progress(got, total) }
  })
  installing()
  await invoke('stop_backend')
  await u.install() // on Windows the installer closes the app here
  const { relaunch } = await import('@tauri-apps/plugin-process')
  await relaunch()
}
