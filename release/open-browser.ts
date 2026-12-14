import { spawn } from 'node:child_process'

export interface OpenBrowserResult {
  readonly opened: boolean
  readonly reason?: string
}

export interface OpenBrowserOptions {
  readonly enabled: boolean
  readonly env?: NodeJS.ProcessEnv
  readonly platform?: NodeJS.Platform
}

export function shouldAutoOpen(flag: boolean | undefined, env: NodeJS.ProcessEnv = process.env): { open: boolean; reason?: string } {
  if (flag === false) return { open: false, reason: 'disabled via --no-open' }
  if (flag === true) return { open: true }
  if (env.OMA_NO_OPEN === '1' || env.OMA_NO_OPEN === 'true') return { open: false, reason: 'disabled via OMA_NO_OPEN' }
  if (env.CI === '1' || env.CI === 'true') return { open: false, reason: 'disabled in CI environment' }
  if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY) return { open: false, reason: 'skipped in SSH session' }
  return { open: true }
}

export function openInBrowser(url: string, options: OpenBrowserOptions): Promise<OpenBrowserResult> {
  if (!options.enabled) return Promise.resolve({ opened: false })
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env

  let command: string
  let args: string[]
  if (platform === 'darwin') {
    command = '/usr/bin/open'
    args = [url]
  } else if (platform === 'win32') {
    command = 'cmd'
    args = ['/c', 'start', '', url]
  } else if (platform === 'linux') {
    if (!env.DISPLAY && !env.WAYLAND_DISPLAY) {
      return Promise.resolve({ opened: false, reason: 'no graphical display detected' })
    }
    command = 'xdg-open'
    args = [url]
  } else {
    return Promise.resolve({ opened: false, reason: `unsupported platform (${platform})` })
  }

  return new Promise(resolve => {
    try {
      const child = spawn(command, args, {
        detached: true,
        stdio: 'ignore',
        env,
      })
      let settled = false
      const finish = (result: OpenBrowserResult) => {
        if (settled) return
        settled = true
        resolve(result)
      }
      child.once('error', error => {
        finish({ opened: false, reason: error.message })
      })
      child.once('spawn', () => {
        child.unref()
        finish({ opened: true })
      })
    } catch (error) {
      resolve({ opened: false, reason: error instanceof Error ? error.message : String(error) })
    }
  })
}
