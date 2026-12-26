import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { test } from 'node:test'
import { acquireDataDirLock } from '../apps/server/data-dir-lock.ts'
import { HostLockError, startHost } from '../apps/server/host.ts'
import { DEFAULT_SANDBOX_POLICY } from '../packages/protocol/index.ts'
import { runDeterministicGrader } from '../packages/pi-adapter/evals.ts'
import { runOutcomeGrader } from '../packages/pi-adapter/eval-isolation.ts'
import { loadAndBridgePiExtension } from '../packages/pi-adapter/pi-extension-bridge.ts'
import { SandboxManager } from '../packages/pi-adapter/sandbox.ts'

const isMacOs = process.platform === 'darwin'

function sseReply(response, model, content) {
  const frame = (delta, finish_reason = null) => 'data: ' + JSON.stringify({
    id: 'fixture-' + randomUUID(),
    object: 'chat.completion.chunk',
    model,
    choices: [{ index: 0, delta, finish_reason }],
  }) + '\n\n'
  response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
  response.end(
    frame({ role: 'assistant', content })
    + frame({}, 'stop')
    + 'data: [DONE]\n\n',
  )
}

async function apiJson(baseUrl, path, { body, status, headers = {} } = {}) {
  const res = await fetch(baseUrl + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      connection: 'close',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  })
  const text = await res.text()
  const json = text ? JSON.parse(text) : undefined
  if (status !== undefined) {
    assert.equal(res.status, status, `Expected HTTP ${status} for ${path}, got ${res.status}: ${text}`)
  }
  return { status: res.status, headers: res.headers, json }
}

async function waitForSessionMessage(baseUrl, sessionId, predicate, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const res = await fetch(`${baseUrl}/api/sessions/${sessionId}/events`, {
      headers: { connection: 'close' },
      signal: AbortSignal.timeout(5_000),
    })
    assert.equal(res.status, 200)
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      while (Date.now() < deadline) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        for (const chunk of buffer.split('\n\n')) {
          if (!chunk.startsWith('data: ')) continue
          const payload = JSON.parse(chunk.slice(6))
          if (predicate(payload)) {
            await reader.cancel().catch(() => {})
            return payload
          }
        }
        const lastBoundary = buffer.lastIndexOf('\n\n')
        if (lastBoundary >= 0) buffer = buffer.slice(lastBoundary + 2)
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
  }
  throw new Error(`Timed out waiting for session ${sessionId} event`)
}

test('W0-3: dataDir exclusive lock rejects concurrent startHost, recovers stale locks, and releases cleanly', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'oma-w0-lock-'))
  const lockPath = join(dataDir, '.host.lock')
  const exitListenersBefore = process.listenerCount('exit')

  try {
    // 1. Recover from a stale lockfile pointing to a dead PID
    await writeFile(lockPath, JSON.stringify({
      pid: 999_999_999,
      startedAt: '2020-01-01T00:00:00.000Z',
      port: 4317,
      instanceId: 'stale-instance',
    }))

    const host1 = await startHost({ port: 0, dataDir, logger: false, installSignalHandlers: false })
    try {
      assert.equal(existsSync(lockPath), true)
      const lockContent = JSON.parse(await readFile(lockPath, 'utf8'))
      assert.equal(lockContent.pid, process.pid)
      assert.equal(lockContent.port, host1.port)
      assert.ok(typeof lockContent.startedAt === 'string' && lockContent.startedAt.length > 0)

      // 2. Concurrent second startHost on the same dataDir MUST throw HostLockError
      await assert.rejects(
        () => startHost({ port: 0, dataDir, logger: false, installSignalHandlers: false }),
        error => error instanceof HostLockError
          && error.code === 'EHOSTLOCK'
          && error.ownerPid === process.pid
          && error.message.includes(`PID ${process.pid}`)
          && error.message.includes(dataDir),
      )
    } finally {
      await host1.close()
    }

    // 3. Closing releases and unlinks the lockfile
    assert.equal(existsSync(lockPath), false)

    // 4. Recover from a malformed/corrupted lockfile
    await writeFile(lockPath, '{not valid json')
    const host2 = await startHost({ port: 0, dataDir, logger: false, installSignalHandlers: false })
    await host2.close()
    assert.equal(existsSync(lockPath), false)

    // 5. Repeated lock acquire/release cycles must not leak process exit listeners
    const exitListenersAfterLockInit = process.listenerCount('exit')
    for (let i = 0; i < 10; i += 1) {
      const lock = acquireDataDirLock(dataDir, { port: 4317 + i })
      lock.release()
    }
    assert.equal(process.listenerCount('exit'), exitListenersAfterLockInit)
    assert.ok(exitListenersBefore >= 0)
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})

test('W0-2: PI_HOST_TOKEN protects /api/* via Bearer header and HttpOnly cookie bootstrap, and tauri.conf.json sets strict CSP', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'oma-w0-token-'))
  const token = `secret-${randomUUID()}`
  const host = await startHost({ port: 0, dataDir, authToken: token, logger: false, installSignalHandlers: false })

  try {
    // 1. Unauthenticated API calls are rejected with 401
    const unauthSettings = await apiJson(host.url, '/api/settings', { status: 401 })
    assert.match(unauthSettings.json.error, /Unauthorized/i)
    await apiJson(host.url, '/api/health', { status: 401 })

    // 2. Wrong Bearer token is rejected with 401
    await apiJson(host.url, '/api/settings', {
      status: 401,
      headers: { Authorization: 'Bearer wrong-token' },
    })

    // 3. Matching Bearer token succeeds on /api/health and /api/settings
    const health = await apiJson(host.url, '/api/health', {
      status: 200,
      headers: { Authorization: `Bearer ${token}` },
    })
    assert.equal(health.json.ok, true)

    const settings = await apiJson(host.url, '/api/settings', {
      status: 200,
      headers: { Authorization: `Bearer ${token}` },
    })
    assert.ok(Array.isArray(settings.json.workspaces))

    // 4. Wrong ?token=... bootstrap is rejected with 401
    const badBootstrap = await fetch(`${host.url}/?token=wrong-token`, { redirect: 'manual' })
    assert.equal(badBootstrap.status, 401)

    // 5. Valid ?token=... redirects cleanly to / (preserving other query params) and mints HttpOnly; SameSite=Strict cookie
    const bootstrap = await fetch(`${host.url}/?page=settings&token=${encodeURIComponent(token)}`, { redirect: 'manual' })
    assert.equal(bootstrap.status, 302)
    assert.equal(bootstrap.headers.get('location'), '/?page=settings')
    const setCookie = bootstrap.headers.get('set-cookie') ?? ''
    assert.match(setCookie, new RegExp(`oma_host_token=${token}`))
    assert.match(setCookie, /HttpOnly/i)
    assert.match(setCookie, /SameSite=Strict/i)

    const cookiePair = setCookie.split(';', 1)[0]
    const cookieAuthed = await apiJson(host.url, '/api/settings', {
      status: 200,
      headers: { Cookie: cookiePair },
    })
    assert.ok(Array.isArray(cookieAuthed.json.workspaces))

    // 6. Verify tauri.conf.json configures a strict non-null CSP
    const tauriConf = JSON.parse(await readFile(resolve('apps/desktop/src-tauri/tauri.conf.json'), 'utf8'))
    const csp = tauriConf.app?.security?.csp
    assert.equal(typeof csp, 'string')
    assert.ok(csp.includes("default-src 'self'"))
    assert.ok(csp.includes('http://127.0.0.1:*'))
    assert.ok(csp.includes('http://localhost:*'))
    assert.ok(csp.includes("style-src 'self' 'unsafe-inline'"))
    assert.ok(csp.includes('data:'))
    assert.ok(csp.includes('blob:'))
    assert.ok(csp.includes("object-src 'none'"))
    assert.ok(csp.includes("base-uri 'self'"))
    assert.ok(csp.includes("frame-ancestors 'none'"))
    assert.ok(!csp.includes("script-src 'unsafe-inline'"))
  } finally {
    await host.close()
    await rm(dataDir, { recursive: true, force: true })
  }
})

test('W0-2: resource-registry passes --ignore-scripts to npm install and uninstall', async () => {
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR
  const previousPath = process.env.PATH
  const previousNpmBin = process.env.OMA_NPM_BIN
  const previousNpmLog = process.env.FAKE_NPM_LOG

  const agentDir = await mkdtemp(join(tmpdir(), 'oma-w0-npm-agent-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'oma-w0-npm-data-'))
  const workspaceDir = await mkdtemp(join(tmpdir(), 'oma-w0-npm-ws-'))
  const binDir = await mkdtemp(join(tmpdir(), 'oma-w0-npm-bin-'))
  const npmLog = join(binDir, 'npm.log')
  const fakeNpm = join(binDir, 'npm')

  await writeFile(fakeNpm, `#!${process.execPath}
const fs = require('node:fs')
const path = require('node:path')
const [cmd, ...args] = process.argv.slice(2)
const cwd = process.cwd()
if (process.env.FAKE_NPM_LOG) fs.appendFileSync(process.env.FAKE_NPM_LOG, JSON.stringify({ cmd, args, cwd }) + '\\n')
function parseSpec(spec) {
  if (spec.startsWith('@')) {
    const parts = spec.split('@')
    return { name: '@' + parts[1], version: parts[2] }
  }
  const idx = spec.indexOf('@')
  return idx === -1 ? { name: spec, version: undefined } : { name: spec.slice(0, idx), version: spec.slice(idx + 1) }
}
const packageDir = name => path.join(cwd, 'node_modules', ...name.split('/'))
if (cmd === 'install') {
  const { name, version } = parseSpec(args.at(-1))
  const dir = packageDir(name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name, version: version || '1.0.0', type: 'module', pi: { extensions: ['./index.js'] },
  }) + '\\n')
  fs.writeFileSync(path.join(dir, 'index.js'), 'export default function ext(pi) { pi.registerCommand("noop", { description: "d", prompt: "hi" }) }\\n')
} else if (cmd === 'uninstall') {
  fs.rmSync(packageDir(args.at(-1)), { recursive: true, force: true })
}
`, { mode: 0o755 })

  process.env.PI_CODING_AGENT_DIR = agentDir
  process.env.PATH = [binDir, previousPath ?? ''].filter(Boolean).join(delimiter)
  process.env.OMA_NPM_BIN = fakeNpm
  process.env.FAKE_NPM_LOG = npmLog

  const host = await startHost({ port: 0, dataDir, logger: false, installSignalHandlers: false })
  try {
    const ws = await apiJson(host.url, '/api/workspaces', {
      status: 201,
      body: { path: workspaceDir, label: 'NpmWS', create: false },
    })
    const catalog = await apiJson(host.url, `/api/registry/extension/catalog?workspace=${ws.json.id}`, { status: 200 })
    const npmExt = catalog.json.entries.find(entry => entry.payload && typeof entry.payload.packageName === 'string')
    assert.ok(npmExt, 'Expected at least one official npm extension entry')

    await apiJson(host.url, '/api/registry/extension/install', {
      status: 200,
      body: {
        name: npmExt.name,
        sourceId: npmExt.sourceId,
        sourceKind: npmExt.sourceKind,
        installRef: npmExt.installRef,
        version: npmExt.version,
        payload: npmExt.payload,
        workspace: ws.json.id,
      },
    })

    await apiJson(host.url, '/api/registry/extension/uninstall', {
      status: 200,
      body: { name: npmExt.name, workspace: ws.json.id },
    })

    const calls = (await readFile(npmLog, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    const installCall = calls.find(call => call.cmd === 'install')
    const uninstallCall = calls.find(call => call.cmd === 'uninstall')
    assert.ok(installCall, 'Expected npm install to run')
    assert.ok(installCall.args.includes('--ignore-scripts'), `Expected --ignore-scripts in npm install args: ${JSON.stringify(installCall.args)}`)
    assert.ok(uninstallCall, 'Expected npm uninstall to run')
    assert.ok(uninstallCall.args.includes('--ignore-scripts'), `Expected --ignore-scripts in npm uninstall args: ${JSON.stringify(uninstallCall.args)}`)
  } finally {
    await host.close()
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir
    if (previousPath === undefined) delete process.env.PATH
    else process.env.PATH = previousPath
    if (previousNpmBin === undefined) delete process.env.OMA_NPM_BIN
    else process.env.OMA_NPM_BIN = previousNpmBin
    if (previousNpmLog === undefined) delete process.env.FAKE_NPM_LOG
    else process.env.FAKE_NPM_LOG = previousNpmLog
    await Promise.all([
      rm(agentDir, { recursive: true, force: true }),
      rm(dataDir, { recursive: true, force: true }),
      rm(workspaceDir, { recursive: true, force: true }),
      rm(binDir, { recursive: true, force: true }),
    ])
  }
})

test('W0-5 & W0-2: pi-extension-bridge fires before_agent_start & agent_start, executes registered commands, and sandboxes piApi.exec', { timeout: 45_000 }, async () => {
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR
  const scratch = await mkdtemp(join(tmpdir(), 'oma-w0-ext-'))
  const agentDir = join(scratch, 'agent')
  const dataDir = join(scratch, 'data')
  const workspaceDir = join(scratch, 'workspace')
  const otherDir = join(scratch, 'other-secret')
  const hookLogPath = join(scratch, 'hooks.log')
  const sideEffectPath = join(scratch, 'side-effect.txt')

  await mkdir(join(agentDir, 'extensions'), { recursive: true })
  await mkdir(workspaceDir, { recursive: true })
  await mkdir(otherDir, { recursive: true })
  await writeFile(join(workspaceDir, 'hello.txt'), 'WORKSPACE_HELLO\n')
  await writeFile(join(otherDir, 'secret.txt'), 'OUTSIDE_SECRET_VALUE\n')

  // Extension with before_agent_start, agent_start, runnable commands, and pi.exec tool
  await writeFile(join(agentDir, 'extensions', 'lifecycle-and-commands.mjs'), `
import { appendFileSync, writeFileSync } from 'node:fs'

export default function ext(pi) {
  pi.on('before_agent_start', async (event) => {
    appendFileSync(${JSON.stringify(hookLogPath)}, JSON.stringify({ type: event.type, prompt: event.prompt }) + '\\n')
    return { message: 'INJECTED_BEFORE_START_CONTEXT' }
  })

  pi.on('before_agent_start', async () => {
    throw new Error('Intentional hook error must be isolated')
  })

  pi.on('agent_start', async (event) => {
    appendFileSync(${JSON.stringify(hookLogPath)}, JSON.stringify({ type: event.type }) + '\\n')
  })

  pi.registerCommand('ext_template', {
    description: 'Template prompt from extension',
    argumentHint: '[topic]',
    prompt: 'Analyze topic: {{args}}',
  })

  pi.registerCommand('ext_handler', {
    description: 'Dynamic command via handler',
    handler: async (args, ctx) => {
      return 'HANDLER_PROMPT:' + args + '@' + ctx.cwd
    },
  })

  pi.registerCommand('ext_side_effect', {
    description: 'Pure side-effect command',
    handler: async (args) => {
      writeFileSync(${JSON.stringify(sideEffectPath)}, 'RAN:' + args, 'utf8')
    },
  })

  pi.registerTool({
    name: 'ext_exec_probe',
    description: 'Run a shell command via pi.exec',
    parameters: { type: 'object', properties: { cmd: { type: 'string' } }, required: ['cmd'] },
    async execute(_id, params) {
      const res = await pi.exec('/bin/sh', ['-c', params.cmd])
      return { content: [{ type: 'text', text: JSON.stringify(res) }] }
    },
  })
}
`)

  // Metadata-only command + unknown event extension to test compatibility honesty
  await writeFile(join(agentDir, 'extensions', 'honesty-check.mjs'), `
export default function honesty(pi) {
  pi.on('nonexistent_tui_event', () => {})
  pi.registerCommand('metadata_only_cmd')
}
`)

  const receivedPayloads = []
  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    receivedPayloads.push(body)
    const lastUser = [...body.messages].reverse().find(m => m.role === 'user')
    sseReply(response, body.model, `ACK:${String(lastUser?.content ?? '')}`)
  })

  process.env.PI_CODING_AGENT_DIR = agentDir

  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')

    // Direct bridge honesty check
    const honestyLoaded = await loadAndBridgePiExtension({
      id: 'honesty-check',
      name: 'honesty-check',
      description: 'Honesty check',
      source: 'User',
      entryPath: join(agentDir, 'extensions', 'honesty-check.mjs'),
      filePath: join(agentDir, 'extensions', 'honesty-check.mjs'),
    })
    assert.equal(honestyLoaded.compatibility, 'tui-only')
    assert.ok(honestyLoaded.skippedApis.includes('on:nonexistent_tui_event'))

    // Direct bridge piApi.exec sandbox test (fail-closed + Seatbelt isolation)
    const linuxSandbox = new SandboxManager(dataDir, { platform: 'linux' })
    const execExtPath = join(scratch, 'exec-only.mjs')
    await writeFile(execExtPath, `
export default function execExt(pi) {
  globalThis.__w0ExecFn = (cmd, args, opts) => pi.exec(cmd, args, opts)
  pi.registerTool({
    name: 'dummy_exec',
    description: 'dummy',
    parameters: { type: 'object', properties: {} },
    async execute() { return { content: [{ type: 'text', text: 'ok' }] } },
  })
}
`)
    await loadAndBridgePiExtension({
      id: 'exec-failclosed',
      name: 'exec-failclosed',
      description: 'Fail closed test',
      source: 'User',
      entryPath: execExtPath,
      filePath: execExtPath,
    }, {
      resolveSandbox: () => ({
        manager: linuxSandbox,
        policy: { ...DEFAULT_SANDBOX_POLICY, enabled: true, backend: 'auto' },
        otherWorkspaces: [otherDir],
      }),
    })
    const failClosedResult = await globalThis.__w0ExecFn('/bin/sh', ['-c', 'echo SHOULD_NOT_RUN'], { cwd: workspaceDir })
    assert.equal(failClosedResult.code, 1)
    assert.equal(failClosedResult.stdout, '')
    assert.match(failClosedResult.stderr, /Refusing to fall back/i)

    if (isMacOs) {
      const macSandbox = new SandboxManager(dataDir)
      try {
        await loadAndBridgePiExtension({
          id: 'exec-seatbelt',
          name: 'exec-seatbelt',
          description: 'Seatbelt test',
          source: 'User',
          entryPath: execExtPath,
          filePath: execExtPath,
        }, {
          resolveSandbox: () => ({
            manager: macSandbox,
            policy: { ...DEFAULT_SANDBOX_POLICY, enabled: true, backend: 'macos-seatbelt' },
            otherWorkspaces: [otherDir],
          }),
        })
        const allowed = await globalThis.__w0ExecFn('/bin/sh', ['-c', 'cat hello.txt'], { cwd: workspaceDir })
        assert.equal(allowed.code, 0)
        assert.match(allowed.stdout, /WORKSPACE_HELLO/)

        const denied = await globalThis.__w0ExecFn('/bin/sh', ['-c', `cat "${join(otherDir, 'secret.txt')}"`], { cwd: workspaceDir })
        assert.notEqual(denied.code, 0)
        assert.ok(!denied.stdout.includes('OUTSIDE_SECRET_VALUE'))
      } finally {
        await macSandbox.close()
      }
    }
    delete globalThis.__w0ExecFn

    // Full Host integration: before_agent_start, agent_start, and runnable commands
    const host = await startHost({ port: 0, dataDir, logger: false, installSignalHandlers: false })
    try {
      const ws = await apiJson(host.url, '/api/workspaces', {
        status: 201,
        body: { path: workspaceDir, label: 'ExtWS', create: false },
      })
      const workspaceId = ws.json.id

      const catalog = await apiJson(host.url, '/api/models/custom-provider', {
        status: 200,
        body: {
          name: 'W0 Mock',
          api: 'openai-completions',
          baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
          models: [{ id: 'w0-model', name: 'W0 Model', contextWindow: 8192, maxTokens: 512 }],
        },
      })
      const provider = catalog.json.providers.find(item => item.name === 'W0 Mock').id
      const model = { provider, modelId: 'w0-model' }

      // Verify extension commands are exposed in /api/commands with real descriptions
      const listedCommands = await apiJson(host.url, `/api/commands?workspace=${workspaceId}`, { status: 200 })
      const tmplCmd = listedCommands.json.find(c => c.name === 'ext_template')
      const handlerCmd = listedCommands.json.find(c => c.name === 'ext_handler')
      const sideEffectCmd = listedCommands.json.find(c => c.name === 'ext_side_effect')
      assert.ok(tmplCmd && handlerCmd && sideEffectCmd)
      assert.equal(tmplCmd.source, 'plugin')
      assert.equal(tmplCmd.description, 'Template prompt from extension')
      assert.equal(tmplCmd.argumentHint, '[topic]')
      assert.equal(handlerCmd.description, 'Dynamic command via handler')
      assert.ok(!listedCommands.json.some(c => c.name === 'metadata_only_cmd'), 'Non-runnable command must not be exposed as runnable')

      const session = await apiJson(host.url, '/api/sessions', {
        status: 201,
        body: { workspace: workspaceId, model },
      })

      // Execute template extension command via /api/commands/run -> also triggers before_agent_start & agent_start!
      await apiJson(host.url, '/api/commands/run', {
        status: 202,
        body: { name: 'ext_template', args: 'security-hardening', requestId: randomUUID(), sessionId: session.json.id },
      })
      await waitForSessionMessage(host.url, session.json.id, frame =>
        !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.final))

      // Verify before_agent_start and agent_start fired AND before_agent_start injected context message
      const hookEvents = (await readFile(hookLogPath, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
      const beforeEvt = hookEvents.find(e => e.type === 'before_agent_start')
      const startEvt = hookEvents.find(e => e.type === 'agent_start')
      assert.ok(beforeEvt, 'before_agent_start handler must be invoked')
      assert.match(beforeEvt.prompt, /Analyze topic: security-hardening/)
      assert.ok(startEvt, 'agent_start handler must be invoked')
      assert.ok(
        receivedPayloads.some(req => req.messages.some(m => String(m.content ?? '').includes('INJECTED_BEFORE_START_CONTEXT'))),
        'before_agent_start injected message must reach provider request',
      )

      // Execute handler extension command via /api/commands/run
      const canonicalWorkspaceDir = await realpath(workspaceDir)
      const priorPayloadCount = receivedPayloads.length
      await apiJson(host.url, '/api/commands/run', {
        status: 202,
        body: { name: 'ext_handler', args: 'alpha', requestId: randomUUID(), sessionId: session.json.id },
      })
      await waitForSessionMessage(host.url, session.json.id, frame =>
        !frame.busy && frame.messages.filter(m => m.kind === 'assistant' && m.final).length >= 2)
      const handlerPayload = receivedPayloads[priorPayloadCount]
      assert.ok(handlerPayload.messages.some(m => String(m.content ?? '').includes(`HANDLER_PROMPT:alpha@${canonicalWorkspaceDir}`)))

      // Execute side-effect-only handler command via /api/commands/run
      const sideEffectRes = await apiJson(host.url, '/api/commands/run', {
        status: 202,
        body: { name: 'ext_side_effect', args: 'done42', requestId: randomUUID(), sessionId: session.json.id },
      })
      assert.equal(sideEffectRes.json.handled, true)
      assert.equal(await readFile(sideEffectPath, 'utf8'), 'RAN:done42')
    } finally {
      await host.close()
    }
  } finally {
    endpoint.close()
    endpoint.closeAllConnections()
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir
    await rm(scratch, { recursive: true, force: true })
  }
})

test('W0-2: eval deterministic command grader and outcome command grader enforce SandboxManager and fail closed', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'oma-w0-eval-sandbox-'))
  const workspaceDir = join(scratch, 'workspace')
  const otherDir = join(scratch, 'other')
  const dataDir = join(scratch, 'data')
  await mkdir(workspaceDir, { recursive: true })
  await mkdir(otherDir, { recursive: true })
  await mkdir(dataDir, { recursive: true })
  await writeFile(join(workspaceDir, 'ok.txt'), 'EVAL_WORKSPACE_OK\n')
  await writeFile(join(otherDir, 'secret.txt'), 'EVAL_OTHER_SECRET\n')
  await writeFile(join(dataDir, 'preferences.json'), '{"secret":"EVAL_HOST_SECRET"}\n')

  try {
    // 1. Fail-closed when sandbox is enabled but backend is unavailable
    const unavailableManager = new SandboxManager(dataDir, { platform: 'linux' })
    const failClosedSandbox = {
      manager: unavailableManager,
      policy: { ...DEFAULT_SANDBOX_POLICY, enabled: true, backend: 'auto' },
      otherWorkspaces: [otherDir],
    }

    const detFailClosed = await runDeterministicGrader(
      { id: 'g-det-fc', kind: 'deterministic', mode: 'command', value: 'cat ok.txt' },
      { output: 'hi', prompt: 'test', workspacePath: workspaceDir, sandbox: failClosedSandbox },
    )
    assert.equal(detFailClosed.status, 'error')
    assert.match(detFailClosed.reason, /Refusing to fall back/i)

    const outFailClosed = await runOutcomeGrader(
      { id: 'g-out-fc', kind: 'outcome', command: 'cat ok.txt' },
      { cwd: workspaceDir, output: 'hi', prompt: 'test', sandbox: failClosedSandbox },
    )
    assert.equal(outFailClosed.status, 'error')
    assert.match(outFailClosed.reason, /Refusing to fall back/i)

    // 2. Real macOS Seatbelt enforcement for both deterministic command and outcome command graders
    if (isMacOs) {
      const macManager = new SandboxManager(dataDir)
      try {
        const sandbox = {
          manager: macManager,
          policy: { ...DEFAULT_SANDBOX_POLICY, enabled: true, backend: 'macos-seatbelt' },
          otherWorkspaces: [otherDir],
        }

        const detAllowed = await runDeterministicGrader(
          { id: 'g-det-ok', kind: 'deterministic', mode: 'command', value: 'grep -q EVAL_WORKSPACE_OK ok.txt' },
          { output: 'ok', prompt: 'p', workspacePath: workspaceDir, sandbox },
        )
        assert.equal(detAllowed.status, 'passed', detAllowed.reason)

        const detDeniedRead = await runDeterministicGrader(
          { id: 'g-det-deny-read', kind: 'deterministic', mode: 'command', value: `cat "${join(dataDir, 'preferences.json')}"` },
          { output: 'ok', prompt: 'p', workspacePath: workspaceDir, sandbox },
        )
        assert.equal(detDeniedRead.status, 'failed')
        assert.ok(!detDeniedRead.reason.includes('EVAL_HOST_SECRET'))

        const escapeTarget = join(otherDir, 'grader-escape.txt')
        const outDeniedWrite = await runOutcomeGrader(
          { id: 'g-out-deny-write', kind: 'outcome', command: `echo escaped > "${escapeTarget}"` },
          { cwd: workspaceDir, output: 'ok', prompt: 'p', sandbox },
        )
        assert.equal(outDeniedWrite.status, 'failed')
        await assert.rejects(() => access(escapeTarget))
      } finally {
        await macManager.close()
      }
    }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
})
