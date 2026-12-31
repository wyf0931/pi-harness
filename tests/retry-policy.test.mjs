import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { eventUntil, fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

function sseReply(model, content) {
  const frame = (delta, finish_reason) => 'data: ' + JSON.stringify({
    id: 'fixture', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta, finish_reason }],
  }) + '\n\n'
  return frame({ role: 'assistant', content }, null) + frame({}, 'stop') + 'data: [DONE]\n\n'
}

test('Retry policy defaults to 10 retries, handles transient errors/timeouts, fails fast on quota, and persists across restart', { timeout: 45_000 }, async () => {
  const working = await fixture()
  const calls = new Map()
  const times = new Map()
  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model } = JSON.parse(Buffer.concat(chunks))
    const prompt = String(messages.findLast(message => message.role === 'user')?.content ?? '').split('\n')[0]
    const count = (calls.get(prompt) ?? 0) + 1
    calls.set(prompt, count)
    times.set(prompt, [...(times.get(prompt) ?? []), Date.now()])

    if (prompt.startsWith('TRANSIENT_4:')) {
      if (count <= 4) {
        const status = count % 2 === 1 ? 429 : 503
        response.writeHead(status, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ error: { message: status === 429 ? 'Rate limit exceeded' : 'Service temporarily unavailable' } }))
        return
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end(sseReply(model, 'Recovered on attempt 5.'))
      return
    }

    if (prompt.startsWith('TIMEOUT_1:')) {
      if (count === 1) {
        const timer = setTimeout(() => {
          if (!response.writableEnded) {
            response.writeHead(200, { 'content-type': 'text/event-stream' })
            response.end(sseReply(model, 'Too late'))
          }
        }, 5000)
        request.once('close', () => clearTimeout(timer))
        return
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end(sseReply(model, 'Recovered after timeout.'))
      return
    }

    if (prompt.startsWith('QUOTA_FAIL:')) {
      response.writeHead(429, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { message: 'You exceeded your current quota (insufficient_quota).' } }))
      return
    }

    if (prompt.startsWith('DISABLED_503:')) {
      response.writeHead(503, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { message: 'Service temporarily unavailable' } }))
      return
    }

    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.end(sseReply(model, 'OK'))
  })

  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    let host = await working.start()

    const settings = () => json(host, '/settings')
    const save = (body, status = 200) => json(host, '/settings/retry-policy', { body, status })

    // Default policy uses 10 max retries with 2s->60s exponential backoff and 3m request timeout
    assert.deepEqual((await settings()).retryPolicy, {
      enabled: true,
      maxRetries: 10,
      baseDelayMs: 2_000,
      maxDelayMs: 60_000,
      requestTimeoutMs: 180_000,
    })

    // Validation rejects invalid configurations without mutating stored defaults
    await save({ enabled: true, maxRetries: 21, baseDelayMs: 1000, maxDelayMs: 5000, requestTimeoutMs: null }, 400)
    await save({ enabled: true, maxRetries: 5, baseDelayMs: 5000, maxDelayMs: 2000, requestTimeoutMs: null }, 400)
    await save({ enabled: true, maxRetries: 5, baseDelayMs: 1000, maxDelayMs: 5000, requestTimeoutMs: 500 }, 400)
    assert.equal((await settings()).retryPolicy.maxRetries, 10)

    const catalog = await json(host, '/models/custom-provider', { body: {
      name: 'Retry fixture', api: 'openai-completions', baseUrl: 'http://127.0.0.1:' + endpoint.address().port + '/v1',
      models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 }],
    } })
    const provider = catalog.providers.find(item => item.name === 'Retry fixture').id
    const model = { provider, modelId: 'fixture' }
    const chat = await json(host, '/sessions', { body: { model }, status: 201 })

    const fastPolicy = { enabled: true, maxRetries: 6, baseDelayMs: 100, maxDelayMs: 400, requestTimeoutMs: 1_200 }
    assert.deepEqual(await save(fastPolicy), fastPolicy)

    async function sendAndSettle(prompt) {
      await json(host, '/sessions/' + chat.id + '/messages', {
        status: 202,
        body: { text: prompt, requestId: randomUUID() },
      })
      const retriesSeen = []
      const settled = await eventUntil(host, chat.id, frame => {
        if (frame.retry) retriesSeen.push(frame.retry)
        const index = frame.messages.findIndex(message => message.text === prompt)
        return !frame.busy && index >= 0 && (frame.failure || frame.messages.slice(index).some(message => message.final))
      }, 'retry run settled')
      return { settled, retriesSeen }
    }

    // 1. 4 consecutive 429/503 failures succeed on attempt 5 (exceeding old hardcoded 3 retries)
    const transientPrompt = 'TRANSIENT_4:' + randomUUID()
    const transient = await sendAndSettle(transientPrompt)
    assert.equal(transient.settled.failure, undefined)
    assert.equal(calls.get(transientPrompt), 5)
    assert.ok(transient.settled.messages.some(message => message.kind === 'assistant' && message.text.includes('Recovered on attempt 5.')))
    assert.ok(transient.retriesSeen.some(item => item.maxRetries === 6 && item.attempt >= 1))
    const transientStamps = times.get(transientPrompt)
    assert.ok(transientStamps[4] - transientStamps[0] >= 800, 'expected exponential backoff delays across 4 retries')

    // 2. Request timeout triggers abort + automatic retry
    const timeoutPrompt = 'TIMEOUT_1:' + randomUUID()
    const timedOut = await sendAndSettle(timeoutPrompt)
    assert.equal(timedOut.settled.failure, undefined)
    assert.equal(calls.get(timeoutPrompt), 2)
    assert.ok(timedOut.settled.messages.some(message => message.kind === 'assistant' && message.text.includes('Recovered after timeout.')))

    // 3. Non-retryable quota error fails fast on attempt 1
    const quotaPrompt = 'QUOTA_FAIL:' + randomUUID()
    const quota = await sendAndSettle(quotaPrompt)
    assert.equal(quota.settled.failure?.reason, 'model_error')
    assert.equal(calls.get(quotaPrompt), 1)

    // 4. Disabling retry stops transient 503 immediately after 1 attempt
    const disabledPolicy = { ...fastPolicy, enabled: false }
    assert.deepEqual(await save(disabledPolicy), disabledPolicy)
    const disabledPrompt = 'DISABLED_503:' + randomUUID()
    const disabled = await sendAndSettle(disabledPrompt)
    assert.equal(disabled.settled.failure?.reason, 'model_error')
    assert.equal(calls.get(disabledPrompt), 1)

    // 5. Persists across Host restart
    await host.stop()
    host = await working.start()
    assert.deepEqual((await settings()).retryPolicy, disabledPolicy)
  } finally {
    await working.close()
    endpoint.close()
    endpoint.closeAllConnections()
  }
})

test('Chrome Settings → Conversation edits retry policy and Chat displays live retry status', { timeout: 45_000 }, async () => {
  const working = await fixture()
  let attempts = 0
  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { model } = JSON.parse(Buffer.concat(chunks))
    attempts += 1
    if (attempts === 1) {
      response.writeHead(429, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { message: 'Rate limit exceeded' } }))
      return
    }
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.end(sseReply(model, 'Browser retry succeeded.'))
  })
  let browser
  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    const host = await working.start()
    const catalog = await json(host, '/models/custom-provider', { body: {
      name: 'Chrome retry fixture', api: 'openai-completions', baseUrl: 'http://127.0.0.1:' + endpoint.address().port + '/v1',
      models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 }],
    } })
    const provider = catalog.providers.find(item => item.name === 'Chrome retry fixture').id
    await json(host, '/models/default', { body: { provider, modelId: 'fixture' } })

    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
    page.setDefaultTimeout(8000)
    await page.goto(host.url)

    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await dialog.getByRole('button', { name: 'Conversation', exact: true }).click()
    await dialog.locator('details.conversation-advanced-disclosure > summary').click()

    const maxRetriesInput = dialog.getByLabel('Max retries')
    const baseInput = dialog.getByLabel('Initial backoff (seconds)')
    const maxInput = dialog.getByLabel('Maximum backoff (seconds)')
    const timeoutInput = dialog.getByLabel('Request timeout (seconds)')

    assert.equal(await maxRetriesInput.inputValue(), '10')
    assert.equal(await baseInput.inputValue(), '2')
    assert.equal(await maxInput.inputValue(), '60')
    assert.equal(await timeoutInput.inputValue(), '180')
    await dialog.getByText('Exponential backoff: 2s → 4s → 8s → 16s → 32s → 60s → … (10 retries max)').waitFor()

    // Check narrow mobile viewport stacks fields cleanly
    await page.setViewportSize({ width: 390, height: 844 })
    const narrowMaxBox = await maxRetriesInput.boundingBox()
    const narrowBaseBox = await baseInput.boundingBox()
    assert.ok(narrowMaxBox && narrowBaseBox && narrowBaseBox.y > narrowMaxBox.y)

    await page.setViewportSize({ width: 1200, height: 800 })
    await maxRetriesInput.fill('8')
    await baseInput.fill('1.2')
    await maxInput.fill('10')
    await timeoutInput.fill('30')
    await dialog.getByText('Exponential backoff: 1.2s → 2.4s → 4.8s → 9.6s → 10s → 10s → … (8 retries max)').waitFor()

    const savedResponse = page.waitForResponse(response =>
      response.url().endsWith('/api/settings/retry-policy') && response.ok())
    await dialog.getByRole('button', { name: 'Save tuning' }).click()
    await savedResponse
    assert.deepEqual((await json(host, '/settings')).retryPolicy, {
      enabled: true,
      maxRetries: 8,
      baseDelayMs: 1200,
      maxDelayMs: 10000,
      requestTimeoutMs: 30000,
    })

    await dialog.getByRole('button', { name: 'Close' }).click()

    // Trigger a live retry in Chat and verify the retry status line appears and settles
    const composer = page.getByRole('textbox', { name: 'Message' })
    await composer.fill('Trigger browser retry')
    await composer.press('Enter')

    await page.getByText(/Retrying \(1\/8\)/).waitFor({ timeout: 6000 })
    await page.getByText('Browser retry succeeded.').waitFor({ timeout: 10_000 })
    assert.equal(attempts, 2)
  } finally {
    await browser?.close()
    await working.close()
    endpoint.close()
    endpoint.closeAllConnections()
  }
})
