import { strict as assert } from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { listSkills } from '../apps/server/skills.ts'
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

test('MCP failure observability, fault isolation, list_mcp_servers, and search_tools diagnostics (#220)', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  await mkdir(temporary.data, { recursive: true })
  await writeFile(temporary.mcpConfig, JSON.stringify({
    mcpServers: {
      healthy_pi: {
        command: process.execPath,
        args: [temporary.mcpScript, join(temporary.paths[0], 'example.txt')],
        env: { SECRET_ENV_DEMO: 'do-not-leak-secret-xyz' },
      },
      broken_pi: {
        command: 'definitely-missing-mcp-binary-220',
        args: [],
      },
    },
  }))

  const observed = { systemPrompt: '', toolResults: [], toolNames: [] }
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
    observed.systemPrompt = sys
    observed.toolNames = (body.tools ?? []).map(t => t?.function?.name).filter(Boolean)
    if (tr.length > 0) observed.toolResults.push(String(tr[tr.length - 1].content ?? ''))
    const calls = [
      { name: 'list_mcp_servers', args: { scope: 'profile' } },
      { name: 'search_tools', args: { query: 'read example file' } },
      { name: 'search_tools', args: { query: 'broken missing server' } },
    ]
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
    return sse({ content: 'MCP_220_OK' }, 'stop')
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
    const profile = await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'MCP 220 Tester',
        description: '',
        instructions: 'Check MCP status',
        tools: ['read', 'search_tools', 'list_mcp_servers'],
        skillIds: [],
        mcpServers: ['healthy_pi', 'broken_pi'],
      },
    })
    const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, profile: profile.id, model } })
    await json(host, `/sessions/${session.id}/messages`, { status: 202, body: { text: 'check mcp', requestId: randomUUID() } })
    const done = await eventUntil(host, session.id, f => !f.busy && f.messages.some(m => m.kind === 'assistant'))
    assert.match(done.messages.findLast(m => m.kind === 'assistant').text, /MCP_220_OK/)

    // 1. Prompt includes readable CONNECT_FAILED alert for broken server
    assert.match(observed.systemPrompt, /broken_pi: CONNECT_FAILED \(Command not found: definitely-missing-mcp-binary-220\)/)
    assert.equal(observed.systemPrompt.includes('do-not-leak-secret-xyz'), false)

    // 2. list_mcp_servers returns accurate status without secrets
    assert.ok(observed.toolNames.includes('list_mcp_servers'))
    const statusJson = JSON.parse(observed.toolResults[0])
    const healthy = statusJson.servers.find(s => s.name === 'healthy_pi')
    const broken = statusJson.servers.find(s => s.name === 'broken_pi')
    assert.equal(healthy.status, 'connected')
    assert.ok(healthy.toolCount > 0)
    assert.equal(healthy.mapped, true)
    assert.equal(broken.status, 'failed')
    assert.equal(broken.toolCount, 0)
    assert.match(broken.lastError, /Command not found: definitely-missing-mcp-binary-220/)
    assert.equal(observed.toolResults[0].includes('do-not-leak-secret-xyz'), false)

    // 3. search_tools still discovers healthy_pi tools (fault isolation) AND warns about broken_pi
    assert.match(observed.toolResults[1], /mcp__healthy_pi__/)
    assert.match(observed.toolResults[1], /Unavailable mapped MCP servers: broken_pi/)

    // 4. Empty search_tools query also reports unavailable mapped server
    assert.match(observed.toolResults[2], /No matching tools found\./)
    assert.match(observed.toolResults[2], /Unavailable mapped MCP servers: broken_pi/)
  } finally {
    endpoint.closeAllConnections()
    endpoint.close()
    await temporary.close()
  }
})
