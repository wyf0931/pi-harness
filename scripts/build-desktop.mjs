import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const packageJson = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const version = process.env.OHMYAGENT_BUILD_VERSION || packageJson.version
if (process.platform !== 'darwin') {
  throw new Error('The Omatelier desktop app can only be built on macOS.')
}
const platformKey = `${process.platform}-${process.arch}`
let arch = process.arch
if (process.arch === 'arm64') arch = 'aarch64'
else if (process.arch === 'x64') arch = 'x86_64'
const targetTriple = `${arch}-apple-darwin`
const desktopRoot = join(root, 'apps/desktop/src-tauri')
const sidecarDir = join(desktopRoot, 'binaries')
const sidecar = join(sidecarDir, `oma-${targetTriple}`)
const outDir = join(root, 'dist/release')
const entitlementsPath = join(desktopRoot, 'entitlements.plist')
const run = (command, args, options = {}) => execFileSync(command, args, { stdio: 'inherit', ...options })
const markNeverIndex = async dir => {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, '.metadata_never_index'), '')
}

// Build outputs must never be indexed as launchable apps by Spotlight/Launchpad.
await markNeverIndex(join(root, 'dist'))
await markNeverIndex(join(desktopRoot, 'target'))

if (!process.env.OHMYAGENT_SKIP_SIDECAR_BUILD && !process.env.OHMYAGENT_SKIP_CLI_BUILD) {
  run('node', [join(root, 'scripts/build-distribution.mjs')], {
    cwd: root,
    env: { ...process.env, OHMYAGENT_BUILD_VERSION: version },
  })
}
const binary = join(root, 'dist/release/oma')
if (!existsSync(binary)) {
  throw new Error('Missing dist/release/oma. Run npm run build:sidecar first.')
}
await mkdir(sidecarDir, { recursive: true })
await copyFile(binary, sidecar)
await chmod(sidecar, 0o755)

const iconsDir = join(desktopRoot, 'icons')
if (!existsSync(join(iconsDir, 'icon.icns')) || !existsSync(join(iconsDir, 'icon.png'))) {
  run('node', [join(root, 'scripts/generate-desktop-icon.mjs')], { cwd: root })
}

const tauriBin = join(root, 'node_modules/.bin/tauri')
if (!existsSync(tauriBin)) {
  throw new Error('Missing @tauri-apps/cli. Run npm ci first.')
}
const tauriEnv = { ...process.env, OHMYAGENT_BUILD_VERSION: version }
const signingIdentity = process.env.APPLE_SIGNING_IDENTITY
if (signingIdentity) {
  tauriEnv.APPLE_SIGNING_IDENTITY = signingIdentity
}
run(tauriBin, ['build', '--bundles', 'app,dmg'], {
  cwd: desktopRoot,
  env: tauriEnv,
})

const bundleRoot = join(desktopRoot, 'target/release/bundle')
const appPath = join(bundleRoot, 'macos/Omatelier.app')
if (!existsSync(appPath)) {
  throw new Error(`Tauri build did not produce ${appPath}`)
}

await mkdir(outDir, { recursive: true })
const deliveredApp = join(outDir, 'Omatelier.app')
await rm(deliveredApp, { recursive: true, force: true })
run('ditto', [appPath, deliveredApp])

// Keep the sidecar named after its Rust target triple in Contents/MacOS.
const bundledSidecar = join(deliveredApp, 'Contents/MacOS/oma')
const namedSidecar = join(deliveredApp, `Contents/MacOS/oma-${targetTriple}`)
if (existsSync(bundledSidecar) && !existsSync(namedSidecar)) {
  await rename(bundledSidecar, namedSidecar)
}

// Sign after renaming the sidecar so the seal covers the final bundle layout.
const identity = process.env.APPLE_SIGNING_IDENTITY || '-'
if (identity === '-') {
  console.log('Signing Omatelier.app with ad-hoc identity (hardened runtime).')
} else {
  console.log(`Signing Omatelier.app with identity ${identity}.`)
}
run('codesign', ['--force', '--deep', '--options', 'runtime', '--entitlements', entitlementsPath, '--sign', identity, deliveredApp])
execFileSync('codesign', ['--verify', '--deep', '--strict', deliveredApp], { stdio: 'inherit' })

// The Tauri bundle was only an intermediate copy; keep a single deliverable app in dist/release.
await rm(appPath, { recursive: true, force: true })

const dmgName = `ohmyagent-${version}-${platformKey}.dmg`
const dmgPath = join(outDir, dmgName)
const stage = await mkdtemp(join(tmpdir(), 'omatelier-dmg-'))
try {
  run('ditto', [deliveredApp, join(stage, 'Omatelier.app')])
  execFileSync('ln', ['-s', '/Applications', join(stage, 'Applications')])
  await writeFile(join(stage, 'READ ME.txt'), `Omatelier ${version} (${platformKey})

1. Drag Omatelier.app into the Applications folder.
2. Open Omatelier from Applications. No terminal is required.
3. User data is stored in ~/Library/Application Support/ohmyagent.

If macOS blocks the first launch because the app is not notarized:
  - Right-click (or Control-click) Omatelier.app and choose Open, then confirm Open.
  - Or run: xattr -dr com.apple.quarantine /Applications/Omatelier.app

User data is kept when Omatelier.app is removed.
`)
  await rm(dmgPath, { force: true })
  run('hdiutil', [
    'create',
    '-volname', 'Omatelier',
    '-srcfolder', stage,
    '-ov',
    '-format', 'UDZO',
    dmgPath,
  ])
} finally {
  await rm(stage, { recursive: true, force: true })
}
const dmgBytes = await readFile(dmgPath)
const digest = createHash('sha256').update(dmgBytes).digest('hex')
const shaPath = `${dmgPath}.sha256`
await writeFile(shaPath, `${digest}  ${basename(dmgPath)}\n`)
const sumsPath = join(outDir, 'SHA256SUMS.txt')
let existingSums = []
if (existsSync(sumsPath)) {
  const sums = await readFile(sumsPath, 'utf8')
  existingSums = sums.split('\n').filter(line => line.trim() && !line.trimEnd().endsWith(`  ${basename(dmgPath)}`))
}
await writeFile(sumsPath, `${[...existingSums, `${digest}  ${basename(dmgPath)}`].join('\n')}\n`)
console.log(deliveredApp)
console.log(dmgPath)
console.log(shaPath)
