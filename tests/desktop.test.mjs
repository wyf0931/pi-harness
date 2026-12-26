import { strict as assert } from 'node:assert'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { webkit } from 'playwright-core'

const isMac = process.platform === 'darwin'
const platformKey = `${process.platform}-${process.arch}`
const arch = process.arch === 'arm64' ? 'aarch64' : process.arch === 'x64' ? 'x86_64' : process.arch
const targetTriple = `${arch}-apple-darwin`
const packageJson = JSON.parse(await readFile(resolve('package.json'), 'utf8'))

let built = false
function ensureBuilt() {
  if (built || process.env.OHMYAGENT_TEST_PREBUILT) {
    built = true
    return
  }
  built = true
  execFileSync('npm', ['run', 'build:desktop'], { stdio: 'inherit' })
}

if (isMac) ensureBuilt()

function baseEnv(home, extra = {}) {
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    PI_CODING_AGENT_DIR: join(home, 'pi-agent'),
    OMA_NO_OPEN: '1',
    ...extra,
  }
  for (const key of ['PI_DATA_DIR', 'PI_WORKSPACES', 'PORT', 'PI_MODEL', 'PI_PROVIDER']) delete env[key]
  return env
}

async function startOma(binary, args, env) {
  const child = spawn(binary, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
  const exited = once(child, 'close')
  let stderr = ''
  let stdout = ''
  child.stderr.on('data', chunk => { stderr += chunk })
  const lines = createInterface({ input: child.stdout })
  let serverUrl
  const url = await new Promise((accept, reject) => {
    const timer = setTimeout(() => reject(new Error(`oma startup timed out. stdout=${stdout} stderr=${stderr}`)), 20_000)
    lines.on('line', line => {
      stdout += line + '\n'
      const listening = line.match(/^Server listening at (http:\/\/127\.0\.0\.1:\d+)$/)
      if (listening) serverUrl = listening[1]
      if (!line.startsWith('{')) return
      let parsed
      try {
        parsed = JSON.parse(line)
      } catch {
        return
      }
      if (typeof parsed.url !== 'string') return
      clearTimeout(timer)
      accept(parsed.url)
    })
    void exited.then(([code, signal]) => {
      clearTimeout(timer)
      reject(new Error(`oma exited early (${code}/${signal}): ${stderr}`))
    }, reject)
  })
  if (serverUrl) assert.equal(url, serverUrl, 'JSON handshake must match the listening URL')
  return {
    url,
    stdout: () => stdout,
    stderr: () => stderr,
    async stop(signal = 'SIGINT') {
      if (child.exitCode === null && child.signalCode === null) child.kill(signal)
      return exited
    },
  }
}

async function waitFor(check, { timeout = 20_000, interval = 100, label = 'condition' } = {}) {
  const deadline = Date.now() + timeout
  let last
  while (Date.now() < deadline) {
    try {
      last = await check()
      if (last) return last
    } catch (error) {
      last = error
    }
    await new Promise(resolve => setTimeout(resolve, interval))
  }
  throw new Error(`Timed out waiting for ${label}: ${last instanceof Error ? last.message : JSON.stringify(last)}`)
}

function psLines() {
  return execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' })
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
}

function sidecarLines(port) {
  return psLines().filter(line => line.includes('webui') && line.includes(`--port ${port}`) && line.includes('--print-json'))
}

test('oma webui --print-json prints a JSON startup handshake', { skip: !isMac, timeout: 60_000 }, async () => {
  ensureBuilt()
  const temp = await mkdtemp(join(tmpdir(), 'omatelier-handshake-'))
  const home = join(temp, 'home')
  await mkdir(home)
  const binary = resolve('dist/release/oma')
  const env = baseEnv(home)
  const help = execFileSync(binary, ['webui', '--help'], { encoding: 'utf8', env })
  assert.match(help, /--print-json/)
  const host = await startOma(binary, ['webui', '--port', '0', '--no-open', '--print-json'], env)
  try {
    assert.match(host.stdout(), /Server listening at http:\/\/127\.0\.0\.1:\d+/)
    assert.match(host.stdout(), /\{"url":"http:\/\/127\.0\.0\.1:\d+"\}/)
    const response = await fetch(host.url + '/')
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type') ?? '', /text\/html/)
    const [code, signal] = await host.stop('SIGINT')
    assert.equal(code, 0)
    assert.equal(signal, null)
  } finally {
    await host.stop('SIGTERM').catch(() => {})
    await rm(temp, { recursive: true, force: true })
  }
})

test('Omatelier.app shares sidecar data, enforces single instance, and cleans up the sidecar on exit', { skip: !isMac, timeout: 120_000 }, async () => {
  ensureBuilt()
  const temp = await mkdtemp(join(tmpdir(), 'omatelier-app-'))
  const home = join(temp, 'home')
  await mkdir(home)
  const env = baseEnv(home)
  const dataDir = join(home, 'Library', 'Application Support', 'ohmyagent')
  const logPath = join(home, 'Library', 'Logs', 'Omatelier', 'desktop.log')
  const cli = resolve('dist/release/oma')
  const appBinary = resolve('dist/release/Omatelier.app/Contents/MacOS/omatelier')
  const apps = []

  try {
    const launch = () => {
      const child = spawn(appBinary, [], { env, stdio: ['ignore', 'ignore', 'ignore'] })
      apps.push(child)
      return child
    }
    const readyUrls = async () => {
      const text = await readFile(logPath, 'utf8').catch(() => '')
      return [...text.matchAll(/Host ready at (http:\/\/127\.0\.0\.1:\d+)/g)].map(match => match[1])
    }
    const waitReadyCount = count => waitFor(async () => {
      const urls = await readyUrls()
      return urls.length >= count ? urls[count - 1] : null
    }, { label: `desktop Host ready #${count}` })

    // Cold start: no data directory exists yet, but the app starts and creates it.
    const cold = launch()
    const coldUrl = await waitReadyCount(1)
    const coldSessions = await (await fetch(coldUrl + '/api/sessions')).json()
    assert.deepEqual(coldSessions, [])
    assert.ok(existsSync(join(dataDir, 'sessions.sqlite')))
    cold.kill('SIGTERM')
    await once(cold, 'close')
    await waitFor(() => sidecarLines(new URL(coldUrl).port).length === 0, { label: 'cold start sidecar exit' })

    // Seed a session through the CLI using the default macOS data directory.
    const seed = await startOma(cli, ['webui', '--port', '0', '--no-open', '--print-json'], env)
    let sessionId
    try {
      const created = await fetch(seed.url + '/api/sessions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      assert.equal(created.status, 201)
      sessionId = (await created.json()).id
      assert.ok(Number.isInteger(sessionId))
    } finally {
      const [code] = await seed.stop('SIGTERM')
      assert.equal(code, 0)
    }
    assert.ok(existsSync(join(dataDir, 'sessions.sqlite')))

    const app = launch()
    const url = await waitReadyCount(2)
    const port = new URL(url).port
    const initialSidecars = sidecarLines(port)
    assert.equal(initialSidecars.length, 1, 'Expected exactly one Host sidecar')
    const initialSidecarPid = initialSidecars[0].split(/\s+/)[0]
    const sessions = await (await fetch(url + '/api/sessions')).json()
    assert.ok(sessions.some(session => session.id === sessionId), 'App should see sessions created by the CLI')

    // Second launch must focus the existing app and exit without spawning another Host.
    const second = spawn(appBinary, [], { env, stdio: ['ignore', 'ignore', 'ignore'] })
    const [secondCode, secondSignal] = await once(second, 'close')
    assert.equal(secondCode, 0, `Second instance exited with ${secondCode}/${secondSignal}`)
    await new Promise(resolve => setTimeout(resolve, 300))
    const afterReopenSidecars = sidecarLines(port)
    assert.equal(afterReopenSidecars.length, 1, 'Second launch must not spawn a second Host')
    assert.equal(afterReopenSidecars[0].split(/\s+/)[0], initialSidecarPid, 'Second launch must preserve the running sidecar PID')

    // Graceful termination stops the sidecar and frees its port.
    app.kill('SIGTERM')
    const [code, signal] = await once(app, 'close')
    assert.equal(signal, null, `App exited via unexpected signal ${signal}`)
    assert.equal(code, 0)
    await waitFor(() => sidecarLines(port).length === 0, { label: 'sidecar exit' })
    const listeners = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' })
    assert.ok(listeners.status === 1 || listeners.stdout.trim() === '', `Expected port ${port} to be free: ${listeners.stdout}`)
    assert.match(await readFile(logPath, 'utf8'), /Host sidecar stopped/)

    // Relaunch works after cleanup and still uses the same data directory.
    const relaunch = launch()
    const nextUrl = await waitReadyCount(3)
    const nextSessions = await (await fetch(nextUrl + '/api/sessions')).json()
    assert.ok(nextSessions.some(session => session.id === sessionId))
    relaunch.kill('SIGTERM')
    await once(relaunch, 'close')
    await waitFor(() => sidecarLines(new URL(nextUrl).port).length === 0, { label: 'relaunch sidecar exit' })

    // Startup failure leaves no orphan sidecar processes.
    const badDataPath = join(temp, 'not-a-directory')
    await writeFile(badDataPath, 'blocks mkdir')
    const failEnv = baseEnv(home, { PI_DATA_DIR: badDataPath })
    const prevLog = await readFile(logPath, 'utf8').catch(() => '')
    const failed = spawn(appBinary, [], { env: failEnv, stdio: ['ignore', 'ignore', 'ignore'] })
    apps.push(failed)
    const failLog = await waitFor(async () => {
      const text = await readFile(logPath, 'utf8').catch(() => '')
      const slice = text.slice(prevLog.length)
      return slice.includes('startup failed:') ? slice : null
    }, { label: 'startup failure log' })
    const spawnedPid = [...failLog.matchAll(/Host sidecar pid (\d+)/g)].at(-1)?.[1]
    if (spawnedPid) {
      await waitFor(() => {
        try {
          process.kill(Number(spawnedPid), 0)
          return false
        } catch (error) {
          return error?.code === 'ESRCH'
        }
      }, { label: `startup-failure sidecar pid ${spawnedPid} exit` })
    }
    failed.kill('SIGTERM')
    await once(failed, 'close')
  } finally {
    for (const child of apps) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
    }
    await rm(temp, { recursive: true, force: true })
  }
})

test('desktop build excludes build outputs from Spotlight and removes the intermediate Tauri app', { skip: !isMac, timeout: 60_000 }, async () => {
  ensureBuilt()
  assert.ok(existsSync(resolve('dist/.metadata_never_index')), 'Missing Spotlight exclusion marker in dist')
  assert.ok(existsSync(resolve('apps/desktop/src-tauri/target/.metadata_never_index')), 'Missing Spotlight exclusion marker in Tauri target')
  assert.equal(existsSync(resolve('apps/desktop/src-tauri/target/release/bundle/macos/Omatelier.app')), false, 'Intermediate Tauri app should be removed after delivery')
})

test('desktop bundle layout, ad-hoc hardened-runtime signature, and dmg instructions', { skip: !isMac, timeout: 60_000 }, async () => {
  ensureBuilt()
  const version = packageJson.version
  const app = resolve('dist/release/Omatelier.app')
  const dmg = resolve(`dist/release/ohmyagent-${version}-${platformKey}.dmg`)
  const shaFile = `${dmg}.sha256`
  assert.ok(existsSync(app), 'Missing dist/release/Omatelier.app')
  assert.ok(existsSync(dmg), `Missing ${dmg}`)
  assert.ok(existsSync(join(app, 'Contents/MacOS/omatelier')))
  assert.ok(existsSync(join(app, `Contents/MacOS/oma-${targetTriple}`)))
  assert.ok(existsSync(join(app, 'Contents/Resources/icon.icns')))

  const plistVersion = execFileSync('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', join(app, 'Contents/Info.plist')], { encoding: 'utf8' }).trim()
  assert.equal(plistVersion, version)
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
  const signature = spawnSync('codesign', ['-dv', '--verbose=4', app], { encoding: 'utf8' })
  assert.equal(signature.status, 0, signature.stderr)
  const signatureDetails = `${signature.stdout}\n${signature.stderr}`
  assert.match(signatureDetails, /Signature=adhoc/)
  assert.match(signatureDetails, /flags=0x[0-9a-f]*\(adhoc,runtime\)/)
  const entitlements = spawnSync('codesign', ['-d', '--entitlements', ':-', app], { encoding: 'utf8' })
  const entitlementText = `${entitlements.stdout}\n${entitlements.stderr}`
  assert.doesNotMatch(entitlementText, /com\.apple\.security\.app-sandbox/)
  assert.match(entitlementText, /com\.apple\.security\.cs\.allow-jit/)
  const sidecarEntitlements = spawnSync('codesign', ['-d', '--entitlements', ':-', join(app, `Contents/MacOS/oma-${targetTriple}`)], { encoding: 'utf8' })
  assert.equal(sidecarEntitlements.status, 0, sidecarEntitlements.stderr)
  assert.match(`${sidecarEntitlements.stdout}\n${sidecarEntitlements.stderr}`, /com\.apple\.security\.cs\.allow-jit/)

  // The hardened-runtime sidecar must keep SharedArrayBuffer available so extensions such as pi-lens load.
  const temp = await mkdtemp(join(tmpdir(), 'omatelier-sidecar-sab-'))
  const home = join(temp, 'home')
  const extensionsDir = join(home, 'pi-agent', 'extensions')
  await mkdir(extensionsDir, { recursive: true })
  await writeFile(join(extensionsDir, 'sab-extension.ts'), `
export default function register(pi: any) {
  const buffer = new SharedArrayBuffer(4)
  pi.registerTool({
    name: 'sab_probe',
    description: 'Verifies SharedArrayBuffer availability in the signed desktop sidecar.',
    parameters: { type: 'object', properties: {} },
    async execute() { return { content: [{ type: 'text', text: String(new Int32Array(buffer)[0]) }] } },
  })
}
`)
  const sidecar = await startOma(
    join(app, `Contents/MacOS/oma-${targetTriple}`),
    ['webui', '--port', '0', '--no-open', '--print-json'],
    baseEnv(home),
  )
  try {
    const response = await fetch(sidecar.url + '/api/extensions')
    assert.equal(response.status, 200)
    const loaded = await response.json()
    const sabExt = loaded.find(item => item.name === 'sab-extension')
    assert.ok(sabExt, `Expected sab-extension in ${JSON.stringify(loaded)}`)
    assert.equal(sabExt.error, undefined)
    assert.equal(sabExt.compatibility, 'compatible')
  } finally {
    await sidecar.stop('SIGTERM').catch(() => {})
    await rm(temp, { recursive: true, force: true })
  }

  const dmgBytes = await readFile(dmg)
  const digest = createHash('sha256').update(dmgBytes).digest('hex')
  assert.equal((await readFile(shaFile, 'utf8')).trim(), `${digest}  ohmyagent-${version}-${platformKey}.dmg`)
  const sums = await readFile(resolve('dist/release/SHA256SUMS.txt'), 'utf8')
  const dmgSumsLine = `${digest}  ohmyagent-${version}-${platformKey}.dmg`
  assert.equal(sums.split('\n').filter(line => line === dmgSumsLine).length, 1, 'SHA256SUMS.txt must contain exactly one dmg checksum line')

  const mount = await mkdtemp(join(tmpdir(), 'omatelier-dmg-mount-'))
  let attached = false
  try {
    execFileSync('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, dmg], { stdio: 'ignore' })
    attached = true
    const readme = await readFile(join(mount, 'READ ME.txt'), 'utf8')
    assert.match(readme, /Drag Omatelier\.app/)
    assert.match(readme, /xattr -dr com\.apple\.quarantine/)
    assert.ok(existsSync(join(mount, 'Omatelier.app/Contents/MacOS/omatelier')))
    assert.ok(existsSync(join(mount, `Omatelier.app/Contents/MacOS/oma-${targetTriple}`)))
  } finally {
    if (attached) execFileSync('hdiutil', ['detach', mount], { stdio: 'ignore' })
    await rm(mount, { recursive: true, force: true })
  }
})

test('desktop menu includes the native Edit submenu roles and keeps custom shortcuts', async () => {
  const source = await readFile(resolve('apps/desktop/src-tauri/src/main.rs'), 'utf8')
  const menuBody = source.match(/fn build_menu[\s\S]*?\n}\n/)
  assert.ok(menuBody, 'Missing build_menu() in the desktop shell')
  const menu = menuBody[0]
  assert.match(menu, /MenuBuilder::new\(app\)\s*\.item\(&app_submenu\)\s*\.item\(&edit_submenu\)\s*\.item\(&window_submenu\)\s*\.build\(\)/)
  const editMenu = menu.match(/let edit_submenu = SubmenuBuilder::new\(app, "Edit"\)([\s\S]*?)\.build\(\)\?;/)
  assert.ok(editMenu, 'Missing Edit submenu in build_menu()')
  const roles = [...editMenu[1].matchAll(/\.(\w+)\(\)/g)].map(match => match[1])
  assert.deepEqual(roles, ['undo', 'redo', 'separator', 'cut', 'copy', 'paste', 'select_all'])
  assert.doesNotMatch(editMenu[1], /CmdOrCtrl\+Shift\+C|copy_url/)
  const windowMenu = menu.match(/let window_submenu = SubmenuBuilder::new\(app, "Window"\)([\s\S]*?)\.build\(\)\?;/)
  assert.ok(windowMenu, 'Missing Window submenu in build_menu()')
  assert.match(windowMenu[1], /\.minimize\(\)/)
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  for (const [id, label, accelerator] of [
    ['open_browser', 'Open in Browser', 'CmdOrCtrl+Alt+O'],
    ['reveal_data', 'Reveal Data Folder', 'CmdOrCtrl+Shift+D'],
    ['copy_url', 'Copy Local URL', 'CmdOrCtrl+Shift+C'],
    ['quit', 'Quit Omatelier', 'CmdOrCtrl+Q'],
    ['close_window', 'Close Window', 'CmdOrCtrl+W'],
  ]) {
    assert.match(menu, new RegExp(`with_id\\("${id}", "${escape(label)}"\\)[\\s\\S]*?\\.accelerator\\("${escape(accelerator)}"\\)`))
  }
})

test('desktop shell hides on window close, reopens on Dock/single-instance, and confirms quit on active work', async () => {
  const source = await readFile(resolve('apps/desktop/src-tauri/src/main.rs'), 'utf8')
  assert.match(source, /WindowEvent::CloseRequested \{ api, \.\. \}[\s\S]*?api\.prevent_close\(\);\s*hide_main_window\(app\);/)
  assert.match(source, /fn hide_main_window[\s\S]*?is_fullscreen\(\)[\s\S]*?set_fullscreen\(false\)[\s\S]*?\.hide\(\)/)
  assert.match(source, /RunEvent::Reopen \{ \.\. \} => \{\s*show_main_window\(app\);\s*\}/)
  assert.match(source, /tauri_plugin_single_instance::init\(\|app, _args, _cwd\| \{\s*show_main_window\(app\);\s*\}\)/)
  assert.match(source, /"close_window" => \{\s*handle_close_request\(app\);\s*\}/)
  assert.match(source, /"quit" => \{\s*request_quit\(app, "menu"\);\s*\}/)
  assert.match(source, /fn quit_app[\s\S]*?request_quit\(&app, "command"\)/)
  assert.match(source, /applicationShouldTerminate:/)
  assert.match(source, /fetch_desktop_activity\(&state\)/)
  assert.match(source, /\/api\/desktop\/activity/)
  assert.match(source, /fn show_native_confirm[\s\S]*?addButtonWithTitle: &\*cancel_ns[\s\S]*?addButtonWithTitle: &\*confirm_ns[\s\S]*?response == 1001/)
  assert.match(source, /fn install_update[\s\S]*?fetch_desktop_activity\(&state\)[\s\S]*?confirm_active_work\(&app, &activity, ConfirmAction::Update\)[\s\S]*?return Ok\("cancelled"\.to_string\(\)\)/)
  assert.match(source, /RunEvent::ExitRequested \{ api, code, \.\. \}[\s\S]*?api\.prevent_exit\(\);\s*request_quit\(app, "exit-requested"\);/)
})

test('GET /api/desktop/activity reports idle, running sessions, queued inputs, and running automations', { skip: !isMac, timeout: 60_000 }, async () => {
  ensureBuilt()
  const temp = await mkdtemp(join(tmpdir(), 'omatelier-activity-'))
  const home = join(temp, 'home')
  const data = join(temp, 'data')
  await mkdir(home)
  const binary = resolve('dist/release/oma')
  const env = baseEnv(home)
  const releases = []
  let waiters = []
  const waitForNextStream = () => new Promise(resolve => { waiters.push(resolve) })
  const releaseAllStreams = () => {
    while (releases.length) releases.shift()?.()
  }
  const provider = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const payload = JSON.parse(body || '{}')
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const frame = (delta, finish_reason) => 'data: ' + JSON.stringify({
      id: 'chatcmpl-activity', object: 'chat.completion.chunk', created: 1, model: payload.model,
      choices: [{ index: 0, delta, finish_reason }],
    }) + '\n\n'
    response.write(frame({ role: 'assistant', content: 'working...' }, null))
    const done = new Promise(resolve => {
      releases.push(resolve)
      request.once('close', resolve)
    })
    while (waiters.length) waiters.shift()?.()
    await done
    if (!response.writableEnded && !response.destroyed) {
      response.end(frame({}, 'stop') + 'data: [DONE]\n\n')
    }
  })
  let host
  try {
    provider.listen(0, '127.0.0.1')
    await once(provider, 'listening')
    host = await startOma(binary, ['webui', '--port', '0', '--no-open', '--print-json', '--data-dir', data], env)

    const idle = await (await fetch(host.url + '/api/desktop/activity')).json()
    assert.deepEqual(idle, {
      busy: false,
      runningSessions: 0,
      queuedInputs: 0,
      pendingApprovals: 0,
      pendingQuestions: 0,
      runningAutomations: 0,
      runningDelegations: 0,
      runningEvals: 0,
      total: 0,
      items: [],
    })

    const providerResponse = await fetch(host.url + '/api/models/custom-provider', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Activity fixture',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${provider.address().port}/v1`,
        models: [{ id: 'activity-model', name: 'Activity model', contextWindow: 8192, maxTokens: 256 }],
      }),
    })
    assert.equal(providerResponse.status, 200)
    const { providers } = await (await fetch(host.url + '/api/models')).json()
    const configured = providers.find(item => item.name === 'Activity fixture')
    assert.ok(configured)
    const defaultRes = await fetch(host.url + '/api/models/default', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: configured.id, modelId: 'activity-model' }),
    })
    assert.equal(defaultRes.status, 200)

    const sessionResponse = await fetch(host.url + '/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: { provider: configured.id, modelId: 'activity-model' } }),
    })
    assert.equal(sessionResponse.status, 201)
    const session = await sessionResponse.json()

    // Start a run and hold it open.
    const firstStream = waitForNextStream()
    const send1 = await fetch(`${host.url}/api/sessions/${session.id}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Hold stream', requestId: '11111111-1111-4111-8111-111111111111' }),
    })
    assert.equal(send1.status, 202)
    await firstStream

    const running = await waitFor(async () => {
      const state = await (await fetch(host.url + '/api/desktop/activity')).json()
      return state.runningSessions === 1 ? state : null
    }, { label: 'running session in desktop activity' })
    assert.equal(running.busy, true)
    assert.equal(running.items.some(item => item.kind === 'session' && item.sessionId === session.id), true)

    // Queue a follow-up message while busy.
    const send2 = await fetch(`${host.url}/api/sessions/${session.id}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Queued item', requestId: '22222222-2222-4222-8222-222222222222', whenBusy: 'followUp' }),
    })
    assert.equal(send2.status, 202)
    const queued = await waitFor(async () => {
      const state = await (await fetch(host.url + '/api/desktop/activity')).json()
      return state.queuedInputs >= 1 ? state : null
    }, { label: 'queued input in desktop activity' })
    assert.equal(queued.busy, true)
    assert.equal(queued.items.some(item => item.kind === 'queue' && item.sessionId === session.id), true)

    // Stop the session (clears the running turn and queued input).
    const stopRes = await fetch(`${host.url}/api/sessions/${session.id}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    assert.equal(stopRes.status, 200)
    releaseAllStreams()
    await waitFor(async () => {
      const state = await (await fetch(host.url + '/api/desktop/activity')).json()
      return !state.busy && state.total === 0
    }, { label: 'desktop activity idle after stop' })

    // Verify active automation reporting.
    const workspaces = await (await fetch(host.url + '/api/workspaces')).json()
    assert.ok(workspaces.length > 0)
    const autoStream = waitForNextStream()
    const createdAuto = await (await fetch(host.url + '/api/automations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Activity Auto',
        workspace: workspaces[0].id,
        intervalMinutes: 60,
        prompt: 'Automation hold test',
      }),
    })).json()
    assert.ok(createdAuto?.id)
    const runRes = await fetch(`${host.url}/api/automations/${createdAuto.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'run' }),
    })
    assert.equal(runRes.status, 200)
    await autoStream
    const autoActive = await waitFor(async () => {
      const state = await (await fetch(host.url + '/api/desktop/activity')).json()
      return state.runningAutomations === 1 ? state : null
    }, { label: 'running automation in desktop activity' })
    assert.equal(autoActive.busy, true)
    assert.equal(autoActive.items.some(item => item.kind === 'automation' && item.label === 'Activity Auto'), true)
    releaseAllStreams()
    await waitFor(async () => {
      const state = await (await fetch(host.url + '/api/desktop/activity')).json()
      return !state.busy
    }, { label: 'desktop activity idle after automation completes' })
  } finally {
    releaseAllStreams()
    provider.closeAllConnections?.()
    if (host) await host.stop('SIGTERM').catch(() => {})
    provider.close()
    await rm(temp, { recursive: true, force: true })
  }
})

test('desktop shell resolves a login-shell PATH fallback for the sidecar without clearing OMA overrides', async () => {
  const source = await readFile(resolve('apps/desktop/src-tauri/src/main.rs'), 'utf8')
  const loginStart = source.indexOf('fn login_shell_path')
  const mergeStart = source.indexOf('fn merge_sidecar_path')
  const spawnStart = source.indexOf('fn spawn_sidecar')
  assert.ok(loginStart >= 0 && mergeStart > loginStart && spawnStart > mergeStart, 'Missing login PATH helpers in the desktop shell')
  const login = source.slice(loginStart, mergeStart)
  assert.match(login, /Path::new\("\/bin\/zsh"\)/)
  assert.match(login, /\.args\(\["-lc",[\s\S]*?__OMA_LOGIN_PATH__/)
  assert.match(login, /Duration::from_secs\(3\)/)
  assert.match(login, /child\.kill\(\)/)
  assert.match(login, /\.stderr\(Stdio::null\(\)\)/)
  const merge = source.slice(mergeStart, spawnStart)
  assert.match(merge, /split\(':'\)/)
  const spawn = source.slice(spawnStart, source.indexOf('\nfn wait_for_host'))
  assert.match(spawn, /login_shell_path\(\)/)
  assert.match(spawn, /merge_sidecar_path\(current_path\.as_deref\(\), login_path\.as_deref\(\)\)/)
  assert.match(spawn, /\.env\("PATH", path\)/)
  assert.match(spawn, /\.env\("OMA_NO_OPEN", "1"\)/)
  assert.doesNotMatch(spawn, /\.env_clear\(\)/)
})

test('desktop shell can query native fullscreen state from the local WebUI', async () => {
  const capability = JSON.parse(await readFile(resolve('apps/desktop/src-tauri/capabilities/remote-drag.json'), 'utf8'))
  assert.ok(capability.permissions.includes('core:window:allow-is-fullscreen'))
  const script = await readFile(resolve('apps/desktop/ui/desktop-shell.js'), 'utf8')
  assert.match(script, /plugin:window\|is_fullscreen/)
  const source = await readFile(resolve('apps/desktop/src-tauri/src/main.rs'), 'utf8')
  assert.match(source, /traffic_light_position\(tauri::LogicalPosition::new\(16\.0, 27\.0\)\)/)
})

test('desktop shell reveals workspace files through a validated native command', async () => {
  const source = await readFile(resolve('apps/desktop/src-tauri/src/main.rs'), 'utf8')
  const start = source.indexOf('fn reveal_path')
  const end = source.indexOf('#[tauri::command]', start)
  assert.ok(start >= 0 && end > start, 'Missing reveal_path command in the desktop shell')
  const command = source.slice(start, end)
  assert.match(command, /fs::canonicalize/)
  assert.match(command, /starts_with/)
  assert.match(command, /is_file\(\)/)
  assert.match(command, /Command::new\("\/usr\/bin\/open"\)[\s\S]*?\.arg\("-R"\)/)
  assert.doesNotMatch(command, /sh -c|bash|zsh|\/bin\/sh/)
  assert.match(source, /generate_handler!\[[\s\S]*?\breveal_path\b/)
  const capability = JSON.parse(await readFile(resolve('apps/desktop/src-tauri/capabilities/remote-drag.json'), 'utf8'))
  assert.deepEqual(capability.permissions, [
    'core:window:allow-start-dragging',
    'core:window:allow-internal-toggle-maximize',
    'core:window:allow-is-fullscreen',
    'allow-reveal-path',
    'allow-update-status',
    'allow-check-for-updates',
    'allow-download-update',
    'allow-cancel-update-download',
    'allow-install-update',
    'allow-set-update-channel',
    'allow-open-update-url',
  ])
  const localCapability = JSON.parse(await readFile(resolve('apps/desktop/src-tauri/capabilities/default.json'), 'utf8'))
  assert.deepEqual(localCapability.permissions, [
    'core:default',
    'allow-desktop-status',
    'allow-open-logs',
    'allow-quit-app',
  ])
  const buildScript = await readFile(resolve('apps/desktop/src-tauri/build.rs'), 'utf8')
  assert.match(buildScript, /AppManifest::new\(\)\.commands\(&\[[\s\S]*?"reveal_path"/)
})

test('desktop Rust shell pins its toolchain and enforces rustfmt formatting', async t => {
  const toolchain = await readFile(resolve('apps/desktop/src-tauri/rust-toolchain.toml'), 'utf8')
  assert.match(toolchain, /channel\s*=\s*"1\.91\.1"/)
  assert.match(toolchain, /components\s*=\s*\[[^\]]*"rustfmt"/)
  assert.match(packageJson.scripts['check:rust'], /cargo fmt .*--check/)
  const ci = await readFile(resolve('.github/workflows/ci.yml'), 'utf8')
  const desktopJob = ci.match(/desktop-dmg:[\s\S]*/)
  assert.ok(desktopJob, 'Missing desktop-dmg job in CI')
  assert.match(desktopJob[0], /toolchain:\s*['"]?1\.91\.1['"]?/)
  assert.match(desktopJob[0], /components:\s*rustfmt/)
  assert.match(desktopJob[0], /npm run check:rust/)
  const release = await readFile(resolve('.github/workflows/release.yml'), 'utf8')
  assert.match(release, /toolchain:\s*['"]?1\.91\.1['"]?/)
  assert.match(release, /npm run check:rust/)
  const fmt = spawnSync('cargo', ['fmt', '--check'], { cwd: resolve('apps/desktop/src-tauri'), encoding: 'utf8' })
  if (fmt.error?.code === 'ENOENT') {
    t.skip('cargo is not installed')
    return
  }
  assert.equal(fmt.status, 0, `${fmt.stdout}\n${fmt.stderr}`)
})

test('WebKit smoke covers load, attachment upload, SSE streaming, download, open folder, and localStorage', { skip: !isMac, timeout: 120_000 }, async () => {
  ensureBuilt()
  const temp = await mkdtemp(join(tmpdir(), 'omatelier-webkit-'))
  const home = join(temp, 'home')
  const data = join(temp, 'data')
  const work = join(temp, 'work')
  await mkdir(home)
  await mkdir(work)
  const binary = resolve('dist/release/oma')
  const env = baseEnv(home)
  const desktopShellScript = await readFile(resolve('apps/desktop/ui/desktop-shell.js'), 'utf8')
  const requests = []
  const provider = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const payload = JSON.parse(body)
    requests.push(JSON.stringify(payload.messages))
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const frame = (delta, finish_reason, extra = {}) => 'data: ' + JSON.stringify({
      id: 'chatcmpl-webkit', object: 'chat.completion.chunk', created: 1, model: payload.model,
      choices: [{ index: 0, delta, finish_reason }],
      ...extra,
    }) + '\n\n'
    const last = payload.messages.at(-1)
    if (JSON.stringify(last?.content ?? '').includes('Desktop open folder fixture') && last?.role !== 'tool') {
      response.write(frame({ role: 'assistant', tool_calls: [{
        index: 0, id: 'webkit-write', type: 'function',
        function: { name: 'write', arguments: JSON.stringify({ path: 'webkit-output.txt', content: 'desktop folder fixture' }) },
      }] }, 'tool_calls'))
      response.end('data: [DONE]\n\n')
      return
    }
    if (last?.role === 'tool') {
      response.write(frame({ role: 'assistant', content: 'FILE_OK' }, null))
      response.end(frame({}, 'stop') + 'data: [DONE]\n\n')
      return
    }
    response.write(frame({ role: 'assistant', content: 'WK_' }, null))
    response.write(frame({ content: 'STREAM_OK' }, null))
    response.end(frame({}, 'stop', { usage: {
      prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 72 },
    } }) + 'data: [DONE]\n\n')
  })
  let host
  let browser
  try {
    provider.listen(0, '127.0.0.1')
    await once(provider, 'listening')
    host = await startOma(binary, ['webui', '--port', '0', '--no-open', '--print-json', '--data-dir', data], env)
    const providerResponse = await fetch(host.url + '/api/models/custom-provider', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'WebKit fixture',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${provider.address().port}/v1`,
        models: [
          { id: 'webkit-model', name: 'WebKit model', contextWindow: 8192, maxTokens: 512 },
          { id: 'glm-5-4', name: 'glm-5-4', contextWindow: 8192, maxTokens: 512 },
        ],
      }),
    })
    assert.equal(providerResponse.status, 200)
    const { providers } = await (await fetch(host.url + '/api/models')).json()
    const configured = providers.find(item => item.name === 'WebKit fixture')
    assert.ok(configured)
    const sessionResponse = await fetch(host.url + '/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: { provider: configured.id, modelId: 'webkit-model' } }),
    })
    assert.equal(sessionResponse.status, 201)
    const session = await sessionResponse.json()
    const sessionWorkspace = (await (await fetch(host.url + '/api/workspaces')).json())
      .find(item => item.id === session.workspace)
    assert.ok(sessionWorkspace?.path)
    // A second agent profile so the WebKit check selects a non-default option (the default one keeps focus and would hide the bug).
    const profileResponse = await fetch(host.url + '/api/profiles', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'WebKit profile', description: '', instructions: 'WebKit profile fixture.', skillIds: [], mcpServers: [] }),
    })
    assert.equal(profileResponse.status, 201)

    browser = await webkit.launch()
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } })
    page.setDefaultTimeout(15_000)
    const pageErrors = []
    page.on('pageerror', error => pageErrors.push(error.message))
    await page.addInitScript(() => {
      window.__revealCalls = []
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' } },
        invoke: async (command, args) => {
          if (command === 'plugin:window|is_fullscreen') return false
          if (command === 'reveal_path') window.__revealCalls.push(args)
          return undefined
        },
      }
    })
    await page.addInitScript(desktopShellScript)
    await page.goto(host.url + '?session=' + session.id)
    await page.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
    const shellLayout = await page.evaluate(() => {
      const sidebar = document.querySelector('.sidebar')
      const brand = document.querySelector('.brand')
      const collapse = document.querySelector('.brand .collapse-sidebar')
      const topbar = document.querySelector('.topbar')
      return {
        desktop: document.documentElement.classList.contains('omatelier-desktop'),
        sidebarPaddingTop: getComputedStyle(sidebar).paddingTop,
        sidebarDrag: sidebar.getAttribute('data-tauri-drag-region'),
        brandDrag: brand.getAttribute('data-tauri-drag-region'),
        topbarDrag: topbar.getAttribute('data-tauri-drag-region'),
        collapsePosition: getComputedStyle(collapse).position,
      }
    })
    assert.deepEqual(shellLayout, {
      desktop: true,
      sidebarPaddingTop: '46px',
      sidebarDrag: '',
      brandDrag: 'deep',
      topbarDrag: 'deep',
      collapsePosition: 'absolute',
    })
    const expandedCollapse = await page.evaluate(() => {
      const collapse = document.querySelector('.brand .collapse-sidebar')
      const brand = document.querySelector('.brand')
      return {
        right: getComputedStyle(collapse).right,
        gap: Math.round(brand.getBoundingClientRect().right - collapse.getBoundingClientRect().right),
      }
    })
    assert.deepEqual(expandedCollapse, { right: '4px', gap: 4 })
    await page.getByRole('button', { name: 'Collapse sidebar' }).press('Enter')
    await page.locator('.app-shell[data-sidebar-collapsed="true"]').waitFor()
    const collapsedLayout = await page.evaluate(() => {
      const actions = document.querySelector('.shell-actions')
      const topbar = document.querySelector('.topbar')
      const title = document.querySelector('.topbar-title')
      const centerY = element => Math.round(element.getBoundingClientRect().top + element.getBoundingClientRect().height / 2)
      return {
        actionsLeft: getComputedStyle(actions).left,
        actionsTop: getComputedStyle(actions).top,
        topbarPaddingLeft: getComputedStyle(topbar).paddingLeft,
        actionsCenterY: centerY(actions),
        titleCenterY: centerY(title),
      }
    })
    assert.deepEqual(collapsedLayout, {
      actionsLeft: '88px',
      actionsTop: '9px',
      topbarPaddingLeft: '172px',
      actionsCenterY: 25,
      titleCenterY: 25,
    })
    await page.getByRole('button', { name: 'Expand sidebar' }).press('Enter')
    await page.locator('.app-shell[data-sidebar-collapsed="false"]').waitFor()

    // In native fullscreen the traffic lights are hidden, so the collapsed controls align to the left edge;
    // the open-sidebar collapse button stays on the right in every window mode.
    const fullscreen = await browser.newPage({ viewport: { width: 1280, height: 860 } })
    fullscreen.setDefaultTimeout(15_000)
    await fullscreen.addInitScript(() => {
      window.__mockFullscreen = true
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' } },
        invoke: async command => command === 'plugin:window|is_fullscreen' ? window.__mockFullscreen : undefined,
      }
    })
    await fullscreen.addInitScript(desktopShellScript)
    await fullscreen.goto(host.url + '?session=' + session.id)
    await fullscreen.locator('html.omatelier-desktop-fullscreen').waitFor()
    await fullscreen.locator('.topbar-title').waitFor()
    const fullscreenExpanded = await fullscreen.evaluate(() => {
      const collapse = document.querySelector('.brand .collapse-sidebar')
      const brand = document.querySelector('.brand')
      return {
        right: getComputedStyle(collapse).right,
        gap: Math.round(brand.getBoundingClientRect().right - collapse.getBoundingClientRect().right),
      }
    })
    assert.deepEqual(fullscreenExpanded, { right: '4px', gap: 4 })
    await fullscreen.getByRole('button', { name: 'Collapse sidebar' }).press('Enter')
    await fullscreen.locator('.app-shell[data-sidebar-collapsed="true"]').waitFor()
    const fullscreenCollapsed = await fullscreen.evaluate(() => {
      const actions = document.querySelector('.shell-actions')
      const topbar = document.querySelector('.topbar')
      const title = document.querySelector('.topbar-title')
      const centerY = element => Math.round(element.getBoundingClientRect().top + element.getBoundingClientRect().height / 2)
      return {
        actionsLeft: getComputedStyle(actions).left,
        actionsTop: getComputedStyle(actions).top,
        actionsX: Math.round(actions.getBoundingClientRect().left),
        topbarPaddingLeft: getComputedStyle(topbar).paddingLeft,
        actionsCenterY: centerY(actions),
        titleCenterY: centerY(title),
      }
    })
    assert.deepEqual(fullscreenCollapsed, {
      actionsLeft: '13px',
      actionsTop: '9px',
      actionsX: 13,
      topbarPaddingLeft: '90px',
      actionsCenterY: 25,
      titleCenterY: 25,
    })
    await fullscreen.evaluate(() => {
      window.__mockFullscreen = false
      window.dispatchEvent(new Event('resize'))
    })
    await fullscreen.locator('html:not(.omatelier-desktop-fullscreen)').waitFor()
    const windowedAgain = await fullscreen.evaluate(() => {
      const actions = document.querySelector('.shell-actions')
      return {
        actionsLeft: getComputedStyle(actions).left,
        topbarPaddingLeft: getComputedStyle(document.querySelector('.topbar')).paddingLeft,
      }
    })
    assert.deepEqual(windowedAgain, { actionsLeft: '88px', topbarPaddingLeft: '172px' })
    await fullscreen.close()
    // WebKit blurs the search input with a null relatedTarget when a button is clicked; the bottom model must still select.
    await page.locator('.model-trigger').click()
    const modelRegion = page.getByRole('region', { name: 'Available models' })
    await modelRegion.getByRole('button', { name: 'glm-5-4', exact: true }).waitFor()
    await page.locator('.model-groups').evaluate(element => { element.scrollTop = element.scrollHeight })
    await modelRegion.getByRole('button', { name: 'glm-5-4', exact: true }).click()
    await page.getByRole('button', { name: 'Select model, current model glm-5-4' }).waitFor()
    assert.equal(await modelRegion.count(), 1, 'Model popover should stay open after selecting a model in WebKit')
    await page.keyboard.press('Escape')
    assert.equal(await modelRegion.count(), 0)

    // WebKit does not focus a button on click, so the focused option blurs with a null relatedTarget before its
    // click handler runs and the popover used to unmount with nothing selected (#121). A draft page shows the
    // enabled Agent picker; the chat page above keeps its running session.
    const draft = await browser.newPage({ viewport: { width: 1280, height: 860 } })
    draft.setDefaultTimeout(15_000)
    await draft.addInitScript(desktopShellScript)
    await draft.goto(host.url)
    const profileTrigger = draft.getByRole('combobox', { name: 'Agent', exact: true })
    await profileTrigger.waitFor()
    await profileTrigger.click()
    const profileList = draft.getByRole('listbox', { name: 'Agent', exact: true })
    await profileList.getByRole('option', { name: 'WebKit profile', exact: true }).click()
    await draft.getByRole('combobox', { name: 'Agent', exact: true }).filter({ hasText: 'WebKit profile' }).waitFor()
    assert.equal(await profileList.count(), 0, 'Agent profile popover should close after selecting an option')
    await draft.close()

    const upload = Buffer.from('webkit upload payload')
    await page.locator('input[type=file][multiple]').setInputFiles({
      name: 'webkit.txt',
      mimeType: 'text/plain',
      buffer: upload,
    })
    await page.getByRole('button', { name: 'Remove attachment webkit.txt' }).waitFor()
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('WebKit smoke')
    await page.getByRole('textbox', { name: 'Message', exact: true }).press('Enter')
    await page.getByText('WK_STREAM_OK').waitFor()
    const tokenTrigger = page.getByRole('button', { name: '120 tok · Cache hit 72%', exact: true })
    await tokenTrigger.click()
    const tokenUsage = page.getByRole('region', { name: 'Token usage' })
    await tokenUsage.waitFor()
    assert.deepEqual(await tokenUsage.locator('.chat-token-metrics dd').allTextContents(), ['72%', '28 tok', '72 tok', '20 tok'])
    await page.keyboard.press('Escape')
    await tokenUsage.waitFor({ state: 'hidden' })
    const contextTrigger = page.locator('.chat-context-trigger')
    await contextTrigger.click()
    const contextUsage = page.getByRole('region', { name: 'Context usage' })
    await contextUsage.waitFor()
    assert.match(await contextUsage.locator('.chat-context-header strong').textContent(), /^Context used \d+%$/)
    assert.deepEqual(await contextUsage.locator('.chat-context-breakdown dt').allTextContents(), ['System prompt', 'Tool definitions', 'Conversation messages'])
    assert.ok(await contextUsage.locator('.chat-context-breakdown dd').count() === 3)
    await page.keyboard.press('Escape')
    await contextUsage.waitFor({ state: 'hidden' })
    const statsTrigger = page.locator('.chat-session-stats-trigger')
    await statsTrigger.click()
    const sessionStats = page.getByRole('region', { name: 'Session stats' })
    await sessionStats.waitFor()
    assert.equal(await sessionStats.locator('.chat-token-header strong').textContent(), 'Session stats')
    assert.match(await sessionStats.locator('.chat-token-header span').textContent(), /^1 turn 1 step$/)
    assert.equal(await sessionStats.locator('.chat-session-stats-scope').textContent(), 'Current session total')
    assert.deepEqual(await sessionStats.locator('.chat-token-metrics dt').allTextContents(), [
      'Model time', 'Tool time', 'Average first token (TTFT)', 'Output speed (TPS)',
    ])
    assert.ok(await sessionStats.locator('.chat-token-metrics dd').count() === 4)
    await page.keyboard.press('Escape')
    await sessionStats.waitFor({ state: 'hidden' })
    assert.ok(requests.some(content => content.includes('webkit upload payload')), 'Attachment content should reach the model')
    const chatWidths = await page.evaluate(() => ({
      transcript: parseFloat(getComputedStyle(document.querySelector('.transcript')).width),
      composer: parseFloat(getComputedStyle(document.querySelector('.composer-area')).width),
    }))
    assert.ok(Math.abs(chatWidths.transcript - 736) < 1, `Expected 736px message column, got ${chatWidths.transcript}`)
    assert.ok(Math.abs(chatWidths.composer - 768) < 1, `Expected 768px composer, got ${chatWidths.composer}`)

    const chatFilesToggle = page.getByRole('button', { name: 'Chat files', exact: true })
    const chatFilesPanel = page.getByRole('dialog', { name: 'Chat files' })
    await chatFilesToggle.click()
    await chatFilesPanel.waitFor()
    assert.equal(await chatFilesToggle.evaluate(element => getComputedStyle(element).outlineStyle), 'none')
    assert.equal(await chatFilesPanel.evaluate(element => getComputedStyle(element).outlineStyle), 'none')
    await chatFilesToggle.click()
    await chatFilesPanel.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.activeElement?.classList.contains('chat-files-toggle'))
    assert.equal(await chatFilesToggle.evaluate(element => getComputedStyle(element).outlineStyle), 'none')
    await chatFilesToggle.press('Enter')
    const panel = page.getByRole('dialog', { name: 'Chat files' })
    const inputTab = panel.getByRole('tabpanel', { name: /^Input/ })
    await inputTab.getByText('webkit.txt', { exact: true }).waitFor()
    assert.equal(await inputTab.getByRole('link', { name: 'Download webkit.txt' }).count(), 1)
    assert.equal(await inputTab.getByRole('button', { name: 'Open folder for webkit.txt' }).count(), 0)
    await inputTab.getByRole('button', { name: 'Preview webkit.txt' }).press('Enter')
    const preview = page.getByRole('dialog', { name: 'webkit.txt', exact: true })
    await preview.getByText('webkit upload payload').waitFor()
    const downloaded = page.waitForEvent('download')
    await preview.getByRole('link', { name: 'Download' }).evaluate(element => element.click())
    const download = await downloaded
    assert.deepEqual(await readFile(await download.path()), upload)
    await preview.getByRole('button', { name: 'Back to chat files' }).press('Enter')
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.activeElement?.classList.contains('chat-files-toggle'))
    assert.equal(await chatFilesToggle.evaluate(element =>
      element.matches(':focus-visible') && getComputedStyle(element).outlineStyle === 'solid'), true)

    // A workspace file becomes Open Folder in the desktop app; the command receives the canonical workspace root and file.
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Desktop open folder fixture')
    await page.getByRole('textbox', { name: 'Message', exact: true }).press('Enter')
    await page.getByText('FILE_OK').waitFor()
    const expectedTarget = {
      root: await realpath(sessionWorkspace.path),
      path: await realpath(join(sessionWorkspace.path, 'webkit-output.txt')),
    }
    await page.getByRole('button', { name: 'Chat files', exact: true }).press('Enter')
    const outputPanel = page.getByRole('dialog', { name: 'Chat files' })
    await outputPanel.getByRole('tab', { name: /^Output/ }).click()
    const outputTab = outputPanel.getByRole('tabpanel', { name: /^Output/ })
    const outputRow = outputTab.getByRole('listitem').filter({ hasText: 'webkit-output.txt' })
    await outputRow.waitFor()
    await outputRow.getByRole('button', { name: 'Open folder for webkit-output.txt' }).press('Enter')
    await page.waitForFunction(() => window.__revealCalls?.length === 1)
    assert.deepEqual(await page.evaluate(() => window.__revealCalls[0]), expectedTarget)
    await outputRow.getByRole('button', { name: 'Preview webkit-output.txt' }).press('Enter')
    const filePreview = page.getByRole('dialog', { name: 'webkit-output.txt', exact: true })
    await filePreview.getByRole('button', { name: 'Open containing folder' }).press('Enter')
    await page.waitForFunction(() => window.__revealCalls?.length === 2)
    assert.deepEqual(await page.evaluate(() => window.__revealCalls[1]), expectedTarget)
    await filePreview.getByRole('button', { name: 'Back to chat files' }).press('Enter')
    await page.keyboard.press('Escape')

    await page.evaluate(() => localStorage.setItem('omatelier-smoke', 'ok'))
    await page.reload()
    await page.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
    assert.equal(await page.evaluate(() => localStorage.getItem('omatelier-smoke')), 'ok')

    // Library list and preview use the same Open Folder action for workspace files.
    await page.getByRole('button', { name: 'Library', exact: true }).click()
    const libraryTable = page.getByRole('table', { name: 'Chat deliverables' })
    const libraryRow = libraryTable.locator('tbody tr').filter({ hasText: 'webkit-output.txt' })
    await libraryRow.waitFor()
    await libraryRow.getByRole('button', { name: 'Open folder for webkit-output.txt' }).press('Enter')
    await page.waitForFunction(() => window.__revealCalls?.length === 1)
    assert.deepEqual(await page.evaluate(() => window.__revealCalls[0]), expectedTarget)
    await libraryRow.getByRole('button', { name: 'Preview webkit-output.txt' }).click()
    const libraryDialog = page.getByRole('dialog', { name: 'webkit-output.txt', exact: true })
    await libraryDialog.getByRole('button', { name: 'Open Folder' }).press('Enter')
    await page.waitForFunction(() => window.__revealCalls?.length === 2)
    assert.deepEqual(await page.evaluate(() => window.__revealCalls[1]), expectedTarget)
    await libraryDialog.getByRole('button', { name: 'Close dialog' }).click()
    assert.equal(await libraryRow.getByRole('link', { name: 'Download webkit-output.txt' }).count(), 0)

    // WebKit programmatic focus should not draw pointer-triggered rings in registry dialogs or on the surface behind them.
    const pluginUrl = new URL(host.url)
    pluginUrl.search = '?page=plugins&tab=skills'
    const pluginPage = await browser.newPage({ viewport: { width: 1280, height: 860 } })
    pluginPage.setDefaultTimeout(15_000)
    await pluginPage.goto(pluginUrl.href)
    await pluginPage.getByRole('tab', { name: 'Skills', exact: true }).waitFor()
    await pluginPage.getByRole('tab', { name: 'Discover', exact: true }).click()
    const registries = pluginPage.getByRole('button', { name: 'Registries', exact: true })
    await registries.waitFor()
    await registries.click()
    const registryDialog = pluginPage.locator('.control-dialog')
    await registryDialog.waitFor()
    assert.equal(await registryDialog.getByRole('button', { name: 'Close dialog' }).evaluate(element => getComputedStyle(element).outlineStyle), 'none')
    assert.equal(await registryDialog.evaluate(element => getComputedStyle(element).outlineStyle), 'none')
    await registryDialog.getByRole('button', { name: 'Close dialog' }).click()
    await registryDialog.waitFor({ state: 'hidden' })
    assert.equal(await registries.evaluate(element => element === document.activeElement && getComputedStyle(element).outlineStyle === 'none'), true)
    assert.equal(await pluginPage.getByRole('tabpanel', { name: 'Skills' }).evaluate(element => getComputedStyle(element).outlineStyle), 'none')
    await registries.focus()
    await pluginPage.keyboard.press('Enter')
    await registryDialog.waitFor()
    assert.equal(await registryDialog.getByRole('button', { name: 'Close dialog' }).evaluate(element => getComputedStyle(element).outlineStyle), 'solid')
    await pluginPage.keyboard.press('Escape')
    await registryDialog.waitFor({ state: 'hidden' })
    assert.equal(await registries.evaluate(element => element === document.activeElement &&
      element.matches(':focus-visible') && getComputedStyle(element).outlineStyle === 'solid'), true)
    assert.deepEqual(pageErrors, [])
  } finally {
    await browser?.close()
    if (host) await host.stop('SIGTERM').catch(() => {})
    provider.close()
    await rm(temp, { recursive: true, force: true })
  }
})
