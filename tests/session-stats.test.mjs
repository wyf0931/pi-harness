import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { AssistantMessageEventStream } from '@earendil-works/pi-ai'
import { firstTokenMsOf, trackModelTiming } from '../packages/pi-adapter/model-timing.ts'
import { projectSessionStats } from '../packages/pi-adapter/session-stats.ts'
import { eventUntil, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

function assistant(overrides = {}) {
  return {
    role: 'assistant', content: [{ type: 'text', text: 'ok' }],
    api: 'openai-completions', provider: 'fixture', model: 'fixture',
    usage: { input: 1, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 11 },
    stopReason: 'stop', timestamp: Date.now(), ...overrides,
  }
}

test('projectSessionStats aggregates turns, steps, model/tool time, TTFT, and TPS', () => {
  const entries = [
    { id: 1, conversationId: 1, kind: 'pi.user', model: [{ role: 'user', content: 'First', timestamp: 1 }] },
    { id: 2, conversationId: 1, kind: 'pi.assistant', model: [assistant({
      content: [{ type: 'text', text: 'calling' }, { type: 'toolCall', id: 'call-1', name: 'bash', arguments: {} }],
      stopReason: 'toolUse', timestamp: 10, durationMs: 2000, firstTokenMs: 500,
      usage: { input: 10, output: 40, cacheRead: 0, cacheWrite: 0, totalTokens: 50 },
    })] },
    { id: 3, conversationId: 1, kind: 'pi.tool', model: [{
      role: 'toolResult', toolCallId: 'call-1', toolName: 'bash', content: [{ type: 'text', text: 'ok' }],
      isError: false, timestamp: 4000, durationMs: 1500,
      nestedCalls: { complete: true, calls: [{ id: 'nested-1', name: 'read', status: 'ok', durationMs: 250 }] },
    }] },
    { id: 4, conversationId: 1, kind: 'pi.assistant', model: [assistant({
      content: [{ type: 'text', text: 'Final' }], timestamp: 5000, durationMs: 4000, firstTokenMs: 1500,
      usage: { input: 5, output: 60, cacheRead: 0, cacheWrite: 0, totalTokens: 65 },
    })] },
    { id: 5, conversationId: 1, kind: 'app.auxiliary-model', data: {
      kind: 'image', provider: 'fixture', model: 'image-fixture', at: 9000, durationMs: 500, status: 'succeeded',
    } },
    { id: 6, conversationId: 1, kind: 'app.guardrail-event', data: { ruleId: 'test', at: 9500 } },
  ]
  const stats = projectSessionStats(entries)
  assert.deepEqual(stats, {
    turns: 1,
    steps: 5,
    modelDurationMs: 6500,
    toolDurationMs: 1750,
    ttftMs: 1000,
    tps: 100 / 6,
  })
  assert.equal(projectSessionStats([]), undefined)
})

test('projectSessionStats omits unmeasured timing instead of fabricating zero', () => {
  const unmeasured = projectSessionStats([
    { id: 1, conversationId: 1, kind: 'pi.user', model: [{ role: 'user', content: 'Legacy', timestamp: 1 }] },
    { id: 2, conversationId: 1, kind: 'pi.assistant', model: [assistant({
      content: [{ type: 'text', text: 'Legacy reply' }, { type: 'toolCall', id: 'call-1', name: 'read', arguments: {} }],
      stopReason: 'toolUse', timestamp: 2,
    })] },
  ])
  assert.deepEqual(unmeasured, { turns: 1, steps: 2 })

  const legacyDuration = projectSessionStats([
    { id: 1, conversationId: 1, kind: 'pi.user', model: [{ role: 'user', content: 'Legacy', timestamp: 1 }] },
    { id: 2, conversationId: 1, kind: 'pi.assistant', model: [assistant({
      content: [{ type: 'text', text: 'Legacy reply' }], timestamp: 2, durationMs: 3000,
      usage: { input: 2, output: 30, cacheRead: 0, cacheWrite: 0, totalTokens: 32 },
    })] },
  ])
  assert.deepEqual(legacyDuration, {
    turns: 1,
    steps: 1,
    modelDurationMs: 3000,
    toolDurationMs: 0,
    tps: 10,
  })

  assert.deepEqual(projectSessionStats([
    { id: 1, conversationId: 1, kind: 'pi.user', model: [{ role: 'user', content: 'Waiting', timestamp: 1 }] },
  ]), { turns: 1, steps: 0, modelDurationMs: 0, toolDurationMs: 0 })
})

test('trackModelTiming records first content event latency only when a token stream arrives', async () => {
  const stream = new AssistantMessageEventStream()
  const timed = trackModelTiming({ streamSimple: () => stream }).streamSimple({}, { messages: [] })
  const message = assistant({ timestamp: Date.now() })
  const events = (async () => {
    for await (const event of timed) void event
  })()
  timed.push({ type: 'start', partial: message })
  await delay(35)
  timed.push({ type: 'text_delta', contentIndex: 0, delta: 'hi', partial: message })
  timed.push({ type: 'done', reason: 'stop', message })
  const result = await timed.result()
  await events
  const ttft = firstTokenMsOf(result)
  assert.ok(ttft !== undefined && ttft >= 20 && ttft <= 500, `Unexpected TTFT ${ttft}`)
  assert.ok(result.durationMs !== undefined && result.durationMs >= ttft, `Unexpected duration ${result.durationMs}`)

  const emptyStream = new AssistantMessageEventStream()
  const emptyTimed = trackModelTiming({ streamSimple: () => emptyStream }).streamSimple({}, { messages: [] })
  const emptyMessage = assistant({ content: [], timestamp: Date.now() })
  const drained = (async () => {
    for await (const event of emptyTimed) void event
  })()
  emptyTimed.push({ type: 'start', partial: emptyMessage })
  emptyTimed.push({ type: 'done', reason: 'stop', message: emptyMessage })
  const emptyResult = await emptyTimed.result()
  await drained
  assert.equal(firstTokenMsOf(emptyResult), undefined)
})

async function startStatsProvider() {
  const endpoint = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const payload = JSON.parse(body)
    const last = payload.messages.at(-1)
    const frame = (delta, finishReason, extra = {}) => 'data: ' + JSON.stringify({
      id: 'chatcmpl-session-stats', object: 'chat.completion.chunk', created: 1, model: payload.model,
      choices: [{ index: 0, delta, finish_reason: finishReason }],
      ...extra,
    }) + '\n\n'
    response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'keep-alive' })
    let closed = false
    request.on('close', () => { closed = true })
    const wait = async ms => {
      await delay(ms)
      if (closed) return false
      return true
    }
    if (last?.role === 'tool') {
      if (!await wait(120)) return
      response.write(frame({ role: 'assistant', content: 'Tool ' }, null))
      if (!await wait(50)) return
      response.write(frame({ content: 'finished' }, null))
      response.end(frame({}, 'stop', { usage: { prompt_tokens: 300, completion_tokens: 60 } }) + 'data: [DONE]\n\n')
      return
    }
    const content = typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content ?? '')
    if (content.includes('Run a tool')) {
      if (!await wait(180)) return
      response.end(frame({ role: 'assistant', tool_calls: [{
        index: 0, id: 'stats-tool-call', type: 'function',
        function: { name: 'bash', arguments: JSON.stringify({ command: 'sleep 1' }) },
      }] }, 'tool_calls', { usage: { prompt_tokens: 100, completion_tokens: 30 } }) + 'data: [DONE]\n\n')
      return
    }
    if (!await wait(100)) return
    response.write(frame({ role: 'assistant', content: 'Stats ' }, null))
    if (!await wait(40)) return
    response.write(frame({ content: 'reply' }, null))
    response.end(frame({}, 'stop', { usage: { prompt_tokens: 120, completion_tokens: 40 } }) + 'data: [DONE]\n\n')
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')
  return endpoint
}

async function createStatsProvider(host, endpoint, name) {
  const catalog = await json(host, '/models/custom-provider', { body: {
    name, api: 'openai-completions', baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
    models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 }],
  } })
  return catalog.providers.find(item => item.id && item.name === name).id
}

function traceTotals(selected) {
  let modelDurationMs = 0
  let toolDurationMs = 0
  let steps = 0
  let output = 0
  let duration = 0
  for (const step of selected.steps) {
    if (step.kind === 'model') {
      steps += 1
      modelDurationMs += step.durationMs ?? 0
      if ((step.durationMs ?? 0) > 0 && (step.outputTokens ?? 0) > 0) {
        output += step.outputTokens
        duration += step.durationMs
      }
    } else if (step.kind === 'tool') {
      steps += 1
      toolDurationMs += step.durationMs ?? 0
    }
  }
  return { modelDurationMs, toolDurationMs, steps, output, duration }
}

async function waitFor(check, { timeout = 8000, interval = 50, label = 'condition' } = {}) {
  const deadline = Date.now() + timeout
  let last
  while (Date.now() < deadline) {
    try {
      last = await check()
      if (last) return last
    } catch (error) { last = error }
    await delay(interval)
  }
  throw new Error(`Timed out waiting for ${label}: ${last instanceof Error ? last.message : JSON.stringify(last)}`)
}

test('Host aggregates session stats across turns, tool calls, Trace, and restarts', { timeout: 60_000 }, async () => {
  const working = await fixture()
  const endpoint = await startStatsProvider()
  let host
  try {
    host = await working.start({ coding: true })
    const provider = await createStatsProvider(host, endpoint, 'Stats fixture provider')
    const [workspace] = await json(host, '/workspaces')
    const session = await json(host, '/sessions', { status: 201, body: {
      workspace: workspace.id, model: { provider, modelId: 'fixture' },
    } })
    const path = `/sessions/${session.id}`
    const empty = await eventUntil(host, session.id, frame => !frame.busy && frame.messages.length === 0)
    assert.equal(empty.stats, undefined)

    const firstRequest = randomUUID()
    await json(host, path + '/messages', { status: 202, body: { requestId: firstRequest, text: 'Run a tool' } })
    await eventUntil(host, session.id, frame => !frame.busy && frame.messages.some(item => item.kind === 'assistant'))
    const secondRequest = randomUUID()
    await json(host, path + '/messages', { status: 202, body: { requestId: secondRequest, text: 'Second turn' } })
    const snapshot = await eventUntil(host, session.id, frame => !frame.busy && frame.messages.filter(item => item.kind === 'assistant').length >= 2)
    const stats = snapshot.stats
    assert.ok(stats, 'Expected cumulative session stats in the snapshot')
    assert.equal(stats.turns, 2)
    assert.equal(stats.steps, 4)
    assert.ok(stats.modelDurationMs > 0)
    assert.ok(stats.toolDurationMs >= 500, `Expected recorded bash tool duration, got ${stats.toolDurationMs}`)
    assert.ok(stats.ttftMs !== undefined && stats.ttftMs > 0, `Expected real TTFT, got ${stats.ttftMs}`)
    assert.ok(stats.tps !== undefined && stats.tps > 0, `Expected real TPS, got ${stats.tps}`)

    const firstTrace = (await json(host, path + '/trace?run=' + firstRequest)).selected
    const secondTrace = (await json(host, path + '/trace?run=' + secondRequest)).selected
    const totals = [firstTrace, secondTrace].map(traceTotals).reduce((sum, item) => ({
      modelDurationMs: sum.modelDurationMs + item.modelDurationMs,
      toolDurationMs: sum.toolDurationMs + item.toolDurationMs,
      steps: sum.steps + item.steps,
      output: sum.output + item.output,
      duration: sum.duration + item.duration,
    }), { modelDurationMs: 0, toolDurationMs: 0, steps: 0, output: 0, duration: 0 })
    assert.equal(stats.modelDurationMs, totals.modelDurationMs)
    assert.equal(stats.toolDurationMs, totals.toolDurationMs)
    assert.equal(stats.steps, totals.steps)
    assert.ok(totals.output > 0 && totals.duration > 0)
    assert.ok(Math.abs(stats.tps - totals.output / (totals.duration / 1000)) < 1e-6)

    await host.stop()
    host = await working.start({ coding: true })
    const restored = await eventUntil(host, session.id, frame => !frame.busy && frame.stats?.steps === stats.steps)
    assert.deepEqual(restored.stats, stats)

    const blank = await json(host, '/sessions', { status: 201, body: {
      workspace: workspace.id, model: { provider, modelId: 'fixture' },
    } })
    const blankSnapshot = await eventUntil(host, blank.id, frame => !frame.busy && frame.messages.length === 0)
    assert.equal(blankSnapshot.stats, undefined)
  } finally {
    await host?.stop().catch(() => {})
    await working.close()
    if (endpoint.listening) await new Promise(resolve => endpoint.close(resolve))
  }
})

function durationText(ms, locale) {
  if (ms === undefined) return 'N/A'
  if (ms === 0) return locale === 'zh-CN' ? '0 秒' : '0s'
  if (ms < 1000) return locale === 'zh-CN' ? '<1 秒' : '<1s'
  const total = Math.floor(ms / 1000)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const seconds = total % 60
  if (locale === 'zh-CN') {
    if (hours > 0) return `${hours} 小时 ${minutes} 分 ${seconds} 秒`
    if (minutes > 0) return `${minutes} 分 ${seconds} 秒`
    return `${seconds} 秒`
  }
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`
  if (minutes > 0) return `${minutes}m ${seconds}s`
  return `${seconds}s`
}

function expectedView(stats, locale = 'en') {
  const tpsValue = stats.tps === undefined ? undefined
    : new Intl.NumberFormat(locale, { maximumFractionDigits: stats.tps >= 10 ? 0 : 1 }).format(stats.tps)
  const tpsText = tpsValue === undefined ? 'N/A' : `${tpsValue} tok/s`
  const counts = locale === 'zh-CN'
    ? `${stats.turns} 轮 ${stats.steps} 步`
    : `${stats.turns} ${stats.turns === 1 ? 'turn' : 'turns'} ${stats.steps} ${stats.steps === 1 ? 'step' : 'steps'}`
  const ttftText = stats.ttftMs === undefined ? 'N/A'
    : locale === 'zh-CN'
      ? `${new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(stats.ttftMs / 1000)} 秒`
      : `${new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(stats.ttftMs / 1000)}s`
  return {
    entry: stats.tps === undefined ? counts : `${counts} · ${tpsText}`,
    counts,
    values: [
      durationText(stats.modelDurationMs, locale),
      durationText(stats.toolDurationMs, locale),
      ttftText,
      tpsText,
    ],
  }
}

test('Chrome session stats popover covers entry, metrics, i18n, keyboard, narrow layout, N/A, and session switching', { timeout: 90_000 }, async () => {
  const working = await fixture()
  const endpoint = await startStatsProvider()
  let host
  let browser
  try {
    host = await working.start({ coding: false })
    const provider = await createStatsProvider(host, endpoint, 'Stats browser provider')
    const [workspace] = await json(host, '/workspaces')
    const createSession = async () => json(host, '/sessions', { status: 201, body: {
      workspace: workspace.id, model: { provider, modelId: 'fixture' },
    } })
    const emptySession = await createSession()
    const firstSession = await createSession()
    await json(host, `/sessions/${firstSession.id}/messages`, { status: 202, body: { requestId: randomUUID(), text: 'First stats' } })
    const firstSnapshot = await eventUntil(host, firstSession.id, frame =>
      !frame.busy && frame.messages.filter(item => item.kind === 'assistant').length >= 1)
    assert.ok(firstSnapshot.stats)
    const secondSession = await createSession()
    await json(host, `/sessions/${secondSession.id}/messages`, { status: 202, body: { requestId: randomUUID(), text: 'Second stats A' } })
    await eventUntil(host, secondSession.id, frame => !frame.busy && frame.messages.some(item => item.kind === 'assistant'))
    await json(host, `/sessions/${secondSession.id}/messages`, { status: 202, body: { requestId: randomUUID(), text: 'Second stats B' } })
    const secondSnapshot = await eventUntil(host, secondSession.id, frame =>
      !frame.busy && frame.messages.filter(item => item.kind === 'assistant').length >= 2)
    assert.ok(secondSnapshot.stats)
    assert.notEqual(secondSnapshot.stats.turns, firstSnapshot.stats.turns)

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.addInitScript(() => localStorage.setItem('ohmyagent.enabled-ui-plugins', 'developer-tools'))
    await page.goto(host.url + '?session=' + emptySession.id)
    await page.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
    await delay(250)
    assert.equal(await page.locator('.chat-session-stats-trigger').count(), 0)

    await page.goto(host.url + '?session=' + firstSession.id)
    const trigger = page.locator('.chat-session-stats-trigger')
    await trigger.waitFor()
    const view = expectedView(firstSnapshot.stats)
    assert.equal((await trigger.textContent()).trim(), view.entry)
    assert.equal(await trigger.locator('svg').count(), 1)
    assert.equal(await trigger.locator('svg').getAttribute('aria-hidden'), 'true')
    assert.equal(await page.locator('.chat-stats .chat-session-stats-trigger').count(), 1)
    assert.equal(await page.locator('.chat-stats').count(), 1)

    const buttonPaint = () => trigger.evaluate(async element => {
      await Promise.allSettled(element.getAnimations().map(animation => animation.finished))
      const { backgroundColor, color, borderTopWidth } = getComputedStyle(element)
      return { backgroundColor, color, borderTopWidth }
    })
    const idle = await buttonPaint()
    assert.deepEqual(idle, { backgroundColor: 'rgba(0, 0, 0, 0)', color: idle.color, borderTopWidth: '0px' })
    await trigger.hover()
    const hovered = await buttonPaint()
    assert.notEqual(hovered.backgroundColor, idle.backgroundColor)
    assert.equal(hovered.color, idle.color)
    assert.equal(hovered.borderTopWidth, '0px')

    await trigger.click()
    const popover = page.getByRole('region', { name: 'Session stats' })
    await popover.waitFor()
    assert.equal(await popover.locator('.chat-token-header strong').textContent(), 'Session stats')
    assert.equal(await popover.locator('.chat-token-header span').textContent(), view.counts)
    assert.equal(await popover.locator('.chat-session-stats-scope').textContent(), 'Current session total')
    assert.deepEqual(await popover.locator('.chat-token-metrics dt').allTextContents(), [
      'Model time', 'Tool time', 'Average first token (TTFT)', 'Output speed (TPS)',
    ])
    assert.deepEqual(await popover.locator('.chat-token-metrics dd').allTextContents(), view.values)
    assert.ok((await popover.boundingBox()).y + (await popover.boundingBox()).height < (await trigger.boundingBox()).y)
    await page.keyboard.press('Escape')
    await popover.waitFor({ state: 'hidden' })

    await trigger.focus()
    await page.keyboard.press('Enter')
    await popover.waitFor()
    await page.mouse.click(4, 4)
    await popover.waitFor({ state: 'hidden' })

    const chinese = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await chinese.addInitScript(() => {
      localStorage.setItem('ohmyagent.locale', 'zh-CN')
      localStorage.setItem('ohmyagent.enabled-ui-plugins', 'developer-tools')
    })
    await chinese.goto(host.url + '?session=' + firstSession.id)
    const chineseTrigger = chinese.locator('.chat-session-stats-trigger')
    await chineseTrigger.waitFor()
    const chineseView = expectedView(firstSnapshot.stats, 'zh-CN')
    assert.equal((await chineseTrigger.textContent()).trim(), chineseView.entry)
    await chineseTrigger.click()
    const chinesePopover = chinese.getByRole('region', { name: '会话统计' })
    await chinesePopover.waitFor()
    assert.equal(await chinesePopover.locator('.chat-token-header strong').textContent(), '会话统计')
    assert.equal(await chinesePopover.locator('.chat-session-stats-scope').textContent(), '当前会话累计')
    assert.deepEqual(await chinesePopover.locator('.chat-token-metrics dt').allTextContents(), [
      '模型用时', '工具调用用时', '首 token 平均（TTFT）', '输出速度（TPS）',
    ])
    assert.deepEqual(await chinesePopover.locator('.chat-token-metrics dd').allTextContents(), chineseView.values)
    await chinese.close()

    await page.setViewportSize({ width: 390, height: 844 })
    await trigger.click()
    await popover.waitFor()
    await page.waitForFunction(() => {
      const card = document.querySelector('.chat-session-stats-popover:popover-open')?.getBoundingClientRect()
      return card && card.left >= 7 && card.right <= window.innerWidth - 7
    })
    const layout = await page.evaluate(() => {
      const card = document.querySelector('.chat-session-stats-popover:popover-open')?.getBoundingClientRect()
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

    const secondItem = page.locator('.workspace-sessions .session-item').filter({ hasText: 'Second stats A' })
    await secondItem.waitFor()
    await secondItem.click()
    await waitFor(async () => (await trigger.textContent()).trim() === expectedView(secondSnapshot.stats).entry, {
      label: 'second session stats entry',
    })
    assert.equal(await trigger.textContent().then(text => text.trim()), expectedView(secondSnapshot.stats).entry)

    await host.stop()
    host = await working.start({ coding: false })
    await page.goto(host.url + '?session=' + firstSession.id)
    await trigger.waitFor()
    assert.equal((await trigger.textContent()).trim(), view.entry)

    const missing = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await missing.addInitScript(() => localStorage.setItem('ohmyagent.enabled-ui-plugins', 'developer-tools'))
    const missingSnapshot = {
      ...firstSnapshot,
      stats: { turns: 1, steps: 1, modelDurationMs: 2000, toolDurationMs: 0 },
    }
    await missing.route(`**/api/sessions/${firstSession.id}/events`, route => route.fulfill({
      contentType: 'text/event-stream', body: `data: ${JSON.stringify(missingSnapshot)}\n\n`,
    }))
    await missing.goto(host.url + '?session=' + firstSession.id)
    const missingTrigger = missing.locator('.chat-session-stats-trigger')
    await missingTrigger.waitFor()
    assert.equal((await missingTrigger.textContent()).trim(), '1 turn 1 step')
    await missingTrigger.click()
    const missingPopover = missing.getByRole('region', { name: 'Session stats' })
    await missingPopover.waitFor()
    assert.deepEqual(await missingPopover.locator('.chat-token-metrics dd').allTextContents(), ['2s', '0s', 'N/A', 'N/A'])
    await missing.close()
  } finally {
    await browser?.close()
    await host?.stop().catch(() => {})
    await working.close()
    if (endpoint.listening) await new Promise(resolve => endpoint.close(resolve))
  }
})
