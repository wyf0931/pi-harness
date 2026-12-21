import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { usageCacheHitRate } from '../packages/protocol/index.ts'
import { projectView } from '../packages/pi-adapter/project.ts'
import { modelUsage } from '../packages/pi-adapter/trace.ts'
import { eventUntil, fixture, json } from './host.mjs'

test('usage cache hit rate uses cacheRead over uncached input, cacheRead, and cacheWrite', () => {
  assert.equal(usageCacheHitRate({ input: 100, cacheRead: 900, cacheWrite: 0 }), 0.9)
  assert.equal(usageCacheHitRate({ input: 100, cacheRead: 900, cacheWrite: 100 }), 900 / 1100)
  assert.equal(usageCacheHitRate({ input: 100, cacheRead: 0, cacheWrite: 0 }), 0)
  assert.equal(usageCacheHitRate({ input: 0, cacheRead: 0, cacheWrite: 0 }), undefined)
})

test('legacy usage without cache fields projects as zero instead of failing', () => {
  const legacyMessage = {
    role: 'assistant', provider: 'legacy-provider', model: 'legacy-model',
    content: [{ type: 'text', text: 'Legacy reply' }],
    usage: { input: 10, output: 5, totalTokens: 15 },
    timestamp: 1, stopReason: 'stop',
  }
  const usage = modelUsage(legacyMessage)
  assert.deepEqual(usage, {
    provider: 'legacy-provider', model: 'legacy-model',
    totalTokens: 15, input: 10, output: 5, cacheRead: 0, cacheWrite: 0,
  })
  const snapshot = projectView({ entries: [{ id: 1, conversationId: 1, kind: 'message', model: [legacyMessage] }], docs: {} }, false)
  assert.deepEqual(snapshot.usage, usage)
  assert.equal(usageCacheHitRate(snapshot.usage), 0)

  const docSnapshot = projectView({
    entries: [],
    docs: { 'pi.usage': { models: { 'legacy-provider/legacy-model': { input: 10, output: 5, totalTokens: 15 } }, tools: {} } },
  }, false)
  assert.deepEqual(docSnapshot.usage, usage)
})

test('session token usage accumulates cache reads and writes across turns and Host restarts', { timeout: 45_000 }, async () => {
  const working = await fixture()
  const responses = [
    { prompt_tokens: 1100, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 900, cache_write_tokens: 100 } },
    { prompt_tokens: 1600, completion_tokens: 200, prompt_tokens_details: { cached_tokens: 1200 } },
    { prompt_tokens: 5, completion_tokens: 3 },
  ]
  let turn = 0
  const endpoint = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const payload = JSON.parse(body)
    const usage = responses[turn++]
    const frame = (delta, finishReason, extra = {}) => 'data: ' + JSON.stringify({
      id: 'chatcmpl-token-usage', object: 'chat.completion.chunk', created: 1, model: payload.model,
      choices: [{ index: 0, delta, finish_reason: finishReason }],
      ...extra,
    }) + '\n\n'
    response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
    response.end(
      frame({ role: 'assistant', content: `Usage reply ${turn}` }, null) +
      frame({}, 'stop', { usage }) +
      'data: [DONE]\n\n',
    )
  })
  let host
  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    host = await working.start({ coding: false })
    const name = 'Token usage fixture'
    const catalog = await json(host, '/models/custom-provider', { body: {
      name, api: 'openai-completions', baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
      models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 }],
    } })
    const provider = catalog.providers.find(item => item.name === name).id
    const [workspace] = await json(host, '/workspaces')
    const session = await json(host, '/sessions', { status: 201, body: {
      workspace: workspace.id, model: { provider, modelId: 'fixture' },
    } })
    const send = async (assistantCount) => {
      await json(host, `/sessions/${session.id}/messages`, { status: 202, body: { requestId: randomUUID(), text: `Turn ${assistantCount}` } })
      return eventUntil(host, session.id, frame => !frame.busy && frame.messages.filter(item => item.kind === 'assistant').length >= assistantCount)
    }

    const first = await send(1)
    assert.deepEqual(first.usage, {
      provider, model: 'fixture', totalTokens: 1200, input: 100, output: 100, cacheRead: 900, cacheWrite: 100,
    })
    assert.equal(usageCacheHitRate(first.usage), 900 / 1100)

    const second = await send(2)
    assert.deepEqual(second.usage, {
      provider, model: 'fixture', totalTokens: 3000, input: 500, output: 300, cacheRead: 2100, cacheWrite: 100,
    })
    assert.equal(usageCacheHitRate(second.usage), 2100 / 2700)
    assert.deepEqual(second.messages.findLast(item => item.kind === 'assistant').usage, {
      provider, model: 'fixture', totalTokens: 1800, input: 400, output: 200, cacheRead: 1200, cacheWrite: 0,
    })

    await host.stop()
    host = await working.start({ coding: false })
    const restored = await eventUntil(host, session.id, frame => !frame.busy && frame.usage?.totalTokens === 3000)
    assert.deepEqual(restored.usage, second.usage)

    const third = await send(3)
    assert.deepEqual(third.usage, {
      provider, model: 'fixture', totalTokens: 3008, input: 505, output: 303, cacheRead: 2100, cacheWrite: 100,
    })
    assert.deepEqual(third.messages.findLast(item => item.kind === 'assistant').usage, {
      provider, model: 'fixture', totalTokens: 8, input: 5, output: 3, cacheRead: 0, cacheWrite: 0,
    })
  } finally {
    await host?.stop().catch(() => {})
    await working.close()
    if (endpoint.listening) await new Promise(resolve => endpoint.close(resolve))
  }
})
