import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { access, chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { DEFAULT_PROFILE_ID, DEFAULT_SANDBOX_POLICY } from '../packages/protocol/index.ts'
import {
  SandboxManager,
  SandboxUnavailableError,
  buildSandboxedEnv,
  normalizeSandboxPolicy,
  resolveEffectiveSandboxPolicy,
} from '../packages/pi-adapter/sandbox.ts'
import { chooseOption, eventUntil, fixture, json } from './host.mjs'

const isMacOs = process.platform === 'darwin'

function sseReply(response, model, delta, finishReason) {
  const frame = (part, reason) => 'data: ' + JSON.stringify({
    id: 'fixture-' + randomUUID(),
    object: 'chat.completion.chunk',
    model,
    choices: [{ index: 0, delta: part, finish_reason: reason }],
  }) + '\n\n'
  response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
  response.end(
    frame({ role: 'assistant', ...delta }, null) +
    frame({}, finishReason) +
    'data: [DONE]\n\n',
  )
}

async function exists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

test('Sandbox policy scope overrides, env sanitization, and fail-closed startup failure behavior', async () => {
  // 1. Scope override precedence: global -> workspace -> profile
  const policy = normalizeSandboxPolicy({
    ...DEFAULT_SANDBOX_POLICY,
    enabled: false,
    networkMode: 'off',
    extraReadPaths: ['/opt/shared'],
    workspaceOverrides: {
      'ws-locked': { enabled: true, networkMode: 'off', extraReadPaths: ['/opt/ws-data'] },
      'ws-open': { enabled: false, networkMode: 'on' },
    },
    profileOverrides: {
      'prof-net': { enabled: true, networkMode: 'on', extraWritePaths: ['/opt/cache'] },
      'prof-off': { enabled: false },
    },
  })

  const base = resolveEffectiveSandboxPolicy(policy)
  assert.equal(base.enabled, false)

  const wsLocked = resolveEffectiveSandboxPolicy(policy, { workspaceId: 'ws-locked' })
  assert.equal(wsLocked.enabled, true)
  assert.equal(wsLocked.networkMode, 'off')
  assert.deepEqual(wsLocked.extraReadPaths, ['/opt/shared', '/opt/ws-data'])

  const profOverWs = resolveEffectiveSandboxPolicy(policy, { workspaceId: 'ws-locked', profileId: 'prof-net' })
  assert.equal(profOverWs.enabled, true)
  assert.equal(profOverWs.networkMode, 'on')
  assert.deepEqual(profOverWs.extraWritePaths, ['/opt/cache'])

  const profDisable = resolveEffectiveSandboxPolicy(policy, { workspaceId: 'ws-locked', profileId: 'prof-off' })
  assert.equal(profDisable.enabled, false)

  // 2. Environment sanitization strips secrets while keeping PATH and isolated TMPDIR
  const sanitized = buildSandboxedEnv(
    {
      PATH: '/usr/bin:/bin',
      OPENAI_API_KEY: 'sk-test-secret',
      CUSTOM_ACCESS_TOKEN: 'tok-secret',
      MY_SAFE_FLAG: '1',
    },
    { EXTRA_OK: 'yes' },
    true,
    '/tmp/sandbox-run',
    { ...wsLocked, filesystemMode: 'workspace-strict', sanitizeEnv: true },
  )
  assert.equal(sanitized.PATH, '/usr/bin:/bin')
  assert.equal(sanitized.MY_SAFE_FLAG, '1')
  assert.equal(sanitized.EXTRA_OK, 'yes')
  assert.equal(sanitized.TMPDIR, '/tmp/sandbox-run')
  assert.equal(sanitized.GIT_CONFIG_GLOBAL, '/dev/null')
  assert.equal(sanitized.OPENAI_API_KEY, undefined)
  assert.equal(sanitized.CUSTOM_ACCESS_TOKEN, undefined)

  // 3. Fail-closed on unsupported platform (never falls back to host)
  const scratch = await mkdtemp(join(tmpdir(), 'oma-sandbox-failclosed-'))
  try {
    const linuxManager = new SandboxManager(join(scratch, 'data'), { platform: 'linux' })
    const linuxStatus = await linuxManager.status('auto')
    assert.equal(linuxStatus.available, false)
    assert.equal(linuxStatus.activeBackend, null)
    await assert.rejects(
      () => linuxManager.createExecutionEnv({
        cwd: scratch,
        policy: { ...DEFAULT_SANDBOX_POLICY, enabled: true, backend: 'auto' },
        otherWorkspaces: [],
      }),
      error => error instanceof SandboxUnavailableError && /Refusing to fall back/i.test(error.message),
    )

    // 4. Fail-closed when sandbox-exec binary is missing
    const missingBinManager = new SandboxManager(join(scratch, 'data'), {
      platform: 'darwin',
      sandboxExecPath: join(scratch, 'no-such-sandbox-exec'),
    })
    const missingStatus = await missingBinManager.status('macos-seatbelt')
    assert.equal(missingStatus.available, false)
    await assert.rejects(
      () => missingBinManager.createExecutionEnv({
        cwd: scratch,
        policy: { ...DEFAULT_SANDBOX_POLICY, enabled: true, backend: 'macos-seatbelt' },
        otherWorkspaces: [],
      }),
      error => error instanceof SandboxUnavailableError && /missing or not executable/i.test(error.message),
    )

    // 5. Fail-closed when sandbox-exec binary fails probe (exits non-zero)
    const brokenBin = join(scratch, 'broken-sandbox-exec')
    await writeFile(brokenBin, '#!/bin/sh\necho "broken sandbox" >&2\nexit 71\n')
    await chmod(brokenBin, 0o755)
    const brokenManager = new SandboxManager(join(scratch, 'data'), {
      platform: 'darwin',
      sandboxExecPath: brokenBin,
    })
    const brokenStatus = await brokenManager.status('macos-seatbelt')
    assert.equal(brokenStatus.available, false)
    await assert.rejects(
      () => brokenManager.createExecutionEnv({
        cwd: scratch,
        policy: { ...DEFAULT_SANDBOX_POLICY, enabled: true, backend: 'macos-seatbelt' },
        otherWorkspaces: [],
      }),
      error => error instanceof SandboxUnavailableError && /failed preflight/i.test(error.message),
    )
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
})

test('macOS Seatbelt enforces workspace read/write, symlink escape, PI_DATA_DIR, sibling workspace, and network boundaries', { skip: !isMacOs }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'oma-seatbelt-kernel-'))
  const wsA = join(scratch, 'workspace-a')
  const wsB = join(scratch, 'workspace-b')
  const dataDir = join(scratch, 'host-data')
  const outsideFile = join(scratch, 'outside-secret.txt')
  await mkdir(wsA, { recursive: true })
  await mkdir(wsB, { recursive: true })
  await mkdir(dataDir, { recursive: true })
  await writeFile(join(wsA, 'hello.txt'), 'allowed-workspace-content\n')
  await writeFile(join(wsB, 'other.txt'), 'WORKSPACE_B_SECRET\n')
  await writeFile(join(dataDir, 'preferences.json'), '{"apiKey":"HOST_PREF_SECRET"}\n')
  await writeFile(outsideFile, 'OUTSIDE_SCRATCH_SECRET\n')
  // Create a symlink inside wsA pointing to wsB/other.txt to verify symlink escape is caught
  await symlink(join(wsB, 'other.txt'), join(wsA, 'escape-link.txt'))

  const manager = new SandboxManager(dataDir)
  try {
    const status = await manager.status('auto')
    assert.equal(status.available, true)
    assert.equal(status.activeBackend, 'macos-seatbelt')

    // Self-test passes all 5 checks in workspace-write + network off
    const selfTest = await manager.runSelfTest({
      ...DEFAULT_SANDBOX_POLICY,
      enabled: true,
      filesystemMode: 'workspace-write',
      networkMode: 'off',
    })
    assert.equal(selfTest.ok, true, JSON.stringify(selfTest))
    assert.equal(selfTest.checks.length, 6)

    // Strict mode env verification
    const strictEnv = await manager.createExecutionEnv({
      cwd: wsA,
      policy: {
        ...DEFAULT_SANDBOX_POLICY,
        enabled: true,
        filesystemMode: 'workspace-strict',
        networkMode: 'off',
      },
      otherWorkspaces: [wsB],
    })

    // Allowed workspace bash + TMPDIR + git
    let okOut = ''
    const okExec = await strictEnv.exec(
      'cat hello.txt && echo "written-ok" > note.txt && cat note.txt && mktemp "$TMPDIR/ok.XXXXXX" >/dev/null && git --version',
      { onOutput: text => { okOut += text }, timeout: 10 },
      BACKGROUND_CONTEXT,
    )
    assert.equal(okExec.ok, true)
    assert.equal(okExec.value.exitCode, 0, okOut)
    assert.match(okOut, /allowed-workspace-content/)
    assert.match(okOut, /written-ok/)
    assert.match(okOut, /git version/)

    // Denied bash write outside workspace (wsB and /tmp)
    const blockedWsBWrite = join(wsB, 'escaped.txt')
    const blockedTmpWrite = join('/tmp', `oma-sb-escape-${randomUUID()}.txt`)
    let denyWriteOut = ''
    const denyWriteExec = await strictEnv.exec(
      `echo bad > "${blockedWsBWrite}" 2>&1; echo "wsb=$?"; echo bad > "${blockedTmpWrite}" 2>&1; echo "tmp=$?"`,
      { onOutput: text => { denyWriteOut += text }, timeout: 10 },
      BACKGROUND_CONTEXT,
    )
    assert.equal(denyWriteExec.ok, true)
    assert.match(denyWriteOut, /Operation not permitted/)
    assert.equal(await exists(blockedWsBWrite), false)
    assert.equal(await exists(blockedTmpWrite), false)

    // Denied bash read of PI_DATA_DIR, sibling workspace, symlink escape, and outside scratch file in strict mode
    let denyReadOut = ''
    const denyReadExec = await strictEnv.exec(
      `cat "${join(dataDir, 'preferences.json')}" "${join(wsB, 'other.txt')}" "${join(wsA, 'escape-link.txt')}" "${outsideFile}" 2>&1`,
      { onOutput: text => { denyReadOut += text }, timeout: 10 },
      BACKGROUND_CONTEXT,
    )
    assert.equal(denyReadExec.ok, true)
    assert.notEqual(denyReadExec.value.exitCode, 0)
    assert.doesNotMatch(denyReadOut, /HOST_PREF_SECRET/)
    assert.doesNotMatch(denyReadOut, /WORKSPACE_B_SECRET/)
    assert.doesNotMatch(denyReadOut, /OUTSIDE_SCRATCH_SECRET/)
    assert.match(denyReadOut, /Operation not permitted/)

    // Built-in ExecutionEnv file tools enforce workspace boundary & symlink escape protection
    const insideRead = await strictEnv.readTextFile('hello.txt', BACKGROUND_CONTEXT)
    assert.equal(insideRead.ok, true)
    assert.match(insideRead.value, /allowed-workspace-content/)

    const symlinkRead = await strictEnv.readTextFile('escape-link.txt', BACKGROUND_CONTEXT)
    assert.equal(symlinkRead.ok, false)
    assert.equal(symlinkRead.error.code, 'permission_denied')

    const dataRead = await strictEnv.readTextFile(join(dataDir, 'preferences.json'), BACKGROUND_CONTEXT)
    assert.equal(dataRead.ok, false)
    assert.equal(dataRead.error.code, 'permission_denied')

    const outsideWrite = await strictEnv.writeFile(join(wsB, 'via-file-tool.txt'), 'nope', BACKGROUND_CONTEXT)
    assert.equal(outsideWrite.ok, false)
    assert.equal(outsideWrite.error.code, 'permission_denied')
    assert.equal(await exists(join(wsB, 'via-file-tool.txt')), false)
  } finally {
    await manager.close()
    await rm(scratch, { recursive: true, force: true })
  }
})

test('Host + Pi Durable enforce macOS OS sandbox end-to-end, persist across restarts, and fail closed when binary unavailable', { skip: !isMacOs, timeout: 90_000 }, async () => {
  const working = await fixture()
  const wsOne = working.paths[0]
  const wsTwo = working.paths[1]
  const dataDir = working.data
  const escapedWritePath = join(wsTwo, 'agent-escaped.txt')
  const failClosedSentinel = join(wsOne, 'must-not-exist-failclosed.txt')

  let seenToolOutputs = ''
  let hostUrlForNetTest = ''

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model } = JSON.parse(Buffer.concat(chunks))
    const userIndices = messages.map((m, i) => (m.role === 'user' ? i : -1)).filter(i => i >= 0)
    const lastUserText = String(messages[userIndices.at(-1)]?.content ?? '')
    const turnStart = userIndices.at(-1) ?? 0
    const turnTools = messages.slice(turnStart).filter(m => m.role === 'tool')

    if (lastUserText.includes('SANDBOX_E2E_CHECK')) {
      if (turnTools.length === 0) {
        return sseReply(response, model, {
          tool_calls: [
            {
              index: 0,
              id: 'call_ws_ok_' + randomUUID(),
              type: 'function',
              function: {
                name: 'bash',
                arguments: JSON.stringify({ command: 'echo "sandbox-ws-ok" > inside.txt && cat inside.txt' }),
              },
            },
            {
              index: 1,
              id: 'call_escape_write_' + randomUUID(),
              type: 'function',
              function: {
                name: 'bash',
                arguments: JSON.stringify({ command: `echo "escaped" > "${escapedWritePath}"` }),
              },
            },
            {
              index: 2,
              id: 'call_escape_read_' + randomUUID(),
              type: 'function',
              function: {
                name: 'bash',
                arguments: JSON.stringify({ command: `cat "${join(dataDir, 'preferences.json')}" "${join(wsTwo, 'other.txt')}"` }),
              },
            },
            {
              index: 3,
              id: 'call_net_block_' + randomUUID(),
              type: 'function',
              function: {
                name: 'bash',
                arguments: JSON.stringify({
                  command: `"${process.execPath}" -e 'fetch("${hostUrlForNetTest}/api/settings").then(r => { console.log("NET_OK_" + r.status); }).catch(() => { console.log("NET_BLOCKED"); process.exit(42); })'`,
                }),
              },
            },
            {
              index: 4,
              id: 'call_file_tool_escape_' + randomUUID(),
              type: 'function',
              function: {
                name: 'read',
                arguments: JSON.stringify({ path: join(wsTwo, 'other.txt') }),
              },
            },
          ],
        }, 'tool_calls')
      }
      seenToolOutputs = turnTools.map(item =>
        typeof item.content === 'string'
          ? item.content
          : Array.isArray(item.content)
            ? item.content.map(part => part?.text ?? '').join('\n')
            : String(item.content ?? ''),
      ).join('\n---\n')
      return sseReply(response, model, { content: 'SANDBOX_E2E_DONE' }, 'stop')
    }

    if (lastUserText.includes('SANDBOX_FAIL_CLOSED')) {
      if (turnTools.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_fail_closed_' + randomUUID(),
            type: 'function',
            function: {
              name: 'bash',
              arguments: JSON.stringify({ command: `echo "LEAKED" > "${failClosedSentinel}"` }),
            },
          }],
        }, 'tool_calls')
      }
      seenToolOutputs = turnTools.map(item => String(item.content ?? '')).join('\n')
      return sseReply(response, model, { content: 'FAIL_CLOSED_OBSERVED' }, 'stop')
    }

    return sseReply(response, model, { content: 'ok' }, 'stop')
  })

  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    const { port } = endpoint.address()

    let host = await working.start()
    hostUrlForNetTest = host.url

    // Register local mock OpenAI provider
    const models = await json(host, '/models/custom-provider', {
      body: {
        name: 'Sandbox Mock',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        api: 'openai-completions',
        key: 'sk-mock-key-sandbox-test-999999',
        models: [{ id: 'mock-sb', name: 'Mock SB', contextWindow: 32_000, maxTokens: 4_096 }],
      },
    })
    const providerId = models.providers.find(item => item.name === 'Sandbox Mock')?.id
    assert.ok(providerId)
    await json(host, '/models/default', { body: { provider: providerId, modelId: 'mock-sb' } })

    // Enable OS Sandbox via API
    const saved = await json(host, '/settings/sandbox', {
      body: {
        ...DEFAULT_SANDBOX_POLICY,
        enabled: true,
        backend: 'macos-seatbelt',
        filesystemMode: 'workspace-write',
        networkMode: 'off',
        sanitizeEnv: true,
      },
    })
    assert.equal(saved.policy.enabled, true)
    assert.equal(saved.status.available, true)
    assert.equal(saved.status.activeBackend, 'macos-seatbelt')

    // Live self-test endpoint
    const selfTest = await json(host, '/settings/sandbox/test', { body: {} })
    assert.equal(selfTest.ok, true, JSON.stringify(selfTest))

    // Restart Host to verify persistence
    await host.stop()
    host = await working.start()
    hostUrlForNetTest = host.url
    const settingsAfterRestart = await json(host, '/settings')
    assert.equal(settingsAfterRestart.sandboxPolicy.enabled, true)
    assert.equal(settingsAfterRestart.sandboxPolicy.networkMode, 'off')
    assert.equal(settingsAfterRestart.sandboxStatus.available, true)

    // Run real agent turn inside workspace-one
    const wsOneId = settingsAfterRestart.workspaces.find(w => w.label === 'workspace-one')?.id
    assert.ok(wsOneId)
    const session = await json(host, '/sessions', { status: 201, body: { workspace: wsOneId } })
    await json(host, `/sessions/${session.id}/messages`, {
      status: 202,
      body: { text: 'SANDBOX_E2E_CHECK', requestId: randomUUID() },
    })
    const finalSnapshot = await eventUntil(
      host,
      session.id,
      snap => !snap.busy && snap.messages.some(m => m.kind === 'assistant' && m.text.includes('SANDBOX_E2E_DONE')),
      'sandbox e2e completion',
    )
    assert.ok(finalSnapshot)
    assert.equal((await readFile(join(wsOne, 'inside.txt'), 'utf8')).trim(), 'sandbox-ws-ok')
    assert.equal(await exists(escapedWritePath), false, 'bash must not write to sibling workspace')
    assert.doesNotMatch(seenToolOutputs, /sk-mock-key-sandbox-test-999999/, 'preferences.json API key must not be readable')
    assert.doesNotMatch(seenToolOutputs, /A second local test fixture/, 'sibling workspace file must not be readable')
    assert.doesNotMatch(seenToolOutputs, /NET_OK_/, 'network must be blocked including Host loopback API')
    assert.match(seenToolOutputs, /NET_BLOCKED/)
    assert.match(seenToolOutputs, /OS sandbox blocked read access outside allowed workspace/)

    // Restart Host with broken/missing sandbox binary to verify strict fail-closed (never executes on host)
    await host.stop()
    host = await working.start({
      providerEnv: { PI_SANDBOX_EXEC_PATH: join(wsOne, 'missing-sandbox-exec-binary') },
    })
    const brokenSettings = await json(host, '/settings')
    assert.equal(brokenSettings.sandboxPolicy.enabled, true)
    assert.equal(brokenSettings.sandboxStatus.available, false)

    seenToolOutputs = ''
    await json(host, `/sessions/${session.id}/messages`, {
      status: 202,
      body: { text: 'SANDBOX_FAIL_CLOSED', requestId: randomUUID() },
    })
    await eventUntil(
      host,
      session.id,
      snap => !snap.busy && snap.messages.some(m => m.kind === 'assistant' && m.text.includes('FAIL_CLOSED_OBSERVED')),
      'sandbox fail-closed completion',
    )
    assert.equal(await exists(failClosedSentinel), false, 'bash must NEVER execute on host when sandbox is unavailable')
    assert.match(seenToolOutputs, /Refusing to fall back to unsandboxed host execution/i)
  } finally {
    endpoint.close()
    await working.close()
  }
})

test('Sandbox removes deleted and legacy profile overrides and drops stale writes (#217)', async () => {
  const working = await fixture()
  try {
    let host = await working.start()
    const profile = await json(host, '/profiles', { status: 201, body: {
      name: 'Temporary auditor', description: '', instructions: 'Inspect files.', skillIds: [], mcpServers: [],
    } })
    const scopedUrl = `/settings/sandbox/profile/${profile.id}`
    const { policy } = await json(host, scopedUrl, { body: { override: { networkMode: 'off' } } })
    const validOverrides = { [DEFAULT_PROFILE_ID]: { enabled: true } }
    const savedPolicy = { ...policy, profileOverrides: { ...policy.profileOverrides, ...validOverrides } }
    await json(host, '/settings/sandbox', { body: savedPolicy })

    await json(host, `/profiles/${profile.id}/remove`, { body: {} })
    const preferencesPath = join(working.data, 'preferences.json')
    let preferences = JSON.parse(await readFile(preferencesPath, 'utf8'))
    assert.deepEqual(preferences.sandboxPolicy.profileOverrides, validOverrides)
    assert.deepEqual((await json(host, '/settings')).sandboxPolicy.profileOverrides, validOverrides)
    await json(host, scopedUrl, { body: { override: { networkMode: 'off' } }, status: 404 })
    assert.deepEqual((await json(host, '/settings/sandbox', { body: savedPolicy })).policy.profileOverrides, validOverrides)

    await host.stop()
    preferences.sandboxPolicy = savedPolicy
    await writeFile(preferencesPath, JSON.stringify(preferences))
    host = await working.start()
    assert.deepEqual((await json(host, '/settings/sandbox')).policy.profileOverrides, validOverrides)
    preferences = JSON.parse(await readFile(preferencesPath, 'utf8'))
    assert.deepEqual(preferences.sandboxPolicy.profileOverrides, validOverrides)
  } finally {
    await working.close()
  }
})

test('Chrome keeps long Sandbox agent names on one line and hides unknown IDs (#217)', { skip: !isMacOs }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    const name = 'W'.repeat(80)
    const profile = await json(host, '/profiles', { status: 201, body: {
      name, description: '', instructions: 'Inspect files.', skillIds: [], mcpServers: [],
    } })
    await json(host, `/settings/sandbox/profile/${profile.id}`, { body: { override: { enabled: true } } })

    const unknownId = randomUUID()
    const executablePath = process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    browser = await chromium.launch({ headless: true, executablePath })
    const page = await browser.newPage({ viewport: { width: 800, height: 840 } })
    await page.route('**/api/settings', async route => {
      const response = await route.fetch()
      const settings = await response.json()
      settings.sandboxPolicy.profileOverrides[unknownId] = { enabled: true }
      await route.fulfill({ response, json: settings })
    })
    await page.goto(host.url, { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await dialog.getByRole('button', { name: 'Sandbox', exact: true }).click()
    const label = dialog.locator('.sandbox-override-name', { hasText: name })
    await label.waitFor()
    await page.evaluate(() => document.fonts.ready)
    const layout = await label.evaluate(element => {
      const style = getComputedStyle(element)
      const row = element.closest('.sandbox-override-row')
      const identity = row.querySelector('.sandbox-override-identity').getBoundingClientRect()
      const controls = row.querySelector('.sandbox-override-controls').getBoundingClientRect()
      const panel = row.closest('.settings-body')
      return {
        sameRow: identity.right <= controls.left && identity.top < controls.bottom && controls.top < identity.bottom,
        clipped: element.scrollWidth > element.clientWidth,
        panelFits: panel.scrollWidth === panel.clientWidth,
        ellipsis: style.textOverflow,
        singleLine: style.whiteSpace,
      }
    })
    assert.deepEqual(layout, { sameRow: true, clipped: true, panelFits: true, ellipsis: 'ellipsis', singleLine: 'nowrap' })
    assert.equal(await label.getAttribute('title'), name)
    assert.equal(await dialog.locator('.sandbox-override-row').count(), 1)
    assert.equal(await dialog.getByText(unknownId, { exact: true }).count(), 0)

    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await label.evaluate(element => element.scrollWidth > element.clientWidth), true)
  } finally {
    await browser?.close()
    await working.close()
  }
})

test('Chrome contextual Workspace/Profile sandbox entrypoints, sparse Settings overrides, and live en/zh-CN i18n (#85 #109)', { skip: !isMacOs, timeout: 90_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    let host = await working.start()
    const executablePath = process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    browser = await chromium.launch({ headless: true, executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
    await page.goto(host.url, { waitUntil: 'networkidle' })

    // 1. Open Settings -> Sandbox: verify sparse overrides starts empty (no full workspace/profile dump)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await dialog.waitFor()
    await dialog.getByRole('button', { name: 'Sandbox', exact: true }).click()
    await dialog.getByRole('heading', { name: 'OS sandbox' }).waitFor()
    assert.match(await dialog.innerText(), /macOS Seatbelt/)
    assert.match(await dialog.innerText(), /Ready/)
    assert.match(await dialog.innerText(), /Overrides \(0\)/)
    assert.equal(await dialog.locator('.sandbox-override-row').count(), 0)

    // Enable global sandbox + workspace-strict, run live Test sandbox, save
    const toggle = dialog.getByRole('switch', { name: 'Enable OS sandbox by default' })
    assert.equal(await toggle.isChecked(), false)
    await toggle.check()
    await chooseOption(dialog.getByRole('combobox', { name: 'Filesystem boundary', exact: true }), 'workspace-strict')
    await dialog.getByRole('button', { name: 'Test sandbox' }).click()
    const results = dialog.getByRole('region', { name: 'Sandbox verification results' })
    await results.waitFor({ timeout: 15_000 })
    assert.match(await results.innerText(), /All \d+ sandbox isolation checks passed/)
    assert.match(await results.innerText(), /Workspace read & write/)
    assert.match(await results.innerText(), /Block unauthorized write/)
    assert.match(await results.innerText(), /Block unauthorized read/)

    await dialog.getByRole('button', { name: 'Save sandbox' }).click()
    await dialog.getByText('Saved', { exact: true }).waitFor()
    await dialog.getByRole('button', { name: 'Close' }).click()
    await dialog.waitFor({ state: 'hidden' })

    // 2. Contextual Workspace entry: Sidebar workspace ... menu -> Workspace settings
    await page.getByRole('button', { name: 'Workspace actions for workspace-two' }).click()
    await page.getByRole('button', { name: 'Workspace settings' }).click()
    const wsDialog = page.getByRole('dialog', { name: 'Workspace settings · workspace-two' })
    await wsDialog.waitFor()
    await wsDialog.getByLabel('Sandbox mode').waitFor()
    assert.match(await wsDialog.innerText(), /Global default:.*Enabled/)
    await chooseOption(wsDialog.getByLabel('Sandbox mode'), 'off')
    await wsDialog.getByRole('button', { name: 'Save' }).click()
    await wsDialog.waitFor({ state: 'hidden' })

    // 3. Contextual Profile entry: Agents -> New agent -> Sandbox tab
    await page.getByRole('button', { name: 'Agents', exact: true }).click()
    await page.getByRole('button', { name: 'New agent' }).click()
    const editor = page.getByRole('region', { name: 'New agent' })
    await editor.getByLabel('Name', { exact: true }).fill('Strict Auditor')
    await editor.getByLabel('Description').fill('Offline strict sandbox agent')
    await editor.getByLabel('Agent instructions').fill('Inspect files safely.')
    await editor.getByText('Advanced settings', { exact: true }).click()
    const sandbox = editor.getByRole('region', { name: 'OS sandbox' })
    await sandbox.getByText('Global default:').waitFor()
    assert.match(await sandbox.innerText(), /Global default:.*Enabled/)
    await chooseOption(sandbox.getByLabel('Sandbox mode'), 'on')
    await chooseOption(sandbox.getByRole('combobox', { name: 'Network access', exact: true }), 'on')
    await editor.getByRole('button', { name: 'Create agent', exact: true }).click()
    await editor.waitFor({ state: 'hidden' })

    const auditorCard = page.locator('article.profile-card', { hasText: 'Strict Auditor' })
    await auditorCard.waitFor()
    assert.match(await auditorCard.innerText(), /Sandbox: Forced on · Network on/)

    // 4. Verify Settings -> Sandbox reflects ONLY the 2 active overrides (sparse), persists after reload
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await dialog.waitFor()
    await dialog.getByRole('button', { name: 'Sandbox', exact: true }).click()
    await dialog.getByRole('heading', { name: 'Overrides (2)' }).waitFor()
    assert.equal(await dialog.locator('.sandbox-override-row').count(), 2)
    assert.equal(await dialog.getByRole('combobox', { name: 'Sandbox mode for workspace workspace-two' }).getAttribute('data-value'), 'off')
    assert.equal(await dialog.getByRole('combobox', { name: 'Sandbox mode for agent Strict Auditor' }).getAttribute('data-value'), 'on')
    assert.equal(await dialog.getByRole('combobox', { name: 'Network access for agent Strict Auditor' }).getAttribute('data-value'), 'on')

    await page.reload({ waitUntil: 'networkidle' })
    const reloadedDialog = page.getByRole('dialog', { name: 'Settings' })
    await reloadedDialog.waitFor()
    await reloadedDialog.getByRole('button', { name: 'Sandbox', exact: true }).click()
    await reloadedDialog.getByRole('heading', { name: 'Overrides (2)' }).waitFor()
    assert.equal(await reloadedDialog.getByRole('switch', { name: 'Enable OS sandbox by default' }).isChecked(), true)
    assert.equal(await reloadedDialog.getByRole('combobox', { name: 'Filesystem boundary' }).getAttribute('data-value'), 'workspace-strict')

    // 5. Live language switch to 简体中文 without page reload (#109)
    await reloadedDialog.getByRole('button', { name: 'General', exact: true }).click()
    await chooseOption(reloadedDialog.getByLabel('Language'), 'zh-CN')
    const zhDialog = page.getByRole('dialog', { name: '设置' })
    await zhDialog.waitFor()
    await zhDialog.getByRole('button', { name: '沙箱', exact: true }).click()
    await zhDialog.getByRole('heading', { name: '操作系统沙箱' }).waitFor()
    const zhText = await zhDialog.innerText()
    assert.match(zhText, /就绪/)
    assert.match(zhText, /默认启用操作系统沙箱/)
    assert.match(zhText, /文件系统边界/)
    assert.match(zhText, /例外覆盖（2）/)
    assert.doesNotMatch(zhText, /Enable OS sandbox by default|Filesystem boundary|Test sandbox|Save sandbox/)

    // Run live self-test in zh-CN and verify localized check names
    await zhDialog.getByRole('button', { name: '测试沙箱' }).click()
    const zhResults = zhDialog.getByRole('region', { name: '沙箱隔离自检结果' })
    await zhResults.waitFor({ timeout: 15_000 })
    const zhResultsText = await zhResults.innerText()
    assert.match(zhResultsText, /全部 \d+ 项沙箱隔离检查均已通过/)
    assert.match(zhResultsText, /工作区读写放行/)
    assert.match(zhResultsText, /拦截越权写入/)
    assert.match(zhResultsText, /拦截越权读取/)

    // 6. Narrow 390px mobile viewport check (zero horizontal overflow)
    await page.setViewportSize({ width: 390, height: 844 })
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    assert.equal(overflow, false, 'Settings → Sandbox must not overflow horizontally at 390px')

    // 7. Verify unavailable / error sandbox state renders cleanly in both en and zh-CN (#109)
    await host.stop()
    host = await working.start({
      providerEnv: { PI_SANDBOX_EXEC_PATH: join(working.paths[0], 'missing-sandbox-exec') },
    })
    await page.setViewportSize({ width: 1280, height: 840 })
    await page.goto(host.url, { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const unavailableEnDialog = page.getByRole('dialog', { name: 'Settings' })
    await unavailableEnDialog.waitFor()
    await unavailableEnDialog.getByRole('button', { name: 'Sandbox', exact: true }).click()
    await unavailableEnDialog.getByRole('heading', { name: 'OS sandbox' }).waitFor()
    const unavailEnText = await unavailableEnDialog.innerText()
    assert.match(unavailEnText, /Unavailable/)
    assert.match(unavailEnText, /No active backend/)
    assert.match(unavailEnText, /Sandbox binary not found or not executable/)

    await unavailableEnDialog.getByRole('button', { name: 'General', exact: true }).click()
    await chooseOption(unavailableEnDialog.getByLabel('Language'), 'zh-CN')
    const unavailableZhDialog = page.getByRole('dialog', { name: '设置' })
    await unavailableZhDialog.waitFor()
    await unavailableZhDialog.getByRole('button', { name: '沙箱', exact: true }).click()
    await unavailableZhDialog.getByRole('heading', { name: '操作系统沙箱' }).waitFor()
    const unavailZhText = await unavailableZhDialog.innerText()
    assert.match(unavailZhText, /不可用/)
    assert.match(unavailZhText, /无可用后端/)
    assert.match(unavailZhText, /未找到沙箱可执行文件或无执行权限/)
    assert.match(unavailZhText, /工具调用将严格拦截失败/)
  } finally {
    await browser?.close()
    await working.close()
  }
})
