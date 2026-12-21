import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import {
  access, chmod, copyFile, lstat, mkdir, mkdtemp, readlink, realpath, rename, rm, symlink, writeFile,
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { loadQuickJSWasm } from '@earendil-works/pi-codemode'
import { startHost } from '../apps/server/host.ts'
import type { EmbeddedWebAsset } from '../apps/server/host.ts'
import { openInBrowser, shouldAutoOpen } from './open-browser.ts'
import { compareSemver, isNewerVersion, isPrerelease, isValidSemver } from './semver.ts'

export interface CliBundle {
  readonly version: string
  readonly platform: string
  readonly embeddedWeb: ReadonlyMap<string, EmbeddedWebAsset>
  readonly quickjsWasmPath: string
  readonly codemodeWorkerUrl: URL
}

const repository = 'wyf0931/pi-harness'
const installRoot = join(homedir(), '.local', 'share', 'ohmyagent')
const binDir = join(homedir(), '.local', 'bin')
const primaryBin = join(binDir, 'ohmyagent')
const shortBin = join(binDir, 'oma')
const currentLink = join(installRoot, 'current')
const launcherPath = join(currentLink, 'oma')

function defaultDataDir(): string {
  if (process.env.PI_DATA_DIR) return resolve(process.env.PI_DATA_DIR)
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'ohmyagent')
  if (process.platform === 'win32') {
    return join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'ohmyagent')
  }
  const xdg = process.env.XDG_STATE_HOME || process.env.XDG_DATA_HOME
  if (xdg) return resolve(xdg, 'ohmyagent-data')
  return join(homedir(), '.local', 'share', 'ohmyagent-data')
}

function prettyPath(target: string): string {
  const home = homedir()
  return target.startsWith(home + '/') ? '~' + target.slice(home.length) : target
}

function color(code: string, text: string, enabled: boolean): string {
  return enabled ? `\u001B[${code}m${text}\u001B[0m` : text
}

function formatHelp(version: string, dataDir: string, platform: string): string {
  return `Omatelier ${version} (${platform})

Usage:
  oma webui [options]              Start the local WebUI and open it in your browser
  oma [options]                    Shorthand for \`oma webui [options]\`
  oma install                      Install standalone CLI to ~/.local/bin (oma & ohmyagent)
  oma update [--pre]               Update installed CLI to latest stable (or pre-release with --pre)
  oma uninstall                    Remove installed CLI while preserving user data
  oma --version | -v               Show CLI version
  oma --help | -h                  Show this help

WebUI Options:
  -p, --port <port>                Listen port (default: 4317 or PORT; 0 picks a free port)
  --host <host>                    Loopback bind host: 127.0.0.1 or localhost (default: 127.0.0.1)
  --no-open                        Do not automatically open the browser
  --open                           Force opening the browser even if OMA_NO_OPEN is set
  --data-dir <path>                Override user data directory (default: PI_DATA_DIR)
  --verbose                        Enable detailed HTTP request logs
  --print-json                     Print a JSON startup handshake line with the bound URL
  -h, --help                       Show help for webui

Examples:
  oma webui                        Start WebUI on http://127.0.0.1:4317 and open browser
  oma webui --port 4320            Start WebUI on port 4320
  oma webui --no-open              Start WebUI without opening a browser

The commands \`oma\` and \`ohmyagent\` accept identical arguments.
Local only (loopback). Press Ctrl+C to stop.
Data directory: ${dataDir}
`
}

function formatWebuiHelp(version: string, dataDir: string): string {
  return `Omatelier ${version} · webui

Usage:
  oma webui [options]

Starts the local Omatelier WebUI server on 127.0.0.1 (or localhost),
prints the accessible URL, and opens it in your default browser.

Options:
  -p, --port <port>                Listen port (default: 4317 or PORT; 0 picks a free port)
  --host <host>                    Loopback bind host: 127.0.0.1 or localhost (default: 127.0.0.1)
  --no-open                        Start without opening a browser
  --open                           Force opening the browser
  --data-dir <path>                Override user data directory
  --verbose                        Enable detailed HTTP request logs
  --print-json                     Print a JSON startup handshake line with the bound URL
  -h, --help                       Show this help

Environment:
  PORT                             Default listen port when --port is omitted
  PI_DATA_DIR                      Default data directory (current: ${dataDir})
  OMA_NO_OPEN=1                    Disable automatic browser launch
  PI_ENABLE_CODING=0               Disable coding tools and CodeMode
`
}

interface ParsedWebuiArgs {
  readonly help: boolean
  readonly port?: number
  readonly host: string
  readonly openFlag?: boolean
  readonly dataDir?: string
  readonly verbose: boolean
  readonly printJson: boolean
}

function parsePort(raw: string): number {
  if (!/^\d+$/.test(raw)) throw new Error(`Invalid port "${raw}". Expected an integer between 0 and 65535.`)
  const parsed = Number(raw)
  if (parsed < 0 || parsed > 65535) throw new Error(`Port ${parsed} is out of range (0-65535).`)
  return parsed
}

function parseWebuiArgs(args: readonly string[]): ParsedWebuiArgs {
  let help = false
  let port: number | undefined
  let host = '127.0.0.1'
  let openFlag: boolean | undefined
  let dataDir: string | undefined
  let verbose = false
  let printJson = false

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--help' || arg === '-h') {
      help = true
    } else if (arg === '--no-open') {
      openFlag = false
    } else if (arg === '--open') {
      openFlag = true
    } else if (arg === '--verbose') {
      verbose = true
    } else if (arg === '--print-json') {
      printJson = true
    } else if (arg === '--port' || arg === '-p') {
      const value = args[++i]
      if (value === undefined) throw new Error(`${arg} requires a port number.`)
      port = parsePort(value)
    } else if (arg.startsWith('--port=')) {
      port = parsePort(arg.slice('--port='.length))
    } else if (arg === '--host') {
      const value = args[++i]
      if (!value) throw new Error('--host requires a value (127.0.0.1 or localhost).')
      host = value
    } else if (arg.startsWith('--host=')) {
      host = arg.slice('--host='.length)
    } else if (arg === '--data-dir') {
      const value = args[++i]
      if (!value) throw new Error('--data-dir requires a directory path.')
      dataDir = resolve(value)
    } else if (arg.startsWith('--data-dir=')) {
      const value = arg.slice('--data-dir='.length)
      if (!value) throw new Error('--data-dir requires a directory path.')
      dataDir = resolve(value)
    } else {
      throw new Error(`Unknown option "${arg}". Run "oma webui --help" for usage.`)
    }
  }

  if (!/^(127\.0\.0\.1|localhost)$/.test(host)) {
    throw new Error(`Unsupported host "${host}". Omatelier only binds to loopback (127.0.0.1 or localhost).`)
  }
  return { help, port, host, openFlag, dataDir, verbose, printJson }
}

async function exists(path: string): Promise<boolean> {
  return lstat(path).then(() => true, (error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return false
    throw error
  })
}

async function ownsLauncher(path: string): Promise<boolean> {
  const target = await readlink(path).catch(() => '')
  return target === launcherPath || target === join(currentLink, 'ohmyagent')
}

async function checkLauncher(): Promise<void> {
  if (await exists(primaryBin) && !await ownsLauncher(primaryBin)) {
    throw new Error(`Another file exists at ${primaryBin}. Move it before installing.`)
  }
}

async function canonical(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || dirname(path) === path) throw error
    return join(await canonical(dirname(path)), basename(path))
  }
}

async function checkDataLocation(dataDir: string): Promise<void> {
  const [actualData, actualInstall] = await Promise.all([canonical(dataDir), canonical(installRoot)])
  if (actualData === actualInstall || actualData.startsWith(actualInstall + '/')) {
    throw new Error('PI_DATA_DIR / --data-dir must be outside the installation directory.')
  }
}

async function maintain(dataDir: string, action: (stage: string) => Promise<void>): Promise<void> {
  await checkDataLocation(dataDir)
  await mkdir(installRoot, { recursive: true, mode: 0o700 })
  const lock = join(installRoot, '.maintenance')
  try {
    await mkdir(lock)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    throw new Error(`Installation maintenance is locked at ${lock}. Retry when the other command finishes.`)
  }
  try {
    await checkLauncher()
    await action(lock)
  } finally {
    await rm(lock, { recursive: true, force: true })
  }
}

async function installBinary(sourceBinary: string, nextVersion: string, stage: string): Promise<void> {
  if (!isValidSemver(nextVersion)) throw new Error('Invalid package version.')
  await access(sourceBinary, constants.X_OK)
  const targetDir = join(installRoot, 'versions', nextVersion)
  const active = await readlink(currentLink).catch(() => '')
  if (active && active !== targetDir && !isNewerVersion(nextVersion, basename(active))) {
    throw new Error(`Version ${basename(active)} is already installed. This installer cannot downgrade it.`)
  }

  const pointer = join(stage, 'current')
  await symlink(targetDir, pointer)
  await mkdir(binDir, { recursive: true })
  const addPrimary = !await exists(primaryBin)
  let installed = false
  const createdLinks: string[] = []
  try {
    if (!await exists(targetDir)) {
      const candidateDir = join(stage, 'version')
      await mkdir(candidateDir, { recursive: true })
      const destBinary = join(candidateDir, 'oma')
      await copyFile(sourceBinary, destBinary)
      await chmod(destBinary, 0o755)
      await symlink('oma', join(candidateDir, 'ohmyagent'))
      await mkdir(dirname(targetDir), { recursive: true })
      await rename(candidateDir, targetDir)
      installed = true
    }
    if (addPrimary) {
      await symlink(launcherPath, primaryBin)
      createdLinks.push(primaryBin)
    }
    if (!await ownsLauncher(shortBin)) {
      try {
        await symlink(launcherPath, shortBin)
        createdLinks.push(shortBin)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        console.warn(`Kept existing ${shortBin}. Use ${primaryBin} to launch this installation.`)
      }
    }
    await rename(pointer, currentLink)
  } catch (error) {
    for (const path of createdLinks) await rm(path, { force: true })
    if (installed) await rm(targetDir, { recursive: true, force: true })
    throw error
  }

  const pathDirs = (process.env.PATH ?? '').split(':')
  const inPath = pathDirs.includes(binDir)
  console.log(`Installed Omatelier ${nextVersion}.`)
  if (inPath) {
    console.log('Start the WebUI with: oma webui')
  } else {
    console.log(`Start the WebUI with: ${shortBin} webui`)
    console.log(`Tip: add ${prettyPath(binDir)} to your PATH to run \`oma webui\` from anywhere.`)
  }
}

interface ReleaseAsset {
  readonly name: string
  readonly digest?: string
  readonly browser_download_url?: string
}

interface ReleasePayload {
  readonly tag_name?: string
  readonly draft?: boolean
  readonly prerelease?: boolean
  readonly assets?: readonly ReleaseAsset[]
}

function resolveReleaseEndpoint(includePrerelease: boolean): string {
  const custom = process.env.OHMYAGENT_RELEASE_API_URL
  if (!custom) {
    return includePrerelease
      ? `https://api.github.com/repos/${repository}/releases?per_page=20`
      : `https://api.github.com/repos/${repository}/releases/latest`
  }
  const parsed = new URL(custom)
  const isLoopbackHttp = parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
  if (parsed.protocol !== 'https:' && !isLoopbackHttp) {
    throw new Error('OHMYAGENT_RELEASE_API_URL must use https:// (or http:// on loopback).')
  }
  return parsed.href
}

function extractReleaseVersion(release: ReleasePayload): string | null {
  const tag = release.tag_name ?? ''
  if (!tag.startsWith('v')) return null
  const version = tag.slice(1)
  return isValidSemver(version) ? version : null
}

async function fetchTargetRelease(includePrerelease: boolean): Promise<ReleasePayload> {
  const endpoint = resolveReleaseEndpoint(includePrerelease)
  const response = await fetch(endpoint, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) throw new Error(`Release lookup returned HTTP ${response.status}.`)
  const payload = await response.json() as ReleasePayload | readonly ReleasePayload[]
  if (!Array.isArray(payload)) {
    const single = payload as ReleasePayload
    if (!includePrerelease && (single.prerelease || isPrerelease(single.tag_name?.slice(1) ?? ''))) {
      throw new Error('Latest release is a pre-release. Pass --pre to install pre-release versions.')
    }
    return single
  }
  const candidates = payload
    .filter(item => !item.draft)
    .map(item => ({ item, version: extractReleaseVersion(item) }))
    .filter((entry): entry is { item: ReleasePayload; version: string } => entry.version !== null)
    .filter(entry => includePrerelease || (!entry.item.prerelease && !isPrerelease(entry.version)))
    .sort((left, right) => compareSemver(right.version, left.version))
  if (candidates.length === 0) {
    throw new Error(includePrerelease ? 'No published releases found.' : 'No stable releases found.')
  }
  return candidates[0].item
}

function validateDownloadUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl)
  const isLoopbackHttp = parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
  if (parsed.protocol !== 'https:' && !isLoopbackHttp) {
    throw new Error('Release asset download URL must use https://.')
  }
  return parsed.href
}

async function runUpdate(bundle: CliBundle, stage: string, includePrerelease: boolean): Promise<void> {
  const [activeBinary, runningBinary] = await Promise.all([
    realpath(launcherPath).catch(() => ''),
    realpath(process.execPath),
  ])
  if (!activeBinary || activeBinary !== runningBinary) {
    throw new Error('Run update from your installed oma / ohmyagent command.')
  }
  const release = await fetchTargetRelease(includePrerelease)
  const next = extractReleaseVersion(release) ?? ''
  if (!next || release.tag_name !== `v${next}`) {
    throw new Error('Invalid release version.')
  }
  if (!isNewerVersion(next, bundle.version)) {
    console.log(`Omatelier ${bundle.version} is up to date.`)
    return
  }

  const assetName = `ohmyagent-${next}-${bundle.platform}.tar.gz`
  const asset = release.assets?.find(item => item.name === assetName)
  if (!asset || !/^sha256:[a-f0-9]{64}$/.test(asset.digest ?? '')) {
    throw new Error(`The release is missing a verified ${assetName} asset.`)
  }
  const downloadUrl = validateDownloadUrl(
    asset.browser_download_url ?? `https://github.com/${repository}/releases/download/v${next}/${assetName}`,
  )
  const response = await fetch(downloadUrl, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok) throw new Error(`Download returned HTTP ${response.status}.`)
  const bytes = Buffer.from(await response.arrayBuffer())
  const digest = createHash('sha256').update(bytes).digest('hex')
  if (asset.digest !== `sha256:${digest}`) {
    throw new Error('Download checksum did not match.')
  }

  const unpackDir = await mkdtemp(join(stage, 'update-'))
  try {
    const archivePath = join(unpackDir, assetName)
    await writeFile(archivePath, bytes)
    const tarBin = process.platform === 'darwin' ? '/usr/bin/tar' : 'tar'
    const tar = spawnSync(tarBin, ['-xzf', archivePath, '-C', unpackDir], { stdio: 'ignore' })
    if (tar.status !== 0) throw new Error('Could not unpack the update archive.')
    const candidateBinary = join(unpackDir, 'ohmyagent', 'oma')
    await access(candidateBinary, constants.X_OK)
    const probe = spawnSync(candidateBinary, ['--version'], { encoding: 'utf8', timeout: 10_000 })
    if (probe.status !== 0 || probe.stdout.trim() !== next) {
      throw new Error('Archive binary version does not match its release.')
    }
    await installBinary(candidateBinary, next, stage)
    const channelLabel = isPrerelease(next) ? ' (pre-release)' : ''
    console.log(`Updated Omatelier from ${bundle.version} to ${next}${channelLabel}.`)
  } finally {
    await rm(unpackDir, { recursive: true, force: true })
  }
}

async function runUninstall(dataDir: string): Promise<void> {
  await maintain(dataDir, async () => {
    if (await ownsLauncher(shortBin)) await rm(shortBin, { force: true })
    await rm(primaryBin, { force: true })
    await rm(currentLink, { force: true })
    await rm(join(installRoot, 'versions'), { recursive: true, force: true })
    console.log(`Uninstalled Omatelier. User data is preserved at ${dataDir}`)
  })
}

async function runWebui(bundle: CliBundle, parsed: ParsedWebuiArgs): Promise<void> {
  const dataDir = parsed.dataDir ?? defaultDataDir()
  await checkDataLocation(dataDir)
  const requestedPort = parsed.port ?? (process.env.PORT !== undefined ? parsePort(process.env.PORT) : 4317)

  const tty = Boolean(process.stdout.isTTY)
  let running: Awaited<ReturnType<typeof startHost>>
  try {
    running = await startHost({
      host: parsed.host,
      port: requestedPort,
      dataDir,
      dev: false,
      logger: parsed.verbose ? true : { level: 'error' },
      installSignalHandlers: false,
      embeddedWeb: bundle.embeddedWeb,
      runtime: {
        codemode: {
          wasm: loadQuickJSWasm(bundle.quickjsWasmPath),
          workerUrl: bundle.codemodeWorkerUrl,
        },
      },
    })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      throw new Error(
        `Port ${requestedPort} is already in use. Stop the other Host or run: oma webui --port ${requestedPort === 4317 ? 4320 : requestedPort + 1}`,
      )
    }
    throw error
  }

  let shuttingDown = false
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      if (shuttingDown) return
      shuttingDown = true
      if (tty) console.log(`\n${color('2', 'Stopping Omatelier...', true)}`)
      void running.close().then(
        () => process.exit(0),
        error => {
          console.error(`Omatelier: ${error instanceof Error ? error.message : String(error)}`)
          process.exit(1)
        },
      )
    })
  }

  const autoOpen = shouldAutoOpen(parsed.openFlag)
  const browser = await openInBrowser(running.url, { enabled: autoOpen.open })

  if (tty) {
    console.log('')
    console.log(`  ${color('1', 'Omatelier', true)} ${color('2', `v${bundle.version} · WebUI`, true)}`)
    console.log('')
    console.log(`  ${color('2', 'URL  ', true)}  ${color('36;1', running.url, true)}`)
    console.log(`  ${color('2', 'Data ', true)}  ${prettyPath(running.dataDir)}`)
    console.log('')
    if (browser.opened) {
      console.log(`  ${color('2', 'Opened in your default browser. Press Ctrl+C to stop.', true)}`)
    } else if (autoOpen.reason) {
      console.log(`  ${color('2', `Browser auto-open ${autoOpen.reason}. Open the URL above. Press Ctrl+C to stop.`, true)}`)
    } else {
      console.log(`  ${color('2', 'Open the URL above in your browser. Press Ctrl+C to stop.', true)}`)
    }
    console.log('')
  } else {
    console.log(`Omatelier v${bundle.version} (${bundle.platform})`)
    console.log(`Server listening at ${running.url}`)
    if (parsed.printJson) console.log(JSON.stringify({ url: running.url }))
    console.log(`Data: ${running.dataDir}`)
    if (browser.opened) console.log('Opened in default browser.')
    console.log('Press Ctrl+C to stop.')
  }
  if (tty && parsed.printJson) console.log(JSON.stringify({ url: running.url }))
}

export async function runCli(bundle: CliBundle): Promise<void> {
  const args = process.argv.slice(2)
  const [command, ...rest] = args
  const dataDir = defaultDataDir()

  try {
    if (args.length === 1 && (command === '--help' || command === '-h' || command === 'help')) {
      console.log(formatHelp(bundle.version, dataDir, bundle.platform))
      return
    }
    if (args.length === 1 && (command === '--version' || command === '-v')) {
      console.log(bundle.version)
      return
    }
    if (command === 'install') {
      if (rest.length > 0) throw new Error('`oma install` does not accept extra arguments.')
      const selfBinary = await realpath(process.execPath)
      await maintain(dataDir, stage => installBinary(selfBinary, bundle.version, stage))
      return
    }
    if (command === 'update') {
      let includePrerelease = false
      for (const arg of rest) {
        if (arg === '--pre' || arg === '--prerelease') includePrerelease = true
        else throw new Error(`Unknown option "${arg}" for \`oma update\`. Supported: --pre, --prerelease.`)
      }
      await maintain(dataDir, stage => runUpdate(bundle, stage, includePrerelease))
      return
    }
    if (command === 'uninstall') {
      if (rest.length > 0) throw new Error('`oma uninstall` does not accept extra arguments.')
      await runUninstall(dataDir)
      return
    }
    if (command === 'webui') {
      const parsed = parseWebuiArgs(rest)
      if (parsed.help) {
        console.log(formatWebuiHelp(bundle.version, parsed.dataDir ?? dataDir))
        return
      }
      await runWebui(bundle, parsed)
      return
    }
    if (!command || command.startsWith('-')) {
      const parsed = parseWebuiArgs(args)
      if (parsed.help) {
        console.log(formatHelp(bundle.version, parsed.dataDir ?? dataDir, bundle.platform))
        return
      }
      await runWebui(bundle, parsed)
      return
    }
    throw new Error(`Unknown command "${command}". Run "oma --help" for usage.`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`Omatelier: ${message}`)
    if (command === 'update') {
      console.error('Retry after checking the error, or download the latest release and run `oma install`.')
    }
    process.exit(1)
  }
}
