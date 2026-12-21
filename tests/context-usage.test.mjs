import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { estimateMessageTokens, estimateTextTokens } from '@earendil-works/pi-ai/utils/estimate'
import { getCurrentSystemPrompt, getCurrentTools } from '@earendil-works/pi-ai/utils/transcript'
import { estimateContextUsage } from '../packages/pi-adapter/context-usage.ts'
import { eventUntil, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

const compactFormat = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const compact = value => value <= 0 ? '0' : compactFormat.format(value)

test('context usage estimates system prompt, tools, and conversation messages with a consistent total', () => {
  const tools = [{
    name: 'read', description: 'Read a workspace file',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  }]
  const messages = [
    { role: 'system', content: 'Base system prompt', sections: { instructions: '<instructions>\nBe careful.\n</instructions>' }, toolsAdded: tools, timestamp: 0 },
    { role: 'user', content: 'Hello there', timestamp: 1 },
    {
      role: 'assistant', content: [{ type: 'text', text: 'General Kenobi' }],
      api: 'openai-completions', provider: 'fixture', model: 'fixture',
      usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15 },
      stopReason: 'stop', timestamp: 2,
    },
    { role: 'user', content: 'Second question', timestamp: 3 },
  ]
  const usage = estimateContextUsage(messages, 8192)
  assert.equal(usage.contextWindow, 8192)
  assert.equal(usage.systemPrompt, estimateTextTokens(getCurrentSystemPrompt(messages)))
  assert.equal(usage.tools, estimateTextTokens(JSON.stringify(getCurrentTools(messages))))
  assert.equal(usage.messages, estimateMessageTokens(messages[1]) + estimateMessageTokens(messages[2]) + estimateMessageTokens(messages[3]))
  assert.equal(usage.totalTokens, usage.systemPrompt + usage.tools + usage.messages)
  assert.ok(usage.systemPrompt > 0 && usage.tools > 0 && usage.messages > 0)
  assert.equal(estimateContextUsage(messages).contextWindow, undefined)
  assert.equal(estimateContextUsage(messages, 0).contextWindow, undefined)
  assert.equal(estimateContextUsage(messages, Number.NaN).contextWindow, undefined)
  assert.equal(estimateContextUsage(messages, 8192.9).contextWindow, 8192)

  const patched = [
    ...messages,
    { role: 'system', content: '', sections: { instructions: null, extra: '<extra>\nAdded section\n</extra>' }, toolsRemoved: [{ name: 'read' }], timestamp: 4 },
  ]
  const next = estimateContextUsage(patched, 8192)
  assert.equal(next.tools, 0)
  assert.equal(next.systemPrompt, estimateTextTokens(getCurrentSystemPrompt(patched)))
  assert.notEqual(next.systemPrompt, usage.systemPrompt)
  assert.equal(next.messages, usage.messages)
  assert.equal(next.totalTokens, next.systemPrompt + next.tools + next.messages)
})

async function startUsageProvider(responses) {
  let turn = 0
  const endpoint = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const payload = JSON.parse(body)
    const usage = responses[Math.min(turn++, responses.length - 1)]
    const frame = (delta, finishReason, extra = {}) => 'data: ' + JSON.stringify({
      id: 'chatcmpl-context-usage', object: 'chat.completion.chunk', created: 1, model: payload.model,
      choices: [{ index: 0, delta, finish_reason: finishReason }], ...extra,
    }) + '\n\n'
    response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
    response.end(
      frame({ role: 'assistant', content: 'Context fixture reply' }, null) +
      frame({}, 'stop', { usage }) + 'data: [DONE]\n\n',
    )
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')
  return endpoint
}

async function createProvider(host, endpoint, name) {
  const catalog = await json(host, '/models/custom-provider', { body: {
    name, api: 'openai-completions', baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
    models: [
      { id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 },
      { id: 'large', name: 'Large fixture', contextWindow: 16384, maxTokens: 512 },
    ],
  } })
  return catalog.providers.find(item => item.id && item.name === name).id
}

async function waitUntil(check, { timeout = 8000, interval = 50 } = {}) {
  const deadline = Date.now() + timeout
  let last
  while (Date.now() < deadline) {
    try {
      last = await check()
      if (last) return last
    } catch (error) { last = error }
    await new Promise(resolve => setTimeout(resolve, interval))
  }
  throw new Error('Timed out waiting for context usage update: ' + String(last instanceof Error ? last.message : last))
}

test('Host projects context usage, updates with messages, model switches, config changes, and restarts', { timeout: 60_000 }, async () => {
  const working = await fixture()
  const endpoint = await startUsageProvider([
    { prompt_tokens: 600, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 200 } },
    { prompt_tokens: 900, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 300 } },
  ])
  let host
  try {
    host = await working.start({ coding: false })
    const provider = await createProvider(host, endpoint, 'Context fixture provider')
    const [workspace] = await json(host, '/workspaces')
    const session = await json(host, '/sessions', { status: 201, body: {
      workspace: workspace.id, model: { provider, modelId: 'fixture' },
    } })
    const path = `/sessions/${session.id}`
    const send = async (text, count) => {
      await json(host, path + '/messages', { status: 202, body: { requestId: randomUUID(), text } })
      return eventUntil(host, session.id, frame => !frame.busy && frame.messages.filter(item => item.kind === 'assistant').length >= count)
    }

    const first = await send('Hello context', 1)
    const firstUsage = first.contextUsage
    assert.ok(firstUsage, 'Expected contextUsage in the snapshot')
    assert.equal(firstUsage.contextWindow, 8192)
    assert.equal(firstUsage.totalTokens, firstUsage.systemPrompt + firstUsage.tools + firstUsage.messages)
    assert.ok(firstUsage.systemPrompt > 0 && firstUsage.tools > 0 && firstUsage.messages > 0)

    const second = await send('B'.repeat(4000), 2)
    const secondUsage = second.contextUsage
    assert.ok(secondUsage)
    assert.equal(secondUsage.contextWindow, 8192)
    assert.equal(secondUsage.totalTokens, secondUsage.systemPrompt + secondUsage.tools + secondUsage.messages)
    assert.ok(secondUsage.messages > firstUsage.messages)
    assert.ok(secondUsage.totalTokens > firstUsage.totalTokens)

    await json(host, path + '/model', { body: { provider, modelId: 'large' } })
    const switched = await eventUntil(host, session.id, frame => !frame.busy && frame.contextUsage?.contextWindow === 16384)
    assert.equal(switched.contextUsage.totalTokens, secondUsage.totalTokens)
    assert.equal(switched.contextUsage.totalTokens, switched.contextUsage.systemPrompt + switched.contextUsage.tools + switched.contextUsage.messages)

    await json(host, `/models/custom-provider/${provider}/update`, { body: {
      name: 'Context fixture provider', api: 'openai-completions', baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
      models: [
        { id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 },
        { id: 'large', name: 'Large fixture', contextWindow: 32768, maxTokens: 512 },
      ],
    } })
    const reconfigured = await eventUntil(host, session.id, frame => !frame.busy && frame.contextUsage?.contextWindow === 32768)
    assert.equal(reconfigured.contextUsage.totalTokens, secondUsage.totalTokens)

    await host.stop()
    host = await working.start({ coding: false })
    const restored = await eventUntil(host, session.id, frame => !frame.busy && frame.contextUsage?.contextWindow === 32768)
    assert.deepEqual(restored.contextUsage, reconfigured.contextUsage)
  } finally {
    await host?.stop().catch(() => {})
    await working.close()
    if (endpoint.listening) await new Promise(resolve => endpoint.close(resolve))
  }
})

test('Chrome context usage popover covers percentage, breakdown, i18n, keyboard, narrow layout, and placeholders', { timeout: 90_000 }, async () => {
  const working = await fixture()
  const endpoint = await startUsageProvider([
    { prompt_tokens: 600, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 200 } },
    { prompt_tokens: 900, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 300 } },
  ])
  let host
  let browser
  try {
    host = await working.start({ coding: false })
    const provider = await createProvider(host, endpoint, 'Context browser provider')
    const [workspace] = await json(host, '/workspaces')
    const session = await json(host, '/sessions', { status: 201, body: {
      workspace: workspace.id, model: { provider, modelId: 'fixture' },
    } })
    await json(host, `/sessions/${session.id}/messages`, { status: 202, body: { requestId: randomUUID(), text: 'Hello context popover' } })
    const initial = await eventUntil(host, session.id, frame => !frame.busy && frame.messages.some(item => item.kind === 'assistant'))
    const usage = initial.contextUsage
    assert.ok(usage)
    assert.equal(usage.contextWindow, 8192)
    const percent = Math.round(usage.totalTokens / usage.contextWindow * 100)
    const rangeText = `~${compact(usage.totalTokens)} / ${compact(usage.contextWindow)}`
    const breakdown = [`~${compact(usage.systemPrompt)}`, `~${compact(usage.tools)}`, `~${compact(usage.messages)}`]

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(host.url + '?session=' + session.id)
    const trigger = page.locator('.chat-context-trigger')
    await trigger.waitFor()
    assert.equal((await trigger.textContent()).trim(), `${percent}%`)
    assert.equal(await trigger.locator('svg').count(), 1)
    assert.equal(await trigger.locator('svg').getAttribute('aria-hidden'), 'true')
    assert.equal(await page.locator('.chat-stats .chat-context-trigger').count(), 1)
    assert.equal(await page.locator('.chat-stats').count(), 1)

    await trigger.click()
    const popover = page.getByRole('region', { name: 'Context usage' })
    await popover.waitFor()
    assert.equal(await popover.locator('.chat-context-header strong').textContent(), `Context used ${percent}%`)
    assert.equal(await popover.locator('.chat-context-header span').textContent(), rangeText)
    assert.equal(await popover.locator('.chat-context-header span').getAttribute('title'), `${usage.totalTokens.toLocaleString('en')} / ${usage.contextWindow.toLocaleString('en')}`)
    const progress = popover.getByRole('progressbar', { name: 'Context window used' })
    assert.equal(await progress.getAttribute('aria-valuenow'), String(Math.min(100, percent)))
    assert.equal(await progress.getAttribute('aria-valuetext'), `${percent}%`)
    assert.deepEqual(await popover.locator('.chat-context-breakdown dt').allTextContents(), ['System prompt', 'Tool definitions', 'Conversation messages'])
    assert.deepEqual(await popover.locator('.chat-context-breakdown dd').allTextContents(), breakdown)
    await page.keyboard.press('Escape')
    await popover.waitFor({ state: 'hidden' })

    await trigger.focus()
    await page.keyboard.press('Enter')
    await popover.waitFor()
    await page.mouse.click(4, 4)
    await popover.waitFor({ state: 'hidden' })

    const chinese = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await chinese.addInitScript(() => localStorage.setItem('ohmyagent.locale', 'zh-CN'))
    await chinese.goto(host.url + '?session=' + session.id)
    await chinese.locator('.chat-context-trigger').click()
    const chinesePopover = chinese.getByRole('region', { name: '上下文用量' })
    await chinesePopover.waitFor()
    assert.equal(await chinesePopover.locator('.chat-context-header strong').textContent(), `上下文已用 ${percent}%`)
    assert.deepEqual(await chinesePopover.locator('.chat-context-breakdown dt').allTextContents(), ['系统提示词', '工具定义', '对话消息'])
    assert.deepEqual(await chinesePopover.locator('.chat-context-breakdown dd').allTextContents(), breakdown)
    await chinese.close()

    await page.setViewportSize({ width: 390, height: 844 })
    await trigger.click()
    await popover.waitFor()
    await page.waitForFunction(() => {
      const card = document.querySelector('.chat-context-popover:popover-open')?.getBoundingClientRect()
      return card && card.left >= 7 && card.right <= window.innerWidth - 7
    })
    const layout = await page.evaluate(() => {
      const card = document.querySelector('.chat-context-popover:popover-open')?.getBoundingClientRect()
      const stats = document.querySelector('.chat-stats')?.getBoundingClientRect()
      return card && stats && {
        cardLeft: card.left, cardRight: card.right, viewport: window.innerWidth,
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        statsLeft: stats.left, statsRight: stats.right,
      }
    })
    assert.ok(layout)
    assert.equal(layout.overflow, false)
    assert.ok(layout.cardLeft >= 7 && layout.cardRight <= layout.viewport - 7, JSON.stringify(layout))
    assert.ok(layout.statsLeft >= 0 && layout.statsRight <= layout.viewport)
    await page.keyboard.press('Escape')

    await page.setViewportSize({ width: 1280, height: 800 })
    await page.locator('.model-trigger').click()
    const modelOptions = page.getByRole('region', { name: 'Available models' })
    await modelOptions.getByRole('button', { name: 'Large fixture', exact: true }).click()
    await page.keyboard.press('Escape')
    const switchedPercent = Math.round(usage.totalTokens / 16384 * 100)
    await waitUntil(async () => (await trigger.textContent()).trim() === `${switchedPercent}%`)
    assert.equal(await trigger.getAttribute('aria-label'), `Context usage ${switchedPercent}%`)
    await trigger.click()
    await popover.waitFor()
    assert.equal(await popover.locator('.chat-context-header strong').textContent(), `Context used ${switchedPercent}%`)
    assert.equal(await popover.locator('.chat-context-header span').textContent(), `~${compact(usage.totalTokens)} / ${compact(16384)}`)
    await page.keyboard.press('Escape')

    await host.stop()
    host = await working.start({ coding: false })
    await page.goto(host.url + '?session=' + session.id)
    await trigger.waitFor()
    assert.equal((await trigger.textContent()).trim(), `${switchedPercent}%`)

    const snapshot = await eventUntil(host, session.id, frame => !frame.busy && frame.contextUsage?.contextWindow === 16384)
    assert.equal(snapshot.contextUsage.totalTokens, usage.totalTokens)

    const missing = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await missing.route('**/api/models', async route => {
      const response = await route.fetch()
      const body = await response.json()
      for (const item of body.providers) for (const model of item.models) delete model.contextWindow
      await route.fulfill({ response, json: body })
    })
    await missing.route(`**/api/sessions/${session.id}/events`, route => route.fulfill({
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify({ ...snapshot, contextUsage: { ...snapshot.contextUsage, contextWindow: undefined } })}\n\n`,
    }))
    await missing.goto(host.url + '?session=' + session.id)
    const missingTrigger = missing.locator('.chat-context-trigger')
    await missingTrigger.waitFor()
    assert.equal((await missingTrigger.textContent()).trim(), 'N/A')
    assert.equal(await missingTrigger.getAttribute('aria-label'), 'Context usage N/A')
    await missingTrigger.click()
    const missingPopover = missing.getByRole('region', { name: 'Context usage' })
    await missingPopover.waitFor()
    assert.equal(await missingPopover.locator('.chat-context-header strong').textContent(), 'Context used N/A')
    assert.equal(await missingPopover.locator('.chat-context-header span').textContent(), `~${compact(usage.totalTokens)} / N/A`)
    assert.equal(await missingPopover.getByRole('progressbar').count(), 0)
    assert.deepEqual(await missingPopover.locator('.chat-context-breakdown dd').allTextContents(), breakdown)
    await missing.close()

    const hidden = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await hidden.route(`**/api/sessions/${session.id}/events`, route => route.fulfill({
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify({ ...snapshot, contextUsage: undefined })}\n\n`,
    }))
    await hidden.goto(host.url + '?session=' + session.id)
    await hidden.locator('.chat-stats').waitFor()
    assert.equal(await hidden.locator('.chat-context-trigger').count(), 0)
    assert.equal(await hidden.locator('.chat-token-trigger').count(), 1)
    await hidden.close()

    const overflow = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const total = Math.round(16384 * 1.2)
    const extra = total - snapshot.contextUsage.totalTokens
    const overflowUsage = {
      ...snapshot.contextUsage,
      totalTokens: total,
      messages: snapshot.contextUsage.messages + extra,
    }
    await overflow.route(`**/api/sessions/${session.id}/events`, route => route.fulfill({
      contentType: 'text/event-stream', body: `data: ${JSON.stringify({ ...snapshot, contextUsage: overflowUsage })}\n\n`,
    }))
    await overflow.goto(host.url + '?session=' + session.id)
    const overflowTrigger = overflow.locator('.chat-context-trigger')
    await overflowTrigger.waitFor()
    assert.equal((await overflowTrigger.textContent()).trim(), '120%')
    await overflowTrigger.click()
    const overflowPopover = overflow.getByRole('region', { name: 'Context usage' })
    await overflowPopover.waitFor()
    assert.equal(await overflowPopover.locator('.chat-context-header strong').textContent(), 'Context used 120%')
    assert.equal(await overflowPopover.getByRole('progressbar').getAttribute('aria-valuenow'), '100')
    assert.equal(await overflowPopover.locator('.chat-context-progress > span').evaluate(element => element.style.width), '100%')
    assert.equal(await overflow.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false)
    await overflow.close()
  } finally {
    await browser?.close()
    await host?.stop().catch(() => {})
    await working.close()
    if (endpoint.listening) await new Promise(resolve => endpoint.close(resolve))
  }
})
