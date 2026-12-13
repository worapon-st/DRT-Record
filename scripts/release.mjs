// Builds a signed release for the auto-updater: node scripts/release.mjs "what changed"
// Needs the signing key (see README, "Releasing an update"): TAURI_SIGNING_PRIVATE_KEY set to
// the key file's path or contents, and its public key in src-tauri/tauri.conf.json.
// Writes release/: the installer, its .sig and latest.json. Upload all three to a GitHub
// release tagged v<version>; the installed apps read releases/latest/download/latest.json.
import { execSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const conf = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'))
const version = conf.version, repo = 'worapon-st/DRT-Complain-tracker'
if (!conf.plugins?.updater?.pubkey) throw new Error('set plugins.updater.pubkey in src-tauri/tauri.conf.json first (README, "Releasing an update")')
if (!process.env.TAURI_SIGNING_PRIVATE_KEY) throw new Error('set TAURI_SIGNING_PRIVATE_KEY to the private key file (and TAURI_SIGNING_PRIVATE_KEY_PASSWORD if it has one)')

execSync('npm run build:sidecar', { cwd: root, stdio: 'inherit' })
execSync('npx tauri build --bundles nsis --config src-tauri/tauri.release.conf.json', { cwd: root, stdio: 'inherit' })

const dir = join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis')
const exe = readdirSync(dir).find((f) => f.includes(`_${version}_`) && f.endsWith('-setup.exe'))
if (!exe || !existsSync(join(dir, exe + '.sig'))) throw new Error(`no signed ${version} installer in ${dir}`)
// GitHub turns spaces in asset names into dots, so the file gets a name without them.
const name = `DRT-Complain-Tracker_${version}_x64-setup.exe`
const out = join(root, 'release')
rmSync(out, { recursive: true, force: true }); mkdirSync(out)
copyFileSync(join(dir, exe), join(out, name))
copyFileSync(join(dir, exe + '.sig'), join(out, name + '.sig'))
writeFileSync(join(out, 'latest.json'), JSON.stringify({
  version,
  notes: process.argv[2] || `รุ่น ${version}`,
  pub_date: new Date().toISOString(),
  platforms: { 'windows-x86_64': { signature: readFileSync(join(dir, exe + '.sig'), 'utf8').trim(), url: `https://github.com/${repo}/releases/download/v${version}/${name}` } },
}, null, 2))
console.log(`\nrelease/ is ready. Publish it with:\n  gh release create v${version} release/* --repo ${repo} --title "v${version}" --notes \"${(process.argv[2] || "").replace(/"/g, "")}\"`)
