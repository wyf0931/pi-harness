import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { chooseOption, eventUntil, fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const tinyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1sAAAAASUVORK5CYII='

async function startMockProviderServer() {
  const requests = []
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const rawBody = Buffer.concat(chunks).toString('utf8')
    const url = new URL(request.url, 'http://127.0.0.1')
    requests.push({
      method: request.method,
      path: url.pathname,
      search: url.search,
      headers: request.headers,
      body: rawBody ? JSON.parse(rawBody) : undefined,
    })

    if (request.method === 'GET' && url.pathname === '/openai/v1/models') {
      if (request.headers.authorization !== 'Bearer openai-secret-key') {
        response.writeHead(401, { 'content-type': 'application/json' })
        return response.end(JSON.stringify({ error: { message: 'Invalid API key' } }))
      }
      response.writeHead(200, { 'content-type': 'application/json' })
      return response.end(JSON.stringify({
        object: 'list',
        data: [
          { id: 'gpt-4o-mini', object: 'model', owned_by: 'openai' },
          {
            id: 'text-only-llm',
            name: 'Text Only LLM',
            context_length: 32768,
            max_output_tokens: 4096,
            architecture: { input_modalities: ['text'] },
          },
          {
            id: 'meta-vision-model',
            name: 'Meta Vision Model',
            context_window: 65536,
            max_completion_tokens: 8192,
            capabilities: { vision: true },
          },
        ],
      }))
    }

    if (request.method === 'GET' && url.pathname === '/anthropic/v1/models') {
      if (request.headers['x-api-key'] !== 'anthropic-secret-key' || !request.headers['anthropic-version']) {
        response.writeHead(401, { 'content-type': 'application/json' })
        return response.end(JSON.stringify({ error: { type: 'authentication_error' } }))
      }
      response.writeHead(200, { 'content-type': 'application/json' })
      if (url.searchParams.get('after_id') === 'claude-page-1') {
        return response.end(JSON.stringify({
          data: [
            {
              id: 'claude-sonnet-4-20250514',
              display_name: 'Claude Sonnet 4',
              max_input_tokens: 200000,
              max_tokens: 64000,
              capabilities: { image_input: { supported: true } },
            },
          ],
          has_more: false,
          first_id: 'claude-sonnet-4-20250514',
          last_id: 'claude-sonnet-4-20250514',
        }))
      }
      return response.end(JSON.stringify({
        data: [
          { id: 'claude-page-1', display_name: 'Claude Page One' },
        ],
        has_more: true,
        first_id: 'claude-page-1',
        last_id: 'claude-page-1',
      }))
    }

    if (request.method === 'GET' && url.pathname === '/gateway/catalog/models') {
      response.writeHead(200, { 'content-type': 'application/json' })
      return response.end(JSON.stringify({
        models: [
          { id: 'extra-vision', name: 'Extra Vision', context_window: 16384, max_output_tokens: 2048 },
        ],
      }))
    }

    if (request.method === 'GET' && url.pathname === '/auth-fail') {
      response.writeHead(403, { 'content-type': 'application/json' })
      return response.end(JSON.stringify({ error: 'Forbidden' }))
    }

    if (request.method === 'GET' && url.pathname === '/bad-format-json') {
      response.writeHead(200, { 'content-type': 'application/json' })
      return response.end(JSON.stringify({ ok: true, items: ['not-a-model-list'] }))
    }

    if (request.method === 'GET' && url.pathname === '/bad-format-items') {
      response.writeHead(200, { 'content-type': 'application/json' })
      return response.end(JSON.stringify({ data: [{ foo: 'missing-id' }] }))
    }

    if (request.method === 'GET' && url.pathname === '/bad-format-html') {
      response.writeHead(200, { 'content-type': 'text/html' })
      return response.end('<html><body>Not JSON</body></html>')
    }

    if (request.method === 'GET' && url.pathname === '/not-found') {
      response.writeHead(404, { 'content-type': 'application/json' })
      return response.end(JSON.stringify({ error: 'Not found' }))
    }

    if (request.method === 'POST' && url.pathname === '/openai/v1/chat/completions') {
      const { model } = JSON.parse(rawBody)
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      const frame = (delta, finish_reason) => 'data: ' + JSON.stringify({
        id: 'chatcmpl-test', object: 'chat.completion.chunk', created: 1, model,
        choices: [{ index: 0, delta, finish_reason }],
      }) + '\n\n'
      return response.end(frame({ role: 'assistant', content: `OpenAI reply from ${model}` }, 'stop') + 'data: [DONE]\n\n')
    }

    if (request.method === 'POST' && url.pathname === '/anthropic/v1/messages') {
      const { model } = JSON.parse(rawBody)
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      const event = (name, data) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
      return response.end(
        event('message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model, content: [], usage: { input_tokens: 10, output_tokens: 1 } } }) +
        event('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }) +
        event('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: `Anthropic reply from ${model}` } }) +
        event('content_block_stop', { type: 'content_block_stop', index: 0 }) +
        event('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } }) +
        event('message_stop', { type: 'message_stop' }),
      )
    }

    response.writeHead(404, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ error: 'Unhandled mock route: ' + url.pathname }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  return {
    base: `http://127.0.0.1:${port}`,
    requests,
    close: async () => {
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
    },
  }
}

test('custom provider fetch-models supports OpenAI, Anthropic, custom paths, strict non-guessing, and error states', { timeout: 60_000 }, async () => {
  const working = await fixture()
  const mock = await startMockProviderServer()
  try {
    let host = await working.start()

    // 1. OpenAI-compatible GET /models with strict non-guessing and metadata/heuristic input inference
    const openaiFetched = await json(host, '/models/custom-provider/fetch-models', {
      body: {
        baseUrl: `${mock.base}/openai/v1/chat/completions`,
        api: 'openai-completions',
        key: 'openai-secret-key',
        headers: { 'X-Custom-Trace': 'trace-ok' },
      },
    })
    assert.equal(openaiFetched.endpoint, `${mock.base}/openai/v1/models`)
    assert.equal(openaiFetched.models.length, 3)

    const minimal = openaiFetched.models.find(item => item.id === 'gpt-4o-mini')
    assert.equal(minimal.name, undefined)
    assert.equal(minimal.contextWindow, undefined)
    assert.equal(minimal.maxTokens, undefined)
    assert.deepEqual(minimal.inferredInput, ['text', 'image'])
    assert.equal(minimal.inferredInputSource, 'heuristic')

    const textOnly = openaiFetched.models.find(item => item.id === 'text-only-llm')
    assert.equal(textOnly.name, 'Text Only LLM')
    assert.equal(textOnly.contextWindow, 32768)
    assert.equal(textOnly.maxTokens, 4096)
    assert.deepEqual(textOnly.inferredInput, ['text'])
    assert.equal(textOnly.inferredInputSource, 'metadata')

    const metaVision = openaiFetched.models.find(item => item.id === 'meta-vision-model')
    assert.equal(metaVision.contextWindow, 65536)
    assert.equal(metaVision.maxTokens, 8192)
    assert.deepEqual(metaVision.inferredInput, ['text', 'image'])
    assert.equal(metaVision.inferredInputSource, 'metadata')

    const lastOpenAiReq = mock.requests.findLast(req => req.path === '/openai/v1/models')
    assert.equal(lastOpenAiReq.headers['x-custom-trace'], 'trace-ok')

    // 2. Anthropic GET /v1/models with pagination and x-api-key + anthropic-version
    const anthropicFetched = await json(host, '/models/custom-provider/fetch-models', {
      body: {
        baseUrl: `${mock.base}/anthropic/v1/messages`,
        api: 'anthropic-messages',
        key: 'anthropic-secret-key',
      },
    })
    assert.equal(anthropicFetched.endpoint, `${mock.base}/anthropic/v1/models`)
    assert.deepEqual(anthropicFetched.models.map(m => m.id), ['claude-page-1', 'claude-sonnet-4-20250514'])
    const sonnet = anthropicFetched.models.find(m => m.id === 'claude-sonnet-4-20250514')
    assert.equal(sonnet.name, 'Claude Sonnet 4')
    assert.equal(sonnet.contextWindow, 200000)
    assert.equal(sonnet.maxTokens, 64000)
    assert.deepEqual(sonnet.inferredInput, ['text', 'image'])
    assert.equal(sonnet.inferredInputSource, 'metadata')

    // 3. Custom modelsPath override
    const customPathFetched = await json(host, '/models/custom-provider/fetch-models', {
      body: {
        baseUrl: `${mock.base}/openai/v1`,
        api: 'openai-completions',
        modelsPath: '/gateway/catalog/models',
      },
    })
    assert.equal(customPathFetched.endpoint, `${mock.base}/gateway/catalog/models`)
    assert.deepEqual(customPathFetched.models.map(m => m.id), ['extra-vision'])

    // 4. Error handling: auth failure, unknown formats, 404, invalid path, unreachable network
    const authFail = await json(host, '/models/custom-provider/fetch-models', {
      status: 401,
      body: {
        baseUrl: `${mock.base}/openai/v1`,
        api: 'openai-completions',
        key: 'wrong-secret-should-not-leak',
      },
    })
    assert.equal(authFail.code, 'auth_failed')
    assert.doesNotMatch(JSON.stringify(authFail), /wrong-secret-should-not-leak/)

    for (const badPath of ['/bad-format-json', '/bad-format-items', '/bad-format-html']) {
      const badFormat = await json(host, '/models/custom-provider/fetch-models', {
        status: 422,
        body: { baseUrl: mock.base, api: 'openai-completions', modelsPath: badPath },
      })
      assert.equal(badFormat.code, 'invalid_format')
    }

    const notFound = await json(host, '/models/custom-provider/fetch-models', {
      status: 422,
      body: { baseUrl: mock.base, api: 'openai-completions', modelsPath: '/not-found' },
    })
    assert.equal(notFound.code, 'http_error')

    for (const badOverride of ['https://evil.example/models', '//evil.example/models', '/models?token=1']) {
      await json(host, '/models/custom-provider/fetch-models', {
        status: 400,
        body: { baseUrl: `${mock.base}/openai/v1`, api: 'openai-completions', modelsPath: badOverride },
      })
    }

    const deadServer = createServer()
    deadServer.listen(0, '127.0.0.1')
    await once(deadServer, 'listening')
    const closedPort = deadServer.address().port
    await new Promise(resolve => deadServer.close(resolve))
    const networkErr = await json(host, '/models/custom-provider/fetch-models', {
      status: 502,
      body: { baseUrl: `http://127.0.0.1:${closedPort}/v1`, api: 'openai-completions' },
    })
    assert.equal(networkErr.code, 'network_error')

    // 5. Invalid model input capabilities rejected
    for (const badInput of [[], ['image'], ['text', 'text']]) {
      await json(host, '/models/custom-provider', {
        status: 400,
        body: {
          name: 'Bad Input Provider',
          baseUrl: `${mock.base}/openai/v1`,
          api: 'openai-completions',
          models: [{ id: 'm1', name: 'M1', contextWindow: 8192, maxTokens: 1024, input: badInput }],
        },
      })
    }

    // 6. Save custom provider with saved key + modelsPath + explicit input types; fetch using providerId without resending key; verify persistence after restart
    const saved = await json(host, '/models/custom-provider', {
      body: {
        name: 'Saved Fetch Provider',
        baseUrl: `${mock.base}/openai/v1`,
        api: 'openai-completions',
        key: 'openai-secret-key',
        modelsPath: '/openai/v1/models',
        models: [
          { id: 'text-only-llm', name: 'Text Only LLM', contextWindow: 32768, maxTokens: 4096, input: ['text'] },
          { id: 'gpt-4o-mini', name: 'GPT-4o Mini', contextWindow: 128000, maxTokens: 16384, input: ['text', 'image'] },
        ],
      },
    })
    const created = saved.providers.find(p => p.name === 'Saved Fetch Provider')
    assert.ok(created)
    assert.equal(created.custom.modelsPath, '/openai/v1/models')
    assert.deepEqual(created.custom.models.find(m => m.id === 'text-only-llm').input, ['text'])
    assert.deepEqual(created.custom.models.find(m => m.id === 'gpt-4o-mini').input, ['text', 'image'])

    const refetched = await json(host, '/models/custom-provider/fetch-models', {
      body: {
        providerId: created.id,
        baseUrl: `${mock.base}/openai/v1`,
        api: 'openai-completions',
      },
    })
    assert.equal(refetched.models.length, 3)

    await host.stop()
    host = await working.start()
    const restored = (await json(host, '/models')).providers.find(p => p.id === created.id)
    assert.equal(restored.custom.modelsPath, '/openai/v1/models')
    assert.deepEqual(restored.custom.models.find(m => m.id === 'text-only-llm').input, ['text'])
    assert.deepEqual(restored.custom.models.find(m => m.id === 'gpt-4o-mini').input, ['text', 'image'])
    assert.deepEqual(restored.models.find(m => m.id === 'text-only-llm').input, ['text'])
    assert.deepEqual(restored.models.find(m => m.id === 'gpt-4o-mini').input, ['text', 'image'])
  } finally {
    await working.close()
    await mock.close()
  }
})

test('custom provider model input declaration controls image attachment delivery in OpenAI and Anthropic chats across restart', { timeout: 60_000 }, async () => {
  const working = await fixture()
  const mock = await startMockProviderServer()
  try {
    let host = await working.start({ coding: false })
    const openaiCatalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Vision Test OpenAI',
        baseUrl: `${mock.base}/openai/v1`,
        api: 'openai-completions',
        models: [
          { id: 'oa-text', name: 'OA Text', contextWindow: 16384, maxTokens: 1024, input: ['text'] },
          { id: 'oa-vision', name: 'OA Vision', contextWindow: 16384, maxTokens: 1024, input: ['text', 'image'] },
        ],
      },
    })
    const openaiProvider = openaiCatalog.providers.find(p => p.name === 'Vision Test OpenAI').id

    const anthropicCatalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Vision Test Anthropic',
        baseUrl: `${mock.base}/anthropic`,
        api: 'anthropic-messages',
        key: 'anthropic-secret-key',
        models: [
          { id: 'an-text', name: 'AN Text', contextWindow: 16384, maxTokens: 1024, input: ['text'] },
          { id: 'an-vision', name: 'AN Vision', contextWindow: 16384, maxTokens: 1024, input: ['text', 'image'] },
        ],
      },
    })
    const anthropicProvider = anthropicCatalog.providers.find(p => p.name === 'Vision Test Anthropic').id

    // Restart Host before chatting to confirm persisted input capabilities apply after restart.
    await host.stop()
    host = await working.start({ coding: false })
    const [workspace] = await json(host, '/workspaces')
    const imageFile = [{ name: 'sample.png', data: tinyPngBase64 }]

    async function sendImageChat(provider, modelId) {
      const session = await json(host, '/sessions', {
        status: 201,
        body: { workspace: workspace.id, model: { provider, modelId } },
      })
      await json(host, `/sessions/${session.id}/messages`, {
        status: 202,
        body: { text: 'Inspect this image', requestId: randomUUID(), files: imageFile },
      })
      const done = await eventUntil(host, session.id, frame => !frame.busy && (frame.failure || frame.messages.some(m => m.kind === 'assistant')))
      assert.equal(done.failure, undefined)
      return mock.requests.at(-1).body
    }

    // OpenAI text-only: must NOT receive image_url or raw base64 image data
    const oaTextReq = await sendImageChat(openaiProvider, 'oa-text')
    const oaTextUser = oaTextReq.messages.findLast(m => m.role === 'user')
    assert.doesNotMatch(JSON.stringify(oaTextUser), /image_url/)
    assert.doesNotMatch(JSON.stringify(oaTextUser), new RegExp(tinyPngBase64.slice(0, 24)))
    assert.match(JSON.stringify(oaTextUser), /image omitted: model does not support images/i)

    // OpenAI text+image: MUST receive image_url with data:image/png;base64,...
    const oaVisionReq = await sendImageChat(openaiProvider, 'oa-vision')
    const oaVisionUser = oaVisionReq.messages.findLast(m => m.role === 'user')
    assert.ok(Array.isArray(oaVisionUser.content))
    assert.ok(oaVisionUser.content.some(part =>
      part.type === 'image_url' && part.image_url?.url === `data:image/png;base64,${tinyPngBase64}`))

    // Anthropic text-only: must NOT receive image block or raw base64
    const anTextReq = await sendImageChat(anthropicProvider, 'an-text')
    const anTextUser = anTextReq.messages.findLast(m => m.role === 'user')
    assert.doesNotMatch(JSON.stringify(anTextUser), /"type":"image"/)
    assert.doesNotMatch(JSON.stringify(anTextUser), new RegExp(tinyPngBase64.slice(0, 24)))
    assert.match(JSON.stringify(anTextUser), /image omitted: model does not support images/i)

    // Anthropic text+image: MUST receive Anthropic base64 image content block
    const anVisionReq = await sendImageChat(anthropicProvider, 'an-vision')
    const anVisionUser = anVisionReq.messages.findLast(m => m.role === 'user')
    assert.ok(Array.isArray(anVisionUser.content))
    assert.ok(anVisionUser.content.some(part =>
      part.type === 'image' && part.source?.type === 'base64' &&
      part.source?.media_type === 'image/png' && part.source?.data === tinyPngBase64))
  } finally {
    await working.close()
    await mock.close()
  }
})

test('Chrome Settings Models fetches custom provider models, requires confirmation, prevents duplicates, handles errors, and persists', { timeout: 90_000 }, async () => {
  const working = await fixture()
  const mock = await startMockProviderServer()
  let browser
  try {
    let host = await working.start()
    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage({ viewport: { width: 1360, height: 900 } })
    page.setDefaultTimeout(10_000)

    await page.goto(host.url)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await settings.getByRole('button', { name: 'Models', exact: true }).click()
    await settings.getByRole('button', { name: 'Add custom provider' }).click()

    await settings.getByLabel('Provider name').fill('Fetched OpenAI')
    await settings.getByLabel('Endpoint URL').fill(`${mock.base}/openai/v1`)
    await chooseOption(settings.getByLabel('Protocol'), 'openai-completions')
    await settings.getByLabel('API key (optional)').fill('openai-secret-key')

    // Fetch models from the provider endpoint
    await settings.getByRole('button', { name: 'Fetch models', exact: true }).click()
    const fetchedRegion = settings.getByRole('region', { name: 'Fetched provider models' })
    await fetchedRegion.getByText('Fetched models (3)').waitFor()
    await fetchedRegion.getByText('gpt-4o-mini', { exact: true }).waitFor()
    await fetchedRegion.getByText('text-only-llm', { exact: true }).waitFor()

    // Select 2 models and add them to the form
    await fetchedRegion.getByRole('checkbox', { name: /gpt-4o-mini/ }).check()
    await fetchedRegion.getByRole('checkbox', { name: /text-only-llm/ }).check()
    await fetchedRegion.getByRole('button', { name: 'Add selected (2)' }).click()
    await fetchedRegion.waitFor({ state: 'hidden' })

    // Verify Model 1 (gpt-4o-mini) did NOT guess unprovided fields or auto-write inferred input
    const model1 = settings.getByRole('group', { name: 'Model 1' })
    assert.equal(await model1.getByLabel('Model ID').inputValue(), 'gpt-4o-mini')
    assert.equal(await model1.getByLabel('Context window').inputValue(), '')
    assert.equal(await model1.getByLabel('Max output tokens').inputValue(), '')
    assert.equal(await model1.getByRole('combobox', { name: 'Input type' }).getAttribute('data-value'), '')
    await model1.getByText('Needs confirmation', { exact: true }).waitFor()
    await model1.getByRole('button', { name: 'Apply suggestion', exact: true }).click()
    assert.equal(await model1.getByRole('combobox', { name: 'Input type' }).getAttribute('data-value'), 'text+image')
    await model1.getByLabel('Context window').fill('128000')
    await model1.getByLabel('Max output tokens').fill('16384')
    await model1.getByText('Needs confirmation', { exact: true }).waitFor({ state: 'hidden' })

    // Verify Model 2 (text-only-llm) auto-filled returned context/output, still requires input confirmation
    const model2 = settings.getByRole('group', { name: 'Model 2' })
    assert.equal(await model2.getByLabel('Model ID').inputValue(), 'text-only-llm')
    assert.equal(await model2.getByLabel('Model name').inputValue(), 'Text Only LLM')
    assert.equal(await model2.getByLabel('Context window').inputValue(), '32768')
    assert.equal(await model2.getByLabel('Max output tokens').inputValue(), '4096')
    assert.equal(await model2.getByRole('combobox', { name: 'Input type' }).getAttribute('data-value'), '')
    await chooseOption(model2.getByLabel('Input type'), 'text')
    await model2.getByText('Needs confirmation', { exact: true }).waitFor({ state: 'hidden' })

    // Save custom provider
    await settings.getByRole('button', { name: 'Save provider' }).click()
    await settings.getByRole('button', { name: 'Edit Fetched OpenAI', exact: true }).waitFor()

    // Re-open editor: verify duplicates are blocked and error states preserve existing models
    await settings.getByRole('button', { name: 'Edit Fetched OpenAI', exact: true }).click()
    await settings.getByRole('button', { name: 'Fetch models', exact: true }).click()
    await fetchedRegion.getByText('Fetched models (3)').waitFor()
    assert.equal(await fetchedRegion.getByRole('checkbox', { name: /gpt-4o-mini/ }).isDisabled(), true)
    assert.equal(await fetchedRegion.getByRole('checkbox', { name: /text-only-llm/ }).isDisabled(), true)
    assert.equal(await fetchedRegion.getByRole('checkbox', { name: /meta-vision-model/ }).isDisabled(), false)
    await fetchedRegion.getByRole('button', { name: 'Cancel', exact: true }).click()

    // Open Advanced settings and verify auth failure & invalid format errors do not destroy existing models
    await settings.getByText('Advanced settings', { exact: true }).click()
    await settings.getByLabel('Models list path (optional)').fill('/auth-fail')
    await settings.getByRole('button', { name: 'Fetch models', exact: true }).click()
    await settings.getByRole('alert').filter({ hasText: /Authentication failed/i }).waitFor()
    assert.equal(await settings.getByRole('group', { name: 'Model 1' }).getByLabel('Model ID').inputValue(), 'gpt-4o-mini')
    assert.equal(await settings.getByRole('group', { name: 'Model 2' }).getByLabel('Model ID').inputValue(), 'text-only-llm')

    await settings.getByLabel('Models list path (optional)').fill('/bad-format-html')
    await settings.getByRole('button', { name: 'Fetch models', exact: true }).click()
    await settings.getByRole('alert').filter({ hasText: /non-JSON|Unrecognized/i }).waitFor()
    assert.equal(await settings.getByRole('group', { name: 'Model 1' }).getByLabel('Model ID').inputValue(), 'gpt-4o-mini')

    // Fetch from custom models list path, add the new model, confirm, and save
    await settings.getByLabel('Models list path (optional)').fill('/gateway/catalog/models')
    await settings.getByRole('button', { name: 'Fetch models', exact: true }).click()
    await fetchedRegion.getByText('extra-vision', { exact: true }).waitFor()
    await fetchedRegion.getByRole('checkbox', { name: /extra-vision/ }).check()
    await fetchedRegion.getByRole('button', { name: 'Add selected (1)' }).click()

    const model3 = settings.getByRole('group', { name: 'Model 3' })
    assert.equal(await model3.getByLabel('Model ID').inputValue(), 'extra-vision')
    assert.equal(await model3.getByLabel('Context window').inputValue(), '16384')
    assert.equal(await model3.getByLabel('Max output tokens').inputValue(), '2048')
    await model3.getByRole('button', { name: 'Apply suggestion', exact: true }).click()
    assert.equal(await model3.getByRole('combobox', { name: 'Input type' }).getAttribute('data-value'), 'text+image')

    await settings.getByRole('button', { name: 'Save provider' }).click()
    await settings.getByRole('button', { name: 'Edit Fetched OpenAI', exact: true }).waitFor()

    // Restart Host and verify persistence + narrow viewport layout (390px)
    await host.stop()
    host = await working.start()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Open navigation' }).click()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await settings.getByRole('button', { name: 'Models', exact: true }).click()
    await settings.getByRole('button', { name: 'Edit Fetched OpenAI', exact: true }).click()
    assert.equal(await settings.getByRole('group', { name: 'Model 1' }).getByRole('combobox', { name: 'Input type' }).getAttribute('data-value'), 'text+image')
    assert.equal(await settings.getByRole('group', { name: 'Model 2' }).getByRole('combobox', { name: 'Input type' }).getAttribute('data-value'), 'text')
    assert.equal(await settings.getByRole('group', { name: 'Model 3' }).getByRole('combobox', { name: 'Input type' }).getAttribute('data-value'), 'text+image')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true)
  } finally {
    await browser?.close()
    await working.close()
    await mock.close()
  }
})

test('Chrome imports and selects custom models from Image and Decision tabs', { timeout: 60_000 }, async t => {
  const working = await fixture()
  t.after(() => working.close())
  const mock = await startMockProviderServer()
  t.after(() => mock.close())
  let host = await working.start()
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const settings = page.getByRole('dialog', { name: 'Settings' })
  async function open() {
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await settings.getByRole('button', { name: 'Models', exact: true }).click()
  }
  await json(host, '/models/custom-provider', { body: {
    name: 'Vision chat fixture', api: 'openai-completions', baseUrl: mock.base + '/openai/v1',
    models: [{ id: 'vision-chat', name: 'Vision Chat', contextWindow: 8192, maxTokens: 512, input: ['text', 'image'] }],
  } })
  await open()
  await settings.getByRole('button', { name: 'Edit Vision chat fixture', exact: true }).waitFor()
  for (const tab of ['Image', 'Decision']) {
    await settings.getByRole('tab', { name: tab, exact: true }).click()
    assert.equal(await settings.getByRole('button', { name: 'Edit Vision chat fixture', exact: true }).count(), 0)
    assert.equal(await settings.getByRole('button', { name: 'Edit Image fixture', exact: true }).count(), 0)
    await settings.getByRole('button', { name: 'Add custom provider' }).click()
    await settings.getByLabel('Provider name').fill(tab + ' fixture')
    await settings.getByLabel('Endpoint URL').fill(mock.base + '/openai/v1')
    await settings.getByLabel('API key (optional)').fill('openai-secret-key')
    await settings.getByRole('button', { name: 'Fetch models', exact: true }).click()
    await settings.getByRole('checkbox', { name: /text-only-llm/ }).check()
    await settings.getByRole('button', { name: 'Add selected (1)' }).click()
    await chooseOption(settings.getByLabel('Input type'), 'text')
    await settings.getByRole('button', { name: 'Save provider' }).click()
    const panel = settings.getByRole('tabpanel', { name: tab, exact: true })
    await panel.getByRole('button', { name: 'Edit ' + tab + ' fixture', exact: true }).waitFor()
    const addButton = panel.getByRole('button', { name: 'Add custom provider' })
    assert.ok(await addButton.evaluate(button =>
      Boolean(button.compareDocumentPosition(button.closest('.provider-cards').querySelector('article')) &
        Node.DOCUMENT_POSITION_FOLLOWING)))
    await panel.getByRole('switch').check()
    await chooseOption(panel.getByRole('combobox', { name: 'Provider', exact: true }), tab + ' fixture')
    await chooseOption(panel.getByRole('combobox', { name: 'Model', exact: true }), 'text-only-llm')
    await panel.getByRole('button', { name: /^Save / }).click()
    await panel.getByText('Ready', { exact: true }).waitFor()
  }
  // Reuse the image provider and its saved key from the add flow.
  await settings.getByRole('button', { name: 'Add custom provider' }).click()
  await chooseOption(settings.getByRole('combobox', { name: 'Custom provider', exact: true }), 'Image fixture')
  const row = settings.getByRole('group', { name: 'Model 1' })
  assert.equal(await row.getByLabel('Model ID').inputValue(), '')
  await settings.getByRole('button', { name: 'Fetch models', exact: true }).click()
  assert.ok(await settings.getByRole('checkbox', { name: /text-only-llm/ }).isDisabled())
  await settings.getByRole('checkbox', { name: /gpt-4o-mini/ }).check()
  await settings.getByRole('button', { name: 'Add selected (1)' }).click()
  await row.getByLabel('Context window').fill('8192')
  await row.getByLabel('Max output tokens').fill('512')
  await chooseOption(row.getByLabel('Input type'), 'text')
  await settings.getByRole('button', { name: 'Save provider' }).click()
  await settings.getByRole('button', { name: 'Edit Image fixture', exact: true }).waitFor()
  const catalog = await json(host, '/models')
  const shared = catalog.providers.find(item => item.name === 'Image fixture')
  assert.deepEqual(shared.models, [])
  assert.deepEqual(shared.custom.models.map(model => model.type), ['image', 'classifier'])
  await host.stop()
  host = await working.start()
  await open()
  for (const tab of ['Image', 'Decision']) {
    await settings.getByRole('tab', { name: tab, exact: true }).click()
    const panel = settings.getByRole('tabpanel', { name: tab, exact: true })
    await panel.getByText('Ready', { exact: true }).waitFor()
    assert.equal(await panel.getByRole('combobox', { name: 'Model', exact: true }).getAttribute('data-value'), 'text-only-llm')
  }
})

test('removing a startup provider clears its local credentials and survives restart', async t => {
  const working = await fixture()
  t.after(() => working.close())
  const start = () => working.start({ providerEnv: { PI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: '' } })
  let host = await start()
  const added = await json(host, '/models/provider', { body: {
    provider: 'deepseek', fields: { key: 'fixture-deepseek-key' }, add: true,
  } })
  assert.equal(added.selected.provider, 'deepseek')
  assert.equal(added.providers.find(provider => provider.id === 'deepseek').stored, true)
  const removed = await json(host, '/models/provider/remove', { body: { provider: 'deepseek' } })
  assert.notEqual(removed.selected.provider, 'deepseek')
  await host.stop()
  host = await start()
  const restored = await json(host, '/models')
  assert.notEqual(restored.selected.provider, 'deepseek')
  assert.ok(!restored.managedProviders.includes('deepseek'))
  const deepseek = restored.providers.find(provider => provider.id === 'deepseek')
  assert.equal(deepseek.enabled, false)
  assert.equal(deepseek.stored, false)
  const readded = await json(host, '/models/provider', { body: { provider: 'deepseek', fields: {}, add: true } })
  assert.equal(readded.providers.find(provider => provider.id === 'deepseek').enabled, true)
})
