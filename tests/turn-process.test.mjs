import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { eventUntil, fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

test('Chrome groups durable chat activity and preserves manual expansion, replies and history', { timeout: 60_000 }, async () => {
  const working = await fixture()
  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { model, messages } = JSON.parse(Buffer.concat(chunks))
    const user = messages.findLast(message => message.role === 'user').content
    const hasResults = messages.at(-1).role === 'tool'
    const mode = user.includes('Stop') ? 'stop' : user.includes('Errors') ? 'errors' : 'success'
    const gate = 'until test -f release-process; do sleep 0.2; done; printf gate-finished'
    const calls = mode === 'errors'
      ? [['read', {}], ['mcp__fixture__unknown_tool', { token: 'fixture-sensitive-value' }]]
      : mode === 'stop' ? [['bash', { command: 'sleep 30' }]]
        : [['read', { path: 'example.txt' }], ['grep', { pattern: 'local test fixture' }], ['bash', { command: gate }]]
    const frame = (delta, finish_reason = null) => 'data: ' + JSON.stringify({
      id: 'chatcmpl-process', object: 'chat.completion.chunk', created: 1, model,
      choices: [{ index: 0, delta, finish_reason }],
    }) + '\n\n'
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    if (user.includes('Queued')) {
      response.end(frame({ role: 'assistant', content: 'Queued reply.' }, 'stop') + 'data: [DONE]\n\n')
      return
    }
    if (hasResults || user.includes('Steer')) {
      response.end(frame({ role: 'assistant', content: mode === 'errors' ? '' : 'Final fixture reply.' }, 'stop') + 'data: [DONE]\n\n')
      return
    }
    const context = mode === 'success' ? '\n\n' + Array.from({ length: 24 }, (_, index) =>
      'Workspace context ' + index + ' stays visible while the tools run.').join('\n\n') : ''
    response.end(frame({ role: 'assistant', reasoning_content: 'Consider the file and search results.' }) +
      frame({ content: 'I will check the workspace.' + context }) +
      frame({ tool_calls: calls.map(([name, args], index) => ({
        index, id: mode + '-' + index, type: 'function', function: { name, arguments: JSON.stringify(args) },
      })) }, 'tool_calls') + 'data: [DONE]\n\n')
  })
  let browser
  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    let host = await working.start()
    const catalog = await json(host, '/models/custom-provider', { body: {
      name: 'Turn process fixture', api: 'openai-completions', baseUrl: 'http://127.0.0.1:' + endpoint.address().port + '/v1',
      models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 }],
    } })
    const provider = catalog.providers.find(item => item.name === 'Turn process fixture').id
    const [workspace] = await json(host, '/workspaces')
    const session = await json(host, '/sessions', { status: 201, body: {
      workspace: workspace.id, model: { provider, modelId: 'fixture' },
    } })
    const path = '/sessions/' + session.id
    const send = async (text, whenBusy) => {
      const requestId = randomUUID()
      await json(host, path + '/messages', { status: 202, body: { text, requestId, whenBusy } })
      return requestId
    }
    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage({ viewport: { width: 375, height: 720 } })
    page.setDefaultTimeout(8000)
    const openChat = () => page.goto(host.url + '?session=' + session.id)
    await openChat()
    const requestId = await send('Inspect the fixture')
    const processToggle = page.locator('button.turn-process-toggle')
    await processToggle.first().filter({ hasText: /Working… · Search · local test fixture/ }).waitFor()
    await page.getByText('I will check the workspace.').waitFor()
    assert.equal(await processToggle.first().getAttribute('aria-expanded'), 'false')
    await processToggle.first().press('Enter')
    const read = page.locator('.tool-card summary').filter({ hasText: 'Read · example.txt' })
    await read.press('Enter')
    await page.getByText('A local test fixture', { exact: true }).waitFor()
    await page.locator('.tool-card summary').filter({ hasText: 'Search · local test fixture' }).waitFor()
    assert.equal(await page.locator('.tool-card summary').filter({ hasText: 'Run command' }).count(), 0)
    assert.equal(await page.locator('.turn-thought').count(), 0)
    assert.equal(await page.getByText('Consider the file and search results.').count(), 0)
    assert.equal(await page.locator('.reply-actions-earlier').count(), 0)
    assert.equal(await read.textContent().then(text => text.trim()), 'Read · example.txt')
    assert.equal(await read.locator('svg').count(), 1)
    assert.equal(await read.locator('xpath=../..').evaluate(element => getComputedStyle(element).borderInlineStartWidth), '0px')
    await send('Steer this request', 'steer')
    await send('Queued second request', 'followUp')
    const timeline = page.locator('.timeline')
    await timeline.evaluate(element => { element.scrollTop = 20 })
    await page.waitForFunction(() => document.querySelector('.timeline').scrollTop === 20)
    await writeFile(join(working.paths[0], 'release-process'), '')
    await page.getByText('Final fixture reply.', { exact: true }).waitFor()
    await page.getByText('Queued reply.', { exact: true }).waitFor()
    const filtered = await eventUntil(host, session.id, frame => !frame.busy && frame.messages.some(message =>
      message.kind === 'assistant' && message.text === 'Queued reply.'))
    assert.equal(filtered.thinking, undefined)
    assert.equal(filtered.messages.some(message => message.kind === 'thinking'), false)
    assert.equal(filtered.messages.some(message => message.kind === 'tool' && message.name === 'bash'), false)
    assert.equal(filtered.messages.some(message => message.kind === 'assistant' && message.final === false &&
      message.text.includes('I will check the workspace.')), true)
    assert.doesNotMatch(JSON.stringify(filtered), /Consider the file and search results/)
    await page.locator('.reply-actions-earlier').waitFor()
    assert.equal(await page.locator('.reply-actions-earlier').count(), 1)
    assert.equal(await page.locator('.turn-thought').count(), 0)
    assert.equal(await page.getByText('Consider the file and search results.').count(), 0)
    assert.equal(await timeline.evaluate(element => element.scrollTop), 20)
    assert.equal(await processToggle.count(), 1)
    assert.equal(await processToggle.first().getAttribute('aria-expanded'), 'true')
    assert.equal(await read.evaluate(element => element.parentElement.open), true)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === window.innerWidth))
    const traced = await json(host, path + '/trace?run=' + requestId)
    assert.equal(traced.selected.run.status, 'succeeded')
    const readStep = traced.selected.steps.find(step => step.kind === 'tool' && step.name === 'read')
    assert.match(readStep.input, /example\.txt/)
    assert.match(readStep.output, /A local test fixture/)
    assert.equal(traced.selected.steps.some(step => step.kind === 'tool' && step.name === 'bash'), true)

    await host.stop()
    host = await working.start()
    await openChat()
    await page.getByText('Final fixture reply.', { exact: true }).waitFor()
    assert.equal(await processToggle.first().getAttribute('aria-expanded'), 'false')
    assert.equal(await read.isVisible(), false)
    await page.getByText('Queued reply.', { exact: true }).waitFor()
    await send('Errors')
    const errors = await eventUntil(host, session.id, frame => !frame.busy && frame.messages.some(message =>
      message.kind === 'tool' && message.name === 'mcp__fixture__unknown_tool' && message.status === 'error'))
    const missing = errors.messages.findLast(message => message.kind === 'tool' && message.name === 'read')
    assert.equal(missing.summary, 'Read')
    assert.equal(missing.status, 'error')
    assert.doesNotMatch(JSON.stringify(errors), /fixture-sensitive-value/)
    const unknown = page.locator('.tool-card summary').filter({ hasText: 'MCP tool · unknown tool' })
    const ended = processToggle.last()
    await ended.filter({ hasText: /No final reply.*2 failed/ }).waitFor()
    assert.equal(await ended.getAttribute('aria-expanded'), 'false')
    await ended.press('Enter')
    await unknown.waitFor()
    assert.match(await unknown.textContent(), /Failed/)
    assert.equal(await processToggle.count(), 2)
    assert.equal(await page.getByText('Final fixture reply.', { exact: true }).count(), 1)

    await send('Stop')
    await eventUntil(host, session.id, frame => frame.busy)
    await page.getByRole('button', { name: 'Stop generation' }).click()
    await page.getByText('Generation stopped.', { exact: true }).waitFor()
    assert.equal(await page.locator('.tool-card summary').filter({ hasText: 'Run command' }).count(), 0)
    assert.equal(await processToggle.count(), 2)

    await page.evaluate(() => localStorage.setItem('ohmyagent.locale', 'zh-CN'))
    await openChat()
    await processToggle.first().press('Enter')
    await page.locator('.tool-card summary').filter({ hasText: '读取 · example.txt' }).waitFor()
    await page.locator('.tool-card summary').filter({ hasText: '搜索 · local test fixture' }).waitFor()
    await processToggle.last().press('Enter')
    await page.locator('.tool-card summary').filter({ hasText: 'MCP 工具 · unknown tool' }).waitFor()
    assert.equal(await page.locator('.tool-card summary').filter({ hasText: /运行命令|Run command/ }).count(), 0)
  } finally {
    await browser?.close()
    await working.close()
    endpoint.closeAllConnections()
    await new Promise(resolve => endpoint.close(resolve))
  }
})

test('Loading an older transcript page joins a split tool call and result in order', { timeout: 25_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    const session = await json(host, '/sessions', { status: 201, body: {} })
    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    const result = {
      id: '4:0', kind: 'tool', callId: 'split-read', resultOnly: true, status: 'done',
      name: 'read', summary: 'Read', text: 'Result in the newer page',
    }
    const snapshot = { queue: [], busy: false, partial: '', before: 3, messages: [
      result, { id: '5:0', kind: 'assistant', text: 'Answer in the newer page.', createdAt: 90_000, endedAt: 92_000, final: true },
    ] }
    await page.addInitScript(frame => {
      window.EventSource = class {
        constructor() {
          queueMicrotask(() => this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(frame) })))
        }
        close() {}
      }
    }, snapshot)
    await page.route('**/api/sessions/' + session.id + '/history?before=3', route => route.fulfill({
      json: { messages: [
        { id: '1:0', kind: 'user', text: 'Read a file.', createdAt: 1000 },
        { id: '3:0:split-read', kind: 'tool', callId: result.callId, status: 'unknown', name: 'read',
          summary: 'Read · example.txt', input: '{ "path": "example.txt" }', text: '' },
      ] },
    }))
    await page.goto(host.url + '?session=' + session.id)
    await page.getByText('Answer in the newer page.', { exact: true }).waitFor()
    const toggle = page.getByRole('button', { name: /^Completed/ })
    await toggle.press('Enter')
    const card = page.locator('.tool-card')
    await card.locator('summary').press('Enter')
    await card.getByText('Result in the newer page', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Load earlier messages' }).click()
    await page.getByText('Read a file.', { exact: true }).waitFor()
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
    assert.equal(await card.count(), 1)
    await page.getByRole('button', { name: 'Completed · 1m 31s' }).waitFor()
    await card.locator('summary').getByText('Read · example.txt', { exact: true }).waitFor()
    await card.getByText('{ "path": "example.txt" }', { exact: true }).waitFor()
    await card.getByText('Result in the newer page', { exact: true }).waitFor()
  } finally { await browser?.close(); await working.close() }
})
