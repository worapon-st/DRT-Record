// Builds the Go server into src-tauri/binaries/ with the target-triple suffix Tauri's externalBin requires.
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const triple = execFileSync('rustc', ['-vV'], { encoding: 'utf8' }).match(/^host: (\S+)/m)[1]
const ext = process.platform === 'win32' ? '.exe' : ''
const out = join(root, 'src-tauri', 'binaries', `drt-server-${triple}${ext}`)

mkdirSync(dirname(out), { recursive: true })
execFileSync('go', ['build', '-ldflags', '-s -w', '-o', out, '.'], { cwd: join(root, 'server'), stdio: 'inherit' })
console.log(`sidecar -> ${out}`)
