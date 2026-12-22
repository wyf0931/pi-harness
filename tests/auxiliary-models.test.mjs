import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { eventUntil, fixture, json } from './host.mjs'

const imageModel = 'google/gemini-2.5-flash-image'
const decisionModel = 'typesafe/jev-1.14'
const key = 'fixture-secret-auxiliary-key'
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1sAAAAASUVORK5CYII='
const origin = endpoint => 'http://127.0.0.1:' + endpoint.address().port
const imageCode = prompt => 'return await tools.generate_image({ prompt: ' + JSON.stringify(prompt) + ' });'
const decisionCode = item => `return await tools.classify_text({ state: { item: ${JSON.stringify(item)} }, questions: {
  label: { type: "choice", instructions: "Classify the item", criteria: { fruit: "A fruit", other: "Another item" } },
  edible: { type: "bool", instructions: "Is the item edible?", criteria: { true: "Edible", false: "Inedible" } },
} });`

async function setup(t, { real = false } = {}) {
  const work = await fixture()
  t.after(() => work.close())
  const calls = []
  const chat = []
  const endpoint = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    if (req.url === '/v1/chat/completions') {
      const { model, messages, tools } = body
      const content = messages.findLast(message => message.role === 'user').content
      chat.push({ tools, messages })
      const call = messages.at(-1).role === 'tool' ? undefined : JSON.parse(content)
      const delta = !call ? { content: 'Fixture reply.' } : {
        tool_calls: [{ index: 0, id: 'fixture-call', type: 'function', function: call }],
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end('data: ' + JSON.stringify({
        id: 'chatcmpl-auxiliary', object: 'chat.completion.chunk', created: 1, model,
        choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: call ? 'tool_calls' : 'stop' }],
      }) + '\n\ndata: [DONE]\n\n')
      return
    }

    const kind = req.url === '/api/v1/systemone' ? 'classifier' : 'image'
    const input = kind === 'classifier' ? body.state.item : JSON.stringify(body.messages)
    calls.push({ kind, body, authorized: req.headers.authorization === 'Bearer ' + key })
    if (/hold-provider/.test(input)) {
      await once(res, 'close')
      return
    }
    res.setHeader('content-type', 'application/json')
    if (req.headers.authorization !== 'Bearer ' + key || /auth-rejected/.test(input)) {
      res.writeHead(401).end(JSON.stringify({ error: { message: 'Unauthorized raw-provider-payload', code: 401 } }))
    } else if (/missing-model/.test(input)) {
      res.writeHead(404).end(JSON.stringify({ error: { message: 'Model not found raw-provider-payload', code: 404 } }))
    } else if (kind === 'classifier') {
      res.end(JSON.stringify({
        answers: {
          label: { type: 'choice', choice: 'fruit', probabilities: { fruit: 0.9, other: 0.1 }, confidence: 0.9 },
          edible: { type: 'noul', noul: 0.95 },
        },
        usage: { input_tokens: 30, output_tokens: 4, cost: 0.001 },
      }))
    } else {
      res.end(JSON.stringify({
        id: 'fixture-image', choices: [{ finish_reason: 'stop', message: {
          images: [{ image_url: { url: 'data:image/png;base64,' + png } }],
        } }], usage: { prompt_tokens: 15, completion_tokens: 8, cost: 0.002 },
      }))
    }
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')
  t.after(() => { endpoint.closeAllConnections(); endpoint.close() })
  const auxiliary = { provider: 'openrouter', modelId: imageModel }
  const decision = { provider: 'openrouter', modelId: decisionModel }
  const preload = fileURLToPath(new URL('fixtures/auxiliary-provider.mjs', import.meta.url))
  let host
  async function start(coding = true) {
    host = await work.start({ coding, providerEnv: real ? {} : {
      OPENROUTER_API_KEY: '', PI_TEST_AUXILIARY_ORIGIN: origin(endpoint),
      NODE_OPTIONS: `--import=${JSON.stringify(preload)}`,
    } })
    return host
  }
  await start()
  const catalog = await json(host, '/models/custom-provider', { body: {
    name: 'Auxiliary chat fixture', api: 'openai-completions', baseUrl: origin(endpoint) + '/v1',
    models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 }],
  } })
  const chatModel = { provider: catalog.providers.find(item => item.name === 'Auxiliary chat fixture').id, modelId: 'fixture' }
  const [workspace] = await json(host, '/workspaces')
  const profile = tools => json(host, '/profiles', { status: 201, body: {
    name: tools.join('-'), description: '', instructions: 'Run the requested script.', skillIds: [], mcpServers: [], tools,
  } })
  const session = profile => json(host, '/sessions', { status: 201, body: {
    workspace: workspace.id, profile: profile.id, model: chatModel,
  } })
  async function submit(session, code, name = 'codemode') {
    const args = name === 'codemode' ? { code } : { prompt: 'Direct call' }
    await json(host, `/sessions/${session.id}/messages`, { status: 202, body: {
      text: JSON.stringify({ name, arguments: JSON.stringify(args) }), requestId: randomUUID(),
    } })
  }
  const completed = session => eventUntil(host, session.id, frame => !frame.busy &&
    (frame.failure || frame.messages.at(-1)?.kind === 'assistant'))
  const setting = (kind, enabled, choice = kind === 'image' ? auxiliary : decision, status = 200) =>
    json(host, '/models/auxiliary', { body: { kind, enabled, choice }, status })
  const configure = () => json(host, '/models/provider', { body: { provider: 'openrouter', fields: { key }, add: true } })
  return { baseUrl: origin(endpoint) + '/api/v1', get host() { return host }, start, catalog, calls, chat, profile, session, submit, completed, setting, configure, auxiliary, decision }
}

async function waitUntil(predicate, label) {
  for (let attempts = 0; attempts < 100; attempts++) {
    if (predicate()) return
    await setTimeout(25)
  }
  assert.fail('Timed out waiting for ' + label)
}

function script(frame) {
  assert.equal(frame.failure, undefined)
  return frame.messages.findLast(message => message.kind === 'tool' && message.name === 'codemode')
}

test('image model settings, authorization, Chrome previews and recovery', { timeout: 65_000 }, async t => {
  const f = await setup(t)
  assert.equal(f.catalog.auxiliary.image.status, 'disabled')
  assert.equal(f.catalog.auxiliary.classifier.status, 'disabled')
  assert.equal((await f.setting('image', true, f.decision, 400)).error, 'Choose a supported model for this capability.')
  assert.equal((await f.setting('image', true)).auxiliary.image.status, 'needs-credentials')
  const allowed = await f.profile(['codemode', 'generate_image', 'classify_text'])
  const noPermission = await f.profile(['codemode'])
  const noCodemode = await f.profile(['generate_image'])

  const missing = await f.session(allowed)
  await f.submit(missing, imageCode('missing credentials'))
  assert.match(script(await f.completed(missing)).text, /Configure the provider credentials/)
  const configured = await f.configure()
  assert.equal(configured.auxiliary.image.status, 'ready')
  assert.equal(configured.auxiliary.classifier.status, 'disabled')
  assert.equal(JSON.stringify(configured).includes(key), false)
  for (const profile of [noPermission, noCodemode]) {
    const denied = await f.session(profile)
    await f.submit(denied, imageCode('denied'))
    await f.completed(denied)
    assert.ok(f.chat.at(-1).messages.every(message => message.role !== 'tool' || !String(message.content).includes('Generated')))
  }
  const direct = await f.session(allowed)
  await f.submit(direct, '', 'generate_image')
  await f.completed(direct)
  assert.equal(f.calls.length, 0)
  const classifierOff = await f.session(allowed)
  await f.submit(classifierOff, decisionCode('fruit'))
  assert.match(script(await f.completed(classifierOff)).text, /Decision model is disabled/)
  assert.equal(f.calls.length, 0)

  const session = await f.session(allowed)
  await f.submit(session, `const image = await tools.generate_image({ prompt: "fixture image" });
try { await tools.generate_image({ prompt: "hold-provider for restart" }); } catch {}
return image;`)
  await waitUntil(() => f.calls.length === 2, 'second image request')
  await f.host.stop('SIGKILL')
  await f.start()
  const snapshot = await f.completed(session)
  assert.equal(script(snapshot).status, 'done', script(snapshot).text)
  const image = snapshot.messages.find(message => message.kind === 'generated-image')
  assert.ok(image)
  assert.deepEqual(f.calls.map(call => [call.kind, call.body.model, call.authorized]), [['image', imageModel, true], ['image', imageModel, true]])
  assert.ok(!JSON.stringify(snapshot.messages.filter(message => message.kind !== 'user')).includes(png))
  const artifact = '/api/artifacts/' + image.artifactId
  assert.ok((await json(f.host, '/artifacts')).some(item => item.id === image.artifactId && item.kind === 'image'))
  const files = await json(f.host, `/sessions/${session.id}/files`)
  assert.equal(files[0].kind, 'image')
  assert.equal(files[0].messageId, image.id)
  const unrelated = await f.session(allowed)
  await json(f.host, `/sessions/${unrelated.id}/files/${files[0].id}`, { status: 404 })

  assert.equal((await json(f.host, '/models')).auxiliary.image.status, 'ready')
  assert.equal(f.calls.length, 2)
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(8_000)
  await page.goto(f.host.url + '?session=' + session.id)
  const img = page.getByRole('img', { name: image.title, exact: true })
  await img.waitFor()
  await page.waitForFunction(title => [...document.images].some(img => img.alt === title && img.naturalWidth > 0), image.title)
  const downloaded = await page.request.get(f.host.url + artifact + '/download')
  assert.deepEqual(await downloaded.body(), Buffer.from(png, 'base64'))
  await page.getByRole('button', { name: 'Chat files', exact: true }).click()
  const outputTab = page.getByRole('tab', { name: /^Output/ })
  await outputTab.click()
  const getTabStyle = tab => tab.evaluate(element => {
    const { backgroundColor, borderRadius, color, fontSize } = getComputedStyle(element)
    return { backgroundColor, borderRadius, color, fontSize }
  })
  const outputTabStyle = await getTabStyle(outputTab)
  await page.getByRole('button', { name: 'Preview ' + image.title }).click()
  await page.getByRole('dialog', { name: image.title }).getByRole('img', { name: image.title }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Models', exact: true }).click()
  const tabs = page.getByRole('tablist', { name: 'Model types' })
  const chatTab = tabs.getByRole('tab', { name: 'Chat', exact: true })
  const imageTab = tabs.getByRole('tab', { name: 'Image', exact: true })
  const decisionTab = tabs.getByRole('tab', { name: 'Decision', exact: true })
  const stageTab = tabs.getByRole('tab', { name: 'Orchestration', exact: true })
  const chatPanel = page.locator('.model-settings').getByRole('tabpanel', { name: 'Chat', exact: true })
  const form = page.getByRole('form', { name: 'Image generation' })
  const decisionForm = page.getByRole('form', { name: 'Decision model' })
  await chatPanel.getByRole('button', { name: 'Add provider', exact: true }).waitFor()
  assert.equal(await chatTab.getAttribute('aria-selected'), 'true')
  assert.deepEqual(await getTabStyle(chatTab), outputTabStyle)
  assert.equal(await form.isVisible(), false)
  assert.equal(await decisionForm.isVisible(), false)
  await chatTab.press('ArrowRight')
  assert.equal(await imageTab.getAttribute('aria-selected'), 'true')
  assert.equal(await imageTab.evaluate(tab => tab === document.activeElement), true)
  assert.equal(await chatPanel.isVisible(), false)
  await form.getByText('Ready', { exact: true }).waitFor()
  await form.getByRole('switch').uncheck()
  await imageTab.press('End')
  assert.equal(await stageTab.getAttribute('aria-selected'), 'true')
  await page.getByRole('form', { name: 'Default orchestration models' }).waitFor()
  assert.equal(await decisionForm.isVisible(), false)
  assert.equal(await form.isVisible(), false)
  await stageTab.press('Home')
  assert.equal(await chatTab.getAttribute('aria-selected'), 'true')
  await imageTab.click()
  assert.equal(await form.getByRole('switch').isChecked(), false)
  await form.getByRole('button', { name: 'Save image generation' }).click()
  await form.getByText('Off', { exact: true }).waitFor()
  assert.deepEqual((await json(f.host, '/models')).selected, configured.selected)
  await json(f.host, '/models/provider', { body: { provider: 'openrouter', remove: true } })
  await json(f.host, '/models/provider', { body: { provider: 'openrouter', unlist: true } })
  await page.getByRole('button', { name: 'General', exact: true }).click()
  await page.getByRole('button', { name: 'Models', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 760 })
  await imageTab.click()
  await form.getByRole('button', { name: 'Set up credentials' }).click()
  assert.equal(await chatTab.getAttribute('aria-selected'), 'true')
  const providerSelect = chatPanel.getByRole('combobox', { name: 'Provider', exact: true })
  assert.equal(await providerSelect.getAttribute('data-value'), 'openrouter')
  await decisionTab.click()
  await decisionForm.waitFor()
  assert.equal(await decisionForm.evaluate(form => form.scrollWidth <= form.clientWidth), true)
  await page.emulateMedia({ colorScheme: 'dark' })
  assert.notEqual((await getTabStyle(decisionTab)).backgroundColor, outputTabStyle.backgroundColor)
  assert.equal(await decisionTab.evaluate(tab => getComputedStyle(tab, '::before').content), 'none')
  await page.goto(f.host.url + '?page=library')
  await page.getByRole('button', { name: 'Preview ' + image.title }).click()
  await page.getByRole('dialog', { name: image.title }).getByRole('img', { name: image.title }).waitFor()
})

test('decision model settings, structured answers, errors, cancellation and restart', { timeout: 65_000 }, async t => {
  const f = await setup(t)
  await f.configure()
  assert.equal((await f.setting('classifier', true, f.auxiliary, 400)).error, 'Choose a supported model for this capability.')
  const enabled = await f.setting('classifier', true)
  assert.equal(enabled.auxiliary.classifier.status, 'ready')
  assert.equal(enabled.auxiliary.image.status, 'disabled')
  const allowed = await f.profile(['codemode', 'classify_text', 'generate_image'])
  const decisionOnly = await f.profile(['codemode', 'classify_text'])
  async function run(profile, code) {
    const session = await f.session(profile)
    await f.submit(session, code)
    return { session, result: script(await f.completed(session)) }
  }

  const blocked = await run(allowed, imageCode('disabled image'))
  assert.match(blocked.result.text, /Image generation is disabled/)
  await f.setting('image', true)
  assert.equal((await run(decisionOnly, imageCode('unauthorized image'))).result.status, 'error')
  assert.equal(f.calls.length, 0)
  const { result, session } = await run(decisionOnly, decisionCode('private-synthetic-input'))
  assert.equal(result.status, 'done', result.text)
  assert.match(result.text, /"choice":\s*"fruit"/)
  assert.match(result.text, /"probability":\s*0.95/)
  assert.match(result.input, /Parameters hidden/)
  const trace = await json(f.host, `/sessions/${session.id}/trace`)
  assert.ok(trace.selected.steps.some(step => step.name === decisionModel && step.totalTokens === 34))
  assert.doesNotMatch(JSON.stringify(trace), /private-synthetic-input|fixture-secret/)
  assert.deepEqual(f.calls.map(call => [call.kind, call.body.model, call.authorized]), [['classifier', decisionModel, true]])

  for (const [input, pattern] of [['auth-rejected', /rejected the credentials/], ['missing-model', /model is unavailable/],
    ['hold-provider for timeout', /timed out/]]) {
    const { result } = await run(allowed, decisionCode(input))
    assert.equal(result.status, 'error', result.text)
    assert.match(result.text, pattern)
    assert.doesNotMatch(result.text, /raw-provider-payload|fixture-secret/)
  }
  const waitUntilCalled = item => waitUntil(() => f.calls.some(call => call.body.state?.item === item), item)

  const stopped = await f.session(allowed)
  await f.submit(stopped, decisionCode('hold-provider for cancellation'))
  await waitUntilCalled('hold-provider for cancellation')
  await json(f.host, `/sessions/${stopped.id}/stop`, { body: {} })
  await eventUntil(f.host, stopped.id, frame => !frame.busy)
  const interrupted = await f.session(allowed)
  await f.submit(interrupted, decisionCode('hold-provider for restart'))
  await waitUntilCalled('hold-provider for restart')
  const count = f.calls.length
  await f.host.stop('SIGKILL')
  await f.start()
  const recovered = await f.completed(interrupted)
  assert.equal(script(recovered).status, 'error')
  assert.equal(f.calls.length, count)
  const settings = await json(f.host, '/models')
  assert.equal(settings.auxiliary.classifier.status, 'ready')
  assert.equal(settings.auxiliary.image.status, 'ready')
})

test('live OpenRouter decision model', { timeout: 110_000, skip: process.env.PI_TEST_REAL_AUXILIARY !== '1' }, async t => {
  assert.ok(process.env.OPENROUTER_API_KEY, 'The live test requires an OpenRouter API key')
  const f = await setup(t, { real: true })
  const profile = await f.profile(['codemode', 'classify_text'])
  await f.setting('classifier', true)
  const decisionSession = await f.session(profile)
  await f.submit(decisionSession, decisionCode('a ripe apple'))
  const decision = script(await f.completed(decisionSession))
  assert.equal(decision.status, 'done', decision.text)
  assert.match(decision.text, /"choice":\s*"fruit"/)
  assert.match(decision.text, /"probability":\s*[0-9]/)
  const trace = await json(f.host, `/sessions/${decisionSession.id}/trace`)
  const usage = trace.selected.steps.find(step => step.name === decisionModel)
  assert.ok(usage?.totalTokens > 0)
  t.diagnostic(decisionModel + ' returned choice and bool results with token usage')
})
test('live OpenRouter image model', { timeout: 110_000, skip: process.env.PI_TEST_REAL_AUXILIARY !== '1' }, async t => {
  assert.ok(process.env.OPENROUTER_API_KEY, 'The live test requires an OpenRouter API key')
  const f = await setup(t, { real: true })
  const modelId = 'black-forest-labs/flux.2-klein-4b'
  const profile = await f.profile(['codemode', 'generate_image'])
  await f.setting('image', true, { provider: 'openrouter', modelId })
  const imageSession = await f.session(profile)
  await f.submit(imageSession, imageCode('A single blue dot centered on an otherwise blank white square. No text.'))
  const imageFrame = await f.completed(imageSession)
  assert.equal(script(imageFrame).status, 'done', script(imageFrame).text)
  const image = imageFrame.messages.find(message => message.kind === 'generated-image')
  assert.ok(image)
  const link = f.host.url + '/api/artifacts/' + image.artifactId
  const preview = await fetch(link + '/image')
  assert.match(preview.headers.get('content-type'), /^image\//)
  const bytes = Buffer.from(await preview.arrayBuffer())
  assert.ok(bytes.length > 100)
  await f.host.stop()
  await f.start()
  const reopened = await f.completed(imageSession)
  assert.ok(reopened.messages.some(message => message.id === image.id))
  const download = await fetch(f.host.url + '/api/artifacts/' + image.artifactId + '/download')
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes)
  t.diagnostic(modelId + ' generated an image that survived Host restart')
})

test('custom provider routes typed models, persists choices and clears removed references', async t => {
  const f = await setup(t)
  const config = { name: 'Shared', baseUrl: f.baseUrl, api: 'openai-completions',
    models: ['chat', 'image', 'classifier'].map(type => ({
      type, id: type, name: type, contextWindow: 8192, maxTokens: 512, input: ['text'],
    })) }
  const saved = await json(f.host, '/models/custom-provider', { body: { ...config, key } })
  const shared = saved.providers.find(item => item.name === 'Shared')
  assert.deepEqual(shared.models.map(item => item.id), ['chat'])
  const provider = shared.id
  await json(f.host, '/models/custom-provider', { body: config, status: 409 })
  await f.setting('image', true, { provider, modelId: 'chat' }, 400)
  for (const kind of ['image', 'classifier']) {
    const result = await f.setting(kind, true, { provider, modelId: kind })
    assert.equal(result.auxiliary[kind].status, 'ready')
  }
  await f.host.stop()
  await f.start()
  const restored = await json(f.host, '/models')
  const profile = await f.profile(['codemode', 'generate_image', 'classify_text'])
  for (const [kind, code] of [['image', imageCode('apple')], ['classifier', decisionCode('apple')]]) {
    assert.deepEqual(restored.auxiliary[kind].choice, { provider, modelId: kind })
    const session = await f.session(profile)
    await f.submit(session, code)
    const frame = await f.completed(session)
    if (kind === 'image') assert.ok(frame.messages.some(message => message.kind === 'generated-image'))
    else assert.match(script(frame).text, /"choice":\s*"fruit"/)
    assert.equal(f.calls.at(-1)?.kind, kind)
    assert.ok(f.calls.at(-1).authorized)
  }
  const edited = await json(f.host, '/models/custom-provider/' + provider + '/update', {
    body: { ...config, models: config.models.slice(1) },
  })
  assert.equal(edited.auxiliary.image.status, 'ready')
  const removed = await json(f.host, '/models/custom-provider/remove', { body: { provider } })
  for (const settings of Object.values(removed.auxiliary)) {
    assert.equal(settings.choice, undefined)
    assert.ok(!settings.options.some(option => option.provider === provider))
  }
})
