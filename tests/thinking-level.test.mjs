import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { nearestThinkingLevel } from '../packages/protocol/index.ts'
import { configureTestModel, eventUntil, fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined)

test('Reasoning correction chooses the nearest legal level and lower level on a tie', () => {
  assert.equal(nearestThinkingLevel(['xhigh', 'medium'], 'high'), 'medium')
  assert.equal(nearestThinkingLevel(['low', 'xhigh'], 'max'), 'xhigh')
  assert.equal(nearestThinkingLevel(['low', 'max'], 'max'), 'max')
  assert.equal(nearestThinkingLevel(['high', 'low']), 'low')
  assert.equal(nearestThinkingLevel([]), 'off')
})

test('Chat reasoning levels are declared, mapped on the wire, traced, corrected and persisted', { timeout: 45_000 }, async () => {
  const working = await fixture()
  const requests = []
  const endpoint = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const { model, reasoning_effort: effort } = JSON.parse(body)
    requests.push({ model, effort })
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.end('data: ' + JSON.stringify({
      id: 'chatcmpl-effort', object: 'chat.completion.chunk', created: 1, model,
      choices: [{ index: 0, delta: { role: 'assistant', content: 'EFFORT_OK' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
    }) + '\n\ndata: [DONE]\n\n')
  })
  let browser
  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    let host = await working.start({ coding: false })
    const model = (id, name, thinkingLevelMap) => ({ id, name, contextWindow: 8192, maxTokens: 512, thinkingLevelMap })
    const catalog = await json(host, '/models/custom-provider', { body: {
      name: 'Effort fixture', api: 'openai-completions', baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
      models: [
        model('multi', 'Multi effort', { low: 'low', high: 'medium', max: 'high', minimal: null }),
        model('restricted', 'Restricted effort', { low: 'low', high: 'high' }),
        model('single', 'Single effort', { medium: 'medium' }),
        model('plain', 'Plain model'),
      ],
    } })
    const provider = catalog.providers.find(item => item.name === 'Effort fixture')
    assert.deepEqual(provider.models.map(item => [item.id, item.thinkingLevels]), [
      ['multi', ['low', 'high', 'max']], ['restricted', ['low', 'high']], ['single', ['medium']], ['plain', ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']],
    ])
    await json(host, '/models/default', { body: { provider: provider.id, modelId: 'multi' } })
    const defaultSession = await json(host, '/sessions', { status: 201, body: {} })
    assert.equal(defaultSession.thinkingLevel, 'low')
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(8_000)
    await page.goto(host.url)
    const trigger = page.getByRole('button', { name: /^Select model, current model/ })
    const region = page.getByRole('region', { name: 'Available models' })
    const effort = region.getByRole('slider', { name: 'Reasoning', exact: true })
    const stops = region.locator('.model-effort-stop')
    const openPicker = async () => { await trigger.click(); await region.getByRole('button', { name: 'Multi effort', exact: true }).waitFor() }
    const chooseStop = async name => {
      await region.getByRole('button', { name, exact: true }).click()
      await page.waitForFunction(() => document.querySelector('.model-effort-slider')?.getAttribute('aria-disabled') !== 'true')
    }
    await openPicker()
    assert.deepEqual(await stops.evaluateAll(items => items.map(item => item.getAttribute('aria-label'))), ['Low', 'High', 'Maximum'])
    assert.equal(await effort.getAttribute('aria-valuetext'), 'Low')
    const sliderBounds = await effort.boundingBox()
    await page.mouse.move(sliderBounds.x + 8, sliderBounds.y + sliderBounds.height / 2)
    await page.mouse.down()
    await page.mouse.move(sliderBounds.x + sliderBounds.width - 8, sliderBounds.y + sliderBounds.height / 2, { steps: 12 })
    await page.mouse.up()
    assert.equal(await effort.getAttribute('aria-valuetext'), 'Maximum')
    assert.ok(await region.evaluate(element => element.getBoundingClientRect().left >= 0 && element.getBoundingClientRect().right <= innerWidth))
    assert.ok(await page.locator('.composer-toolbar').evaluate(toolbar => {
      const bounds = toolbar.getBoundingClientRect()
      return [...toolbar.querySelectorAll(':scope > button, .model-trigger')].every(control => control.getBoundingClientRect().right <= bounds.right + 1)
    }))
    await page.getByRole('textbox', { name: 'Message' }).fill('Draft effort')
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.getByText('EFFORT_OK', { exact: true }).waitFor()
    await page.waitForURL(url => url.searchParams.has('session'))
    const sessionId = Number(new URL(page.url()).searchParams.get('session'))
    const path = `/sessions/${sessionId}`
    const getSession = async () => (await json(host, '/sessions')).find(item => item.id === sessionId)
    assert.equal((await getSession()).thinkingLevel, 'max')
    assert.deepEqual(requests.at(-1), { model: 'multi', effort: 'high' })
    const firstTrace = await json(host, path + '/trace')
    assert.deepEqual(JSON.parse(firstTrace.selected.steps.find(step => step.kind === 'model').params), {
      thinkingLevel: 'max', providerThinkingLevel: 'high',
    })
    await page.getByRole('tab', { name: 'Trace' }).click()
    const traceStep = page.locator('.trace-step[data-kind="model"]').first()
    await traceStep.getByRole('button').click()
    const params = page.locator('pre[aria-label="Parameters"]')
    assert.deepEqual(JSON.parse(await params.textContent()), { thinkingLevel: 'max', providerThinkingLevel: 'high' })
    await host.stop()
    host = await working.start({ coding: false })
    await page.goto(host.url + '?session=' + sessionId)
    await openPicker()
    assert.equal(await effort.getAttribute('aria-valuetext'), 'Maximum')
    await region.getByRole('button', { name: 'Restricted effort' }).click()
    await page.getByRole('button', { name: 'Select model, current model Restricted effort' }).waitFor()
    assert.equal(await region.count(), 1)
    assert.equal(await effort.getAttribute('aria-valuetext'), 'High')
    assert.equal(await page.locator('.composer-status').filter({ hasText: 'Reasoning adjusted' }).count(), 0)
    assert.equal((await getSession()).thinkingLevel, 'high')
    assert.deepEqual(await stops.evaluateAll(items => items.map(item => item.getAttribute('aria-label'))), ['Low', 'High'])
    await effort.focus()
    await effort.press('Home')
    await page.waitForFunction(() => document.querySelector('.model-effort-slider')?.getAttribute('aria-valuetext') === 'Low' &&
      document.querySelector('.model-effort-slider')?.getAttribute('aria-disabled') !== 'true')
    const requestId = randomUUID()
    await json(host, path + '/messages', { status: 202, body: { requestId, text: 'Second effort' } })
    const frame = await eventUntil(host, sessionId, value => !value.busy && value.messages.filter(item => item.kind === 'assistant').length >= 2)
    assert.equal(frame.failure, undefined)
    assert.deepEqual(requests.at(-1), { model: 'restricted', effort: 'low' })
    const nextTrace = await json(host, path + '/trace?run=' + requestId)
    assert.deepEqual(JSON.parse(nextTrace.selected.steps.find(step => step.kind === 'model').params), {
      thinkingLevel: 'low', providerThinkingLevel: 'low',
    })
    await openPicker()
    await region.getByRole('button', { name: 'Single effort' }).click()
    await page.getByRole('button', { name: 'Select model, current model Single effort' }).waitFor()
    assert.equal((await getSession()).thinkingLevel, 'medium')
    assert.equal(await effort.count(), 0)
    await region.getByRole('button', { name: 'Plain model' }).click()
    await page.getByRole('button', { name: 'Select model, current model Plain model' }).waitFor()
    assert.deepEqual(await stops.evaluateAll(items => items.map(item => item.getAttribute('aria-label'))), ['Off', 'Minimal', 'Low', 'Medium', 'High', 'Extra high', 'Maximum'])
    assert.equal(await effort.getAttribute('aria-valuetext'), 'Medium')
    assert.equal(await page.locator('.composer-status').filter({ hasText: 'Reasoning adjusted' }).count(), 0)
    const generic = await json(host, '/sessions', { status: 201, body: { model: { provider: provider.id, modelId: 'plain' } } })
    assert.equal(generic.thinkingLevel, 'off')
    await chooseStop('Off')
    assert.equal((await getSession()).thinkingLevel, 'off')
    const genericOff = randomUUID()
    await json(host, path + '/messages', { status: 202, body: { requestId: genericOff, text: 'No effort' } })
    await eventUntil(host, sessionId, value => !value.busy && value.messages.filter(item => item.kind === 'assistant').length >= 3)
    assert.deepEqual(requests.at(-1), { model: 'plain', effort: undefined })
    // Generic BYOK uses the Pi enum and sends the selected value without editing the provider.
    await openPicker()
    await chooseStop('Maximum')
    assert.equal((await getSession()).thinkingLevel, 'max')
    const genericMax = randomUUID()
    await json(host, path + '/messages', { status: 202, body: { requestId: genericMax, text: 'Generic effort' } })
    await eventUntil(host, sessionId, value => !value.busy && value.messages.filter(item => item.kind === 'assistant').length >= 4)
    assert.deepEqual(requests.at(-1), { model: 'plain', effort: 'max' })
    const genericTrace = await json(host, path + '/trace?run=' + genericMax)
    assert.deepEqual(JSON.parse(genericTrace.selected.steps.find(step => step.kind === 'model').params), {
      thinkingLevel: 'max', providerThinkingLevel: 'max',
    })
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await settings.getByRole('button', { name: 'Edit Effort fixture' }).click()
    assert.equal(await settings.getByLabel('Reasoning level map (JSON)').count(), 0)
    await settings.getByRole('button', { name: 'Save provider' }).click()
    await settings.getByRole('button', { name: 'Edit Effort fixture' }).waitFor()
    const edited = (await json(host, '/models')).providers.find(item => item.id === provider.id)
    assert.deepEqual(edited.models.find(item => item.id === 'multi').thinkingLevels, ['low', 'high', 'max'])
    assert.equal(edited.custom.models.find(item => item.id === 'plain').thinkingLevelMap, undefined)
    await settings.getByRole('button', { name: 'Close dialog' }).click()
    await json(host, path + '/model', { status: 400, body: { provider: provider.id, modelId: 'multi', thinkingLevel: 'invalid' } })
    const corrected = await json(host, path + '/model', { body: { provider: provider.id, modelId: 'restricted', thinkingLevel: 'max' } })
    assert.equal(corrected.thinkingLevel, 'high')
    assert.equal((await json(host, '/sessions', { status: 201, body: {} })).thinkingLevel, 'low')
  } finally {
    await browser?.close()
    await working.close()
    endpoint.closeAllConnections()
    if (endpoint.listening) await new Promise(resolve => endpoint.close(resolve))
  }
})

test('Real DeepSeek V4.1 Flash receives built-in and BYOK reasoning levels', {
  timeout: 120_000, skip: process.env.PI_TEST_THINKING_PROVIDER !== 'deepseek',
}, async () => {
  assert.ok(process.env.DEEPSEEK_API_KEY, 'Missing DEEPSEEK_API_KEY')
  const working = await fixture()
  try {
    const host = await working.start({ coding: false, providerEnv: { PI_PROVIDER: 'deepseek', PI_MODEL: 'deepseek-flash' } })
    const model = { provider: 'deepseek', modelId: 'deepseek-flash' }
    const { providers } = await json(host, '/models')
    const catalog = providers.find(item => item.id === model.provider)
    assert.equal(catalog.configured, true)
    assert.deepEqual(catalog.models.find(item => item.id === model.modelId).thinkingLevels, ['low', 'high', 'max'])
    const session = await json(host, '/sessions', { status: 201, body: { model: { ...model, thinkingLevel: 'low' } } })
    const path = `/sessions/${session.id}`
    for (const [index, level] of ['low', 'max'].entries()) {
      await json(host, path + '/model', { body: { ...model, thinkingLevel: level } })
      const requestId = randomUUID()
      await json(host, path + '/messages', { status: 202, body: { requestId, text: 'What is 2+2? Answer with just the number.' } })
      const frame = await eventUntil(host, session.id, value => !value.busy &&
        (value.failure || value.messages.filter(item => item.kind === 'assistant').length > index))
      assert.equal(frame.failure?.reason, undefined)
      const trace = await json(host, path + '/trace?run=' + requestId)
      assert.equal(trace.selected.run.status, 'succeeded')
      const params = JSON.parse(trace.selected.steps.find(step => step.kind === 'model').params)
      assert.equal(params.thinkingLevel, level)
      assert.equal(params.providerThinkingLevel, level)
    }
    const custom = await json(host, '/models/custom-provider', { body: {
      name: 'DeepSeek BYOK effort fixture', api: 'openai-completions', baseUrl: 'https://api.deepseek.com',
      key: process.env.DEEPSEEK_API_KEY,
      models: [{ id: 'deepseek-flash', name: 'DeepSeek Flash', contextWindow: 32768, maxTokens: 2048 }],
    } })
    const customProvider = custom.providers.find(item => item.name === 'DeepSeek BYOK effort fixture')
    assert.deepEqual(customProvider.models[0].thinkingLevels, ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
    const choice = { provider: customProvider.id, modelId: 'deepseek-flash', thinkingLevel: 'high' }
    const byok = await json(host, '/sessions', { status: 201, body: { model: choice } })
    const requestId = randomUUID()
    const byokPath = `/sessions/${byok.id}`
    await json(host, byokPath + '/messages', { status: 202, body: { requestId, text: 'What is 2+2? Answer with just the number.' } })
    const frame = await eventUntil(host, byok.id, value => !value.busy &&
      (value.failure || value.messages.some(item => item.kind === 'assistant')))
    assert.equal(frame.failure?.reason, undefined)
    const trace = await json(host, byokPath + '/trace?run=' + requestId)
    assert.equal(trace.selected.run.status, 'succeeded')
    assert.deepEqual(JSON.parse(trace.selected.steps.find(step => step.kind === 'model').params), {
      thinkingLevel: 'high', providerThinkingLevel: 'high',
    })
  } finally { await working.close() }
})

test('Real SenseNova BYOK model uses chat effort without provider configuration', {
  timeout: 120_000, skip: process.env.PI_TEST_MODEL !== 'sensenova-6.9-flash',
}, async () => {
  const working = await fixture()
  try {
    const host = await working.start({ coding: false })
    await configureTestModel(host)
    const { modelChoice } = await json(host, '/settings')
    const session = await json(host, '/sessions', { status: 201, body: { model: { ...modelChoice, thinkingLevel: 'low' } } })
    const path = `/sessions/${session.id}`
    for (const [index, level] of ['low', 'high'].entries()) {
      await json(host, path + '/model', { body: { ...modelChoice, thinkingLevel: level } })
      const requestId = randomUUID()
      await json(host, path + '/messages', { status: 202, body: { requestId, text: 'What is 2+2? Answer with just the number.' } })
      const frame = await eventUntil(host, session.id, value => !value.busy &&
        (value.failure || value.messages.filter(item => item.kind === 'assistant').length > index))
      assert.equal(frame.failure?.reason, undefined)
      const trace = await json(host, path + '/trace?run=' + requestId)
      assert.equal(trace.selected.run.status, 'succeeded')
      assert.deepEqual(JSON.parse(trace.selected.steps.find(step => step.kind === 'model').params), {
        thinkingLevel: level, providerThinkingLevel: level,
      })
    }
  } finally { await working.close() }
})
