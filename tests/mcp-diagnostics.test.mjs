import { strict as assert } from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { listSkills } from '../apps/server/skills.ts'
import { resolveCliExecutable } from '../packages/pi-adapter/cli-path.ts'
import { openPi } from '../packages/pi-adapter/index.ts'
import { resolveMcpTimeouts } from '../packages/pi-adapter/mcp.ts'
import { configureModels } from '../packages/pi-adapter/models.ts'
import { openPreferences } from '../packages/pi-adapter/preferences.ts'
import { eventUntil, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

test('resolveMcpTimeouts honors timeouts above 30s in seconds or ms and raises stdio default', () => {
  assert.deepEqual(resolveMcpTimeouts('stdio'), { requestTimeoutMs: 30_000, connectTimeoutMs: 60_000 })
  assert.deepEqual(resolveMcpTimeouts('http'), { requestTimeoutMs: 30_000, connectTimeoutMs: 30_000 })
  assert.deepEqual(resolveMcpTimeouts('stdio', 45), { requestTimeoutMs: 45_000, connectTimeoutMs: 45_000 })
  assert.deepEqual(resolveMcpTimeouts('stdio', 45_000), { requestTimeoutMs: 45_000, connectTimeoutMs: 45_000 })
  assert.deepEqual(resolveMcpTimeouts('stdio', 120_000), { requestTimeoutMs: 120_000, connectTimeoutMs: 120_000 })
})

test('MCP connection diagnostics distinguish timeout, ENOENT, and stderr exit with redaction', async () => {
  const temporary = await fixture()
  let pi
  try {
    await mkdir(temporary.data, { recursive: true })
    const store = await openPreferences(join(temporary.data, 'preferences.json'))
    const manager = await configureModels(store)
    const workspace = { id: 'ws-one', label: 'Workspace one', path: temporary.paths[0] }
    pi = await openPi(join(temporary.data, 'sessions.sqlite'), () => [workspace], true, manager, store, listSkills)

    const piMcpPath = join(temporary.data, 'pi-mcp.json')
    process.env.PI_MCP_CONFIG = piMcpPath
    await writeFile(piMcpPath, JSON.stringify({
      mcpServers: {
        slow_server: {
          command: process.execPath,
          args: ['-e', 'setTimeout(() => {}, 10000)'],
          timeout: 0.15,
        },
        long_timeout_ok: {
          command: process.execPath,
          args: [temporary.mcpScript, join(temporary.paths[0], 'example.txt')],
          timeout: 45_000,
        },
      },
    }))

    assert.deepEqual(await pi.mcp.ensureForServers(['slow_server']), { slow_server: false })
    const slowIssue = pi.mcp.issue('slow_server')
    assert.ok(slowIssue)
    assert.match(slowIssue, /timed out after 150ms/i)

    assert.deepEqual(await pi.mcp.ensureForServers(['long_timeout_ok']), { long_timeout_ok: true })

    assert.equal(await pi.mcp.add({
      name: 'missing_cmd',
      command: 'definitely-missing-mcp-binary-xyz',
      args: [],
      env: {},
    }), true)
    assert.deepEqual(await pi.mcp.ensureForServers(['missing_cmd']), { missing_cmd: false })
    assert.equal(pi.mcp.issue('missing_cmd'), 'Command not found: definitely-missing-mcp-binary-xyz')

    assert.equal(await pi.mcp.add({
      name: 'crash_stderr',
      command: process.execPath,
      args: ['-e', `process.stderr.write('Boot error token=' + process.env.API_TOKEN + ' ' + 'z'.repeat(400)); process.exit(2)`],
      env: { API_TOKEN: 'super-secret-value-123' },
    }), true)
    assert.deepEqual(await pi.mcp.ensureForServers(['crash_stderr']), { crash_stderr: false })
    const crashIssue = pi.mcp.issue('crash_stderr')
    assert.ok(crashIssue)
    assert.match(crashIssue, /closed before completing initialization/i)
    assert.match(crashIssue, /Boot error token=\[REDACTED\]/)
    assert.equal(crashIssue.includes('super-secret-value-123'), false)
    assert.ok(crashIssue.length <= 285)

    const listed = await pi.mcp.list()
    assert.equal(listed.servers.find(s => s.name === 'missing_cmd')?.issue, 'Command not found: definitely-missing-mcp-binary-xyz')
    assert.equal(listed.servers.find(s => s.name === 'crash_stderr')?.issue, crashIssue)
  } finally {
    delete process.env.PI_MCP_CONFIG
    await pi?.close()
    await temporary.close()
  }
})

test('Chrome shows mount diagnostics on the selected agent, not in the MCP catalog', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const host = await temporary.start()
    await json(host, '/mcp', {
      body: { transport: 'stdio', name: 'missing_bin', command: 'definitely-missing-mcp-binary-xyz', args: [], env: {} },
      status: 201,
    })
    const profile = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Broken MCP tester', description: '', instructions: 'Test', skillIds: [], mcpServers: ['missing_bin'] },
    })
    const [workspace] = await json(host, '/workspaces')
    await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, profile: profile.id } })

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url + '?page=plugins')
    await page.getByRole('tab', { name: 'MCP servers', exact: true }).click()

    const card = page.locator('.mcp-card').filter({ has: page.getByRole('heading', { name: 'missing_bin', exact: true }) })
    assert.doesNotMatch(await card.innerText(), /Command not found/)
    assert.equal(await card.getByRole('button', { name: /^(Connect|Disconnect)$/i }).count(), 0)
    await page.getByRole('button', { name: 'Agents', exact: true }).click()
    await page.getByRole('button', { name: 'Edit agent: Broken MCP tester', exact: true }).click()
    await page.getByRole('tab', { name: 'MCP', exact: true }).click()
    await page.getByText('missing_bin: Command not found: definitely-missing-mcp-binary-xyz', { exact: true }).waitFor()
  } finally {
    await browser?.close()
    await temporary.close()
  }
})

test('resolveCliExecutable discovers nvm binaries outside GUI PATH and prepends their bin dir for companion runtimes', async () => {
  const fakeHome = await mkdtemp(join(tmpdir(), 'pi-cli-path-'))
  try {
    const nvmBin = join(fakeHome, '.nvm', 'versions', 'node', 'v99.0.0', 'bin')
    await mkdir(nvmBin, { recursive: true })
    const fakeTool = join(nvmBin, 'demo-nvm-mcp')
    await writeFile(fakeTool, '#!/bin/sh\necho ok\n')
    await chmod(fakeTool, 0o755)

    const resolved = resolveCliExecutable('demo-nvm-mcp', {
      homeDir: fakeHome,
      env: { PATH: '/usr/bin:/bin', HOME: fakeHome },
    })
    assert.equal(resolved.found, true)
    assert.equal(resolved.resolvedPath, fakeTool)
    assert.equal(resolved.command, fakeTool)
    assert.equal(resolved.env.PATH.split(delimiter)[0], nvmBin)
  } finally {
    await rm(fakeHome, { recursive: true, force: true })
  }
})

test('MCP failure observability, fault isolation, BM25 search_tools, honest list_mcp_servers permissions, and child modelTools isolation (#220)', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  await mkdir(temporary.data, { recursive: true })
  await writeFile(temporary.mcpConfig, JSON.stringify({
    mcpServers: {
      healthy_pi: {
        command: process.execPath,
        args: [temporary.mcpScript, join(temporary.paths[0], 'example.txt')],
        env: { SECRET_ENV_DEMO: 'do-not-leak-secret-xyz' },
      },
      unmapped_pi: {
        command: process.execPath,
        args: [temporary.mcpScript, join(temporary.paths[1], 'other.txt')],
      },
      broken_pi: {
        command: 'definitely-missing-mcp-binary-220',
        args: [],
      },
    },
  }))

  const observed = {
    standardSystem: '',
    standardToolNames: [],
    standardResults: [],
    noListSystem: '',
    noListToolNames: [],
    noListResults: [],
    adminResults: [],
    childInitialTools: [],
    childResults: [],
  }
  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    const { messages, model } = body
    const sys = messages
      .filter(m => m.role === 'system' || m.role === 'developer')
      .map(m => typeof m.content === 'string' ? m.content : '')
      .join('\n')
    const tr = messages.filter(m => m.role === 'tool')
    const toolNames = (body.tools ?? []).map(t => t?.function?.name).filter(Boolean)
    const frame = (part, reason, extra = {}) => 'data: ' + JSON.stringify({
      id: 'fixture-' + randomUUID(),
      object: 'chat.completion.chunk',
      model,
      choices: [{ index: 0, delta: part, finish_reason: reason }],
      ...extra,
    }) + '\n\n'
    const sse = (delta, reason) => {
      response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
      response.end(frame({ role: 'assistant', ...delta }, null) + frame({}, reason, { usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } }) + 'data: [DONE]\n\n')
    }
    const callNext = (calls, doneText) => {
      if (tr.length < calls.length) {
        return sse({
          tool_calls: [{
            index: 0,
            id: `call_${tr.length}`,
            type: 'function',
            function: { name: calls[tr.length].name, arguments: JSON.stringify(calls[tr.length].args) },
          }],
        }, 'tool_calls')
      }
      return sse({ content: doneText }, 'stop')
    }

    if (sys.includes('CHILD_ISOLATION_MARKER')) {
      if (tr.length === 0) observed.childInitialTools = toolNames
      if (tr.length > 0) observed.childResults.push(String(tr[tr.length - 1].content ?? ''))
      return callNext([
        { name: 'search_tools', args: { query: 'read example file' } },
      ], 'CHILD_OK')
    }
    if (sys.includes('NO_LIST_MCP_MARKER')) {
      observed.noListSystem = sys
      observed.noListToolNames = toolNames
      if (tr.length > 0) observed.noListResults.push(String(tr[tr.length - 1].content ?? ''))
      return callNext([
        { name: 'search_tools', args: { query: 'quantum entanglement xyz' } },
      ], 'NO_LIST_OK')
    }
    if (sys.includes('ADMIN_MCP_MARKER')) {
      if (tr.length > 0) observed.adminResults.push(String(tr[tr.length - 1].content ?? ''))
      return callNext([
        { name: 'list_mcp_servers', args: { scope: 'all' } },
      ], 'ADMIN_OK')
    }
    if (sys.includes('STANDARD_MCP_MARKER')) {
      observed.standardSystem = sys
      observed.standardToolNames = toolNames
      if (tr.length > 0) observed.standardResults.push(String(tr[tr.length - 1].content ?? ''))
      return callNext([
        // 0: non-admin requesting scope="all" must be restricted to mapped servers only
        { name: 'list_mcp_servers', args: { scope: 'all' } },
        // 1: search_tools discovers healthy_pi despite broken_pi failing
        { name: 'search_tools', args: { query: 'read example file' } },
        // 2: searching again after loading reports already-active deferred MCP tool via BM25 (no read/bash noise)
        { name: 'search_tools', args: { query: 'read example file' } },
        // 3: unrelated query has no false-positive active tools, still notes broken_pi
        { name: 'search_tools', args: { query: 'quantum entanglement xyz' } },
        // 4: delegate to child AFTER parent loaded healthy_pi; child must NOT inherit parent's modelTools.add
        { name: 'delegate_agent', args: { agent: 'Child MCP Worker', task: 'Discover healthy_pi via search_tools.' } },
      ], 'STANDARD_OK')
    }
    return sse({ content: 'UNEXPECTED' }, 'stop')
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  try {
    const host = await temporary.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'MCP Mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'mock-mcp', name: 'Mock MCP', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'MCP Mock').id
    const model = { provider, modelId: 'mock-mcp' }
    const [workspace] = await json(host, '/workspaces')

    await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Child MCP Worker',
        description: '',
        instructions: 'CHILD_ISOLATION_MARKER',
        tools: ['read', 'search_tools'],
        skillIds: [],
        mcpServers: ['healthy_pi'],
      },
    })
    const standardProfile = await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'MCP 220 Tester',
        description: '',
        instructions: 'STANDARD_MCP_MARKER',
        tools: ['read', 'bash', 'grep', 'search_tools', 'list_mcp_servers', 'delegate_agent'],
        skillIds: [],
        mcpServers: ['healthy_pi', 'broken_pi'],
      },
    })
    const noListProfile = await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'No List MCP Tester',
        description: '',
        instructions: 'NO_LIST_MCP_MARKER',
        tools: ['read', 'search_tools'],
        skillIds: [],
        mcpServers: ['healthy_pi', 'broken_pi'],
      },
    })
    const adminProfile = await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Admin MCP Tester',
        description: '',
        instructions: 'ADMIN_MCP_MARKER',
        tools: ['read', 'get_agent', 'list_mcp_servers'],
        skillIds: [],
        mcpServers: ['healthy_pi'],
      },
    })

    // A. Standard profile: observability, scope restriction, BM25 active-deferred, and child modelTools isolation
    const s1 = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, profile: standardProfile.id, model } })
    await json(host, `/sessions/${s1.id}/messages`, { status: 202, body: { text: 'check mcp', requestId: randomUUID() } })
    const d1 = await eventUntil(host, s1.id, f => !f.busy && f.messages.some(m => m.kind === 'assistant'))
    assert.match(d1.messages.findLast(m => m.kind === 'assistant').text, /STANDARD_OK/)

    assert.match(observed.standardSystem, /broken_pi: CONNECT_FAILED \(Command not found: definitely-missing-mcp-binary-220\)/)
    assert.match(observed.standardSystem, /call list_mcp_servers to inspect status/)
    assert.equal(observed.standardSystem.includes('do-not-leak-secret-xyz'), false)
    assert.ok(observed.standardToolNames.includes('list_mcp_servers'))

    // Non-admin scope="all" must be restricted to mapped servers (unmapped_pi MUST NOT leak)
    const restrictedStatus = JSON.parse(observed.standardResults[0])
    assert.equal(restrictedStatus.scope, 'profile')
    assert.equal(restrictedStatus.scopeRestricted, true)
    assert.deepEqual(restrictedStatus.servers.map(s => s.name), ['broken_pi', 'healthy_pi'])
    assert.equal(restrictedStatus.servers.some(s => s.name === 'unmapped_pi'), false)
    assert.equal(observed.standardResults[0].includes('do-not-leak-secret-xyz'), false)
    const healthy = restrictedStatus.servers.find(s => s.name === 'healthy_pi')
    const broken = restrictedStatus.servers.find(s => s.name === 'broken_pi')
    assert.equal(healthy.status, 'connected')
    assert.ok(healthy.toolCount > 0)
    assert.equal(broken.status, 'failed')
    assert.match(broken.lastError, /Command not found: definitely-missing-mcp-binary-220/)

    // search_tools discovers healthy_pi despite broken_pi failing
    assert.match(observed.standardResults[1], /mcp__healthy_pi__/)
    assert.match(observed.standardResults[1], /Unavailable mapped MCP servers: broken_pi/)

    // Repeating the query reports already-active deferred MCP tool via BM25, without noise from read/bash/grep
    assert.match(observed.standardResults[2], /Already active matching tools \(no need to load via search_tools\): mcp__healthy_pi__/)
    assert.equal(/\b(read|bash|grep)\b/.test(observed.standardResults[2].split('\n')[1] ?? ''), false)

    // Unrelated query produces no false-positive active tools
    assert.match(observed.standardResults[3], /No matching tools found\./)
    assert.equal(observed.standardResults[3].includes('Already active matching tools'), false)
    assert.match(observed.standardResults[3], /Unavailable mapped MCP servers: broken_pi/)

    // Delegated child did NOT inherit parent's loaded mcp__healthy_pi__* tools, so search_tools loads them cleanly
    assert.equal(observed.childInitialTools.some(name => name.startsWith('mcp__healthy_pi__')), false)
    assert.match(observed.childResults[0], /Loaded \d+ tool/)
    assert.match(observed.childResults[0], /mcp__healthy_pi__/)

    // B. Profile with list_mcp_servers unchecked MUST NOT receive list_mcp_servers or prompt hints to call it
    const s2 = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, profile: noListProfile.id, model } })
    await json(host, `/sessions/${s2.id}/messages`, { status: 202, body: { text: 'check gating', requestId: randomUUID() } })
    const d2 = await eventUntil(host, s2.id, f => !f.busy && f.messages.some(m => m.kind === 'assistant'))
    assert.match(d2.messages.findLast(m => m.kind === 'assistant').text, /NO_LIST_OK/)
    assert.equal(observed.noListToolNames.includes('list_mcp_servers'), false)
    assert.equal(observed.noListSystem.includes('list_mcp_servers'), false)
    assert.match(observed.noListSystem, /broken_pi: CONNECT_FAILED/)
    assert.equal(observed.noListResults[0].includes('list_mcp_servers'), false)
    assert.match(observed.noListResults[0], /Unavailable mapped MCP servers: broken_pi/)

    // C. Top-level admin profile CAN inspect scope="all" including unmapped servers
    const s3 = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, profile: adminProfile.id, model } })
    await json(host, `/sessions/${s3.id}/messages`, { status: 202, body: { text: 'check admin all', requestId: randomUUID() } })
    const d3 = await eventUntil(host, s3.id, f => !f.busy && f.messages.some(m => m.kind === 'assistant'))
    assert.match(d3.messages.findLast(m => m.kind === 'assistant').text, /ADMIN_OK/)
    const adminStatus = JSON.parse(observed.adminResults[0])
    assert.equal(adminStatus.scope, 'all')
    assert.equal(adminStatus.scopeRestricted, undefined)
    assert.equal(adminStatus.servers.find(s => s.name === 'healthy_pi')?.mapped, true)
    assert.equal(adminStatus.servers.find(s => s.name === 'unmapped_pi')?.mapped, false)
  } finally {
    endpoint.closeAllConnections()
    endpoint.close()
    await temporary.close()
  }
})
