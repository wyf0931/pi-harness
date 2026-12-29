import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { builtinModels } from '@earendil-works/pi-ai/providers/all'
import { AgentDoc, createRegistry, Harness } from '@earendil-works/pi-durable'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { chooseOption, eventUntil, fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

test('Settings keeps independent chat and Team limits and applies them to existing sessions', { timeout: 45_000 }, async () => {
  const working = await fixture()
  const gate = Promise.withResolvers()
  const entered = Promise.withResolvers()
  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model } = JSON.parse(Buffer.concat(chunks))
    const input = messages.findLastIndex(message => message.role === 'user')
    const count = messages.slice(input).filter(message => message.role === 'tool').length
    if (count === 0 && messages[input]?.content === 'Start a held run') {
      entered.resolve()
      await gate.promise
    }
    const delta = count < 13 ? {
      tool_calls: [{ index: 0, id: 'call_' + randomUUID(), type: 'function',
        function: { name: 'list_workspace_files', arguments: '{}' } }],
    } : { content: 'Finished after 13 tool rounds.' }
    const frame = (delta, finish_reason) => 'data: ' + JSON.stringify({
      id: 'fixture', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta, finish_reason }],
    }) + '\n\n'
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.end(frame({ role: 'assistant', ...delta }, null) + frame({}, count < 13 ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n')
  })
  let browser
  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    let host = await working.start()
    const settings = () => json(host, '/settings')
    const save = (body, status = 200) => json(host, '/settings/turn-limits', { body, status })
    assert.deepEqual((await settings()).turnLimits, { chat: null, team: null })
    const catalog = await json(host, '/models/custom-provider', { body: {
      name: 'Tool rounds fixture', api: 'openai-completions', baseUrl: 'http://127.0.0.1:' + endpoint.address().port + '/v1',
      models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 }],
    } })
    const provider = catalog.providers.find(item => item.name === 'Tool rounds fixture').id
    const model = { provider, modelId: 'fixture' }
    const chat = await json(host, '/sessions', { body: { model }, status: 201 })
    const team = await json(host, '/teams', { status: 201, body: {
      name: 'Tool rounds team', mode: 'sequential', workflow: '', leaderProfileId: 'default',
      members: [{ profileId: 'default', role: 'Researcher', artifact: 'Notes', handoff: '' }],
    } })
    const teamChat = await json(host, '/sessions', { body: { model, team: team.id }, status: 201 })
    // Reopen a conversation saved by the previous Host, which wrote the fixed cap into AgentDoc.
    await host.stop()
    const storage = await openNodeSqliteStorage(join(working.data, 'sessions.sqlite'))
    const legacy = await Harness.open(storage, { models: builtinModels(), registry: createRegistry() }, context)
    try {
      await legacy.commit(async tx => {
        const agent = await tx.doc(AgentDoc, chat.id)
        agent.maxTurns = 12
        agent.extensions = agent.extensions.filter(name => name !== 'app-run-limits')
      }, context)
    } finally { await legacy.close(context) }
    host = await working.start()
    async function send(session, text, whenBusy) {
      const requestId = randomUUID()
      await json(host, '/sessions/' + session.id + '/messages', { status: 202, body: { text, requestId, whenBusy } })
      return requestId
    }
    async function run(session) {
      const prompt = 'Inspect the workspace ' + randomUUID()
      await send(session, prompt)
      return eventUntil(host, session.id, frame => {
        const index = frame.messages.findIndex(message => message.text === prompt)
        return !frame.busy && index >= 0 && (frame.failure || frame.messages.slice(index).some(message => message.final))
      }, 'turn limit run settled')
    }
    const unlimited = await run(chat)
    assert.equal(unlimited.failure, undefined)
    assert.equal(unlimited.messages.filter(message => message.kind === 'tool').length, 13)
    const unlimitedTeam = await run(teamChat)
    assert.equal(unlimitedTeam.failure, undefined)
    assert.equal(unlimitedTeam.messages.find(message => message.kind === 'team-artifact').failed, false)

    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage()
    page.setDefaultTimeout(6000)
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await dialog.getByRole('button', { name: 'Conversation', exact: true }).click()
    const delivery = dialog.getByRole('region', { name: 'Message delivery' })
    const enter = delivery.getByRole('combobox', { name: 'Enter while Omatelier is running' })
    await enter.waitFor()
    const deliverySaved = page.waitForResponse(response =>
      response.url().endsWith('/api/settings/busy-enter') && response.ok())
    await chooseOption(enter, 'steer')
    await deliverySaved
    assert.equal((await settings()).busyEnter, 'steer')
    await dialog.locator('details.conversation-advanced-disclosure > summary').click()
    const chatField = dialog.getByLabel('Chat maximum tool rounds')
    const teamField = dialog.getByLabel('Team maximum tool rounds')
    async function bounds(locator) {
      const box = await locator.boundingBox()
      assert.ok(box)
      return box
    }
    const desktopChat = await bounds(chatField)
    const desktopTeam = await bounds(teamField)
    const heading = await bounds(dialog.getByRole('heading', { name: 'Tool round limits' }))
    const select = await bounds(enter)
    assert.equal(desktopChat.y, desktopTeam.y)
    assert.ok(desktopTeam.x > desktopChat.x)
    assert.ok(heading.y - (select.y + select.height) >= 32)
    await page.setViewportSize({ width: 390, height: 720 })
    const mobileChat = await bounds(chatField)
    const mobileTeam = await bounds(teamField)
    assert.equal(mobileChat.x, mobileTeam.x)
    assert.ok(mobileTeam.y > mobileChat.y)
    assert.ok(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth))
    assert.equal(await chatField.inputValue(), '')
    assert.equal(await teamField.inputValue(), '')
    await chatField.fill('2')
    await teamField.fill('3')
    await dialog.getByRole('button', { name: 'Save tuning' }).click()
    await dialog.getByText('Saved', { exact: true }).waitFor()
    assert.deepEqual((await settings()).turnLimits, { chat: 2, team: 3 })
    for (const invalid of [0, -1, 1.5, '3', Number.MAX_SAFE_INTEGER + 1]) await save({ chat: invalid, team: null }, 400)
    await browser.close()
    browser = undefined

    await host.stop()
    host = await working.start()
    assert.deepEqual((await settings()).turnLimits, { chat: 2, team: 3 })
    assert.deepEqual((await run(chat)).failure, { reason: 'turn_limit', detail: '2 turns' })
    assert.equal((await run(teamChat)).failure?.reason, 'team_leader_failed')
    const trace = await json(host, '/sessions/' + teamChat.id + '/trace')
    const toolCounts = new Map()
    for (const step of trace.selected.steps.filter(step => step.kind === 'tool')) {
      toolCounts.set(step.seat, (toolCounts.get(step.seat) ?? 0) + 1)
    }
    assert.deepEqual([...toolCounts.values()].sort(), [3, 3])

    await save({ chat: null, team: 3 })
    assert.equal((await run(chat)).failure, undefined)
    assert.equal((await run(teamChat)).failure?.reason, 'team_leader_failed')
    await save({ chat: 2, team: null })
    assert.equal((await run(chat)).failure?.reason, 'turn_limit')
    assert.equal((await run(teamChat)).failure, undefined)

    await save({ chat: null, team: null })
    const held = await send(chat, 'Start a held run')
    await entered.promise
    await save({ chat: 2, team: null })
    const queued = await send(chat, 'Start the queued run', 'followUp')
    gate.resolve()
    await eventUntil(host, chat.id, frame => !frame.busy && frame.failure?.reason === 'turn_limit' &&
      frame.messages.some(message => message.text === 'Start the queued run'), 'queued run applies updated limit')
    const heldTrace = await json(host, '/sessions/' + chat.id + '/trace?run=' + held)
    const queuedTrace = await json(host, '/sessions/' + chat.id + '/trace?run=' + queued)
    assert.equal(heldTrace.selected.run.status, 'succeeded')
    assert.equal(heldTrace.selected.steps.filter(step => step.kind === 'tool').length, 13)
    assert.equal(queuedTrace.selected.run.reason, 'turn-limit')
    assert.equal(queuedTrace.selected.steps.filter(step => step.kind === 'tool').length, 2)
  } finally {
    gate.resolve()
    await browser?.close()
    await working.close()
    endpoint.closeAllConnections()
    await new Promise(resolve => endpoint.close(resolve))
  }
})
