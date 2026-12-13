// Sets the app version in every file that carries it: node scripts/set-version.mjs 1.2.0
// The updater compares this version with the release feed's latest.json.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const v = process.argv[2]
if (!/^\d+\.\d+\.\d+$/.test(v ?? '')) throw new Error('usage: node scripts/set-version.mjs 1.2.0')
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const edit = (file, re, to) => {
  const p = join(root, file), s = readFileSync(p, 'utf8')
  if (!re.test(s)) throw new Error(`no version found in ${file}`)
  writeFileSync(p, s.replace(re, to))
}
edit('package.json', /"version": "[^"]+"/, `"version": "${v}"`)
edit('src-tauri/tauri.conf.json', /"version": "[^"]+"/, `"version": "${v}"`)
edit('src-tauri/Cargo.toml', /^version = "[^"]+"/m, `version = "${v}"`)
console.log(`version -> ${v}`)
