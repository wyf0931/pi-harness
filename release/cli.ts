import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { loadQuickJSWasm } from '@earendil-works/pi-codemode'
import { startHost } from '../apps/server/host.ts'
import type { EmbeddedWebAsset } from '../apps/server/host.ts'

export interface CliBundle {
  readonly version: string
  readonly platform: string
  readonly embeddedWeb: ReadonlyMap<string, EmbeddedWebAsset>
  readonly quickjsWasmPath: string
  readonly codemodeWorkerUrl: URL
}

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

function formatHelp(version: string, dataDir: string, platform: string): string {
  return `Omatelier Host Sidecar ${version} (${platform})

Usage:
  oma webui [options]              Start the embedded local Host sidecar
  oma [options]                    Shorthand for \`oma webui [options]\`
  oma --version | -v               Show sidecar version
  oma --help | -h                  Show this help

Options:
  -p, --port <port>                Listen port (default: 4317 or PORT; 0 picks a free port)
  --host <host>                    Loopback bind host: 127.0.0.1 or localhost (default: 127.0.0.1)
  --no-open                        Accepted for desktop shell compatibility
  --data-dir <path>                Override user data directory (default: PI_DATA_DIR)
  --verbose                        Enable detailed HTTP request logs
  --print-json                     Print a JSON startup handshake line with the bound URL
  -h, --help                       Show this help

Local only (loopback). Press Ctrl+C to stop.
Data directory: ${dataDir}
`
}

function formatWebuiHelp(version: string, dataDir: string): string {
  return `Omatelier Host Sidecar ${version} · webui

Usage:
  oma webui [options]

Starts the embedded local Omatelier Host server on 127.0.0.1 (or localhost).

Options:
  -p, --port <port>                Listen port (default: 4317 or PORT; 0 picks a free port)
  --host <host>                    Loopback bind host: 127.0.0.1 or localhost (default: 127.0.0.1)
  --no-open                        Accepted for desktop shell compatibility
  --data-dir <path>                Override user data directory
  --verbose                        Enable detailed HTTP request logs
  --print-json                     Print a JSON startup handshake line with the bound URL
  -h, --help                       Show this help

Environment:
  PORT                             Default listen port when --port is omitted
  PI_DATA_DIR                      Default data directory (current: ${dataDir})
  PI_ENABLE_CODING=0               Disable coding tools and CodeMode
`
}

interface ParsedWebuiArgs {
  readonly help: boolean
  readonly port?: number
  readonly host: string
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
  let dataDir: string | undefined
  let verbose = false
  let printJson = false

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--help' || arg === '-h') {
      help = true
    } else if (arg === '--no-open') {
      // Kept as a no-op for the macOS desktop shell sidecar invocation.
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
  return { help, port, host, dataDir, verbose, printJson }
}

async function runWebui(bundle: CliBundle, parsed: ParsedWebuiArgs): Promise<void> {
  const dataDir = parsed.dataDir ?? defaultDataDir()
  const requestedPort = parsed.port ?? (process.env.PORT !== undefined ? parsePort(process.env.PORT) : 4317)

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
        `Port ${requestedPort} is already in use. Stop the other Host or pass --port ${requestedPort === 4317 ? 4320 : requestedPort + 1}.`,
      )
    }
    throw error
  }

  let shuttingDown = false
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      if (shuttingDown) return
      shuttingDown = true
      void running.close().then(
        () => process.exit(0),
        error => {
          console.error(`Omatelier: ${error instanceof Error ? error.message : String(error)}`)
          process.exit(1)
        },
      )
    })
  }

  console.log(`Omatelier v${bundle.version} (${bundle.platform})`)
  console.log(`Server listening at ${running.url}`)
  if (parsed.printJson) console.log(JSON.stringify({ url: running.url }))
  console.log(`Data: ${running.dataDir}`)
  console.log('Press Ctrl+C to stop.')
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
    process.exit(1)
  }
}
