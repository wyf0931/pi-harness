import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { nearestThinkingLevel } from '../packages/protocol/index.ts'
import { eventUntil, fixture, json } from './host.mjs'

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
      ['multi', ['low', 'high', 'max']], ['restricted', ['low', 'high']], ['single', ['medium']], ['plain', ['off']],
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
    const effort = page.getByRole('combobox', { name: 'Reasoning', exact: true })
    const openPicker = async () => { await trigger.click(); await region.getByRole('button', { name: 'Multi effort', exact: true }).waitFor() }
    await effort.waitFor()
    assert.equal(await region.count(), 0)
    assert.deepEqual(await effort.locator('option').evaluateAll(options => options.map(option => option.value)), ['low', 'high', 'max'])
    assert.equal(await effort.inputValue(), 'low')
    await effort.selectOption('max')
    const toolbarFits = await page.locator('.composer-toolbar').evaluate(toolbar => {
      const bounds = toolbar.getBoundingClientRect()
      const controls = [...toolbar.querySelectorAll('button, select')]
      return controls.every(control => control.getBoundingClientRect().right <= bounds.right + 1) &&
        toolbar.querySelector('.model-effort').getBoundingClientRect().right <= toolbar.querySelector('.send').getBoundingClientRect().left
    })
    assert.equal(toolbarFits, true)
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
    await effort.waitFor()
    assert.equal(await effort.inputValue(), 'max')
    await openPicker()
    await region.getByRole('button', { name: 'Restricted effort' }).click()
    await page.getByRole('button', { name: 'Select model, current model Restricted effort' }).waitFor()
    assert.equal(await region.count(), 0)
    assert.equal(await effort.inputValue(), 'high')
    assert.equal(await page.locator('.composer-status').filter({ hasText: 'Reasoning adjusted' }).count(), 0)
    assert.equal((await getSession()).thinkingLevel, 'high')
    assert.deepEqual(await effort.locator('option').evaluateAll(options => options.map(option => option.value)), ['low', 'high'])
    await effort.selectOption('low')
    await page.waitForFunction(() => document.querySelector('.model-effort select')?.value === 'low' &&
      !document.querySelector('.model-effort select')?.disabled)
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
    await page.getByText('Reasoning · Medium', { exact: true }).waitFor()
    assert.equal((await getSession()).thinkingLevel, 'medium')
    assert.equal(await effort.count(), 0)
    await openPicker()
    await region.getByRole('button', { name: 'Plain model' }).click()
    const configure = page.getByRole('button', { name: 'Configure reasoning', exact: true })
    await configure.waitFor()
    assert.equal((await getSession()).thinkingLevel, 'off')
    assert.equal(await effort.count(), 0)
    assert.equal(await page.locator('.composer-status').filter({ hasText: 'Reasoning adjusted' }).count(), 0)
    // The configure shortcut opens the selected provider and model, including on a narrow viewport.
    await configure.click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    const selectedMap = settings.getByRole('group', { name: 'Model 4' }).getByLabel('Reasoning level map (JSON)')
    await selectedMap.waitFor({ state: 'visible' })
    await selectedMap.fill('{"low":"low","high":"high"}')
    await page.setViewportSize({ width: 1280, height: 800 })
    const first = settings.getByRole('group', { name: 'Model 1' })
    await first.getByText('Reasoning levels', { exact: true }).click()
    const mapInput = first.getByLabel('Reasoning level map (JSON)')
    assert.deepEqual(JSON.parse(await mapInput.inputValue()), { low: 'low', high: 'medium', max: 'high', minimal: null })
    await mapInput.fill('{"bogus":"high"}')
    await settings.getByRole('button', { name: 'Save provider' }).click()
    await settings.getByRole('alert').filter({ hasText: 'Enter a valid reasoning level map' }).waitFor()
    await mapInput.fill('{"low":"low","medium":"medium","max":"high"}')
    await settings.getByRole('button', { name: 'Save provider' }).click()
    await settings.getByRole('button', { name: 'Edit Effort fixture' }).waitFor()
    const edited = (await json(host, '/models')).providers.find(item => item.id === provider.id)
    assert.deepEqual(edited.models.find(item => item.id === 'multi').thinkingLevels, ['low', 'medium', 'max'])
    assert.deepEqual(edited.models.find(item => item.id === 'plain').thinkingLevels, ['low', 'high'])
    await settings.getByRole('button', { name: 'Close dialog' }).click()
    await effort.waitFor()
    assert.equal(await effort.inputValue(), 'low')
    await effort.selectOption('high')
    await page.waitForFunction(() => document.querySelector('.model-effort select')?.value === 'high' &&
      !document.querySelector('.model-effort select')?.disabled)
    assert.equal((await getSession()).thinkingLevel, 'high')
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

test('Real DeepSeek V4.1 Flash receives selected reasoning levels', {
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
  } finally { await working.close() }
})
