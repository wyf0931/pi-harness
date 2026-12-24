import { strict as assert } from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { nextForkTitle } from '../packages/pi-adapter/index.ts'
import { eventUntil, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

function textOf(value) {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return ''
  return value.flatMap(part => part && typeof part === 'object' && part.type === 'text' ? [part.text ?? ''] : []).join('\n')
}

async function startMockModel() {
  const requests = []
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || !request.url?.endsWith('/chat/completions')) {
      response.writeHead(404).end()
      return
    }
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    requests.push(body)
    const userMessages = (body.messages ?? []).filter(item => item.role === 'user').map(item => textOf(item.content))
    const latest = userMessages.at(-1) ?? ''
    const hasSeed = userMessages.some(text => text.includes('SEED_ALPHA_42'))
    const reply = latest.includes('SEED_ALPHA_42')
      ? 'Seed acknowledged: SEED_ALPHA_42.'
      : latest.includes('CHILD_FOLLOWUP')
        ? `Child saw seed=${hasSeed}: CHILD_REPLY_OK`
        : latest.includes('PARENT_FOLLOWUP')
          ? `Parent continued independently: PARENT_REPLY_OK`
          : `Echo: ${latest.slice(0, 60)}`
    const frame = (delta, reason) => 'data: ' + JSON.stringify({
      id: 'fork-mock-' + randomUUID(),
      object: 'chat.completion.chunk',
      model: body.model ?? 'fork-model',
      choices: [{ index: 0, delta, finish_reason: reason }],
    }) + '\n\n'
    response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
    response.end(frame({ role: 'assistant', content: reply }, null) + frame({}, 'stop') + 'data: [DONE]\n\n')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () => new Promise(resolve => server.close(resolve)),
  }
}

async function configureMockModel(host, baseUrl) {
  const catalog = await json(host, '/models/custom-provider', {
    body: {
      name: 'Fork Mock',
      api: 'openai-completions',
      baseUrl,
      key: 'test-key-fork',
      models: [{
        id: 'fork-model',
        name: 'Fork Model',
        contextWindow: 32_000,
        maxTokens: 2048,
        input: ['text'],
      }],
    },
  })
  const provider = catalog.managedProviders.at(-1)
  await json(host, '/models/default', { body: { provider, modelId: 'fork-model' } })
  return { provider, modelId: 'fork-model' }
}

async function waitForIdleReply(host, sessionId, expectedText) {
  return eventUntil(
    host,
    sessionId,
    snapshot => !snapshot.busy && snapshot.messages.some(m => m.kind === 'assistant' && m.text.includes(expectedText)),
    `reply containing ${expectedText}`,
  )
}

test('nextForkTitle increments ASCII and full-width suffixes and respects max length', () => {
  assert.equal(nextForkTitle('My chat', ['My chat']), 'My chat (1)')
  assert.equal(nextForkTitle('My chat', ['My chat', 'My chat (1)']), 'My chat (2)')
  assert.equal(nextForkTitle('My chat (1)', ['My chat', 'My chat (1)']), 'My chat (2)')
  assert.equal(nextForkTitle('对话', ['对话', '对话（1）']), '对话 (2)')
  assert.equal(nextForkTitle('   ', []), 'New session (1)')
  const longTitle = 'A'.repeat(130)
  const forked = nextForkTitle(longTitle, [])
  assert.equal(forked.length, 120)
  assert.ok(forked.endsWith(' (1)'))
})

test('Session fork API isolates history, inherits config, validates errors, and persists across restarts', { timeout: 60_000 }, async () => {
  const mock = await startMockModel()
  const temporary = await fixture()
  try {
    let host = await temporary.start()
    const choice = await configureMockModel(host, mock.baseUrl)
    const [workspace] = (await json(host, '/settings')).workspaces

    const parent = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, model: choice } })
    await json(host, `/sessions/${parent.id}/rename`, { body: { title: 'Root chat' } })
    await json(host, `/sessions/${parent.id}/messages`, {
      status: 202,
      body: { text: 'Remember SEED_ALPHA_42 please.', requestId: randomUUID() },
    })
    const parentSnap = await waitForIdleReply(host, parent.id, 'SEED_ALPHA_42')
    const userMsg = parentSnap.messages.find(m => m.kind === 'user')
    const assistantMsg = parentSnap.messages.findLast(m => m.kind === 'assistant')
    assert.ok(userMsg && assistantMsg)

    // Validation errors
    await json(host, '/sessions/999999/fork', { status: 404, body: { messageId: assistantMsg.id } })
    await json(host, `/sessions/${parent.id}/fork`, { status: 400, body: { messageId: 'bad-id' } })
    await json(host, `/sessions/${parent.id}/fork`, { status: 400, body: { messageId: '999999:0' } })
    await json(host, `/sessions/${parent.id}/fork`, { status: 400, body: { messageId: userMsg.id } })

    // Fork parent twice
    const child1 = await json(host, `/sessions/${parent.id}/fork`, { status: 201, body: { messageId: assistantMsg.id } })
    assert.notEqual(child1.id, parent.id)
    assert.equal(child1.title, 'Root chat (1)')
    assert.equal(child1.workspace, parent.workspace)
    assert.deepEqual(child1.modelChoice, parent.modelChoice)
    assert.deepEqual(child1.profile, parent.profile)
    assert.equal(child1.forkedFrom?.sessionId, parent.id)
    assert.equal(child1.forkedFrom?.title, 'Root chat')
    assert.equal(child1.forkedFrom?.messageId, assistantMsg.id)
    assert.equal(child1.forkedFrom?.atEntryId, Number(assistantMsg.id.split(':')[0]))

    const child2 = await json(host, `/sessions/${parent.id}/fork`, { status: 201, body: { messageId: assistantMsg.id } })
    assert.equal(child2.title, 'Root chat (2)')
    assert.notEqual(child2.id, child1.id)

    // Fork from child1 at the inherited grandparent anchor
    const grandchild = await json(host, `/sessions/${child1.id}/fork`, { status: 201, body: { messageId: assistantMsg.id } })
    assert.equal(grandchild.title, 'Root chat (3)')
    assert.equal(grandchild.forkedFrom?.sessionId, child1.id)

    // Continue conversation in child1 and parent independently
    await json(host, `/sessions/${child1.id}/messages`, {
      status: 202,
      body: { text: 'CHILD_FOLLOWUP verify inherited context', requestId: randomUUID() },
    })
    const childSnapAfter = await waitForIdleReply(host, child1.id, 'CHILD_REPLY_OK')
    assert.ok(childSnapAfter.messages.some(m => m.kind === 'assistant' && m.text.includes('Child saw seed=true')))

    await json(host, `/sessions/${parent.id}/messages`, {
      status: 202,
      body: { text: 'PARENT_FOLLOWUP stay isolated', requestId: randomUUID() },
    })
    const parentSnapAfter = await waitForIdleReply(host, parent.id, 'PARENT_REPLY_OK')

    // Isolation check
    assert.equal(parentSnapAfter.messages.some(m => m.text?.includes('CHILD_FOLLOWUP') || m.text?.includes('CHILD_REPLY_OK')), false)
    const childSnapCheck = await eventUntil(host, child1.id, s => !s.busy, 'child1 idle')
    assert.equal(childSnapCheck.messages.some(m => m.text?.includes('PARENT_FOLLOWUP') || m.text?.includes('PARENT_REPLY_OK')), false)

    // Restart persistence
    await host.stop()
    host = await temporary.start()
    const listed = await json(host, '/sessions')
    const persistedChild = listed.find(s => s.id === child1.id)
    assert.ok(persistedChild)
    assert.equal(persistedChild.title, 'Root chat (1)')
    assert.equal(persistedChild.forkedFrom?.sessionId, parent.id)
    const persistedParent = listed.find(s => s.id === parent.id)
    assert.ok(persistedParent)
    assert.equal(persistedParent.forkedFrom, undefined)

    // Deleting child does not affect parent
    await json(host, `/sessions/${child2.id}/delete`, { body: {} })
    const afterDelete = await json(host, '/sessions')
    assert.ok(afterDelete.some(s => s.id === parent.id))
    assert.ok(!afterDelete.some(s => s.id === child2.id))
  } finally {
    await temporary.close()
    await mock.close()
  }
})

test('Chrome E2E: fork button in reply actions, inherited divider, sidebar item, isolation, zh-CN & 390px', { timeout: 90_000 }, async () => {
  const mock = await startMockModel()
  const temporary = await fixture()
  let browser
  try {
    const host = await temporary.start()
    const choice = await configureMockModel(host, mock.baseUrl)
    const [workspace] = (await json(host, '/settings')).workspaces
    const parent = await json(host, '/sessions', { status: 201, body: { workspace: workspace.id, model: choice } })
    await json(host, `/sessions/${parent.id}/rename`, { body: { title: 'Main Branch Chat' } })
    await json(host, `/sessions/${parent.id}/messages`, {
      status: 202,
      body: { text: 'Remember SEED_ALPHA_42 please.', requestId: randomUUID() },
    })
    await waitForIdleReply(host, parent.id, 'SEED_ALPHA_42')

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.addInitScript(() => {
      if (!localStorage.getItem('ohmyagent.locale')) localStorage.setItem('ohmyagent.locale', 'en')
    })
    await page.goto(`${host.url}/?session=${parent.id}`)

    // Fork button visible in reply-actions
    const forkBtn = page.locator('.reply-actions').getByRole('button', { name: 'Fork into a new chat', exact: true })
    await forkBtn.waitFor()
    await forkBtn.click()

    // Navigates to new session id and renders inherited history divider
    await page.waitForURL(url => url.searchParams.get('session') !== String(parent.id) && Boolean(url.searchParams.get('session')))
    const childId = Number(new URL(page.url()).searchParams.get('session'))
    assert.ok(Number.isInteger(childId) && childId !== parent.id)

    await page.locator('.fork-divider').getByText('Inherited history above').waitFor()
    await page.locator('.session-record').getByRole('button', { name: 'Main Branch Chat (1)', exact: true }).waitFor()
    await page.locator('.session-record').getByRole('button', { name: 'Main Branch Chat', exact: true }).waitFor()

    // Send a new message in the forked session
    await page.getByRole('textbox').fill('CHILD_FOLLOWUP from UI')
    await page.getByRole('button', { name: /send/i }).click()
    await page.getByText('Child saw seed=true: CHILD_REPLY_OK').waitFor()

    // Divider stays between inherited message and new child message
    const order = await page.evaluate(() => {
      const transcript = document.querySelector('.transcript')
      if (!transcript) return null
      const text = transcript.innerText
      return {
        seed: text.indexOf('SEED_ALPHA_42'),
        divider: text.indexOf('Inherited history above'),
        child: text.indexOf('CHILD_REPLY_OK'),
      }
    })
    assert.ok(order && order.seed >= 0 && order.divider > order.seed && order.child > order.divider)

    // 390px narrow screen check
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true)
    await page.setViewportSize({ width: 1280, height: 800 })

    // Click source chat link on divider -> navigates back to parent without child messages
    await page.locator('.fork-divider-source').click()
    await page.waitForURL(url => url.searchParams.get('session') === String(parent.id))
    await page.locator('.reply-actions').waitFor()
    assert.equal(await page.locator('.fork-divider').count(), 0)
    assert.equal(await page.getByText('CHILD_REPLY_OK').count(), 0)

    // Verify zh-CN labels
    await page.evaluate(() => localStorage.setItem('ohmyagent.locale', 'zh-CN'))
    await page.reload()
    await page.locator('.reply-actions').getByRole('button', { name: '分叉到新对话', exact: true }).waitFor()
    await page.locator('.session-record').getByRole('button', { name: 'Main Branch Chat (1)', exact: true }).click()
    await page.locator('.fork-divider').getByText('以上为继承的历史消息').waitFor()
  } finally {
    await browser?.close()
    await temporary.close()
    await mock.close()
  }
})
