import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { LocalMarkdownMemoryBackend } from '../packages/pi-adapter/memory.ts'
import { chooseOption, eventUntil, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

function sseFrame(model, delta, finish_reason = null) {
  return 'data: ' + JSON.stringify({
    id: 'memory-fixture', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta, finish_reason }],
  }) + '\n\n'
}

function sendToolCall(response, model, callId, name, args) {
  response.writeHead(200, { 'Content-Type': 'text/event-stream' })
  response.end(
    sseFrame(model, { role: 'assistant', tool_calls: [{ index: 0, id: callId, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }) +
    sseFrame(model, {}, 'tool_calls') +
    'data: [DONE]\n\n',
  )
}

function sendText(response, model, content) {
  response.writeHead(200, { 'Content-Type': 'text/event-stream' })
  response.end(
    sseFrame(model, { role: 'assistant', content }) +
    sseFrame(model, {}, 'stop') +
    'data: [DONE]\n\n',
  )
}

test('Local Markdown + SQLite FTS5 backend indexes EN/CJK queries, syncs manual edits, and enforces strict profile isolation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oma-local-memory-'))
  const backend = new LocalMarkdownMemoryBackend(dir)
  try {
    const alpha = await backend.upsert('profile-alpha', {
      title: 'TypeScript conventions',
      category: 'preference',
      content: 'Prefer strict TypeScript and SQLite WAL mode for local persistence.',
      tags: ['typescript', 'sqlite'],
    }, 'agent')
    const alphaZh = await backend.upsert('profile-alpha', {
      title: '发布流程约定',
      category: 'procedure',
      content: '每次发版前必须跑通静态检查和端到端测试，保持严格类型检查。',
      tags: ['release', '中文'],
    }, 'user')
    const beta = await backend.upsert('profile-beta', {
      title: 'Beta secret roadmap',
      category: 'project',
      content: 'Beta profile exclusive launch notes for Q4.',
      tags: ['roadmap'],
    }, 'agent')

    // Source of truth: human-readable Markdown + MEMORY.md index exist on disk.
    const rawMd = await readFile(join(dir, 'memories', 'profile-alpha', `${alpha.id}.md`), 'utf8')
    assert.match(rawMd, /title: TypeScript conventions/)
    assert.match(rawMd, /SQLite WAL mode/)
    const indexMd = await readFile(join(dir, 'memories', 'profile-alpha', 'MEMORY.md'), 'utf8')
    assert.match(indexMd, /TypeScript conventions/)
    assert.match(indexMd, /发布流程约定/)

    // English FTS5 BM25 search + Chinese hybrid search
    const enHits = await backend.list('profile-alpha', { query: 'SQLite WAL' })
    assert.equal(enHits.entries.length, 1)
    assert.equal(enHits.entries[0].id, alpha.id)

    const zhHits = await backend.list('profile-alpha', { query: '严格类型检查' })
    assert.equal(zhHits.entries.length, 1)
    assert.equal(zhHits.entries[0].id, alphaZh.id)

    // Strict cross-profile isolation
    assert.equal(await backend.get('profile-beta', alpha.id), undefined)
    assert.equal(await backend.remove('profile-beta', alpha.id), false)
    const betaSearch = await backend.list('profile-beta', { query: 'SQLite' })
    assert.equal(betaSearch.entries.length, 0)
    const alphaSearch = await backend.list('profile-alpha', { query: 'roadmap' })
    assert.equal(alphaSearch.entries.length, 0)
    assert.ok(await backend.get('profile-beta', beta.id))

    // Manual Markdown edit on disk syncs automatically
    const manualFile = join(dir, 'memories', 'profile-alpha', 'hand-written.md')
    await writeFile(manualFile, '---\ntitle: Hand written note\ncategory: fact\ntags:\n  - manual\n---\n\nEdited directly by the developer.\n')
    const synced = await backend.list('profile-alpha', { query: 'developer' })
    assert.equal(synced.entries.length, 1)
    assert.equal(synced.entries[0].id, 'hand-written')

    // Path traversal blocked
    await assert.rejects(() => backend.get('../profile-alpha', alpha.id), /Invalid profile ID/)
    await assert.rejects(() => backend.get('profile-alpha', '../profile-beta/' + beta.id), /Invalid memory entry ID/)
    await assert.rejects(() => backend.get('profile-alpha', 'MEMORY.md'), /Invalid memory entry ID/)

    // Health reports per-profile counts
    const health = await backend.health()
    assert.equal(health.status, 'ready')
    assert.equal(health.profileCounts['profile-alpha'], 3)
    assert.equal(health.profileCounts['profile-beta'], 1)

    // Clear removes only target profile
    const removed = await backend.clear('profile-alpha')
    assert.equal(removed, 3)
    assert.equal((await backend.list('profile-alpha')).total, 0)
    assert.equal((await backend.list('profile-beta')).total, 1)
  } finally {
    await backend.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('Legacy Mem0 preferences migrate cleanly to Local without network calls, secret leaks, or local data loss', { timeout: 30_000 }, async () => {
  const working = await fixture()
  const legacySecret = 'm0-legacy-secret-do-not-leak-9999'
  let externalRequests = 0
  const trap = createServer((_req, res) => {
    externalRequests += 1
    res.writeHead(500)
    res.end('Should never be called')
  })
  trap.listen(0, '127.0.0.1')
  await once(trap, 'listening')
  const trapUrl = `http://127.0.0.1:${trap.address().port}`

  try {
    // Seed a local memory entry and a legacy Mem0 preference entry before starting the Host.
    const seedBackend = new LocalMarkdownMemoryBackend(working.data)
    const seeded = await seedBackend.upsert('default', {
      title: 'Preserved local note',
      category: 'fact',
      content: 'This local Markdown memory must survive legacy Mem0 migration.',
      tags: ['migration'],
    }, 'user')
    await seedBackend.close()

    const prefsPath = join(working.data, 'preferences.json')
    await writeFile(prefsPath, JSON.stringify({
      credentials: {},
      workspaces: [],
      mcp: {},
      mcpEnabled: [],
      automations: [],
      memory: {
        backend: 'mem0',
        mem0BaseUrl: trapUrl,
        mem0UserId: 'legacy-user',
        mem0TimeoutMs: 5000,
        mem0ApiKey: legacySecret,
      },
    }, null, 2) + '\n')

    const host = await working.start()

    // Host must return Local-only settings with no legacy mem0 fields or secrets
    const apiSettings = await json(host, '/memory/settings')
    assert.deepEqual(apiSettings.settings, { backend: 'local' })
    assert.equal(apiSettings.health.backend, 'local')
    assert.equal(apiSettings.health.status, 'ready')
    assert.equal(apiSettings.health.totalEntries, 1)
    assert.doesNotMatch(JSON.stringify(apiSettings), new RegExp(legacySecret))
    assert.doesNotMatch(JSON.stringify(apiSettings), /mem0/i)

    // Disk preferences.json must be scrubbed of legacy mem0 fields and plaintext key
    const persistedRaw = await readFile(prefsPath, 'utf8')
    assert.doesNotMatch(persistedRaw, new RegExp(legacySecret))
    assert.doesNotMatch(persistedRaw, /mem0/i)
    const persisted = JSON.parse(persistedRaw)
    assert.deepEqual(persisted.memory, { backend: 'local' })

    // No external network request was made to the legacy endpoint
    assert.equal(externalRequests, 0)

    // Existing local memory entry is intact and readable
    const listed = await json(host, '/memory/profiles/default/entries')
    assert.equal(listed.backend, 'local')
    assert.equal(listed.total, 1)
    assert.equal(listed.entries[0].id, seeded.id)
    assert.match(listed.entries[0].content, /must survive legacy Mem0 migration/)
  } finally {
    await new Promise(resolve => trap.close(resolve))
    await working.close()
  }
})

test('Pi Durable enforces profile memory toggle, deferred search_tools discovery, cross-session restart persistence, and profile isolation', { timeout: 60_000 }, async () => {
  const working = await fixture()
  const requests = []
  let savedAlphaId = ''

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model, tools } = JSON.parse(Buffer.concat(chunks))
    const toolNames = (tools ?? []).map(tool => tool.function?.name).filter(Boolean)
    const systemText = String(messages.find(message => message.role === 'system')?.content ?? '')
    const prompt = String(messages.findLast(message => message.role === 'user')?.content ?? '')
    const toolResults = messages.filter(message => message.role === 'tool')
    requests.push({ prompt, toolNames, systemText, toolResultsCount: toolResults.length })

    if (prompt.includes('CHECK_OFF')) {
      sendText(response, model, 'OFF_OK')
      return
    }
    if (prompt.includes('ALPHA_SAVE')) {
      if (toolResults.length === 0) {
        sendToolCall(response, model, 'call_discover_1', 'search_tools', { query: 'memory' })
        return
      }
      if (toolResults.length === 1) {
        sendToolCall(response, model, 'call_save_1', 'save_memory', {
          title: 'Workspace runtime',
          category: 'preference',
          content: 'Always use Bun SQLite and strict TypeScript checks.',
          tags: ['bun', 'ts'],
        })
        return
      }
      const saveOutput = String(toolResults[1]?.content ?? '')
      const idMatch = saveOutput.match(/id:\s*([a-zA-Z0-9._-]+)/)
      if (idMatch) savedAlphaId = idMatch[1]
      sendText(response, model, `SAVED_OK:${savedAlphaId}`)
      return
    }
    if (prompt.includes('ALPHA_RECALL')) {
      if (toolResults.length === 0) {
        sendToolCall(response, model, 'call_discover_2', 'search_tools', { query: 'memory' })
        return
      }
      if (toolResults.length === 1) {
        sendToolCall(response, model, 'call_search_2', 'search_memory', { query: 'TypeScript' })
        return
      }
      if (toolResults.length === 2) {
        const searchOut = String(toolResults[1]?.content ?? '')
        const idMatch = searchOut.match(/\(([a-zA-Z0-9._-]+)\)/)
        sendToolCall(response, model, 'call_read_2', 'read_memory', { id: idMatch ? idMatch[1] : savedAlphaId })
        return
      }
      sendText(response, model, 'RECALLED:' + String(toolResults[2]?.content ?? ''))
      return
    }
    if (prompt.includes('BETA_PROBE')) {
      if (toolResults.length === 0) {
        sendToolCall(response, model, 'call_beta_search', 'search_memory', { query: 'TypeScript' })
        return
      }
      if (toolResults.length === 1) {
        sendToolCall(response, model, 'call_beta_read', 'read_memory', { id: savedAlphaId })
        return
      }
      sendText(response, model, `BETA_RESULTS:${toolResults[0]?.content} || ${toolResults[1]?.content}`)
      return
    }
    sendText(response, model, 'DONE')
  })

  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    const { port } = endpoint.address()

    let host = await working.start()
    const [workspace] = await json(host, '/workspaces')
    const custom = await json(host, '/models/custom-provider', {
      body: {
        name: 'Memory Mock',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        api: 'openai-completions',
        models: [{ id: 'mock-memory-model', name: 'Mock Memory', contextWindow: 32768, maxTokens: 4096 }],
      },
    })
    const providerId = custom.providers.find(item => item.name === 'Memory Mock').id
    await json(host, '/models/default', { body: { provider: providerId, modelId: 'mock-memory-model' } })

    const offProfile = await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Memory Off',
        description: 'No memory access',
        instructions: 'Answer concisely.',
        skillIds: [],
        extensionIds: [],
        mcpServers: [],
        tools: ['read'],
        memory: { enabled: false, mode: 'deferred' },
      },
    })
    const alphaProfile = await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Alpha Deferred',
        description: 'Uses deferred memory via search_tools',
        instructions: 'Use memory when asked.',
        skillIds: [],
        extensionIds: [],
        mcpServers: [],
        tools: ['read'],
        memory: { enabled: true, mode: 'deferred' },
      },
    })
    const betaProfile = await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Beta Direct',
        description: 'Uses direct memory tools',
        instructions: 'Use memory directly.',
        skillIds: [],
        extensionIds: [],
        mcpServers: [],
        tools: ['read'],
        memory: { enabled: true, mode: 'direct' },
      },
    })

    const runChat = async (profileId, text) => {
      const session = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, profile: profileId } })
      await json(host, `/sessions/${session.id}/messages`, { status: 202, body: { text, requestId: randomUUID() } })
      return eventUntil(host, session.id, frame => !frame.busy && (frame.failure || frame.messages.at(-1)?.kind === 'assistant'), 'memory run')
    }

    // 1. Memory OFF: zero memory tools, zero search_tools bloat, zero memory instructions
    requests.length = 0
    const offFrame = await runChat(offProfile.id, 'CHECK_OFF')
    assert.equal(offFrame.failure, undefined)
    assert.equal(requests.length, 1)
    for (const name of ['search_memory', 'read_memory', 'save_memory', 'delete_memory', 'search_tools']) {
      assert.ok(!requests[0].toolNames.includes(name), `Memory-off profile should not expose ${name}`)
    }
    assert.doesNotMatch(requests[0].systemText, /Persistent memory is enabled/)
    const offEntries = await json(host, `/memory/profiles/${offProfile.id}/entries`)
    assert.equal(offEntries.total, 0)

    // 2. Alpha Deferred: zero upfront memory schemas; search_tools dynamically loads them, then save_memory persists
    requests.length = 0
    const alphaSaveFrame = await runChat(alphaProfile.id, 'ALPHA_SAVE')
    assert.equal(alphaSaveFrame.failure, undefined)
    assert.ok(requests[0].toolNames.includes('search_tools'), 'Deferred memory auto-enables search_tools')
    for (const name of ['search_memory', 'read_memory', 'save_memory', 'delete_memory']) {
      assert.ok(!requests[0].toolNames.includes(name), `Turn 1 must not bloat prompt with ${name}`)
    }
    assert.ok(requests[1].toolNames.includes('save_memory'), 'Turn 2 must include dynamically loaded save_memory')
    assert.ok(savedAlphaId, 'Expected savedAlphaId from save_memory')

    // 3. Restart Host and verify cross-session recall on Alpha
    await host.stop()
    host = await working.start()

    requests.length = 0
    const alphaRecallFrame = await runChat(alphaProfile.id, 'ALPHA_RECALL')
    assert.equal(alphaRecallFrame.failure, undefined)
    const recallReply = alphaRecallFrame.messages.findLast(m => m.kind === 'assistant')?.text ?? ''
    assert.match(recallReply, /Always use Bun SQLite and strict TypeScript checks/)

    // 4. Beta Direct: sees memory tools immediately on turn 1, CANNOT read Alpha's memory
    requests.length = 0
    const betaFrame = await runChat(betaProfile.id, 'BETA_PROBE')
    assert.equal(betaFrame.failure, undefined)
    for (const name of ['search_memory', 'read_memory', 'save_memory', 'delete_memory']) {
      assert.ok(requests[0].toolNames.includes(name), `Direct mode should expose ${name} on turn 1`)
    }
    const betaReply = betaFrame.messages.findLast(m => m.kind === 'assistant')?.text ?? ''
    assert.match(betaReply, /No memories matched/)
    assert.match(betaReply, /was not found for this profile/)
    assert.doesNotMatch(betaReply, /Bun SQLite/)

    // 5. Disabling Memory on Alpha stops memory exposure on new sessions while preserving stored entries
    await json(host, `/profiles/${alphaProfile.id}`, {
      body: {
        name: alphaProfile.name,
        description: alphaProfile.description,
        instructions: alphaProfile.instructions,
        skillIds: [],
        extensionIds: [],
        mcpServers: [],
        tools: ['read'],
        memory: { enabled: false, mode: 'deferred' },
      },
    })
    requests.length = 0
    await runChat(alphaProfile.id, 'CHECK_OFF')
    for (const name of ['search_memory', 'read_memory', 'save_memory', 'delete_memory']) {
      assert.ok(!requests[0].toolNames.includes(name), `Disabled profile should not expose ${name}`)
    }
    const preserved = await json(host, `/memory/profiles/${alphaProfile.id}/entries`)
    assert.equal(preserved.total, 1)
    assert.equal(preserved.entries[0].id, savedAlphaId)
  } finally {
    await new Promise(resolve => endpoint.close(resolve))
    await working.close()
  }
})

test('Chrome E2E: Profile Memory tab, per-profile Memory manager, Settings → Memory Local-only UI, and 390px layout', { timeout: 60_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    browser = await chromium.launch({ headless: true, executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
    await page.goto(host.url, { waitUntil: 'networkidle' })

    // 1. Create a Profile with Memory enabled (default deferred) in Full-Page Agent Editor → Advanced settings
    await page.getByRole('button', { name: 'Agents', exact: true }).click()
    await page.getByRole('button', { name: 'New agent' }).click()
    const editor = page.locator('section.profile-full-editor')
    await editor.waitFor()
    await editor.getByLabel('Name').fill('Memory Architect')
    await editor.getByLabel('Description').fill('Agent with isolated persistent memory')
    await editor.getByLabel('Agent instructions').fill('Keep concise durable notes.')
    await editor.locator('details.profile-advanced-disclosure > summary').click()
    await editor.getByLabel('Enable persistent memory for this agent').check()
    await assert.doesNotReject(() => editor.getByLabel(/On-demand via search_tools/).waitFor())
    assert.equal(await editor.getByLabel(/On-demand via search_tools/).isChecked(), true)
    await editor.getByRole('button', { name: 'Create agent' }).click()
    await editor.waitFor({ state: 'detached' })

    // Verify persistence after reload
    await page.reload({ waitUntil: 'networkidle' })
    const card = page.locator('article.profile-card', { hasText: 'Memory Architect' })
    await card.waitFor()
    assert.match(await card.innerText(), /Memory on \(deferred\)/)

    // 2. Manage profile memories directly from Profile card Brain button
    await card.getByRole('button', { name: 'Manage memories: Memory Architect' }).click()
    const memDialog = page.getByRole('dialog', { name: 'Memories · Memory Architect' })
    const addMemory = memDialog.getByRole('button', { name: 'Add memory' })
    const categoryFilter = memDialog.getByRole('combobox', { name: 'Filter by category' })
    const searchField = memDialog.locator('.control-search')
    await addMemory.waitFor()
    const headerWidth = await memDialog.locator('.memory-section-head').evaluate(el => el.clientWidth)
    const buttonWidth = (await addMemory.boundingBox()).width
    const searchHeight = (await searchField.boundingBox()).height
    const filterHeight = (await categoryFilter.boundingBox()).height
    assert.ok(buttonWidth < headerWidth / 3, `Add memory button takes ${buttonWidth}px of a ${headerWidth}px header`)
    assert.equal(filterHeight, searchHeight, 'Search and category controls should have the same height')
    await addMemory.click()
    await memDialog.getByLabel('Title').fill('API error format')
    await memDialog.getByLabel('Content').fill('Always return JSON { error: string } with sanitized diagnostics.')
    await memDialog.getByLabel(/Tags/).fill('api, errors')
    await memDialog.getByRole('button', { name: 'Add memory' }).last().click()
    const memoryEntry = memDialog.locator('.memory-entry-card', { hasText: 'API error format' })
    await memoryEntry.waitFor()
    await chooseOption(categoryFilter, 'fact')
    await memDialog.getByText('No matching memories found.').waitFor()
    await chooseOption(categoryFilter, '')
    await memoryEntry.waitFor()

    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal((await categoryFilter.boundingBox()).height, (await searchField.boundingBox()).height)
    assert.ok(await memDialog.locator('.memory-explorer').evaluate(el => el.scrollWidth <= el.clientWidth + 1),
      'Memory dialog should fit a 390px viewport')
    await page.setViewportSize({ width: 1280, height: 840 })
    await memDialog.getByRole('button', { name: 'Close dialog' }).click()
    await memDialog.waitFor({ state: 'hidden' })

    // 3. Open Settings → Memory, verify Local-only UI & profile isolation
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settingsDialog = page.getByRole('dialog', { name: 'Settings' })
    await settingsDialog.getByRole('button', { name: 'Memory', exact: true }).click()
    await settingsDialog.getByText('Local (Markdown + SQLite FTS5)').waitFor()

    assert.equal(await settingsDialog.getByText(/Mem0|OpenMemory/i).count(), 0)
    assert.equal(await settingsDialog.getByLabel('Endpoint URL').count(), 0)
    assert.equal(await settingsDialog.getByLabel(/API key/).count(), 0)
    assert.equal(await settingsDialog.getByRole('button', { name: 'Test connection' }).count(), 0)

    // Profile selector: Default has 0 entries, Memory Architect has 1 entry
    const profileSelect = settingsDialog.getByLabel('Memory agent')
    assert.equal(await settingsDialog.locator('.memory-entry-card').count(), 0)
    await chooseOption(profileSelect, 'Memory Architect')
    await settingsDialog.locator('.memory-entry-card', { hasText: 'API error format' }).waitFor()

    // Trigger local index self-check/refresh
    await settingsDialog.getByRole('button', { name: 'Check index' }).click()
    await settingsDialog.getByRole('status').getByText('Ready', { exact: true }).waitFor()

    const apiSettings = await json(host, '/memory/settings')
    assert.deepEqual(apiSettings.settings, { backend: 'local' })
    assert.equal(apiSettings.health.backend, 'local')
    assert.equal(apiSettings.health.status, 'ready')

    // 4. Narrow screen (390px) overflow check on Settings → Memory
    await page.setViewportSize({ width: 390, height: 844 })
    const overflow = await page.evaluate(() => ({
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      dialogOverflow: (() => {
        const el = document.querySelector('dialog.settings-dialog')
        return el ? el.scrollWidth - el.clientWidth : 0
      })(),
    }))
    assert.ok(overflow.docOverflow <= 1, `Expected no document horizontal overflow at 390px, got ${overflow.docOverflow}`)
    assert.ok(overflow.dialogOverflow <= 1, `Expected no Settings dialog horizontal overflow at 390px, got ${overflow.dialogOverflow}`)
  } finally {
    await browser?.close()
    await working.close()
  }
})
