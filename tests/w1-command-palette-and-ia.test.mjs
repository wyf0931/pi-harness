import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fuzzyMatchScore } from '../apps/web/src/command-search.ts'
import { eventUntil, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

function sseReply(response, model, content) {
  const frame = (delta, finishReason, extra = {}) => 'data: ' + JSON.stringify({
    id: 'w1-fixture-' + randomUUID(),
    object: 'chat.completion.chunk',
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
    ...extra,
  }) + '\n\n'
  response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
  response.end(
    frame({ role: 'assistant', content }, null) +
    frame({}, 'stop', { usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 } }) +
    'data: [DONE]\n\n',
  )
}

test('CommandPalette fuzzyMatchScore ranks prefix > substring > subsequence and rejects misses', () => {
  const prefix = fuzzyMatchScore('eval', 'Evaluations')
  const substring = fuzzyMatchScore('eval', 'Save to eval')
  const subseq = fuzzyMatchScore('evls', 'Evaluations')
  const miss = fuzzyMatchScore('xyz', 'Evaluations')
  assert.ok(prefix > substring, `expected prefix (${prefix}) > substring (${substring})`)
  assert.ok(substring > subseq, `expected substring (${substring}) > subsequence (${subseq})`)
  assert.ok(subseq > 0, `expected subsequence (${subseq}) > 0`)
  assert.equal(miss, 0)
  assert.ok(fuzzyMatchScore('set short', 'Settings → Shortcuts') > 0)
  assert.equal(fuzzyMatchScore('', 'Anything'), 1)
})

test('Chrome E2E: W1-4 Command Palette, W1-5 Studio vs Harness Lab & Settings, W1-6 Full-Page Agent Editor & Discover Catalog', { timeout: 120_000 }, async t => {
  const working = await fixture()
  t.after(() => working.close())

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { model } = JSON.parse(Buffer.concat(chunks))
    sseReply(response, model, 'W1_REPLY_OK')
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')
  t.after(() => { endpoint.closeAllConnections(); endpoint.close() })

  const host = await working.start()
  const catalog = await json(host, '/models/custom-provider', {
    body: {
      name: 'W1 Mock LLM',
      api: 'openai-completions',
      baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
      models: [{ id: 'w1-model', name: 'W1 Model', contextWindow: 8192, maxTokens: 512 }],
    },
  })
  const provider = catalog.providers.find(item => item.name === 'W1 Mock LLM').id
  const model = { provider, modelId: 'w1-model' }
  const [workspace] = await json(host, '/workspaces')

  // Seed one session with a real assistant reply so ReplyActions + Session Stats + Trace can be verified
  const session = await json(host, '/sessions', {
    status: 201,
    body: { workspace: workspace.id, model },
  })
  await json(host, `/sessions/${session.id}/messages`, {
    status: 202,
    body: { text: 'Hello W1', requestId: randomUUID() },
  })
  await eventUntil(host, session.id, frame => !frame.busy && frame.messages.some(m => m.kind === 'assistant'))

  // Seed a custom agent so Command Palette can launch a chat with it
  await json(host, '/profiles', {
    status: 201,
    body: {
      name: 'W1 Navigator',
      description: 'Navigation test agent',
      instructions: 'Navigate cleanly.',
      skillIds: [],
      extensionIds: [],
      mcpServers: [],
    },
  })

  const browser = await chromium.launch({ headless: true, executablePath })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))

  // ── 1. W1-5: Default Studio Mode (Harness Lab OFF) ─────────────────────────
  await page.goto(`${host.url}/?session=${session.id}`)
  await page.getByText('W1_REPLY_OK', { exact: true }).waitFor()

  // Sidebar hides Evaluations; ReplyActions hides Save to eval; Trace tab & Session stats are hidden
  const nav = page.getByRole('navigation', { name: 'Panels' })
  assert.equal(await nav.getByRole('button', { name: 'Evaluations', exact: true }).count(), 0, 'Studio mode hides Evaluations nav')
  assert.equal(await page.getByRole('button', { name: 'Save to eval' }).count(), 0, 'Studio mode hides Save to eval reply icon')
  assert.equal(await page.getByRole('tab', { name: 'Trace' }).count(), 0, 'Studio mode hides Trace tab')
  assert.equal(await page.locator('.chat-session-stats-trigger').count(), 0, 'Studio mode hides Session stats benchmark trigger')

  // Settings -> General has NO OpenTelemetry (OTLP); Settings nav has NO Harness Lab section
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settingsDialog = page.getByRole('dialog', { name: 'Settings' })
  await settingsDialog.getByRole('button', { name: 'General', exact: true }).click()
  assert.equal(await settingsDialog.locator('.general-settings').getByText('OpenTelemetry (OTLP) export').count(), 0, 'General must not show OTLP')
  assert.equal(await settingsDialog.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Harness Lab', exact: true }).count(), 0)
  const labSwitch = settingsDialog.getByRole('switch', { name: 'Enable Harness Lab' })
  assert.equal(await labSwitch.isChecked(), false)

  // Settings -> Conversation has Advanced tuning collapsed in Studio Mode
  await settingsDialog.getByRole('button', { name: 'Conversation', exact: true }).click()
  await settingsDialog.getByRole('combobox', { name: 'Guardrail mode', exact: true }).waitFor()
  await settingsDialog.getByRole('combobox', { name: 'Tool approval', exact: true }).waitFor()
  const advTuning = settingsDialog.locator('details.conversation-advanced-disclosure')
  assert.equal(await advTuning.getAttribute('open'), null, 'Advanced tuning should be collapsed by default in Studio Mode')
  await settingsDialog.getByRole('button', { name: 'Close dialog' }).click()

  // Agent Editor hides Worktree default in Studio Mode
  await nav.getByRole('button', { name: 'Agents', exact: true }).click()
  await page.getByRole('button', { name: 'New agent' }).click()
  const studioEditor = page.locator('section.profile-full-editor')
  await studioEditor.waitFor()
  assert.equal(await page.locator('dialog.profile-editor').count(), 0, 'Must NOT render 8-tab modal dialog')
  await studioEditor.locator('details.profile-advanced-disclosure > summary').click()
  assert.equal(await studioEditor.getByRole('combobox', { name: 'Default Git worktree' }).count(), 0, 'Worktree default must be hidden in Studio Mode')
  await studioEditor.getByRole('button', { name: 'Back to Agents' }).click()

  // ── 2. W1-4: Global ⌘K Command Palette ─────────────────────────────────────
  // Open via Control+k, verify combobox + aria-activedescendant + Escape close
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  await palette.waitFor()
  const combobox = palette.getByRole('combobox')
  await combobox.waitFor()
  const firstActiveId = await combobox.getAttribute('aria-activedescendant')
  assert.ok(firstActiveId, 'combobox should set aria-activedescendant')
  await page.keyboard.press('ArrowDown')
  const secondActiveId = await combobox.getAttribute('aria-activedescendant')
  assert.notEqual(secondActiveId, firstActiveId, 'ArrowDown should advance active option')
  await page.keyboard.press('Escape')
  await palette.waitFor({ state: 'hidden' })

  // Sidebar quick-search trigger opens Command Palette and reaches Evaluations even in Studio Mode
  await page.locator('.sidebar-command-trigger').click()
  await palette.waitFor()
  await combobox.fill('Evaluations')
  await page.keyboard.press('Enter')
  await palette.waitFor({ state: 'hidden' })
  await page.getByRole('heading', { name: 'Evaluations' }).waitFor()

  // Jump directly to Settings -> Shortcuts via Command Palette
  await page.keyboard.press('Control+k')
  await palette.waitFor()
  await combobox.fill('Shortcuts')
  await page.keyboard.press('Enter')
  await settingsDialog.getByRole('heading', { name: 'Keyboard shortcuts', exact: true }).waitFor()
  await settingsDialog.getByRole('button', { name: 'Close dialog' }).click()

  // Start a chat with W1 Navigator via Command Palette
  await page.keyboard.press('Control+k')
  await palette.waitFor()
  await combobox.fill('W1 Navigator')
  await page.keyboard.press('Enter')
  await page.getByRole('combobox', { name: 'Agent' }).getByText('W1 Navigator').waitFor()

  // Toggle Harness Lab ON directly from Command Palette!
  await page.keyboard.press('Control+k')
  await palette.waitFor()
  await combobox.fill('Toggle Harness Lab')
  await page.keyboard.press('Enter')
  await palette.waitFor({ state: 'hidden' })

  // Verify Harness Lab immediately reveals Evaluations nav, Save to eval, Trace, Session stats, OTLP, Worktree default, and persists after reload
  await nav.getByRole('button', { name: 'Evaluations', exact: true }).waitFor()
  await page.goto(`${host.url}/?session=${session.id}`)
  await page.getByText('W1_REPLY_OK', { exact: true }).waitFor()
  await nav.getByRole('button', { name: 'Evaluations', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Save to eval' }).waitFor()
  await page.getByRole('tab', { name: 'Trace' }).waitFor()
  await page.locator('.chat-session-stats-trigger').waitFor()

  // Check persistence across reload
  await page.reload()
  await nav.getByRole('button', { name: 'Evaluations', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Save to eval' }).waitFor()

  // Settings -> Harness Lab shows OpenTelemetry (OTLP) and Conversation -> Advanced tuning auto-expands
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await settingsDialog.getByRole('button', { name: 'Harness Lab', exact: true }).click()
  await settingsDialog.getByRole('heading', { name: 'OpenTelemetry (OTLP) export' }).waitFor()
  await settingsDialog.getByRole('button', { name: 'Conversation', exact: true }).click()
  assert.notEqual(await settingsDialog.locator('details.conversation-advanced-disclosure').getAttribute('open'), null, 'Advanced tuning should auto-expand in Harness Lab')
  await settingsDialog.getByRole('button', { name: 'Close dialog' }).click()

  // ── 3. W1-6: Full-Page Agent Editor (Create + Edit + Advanced + 390px) ────
  await nav.getByRole('button', { name: 'Agents', exact: true }).click()
  await page.getByRole('button', { name: 'New agent' }).click()
  const editor = page.locator('section.profile-full-editor')
  await editor.waitFor()
  assert.equal(await page.locator('dialog.profile-editor').count(), 0)
  // Core Capabilities has 4 crisp tabs (with live selection counts from #225)
  const capTabLabels = await editor.locator('.profile-cap-tabs').getByRole('tab').allTextContents()
  assert.deepEqual(
    capTabLabels.map(text => text.replace(/\d+$/, '').trim()),
    ['Tools', 'Skills', 'MCP', 'Extensions'],
  )
  await editor.getByLabel('Name', { exact: true }).fill('W1 Fullpage Agent')
  await editor.getByLabel('Description', { exact: true }).fill('Created in full-page editor')
  await editor.getByLabel('Agent instructions').fill('Be concise and accurate.')

  // Expand Advanced settings -> Worktree default is visible because Harness Lab is ON
  await editor.locator('details.profile-advanced-disclosure > summary').click()
  await editor.getByRole('combobox', { name: 'Default Git worktree' }).waitFor()
  await editor.getByLabel('Enable persistent memory for this agent').check()

  // 390px narrow screen check inside Full-Page Agent Editor
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Full-page agent editor must not overflow at 390px')
  await page.setViewportSize({ width: 1280, height: 840 })

  await editor.getByRole('button', { name: 'Create agent', exact: true }).click()
  await editor.waitFor({ state: 'detached' })
  await page.locator('article.profile-card', { hasText: 'W1 Fullpage Agent' }).waitFor()

  // Edit the created agent via Full-Page Agent Editor
  await page.getByRole('button', { name: 'Edit agent: W1 Fullpage Agent' }).click()
  await editor.waitFor()
  await editor.getByLabel('Description', { exact: true }).fill('Updated in full-page editor')
  await editor.getByRole('button', { name: 'Save agent', exact: true }).click()
  await editor.waitFor({ state: 'detached' })
  await page.locator('article.profile-card', { hasText: 'Updated in full-page editor' }).waitFor()

  // ── 4. W1-6: Unified Discover Catalog ──────────────────────────────────────
  await page.keyboard.press('Control+k')
  await palette.waitFor()
  await combobox.fill('Discover Catalog')
  await page.keyboard.press('Enter')
  await palette.waitFor({ state: 'hidden' })

  const discover = page.locator('.discover-catalog')
  await discover.waitFor()
  await discover.getByRole('heading', { name: 'Discover catalog', exact: true }).waitFor()

  const filterBar = discover.getByRole('group', { name: 'Filter catalog by resource type' })
  for (const label of ['All', 'Agents', 'Teams', 'Skills', 'MCP', 'Extensions', 'Commands']) {
    await filterBar.getByRole('button', { name: new RegExp(`^${label}`) }).waitFor()
  }

  // Wait for catalog entries to load and verify filtering by resource type
  await discover.locator('article.skill-discover-card').first().waitFor()
  await filterBar.getByRole('button', { name: /^Skills/ }).click()
  const skillCards = await discover.locator('article.skill-discover-card').evaluateAll(nodes =>
    nodes.map(node => node.getAttribute('data-resource-kind')),
  )
  assert.ok(skillCards.length > 0 && skillCards.every(kind => kind === 'skill'), `Expected only skill cards, got ${JSON.stringify(skillCards)}`)

  await filterBar.getByRole('button', { name: /^Agents/ }).click()
  const agentCards = await discover.locator('article.skill-discover-card').evaluateAll(nodes =>
    nodes.map(node => node.getAttribute('data-resource-kind')),
  )
  assert.ok(agentCards.length > 0 && agentCards.every(kind => kind === 'agent'), `Expected only agent cards, got ${JSON.stringify(agentCards)}`)

  await filterBar.getByRole('button', { name: /^All/ }).click()

  // Registries button is accessible on All view with a resource-type switcher
  const registriesBtn = discover.getByRole('button', { name: 'Registries', exact: true })
  await registriesBtn.waitFor()
  await registriesBtn.click()
  const sourcesDialog = page.getByRole('dialog', { name: 'Manage registries', exact: true })
  await sourcesDialog.waitFor()
  await sourcesDialog.getByRole('combobox', { name: 'Resource type', exact: true }).waitFor()
  await sourcesDialog.getByRole('button', { name: 'Done', exact: true }).click()
  await sourcesDialog.waitFor({ state: 'hidden' })

  // Category pages have no duplicate Discover sub-tabs (Agents retains only Installed / Local CLIs)
  await page.goto(host.url + '/?page=profiles')
  const agentTabs = page.getByRole('tablist', { name: 'Agents views' })
  await agentTabs.waitFor()
  assert.deepEqual(await agentTabs.getByRole('tab').allTextContents(), ['Installed', 'Local CLIs'])
  await page.goto(host.url + '/?page=teams')
  await page.getByRole('heading', { name: 'Teams', exact: true }).waitFor()
  assert.equal(await page.getByRole('tab', { name: 'Discover', exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Browse Discover', exact: true }).first().click()
  await discover.locator('.discover-filter-pill[data-kind="team"][aria-pressed="true"]').waitFor()
  assert.equal(new URL(page.url()).searchParams.get('kind'), 'team')

  // 390px narrow screen check on Unified Discover Catalog & Command Palette
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Discover catalog must not overflow at 390px')
  await page.keyboard.press('Control+k')
  await palette.waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Command palette must not overflow at 390px')
  await page.keyboard.press('Escape')
  await palette.waitFor({ state: 'hidden' })

  assert.deepEqual(errors, [])
})
