import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { extname, join, posix, resolve } from 'node:path'
import { isValidSemver } from '../release/semver.ts'

const SUPPORTED_TARGETS = new Map([
  ['darwin-arm64', 'bun-darwin-arm64'],
  ['darwin-x64', 'bun-darwin-x64'],
  ['linux-x64', 'bun-linux-x64'],
  ['linux-arm64', 'bun-linux-arm64'],
])

const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.ico', 'image/x-icon'],
  ['.woff2', 'font/woff2'],
  ['.woff', 'font/woff'],
  ['.wasm', 'application/wasm'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
])

function mimeFor(filePath) {
  return MIME_TYPES.get(extname(filePath).toLowerCase()) ?? 'application/octet-stream'
}

async function collectFiles(dir, prefix = '') {
  const entries = await readdir(dir, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const full = join(dir, entry.name)
    const rel = prefix ? posix.join(prefix, entry.name) : entry.name
    if (entry.isDirectory()) {
      files.push(...await collectFiles(full, rel))
    } else if (entry.isFile()) {
      files.push({ full, urlPath: '/' + rel })
    }
  }
  return files.sort((a, b) => a.urlPath.localeCompare(b.urlPath))
}

function parseTarget() {
  const args = process.argv.slice(2)
  let requested = process.env.OHMYAGENT_TARGET
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--target' && args[i + 1]) {
      requested = args[++i]
    } else if (args[i].startsWith('--target=')) {
      requested = args[i].slice('--target='.length)
    }
  }
  const platformKey = requested ?? `${process.platform}-${process.arch}`
  const bunTarget = SUPPORTED_TARGETS.get(platformKey)
  if (!bunTarget) {
    throw new Error(`Unsupported target "${platformKey}". Supported: ${[...SUPPORTED_TARGETS.keys()].join(', ')}`)
  }
  return { platformKey, bunTarget }
}

const packageJson = JSON.parse(await readFile('package.json', 'utf8'))
const version = process.env.OHMYAGENT_BUILD_VERSION || packageJson.version
if (!isValidSemver(version)) throw new Error(`Expected a valid SemVer 2.0.0 release version, got "${version}".`)

const { platformKey, bunTarget } = parseTarget()
const run = (file, args, options = {}) => execFileSync(file, args, { stdio: 'inherit', ...options })

try {
  execFileSync('bun', ['--version'], { stdio: 'ignore' })
} catch {
  throw new Error('Bun is required to build the Omatelier sidecar binary. Install Bun from https://bun.sh and ensure `bun` is on PATH.')
}

if (!process.env.OHMYAGENT_SKIP_WEB_BUILD) {
  run('npm', ['run', 'build'])
}

const webDir = resolve('dist/web')
const webFiles = await collectFiles(webDir)
if (!webFiles.some(file => file.urlPath === '/index.html')) {
  throw new Error('Frontend build is missing dist/web/index.html.')
}

const stageRoot = resolve('dist/.bun-entry-' + process.pid)

try {
  await mkdir(stageRoot, { recursive: true })
  const importLines = []
  const mapEntries = []
  for (let i = 0; i < webFiles.length; i++) {
    const file = webFiles[i]
    const ident = `webAsset_${i}`
    const bytes = await readFile(file.full)
    const etag = `"sha256-${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}"`
    const immutable = file.urlPath.startsWith('/assets/')
    const relImport = `../web${file.urlPath}`
    importLines.push(`import ${ident} from ${JSON.stringify(relImport)} with { type: 'file' }`)
    mapEntries.push(
      `  [${JSON.stringify(file.urlPath)}, { path: ${ident}, mime: ${JSON.stringify(mimeFor(file.urlPath))}, etag: ${JSON.stringify(etag)}, immutable: ${immutable} }],`,
    )
  }

  const entrySource = `import quickjsWasmPath from 'quickjs-wasi/quickjs.wasm' with { type: 'file' }
import { runCli } from '../../release/cli.ts'
${importLines.join('\n')}

const embeddedWeb = new Map([
${mapEntries.join('\n')}
])

await runCli({
  version: ${JSON.stringify(version)},
  platform: ${JSON.stringify(platformKey)},
  embeddedWeb,
  quickjsWasmPath,
  codemodeWorkerUrl: new URL('./codemode-worker.js', import.meta.url),
})
`
  const workerSource = `import '../../packages/pi-adapter/codemode-worker.ts'\n`

  const entryPath = join(stageRoot, 'entry.ts')
  const workerPath = join(stageRoot, 'codemode-worker.ts')
  await writeFile(entryPath, entrySource)
  await writeFile(workerPath, workerSource)

  const outDir = resolve(process.env.OHMYAGENT_OUT_DIR || 'dist/release')
  await mkdir(outDir, { recursive: true })
  const binaryPath = join(outDir, 'oma')
  run('bun', [
    'build',
    '--compile',
    '--minify',
    `--target=${bunTarget}`,
    '--external=node:sqlite',
    '--external=vite',
    entryPath,
    workerPath,
    '--outfile',
    binaryPath,
  ])
  await chmod(binaryPath, 0o755)
  console.log(binaryPath)
} finally {
  await rm(stageRoot, { recursive: true, force: true })
}
