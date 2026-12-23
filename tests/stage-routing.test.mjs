import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { chooseOption, eventUntil, fixture, json } from './host.mjs'

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

function sseReply(response, model, { content, toolCall }, usage) {
  const frame = (part, reason, extra = {}) => 'data: ' + JSON.stringify({
    id: 'fixture-' + randomUUID(),
    object: 'chat.completion.chunk',
    model,
    choices: [{ index: 0, delta: part, finish_reason: reason }],
    ...extra,
  }) + '\n\n'
  const delta = toolCall ? {
    tool_calls: [{
      index: 0, id: 'call_' + randomUUID(), type: 'function',
      function: { name: toolCall.name, arguments: JSON.stringify(toolCall.args) },
    }],
  } : { content }
  response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
  response.end(
    frame({ role: 'assistant', ...delta }, null) +
    frame({}, toolCall ? 'tool_calls' : 'stop', usage ? { usage } : {}) +
    'data: [DONE]\n\n',
  )
}

function textOf(value) {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return ''
  return value.flatMap(part => part && typeof part === 'object' && part.type === 'text' ? [part.text ?? ''] : []).join('\n')
}

function lastUserText(messages) {
  const message = messages.findLast(item => item.role === 'user')
  return message ? textOf(message.content) : ''
}

function markerOf(messages) {
  const text = lastUserText(messages)
  return text.match(/SCENARIO_[A-Z_]+|UI_[A-Z_]+|NORMAL_CHAT/)?.[0]
    ?? messages.filter(message => message.role === 'user').map(message => textOf(message.content)).join('\n')
      .match(/SCENARIO_[A-Z_]+|UI_[A-Z_]+|NORMAL_CHAT/)?.[0]
}

function toolNames(body) {
  return (body.tools ?? []).map(tool => tool?.function?.name).filter(Boolean)
}

async function setup(t) {
  const work = await fixture()
  t.after(() => work.close())
  const requests = []
  const states = new Map()
  const stateOf = marker => {
    if (!states.has(marker)) states.set(marker, { planner: 0, executor: 0, verifier: 0 })
    return states.get(marker)
  }
  const endpoint = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    const { model, messages } = body
    requests.push({ model, messages, tools: toolNames(body) })
    const marker = markerOf(messages) ?? ''
    const state = stateOf(marker)
    const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
    const last = messages.at(-1)
    const lastTool = last?.role === 'tool' ? textOf(last.content) : ''
    if (marker.startsWith('NORMAL_CHAT')) return sseReply(res, model, { content: 'NORMAL_OK' }, usage)

    if (model === 'planner-model') {
      state.planner += 1
      const revised = state.planner > 1
      return sseReply(res, model, {
        toolCall: {
          name: 'submit_plan',
          args: {
            goal: revised ? 'Revised plan for ' + marker : 'Implement ' + marker,
            steps: revised ? ['Re-inspect', 'Apply revised fix'] : ['Inspect files', 'Make the change', 'Run checks'],
            acceptance: ['Tests pass', 'No regressions'],
            notes: 'Keep the workspace clean.',
          },
        },
      }, usage)
    }
    if (model === 'executor-model') {
      state.executor += 1
      if (marker === 'SCENARIO_REPLAN' && state.executor === 1) {
        return sseReply(res, model, {
          toolCall: { name: 'request_replan', args: { reason: 'Missing dependency', evidence: 'package not installed' } },
        }, usage)
      }
      if (marker === 'SCENARIO_REPLAN_LIMIT' && state.executor === 1) {
        return sseReply(res, model, {
          toolCall: { name: 'request_replan', args: { reason: 'Blocked without budget' } },
        }, usage)
      }
      if (marker === 'SCENARIO_VERIFY') {
        return sseReply(res, model, {
          toolCall: {
            name: 'submit_for_verification',
            args: { summary: state.executor === 1 ? 'First implementation' : 'Fixed implementation' },
          },
        }, usage)
      }
      const content = marker === 'UI_STAGE' ? 'UI_STAGE_DONE' : marker === 'UI_NORMAL' ? 'UI_NORMAL_DONE'
        : marker === 'NORMAL_CHAT' ? 'NORMAL_OK'
          : marker === 'SCENARIO_REPLAN' ? 'REPLAN_EXECUTED' : 'EXECUTOR_DONE'
      return sseReply(res, model, { content }, usage)
    }
    if (model === 'verifier-model') {
      if (lastTool.includes('Result approved')) return sseReply(res, model, { content: 'VERIFIED_OK' }, usage)
      state.verifier += 1
      if (state.verifier === 1) {
        return sseReply(res, model, {
          toolCall: { name: 'request_fix', args: { reason: 'Acceptance check failed', evidence: 'test assertion' } },
        }, usage)
      }
      return sseReply(res, model, {
        toolCall: { name: 'approve_result', args: { summary: 'All acceptance criteria verified' } },
      }, usage)
    }
    return sseReply(res, model, { content: 'FALLBACK' }, usage)
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')
  t.after(() => { endpoint.closeAllConnections(); endpoint.close() })
  let host
  async function start() {
    host = await work.start({ coding: true })
    return host
  }
  await start()
  const catalog = await json(host, '/models/custom-provider', { body: {
    name: 'Stage fixture', api: 'openai-completions',
    baseUrl: 'http://127.0.0.1:' + endpoint.address().port + '/v1',
    models: [
      { id: 'planner-model', name: 'Planner Model', contextWindow: 8192, maxTokens: 512 },
      { id: 'executor-model', name: 'Executor Model', contextWindow: 8192, maxTokens: 512 },
      { id: 'verifier-model', name: 'Verifier Model', contextWindow: 8192, maxTokens: 512 },
    ],
  } })
  const provider = catalog.providers.find(item => item.name === 'Stage fixture').id
  const choice = id => ({ provider, modelId: id })
  const plan = choice('planner-model')
  const execute = choice('executor-model')
  const verify = choice('verifier-model')
  await json(host, '/models/default', { body: execute })
  const [workspace] = await json(host, '/workspaces')
  const saveStage = (body, status = 200) => json(host, '/models/stage-routing', { body, status })
  const session = (body = {}) => json(host, '/sessions', { status: 201, body: { workspace: workspace.id, ...body } })
  const profile = (name, body = {}) => json(host, '/profiles', { status: 201, body: {
    name, description: '', instructions: 'Test instructions.', skillIds: [], mcpServers: [], ...body,
  } })
  async function send(target, text) {
    const requestId = randomUUID()
    await json(host, `/sessions/${target.id}/messages`, { status: 202, body: { text, requestId } })
    return requestId
  }
  function completed(target) {
    return eventUntil(host, target.id, frame => !frame.busy &&
      (frame.failure || frame.messages.some(message => message.kind === 'assistant' && message.final)), 'stage run completed')
  }
  return { work, requests, provider, plan, execute, verify, choice, saveStage, session, profile, send, completed, workspace, get host() { return host }, start }
}

function requestsForMarker(requests, marker) {
  return requests.filter(item => item.messages.some(message => textOf(message.content).includes(marker)))
}

test('Agent-scoped orchestration overrides global defaults while off profiles stay single-model', { timeout: 90_000 }, async t => {
  const f = await setup(t)
  const initial = await json(f.host, '/models')
  assert.equal('enabled' in initial.stageRouting, false)
  assert.equal('status' in initial.stageRouting, false)
  assert.equal(initial.stageRouting.maxReplans, 1)
  assert.deepEqual(initial.stageRouting.options.map(item => item.modelId).sort(), ['executor-model', 'planner-model', 'verifier-model'])
  assert.ok(initial.stageRouting.options.every(item => item.providerName === 'Stage fixture'))

  // Global Settings holds default role models only; no global enable switch.
  const saved = await f.saveStage({ plan: f.plan, execute: f.execute, maxReplans: 2 })
  assert.deepEqual(saved.stageRouting.plan, { ...f.plan, thinkingLevel: 'off' })
  assert.equal(saved.stageRouting.execute.modelId, 'executor-model')
  assert.equal('enabled' in saved.stageRouting, false)
  await f.saveStage({ plan: f.plan, maxReplans: 1 }, 400)
  const withVerify = await f.saveStage({ plan: f.plan, execute: f.execute, verify: f.verify, maxReplans: 2 })
  assert.equal(withVerify.stageRouting.verify.modelId, 'verifier-model')
  const settings = await json(f.host, '/settings')
  assert.equal(settings.stageRouting.plan.modelId, 'planner-model')
  assert.equal(settings.stageRouting.verify.modelId, 'verifier-model')
  assert.equal(settings.stageRouting.maxReplans, 2)

  // Default agent is off after migration/creation: no implicit orchestration for chats or automations.
  const profilesBefore = await json(f.host, '/profiles')
  assert.equal(profilesBefore.find(item => item.id === 'default').stageRouting.enabled, false)
  const defaultSession = await f.session()
  assert.equal(defaultSession.stageRouting, undefined)
  const defaultRun = await f.send(defaultSession, 'NORMAL_CHAT')
  const defaultFrame = await f.completed(defaultSession)
  assert.ok(defaultFrame.messages.some(message => message.kind === 'assistant' && message.text.includes('NORMAL_OK')))
  assert.equal(defaultFrame.messages.filter(message => message.kind === 'stage').length, 0)
  const defaultCalls = requestsForMarker(f.requests, 'NORMAL_CHAT')
  assert.deepEqual(defaultCalls.map(item => item.model), ['executor-model'])
  assert.ok(!defaultCalls[0].tools.includes('submit_plan'))
  const defaultTrace = await json(f.host, `/sessions/${defaultSession.id}/trace?run=${defaultRun}`)
  assert.equal(defaultTrace.selected.steps.some(step => step.kind === 'stage'), false)

  // Agent default model is used when orchestration is off.
  const offProfile = await f.profile('Off with default model', {
    defaultModel: f.plan, stageRouting: { enabled: false },
  })
  assert.equal(offProfile.defaultModel.modelId, 'planner-model')
  const offSession = await f.session({ profile: offProfile.id })
  assert.equal(offSession.stageRouting, undefined)
  assert.equal(offSession.modelChoice.modelId, 'planner-model')
  await f.send(offSession, 'NORMAL_CHAT off-profile')
  await f.completed(offSession)
  const offCalls = requestsForMarker(f.requests, 'NORMAL_CHAT off-profile')
  assert.deepEqual(offCalls.map(item => item.model), ['planner-model'])
  assert.ok(!offCalls[0].tools.includes('submit_plan'))

  // Explicit model passed when creating a session overrides the agent default.
  const overrideProfile = await f.profile('Default model override', {
    defaultModel: f.plan, stageRouting: { enabled: false },
  })
  const overrideSession = await f.session({ profile: overrideProfile.id, model: f.execute })
  assert.equal(overrideSession.modelChoice.modelId, 'executor-model')
  assert.equal(overrideSession.stageRouting, undefined)

  // Agent-level orchestration config overrides global roles (verify explicitly disabled).
  const mainProfile = await f.profile('Stage main profile', {
    defaultModel: f.execute,
    stageRouting: { enabled: true, plan: f.plan, execute: f.execute, verify: null, maxReplans: 2 },
  })
  assert.equal(mainProfile.stageRouting.enabled, true)
  assert.equal(mainProfile.stageRouting.verify, null)
  const main = await f.session({ profile: mainProfile.id })
  assert.equal(main.stageRouting.enabled, true)
  assert.equal(main.stageRouting.plan.modelId, 'planner-model')
  assert.equal(main.stageRouting.execute.modelId, 'executor-model')
  assert.equal(main.stageRouting.verify, undefined)
  assert.equal(main.modelChoice.modelId, 'executor-model')
  const mainRun = await f.send(main, 'SCENARIO_PLAN_EXECUTE')
  const mainFrame = await f.completed(main)
  assert.equal(mainFrame.failure, undefined)
  assert.ok(mainFrame.messages.some(message => message.kind === 'assistant' && message.text.includes('EXECUTOR_DONE')))
  assert.deepEqual(mainFrame.messages.filter(message => message.kind === 'stage').map(message => [message.stage, message.action]), [
    ['plan', 'enter'], ['execute', 'plan'],
  ])
  assert.ok(mainFrame.messages.filter(message => message.kind === 'user').every(message => !message.text.includes('<orchestrator_handoff')))
  const mainCalls = requestsForMarker(f.requests, 'SCENARIO_PLAN_EXECUTE')
  assert.deepEqual(mainCalls.map(item => item.model), ['planner-model', 'executor-model'])
  const plannerRequest = mainCalls.find(item => item.model === 'planner-model')
  assert.ok(plannerRequest.tools.includes('submit_plan'))
  assert.ok(plannerRequest.tools.includes('read'))
  assert.ok(!plannerRequest.tools.includes('write'))
  assert.ok(!plannerRequest.tools.includes('bash'))
  assert.ok(!plannerRequest.tools.includes('request_replan'))
  const executorRequest = mainCalls.find(item => item.model === 'executor-model')
  assert.ok(executorRequest.tools.includes('write'))
  assert.ok(executorRequest.tools.includes('bash'))
  assert.ok(executorRequest.tools.includes('request_replan'))
  assert.ok(!executorRequest.tools.includes('submit_for_verification'))
  assert.ok(!executorRequest.tools.includes('submit_plan'))
  assert.match(lastUserText(executorRequest.messages), /<orchestrator_handoff/)
  assert.match(lastUserText(executorRequest.messages), /Goal: Implement SCENARIO_PLAN_EXECUTE/)
  assert.match(lastUserText(executorRequest.messages), /Acceptance criteria:\n- Tests pass/)
  const mainTrace = await json(f.host, `/sessions/${main.id}/trace?run=${mainRun}`)
  assert.equal(mainTrace.selected.run.status, 'succeeded')
  assert.deepEqual(mainTrace.selected.steps.filter(step => step.kind === 'stage').map(step => [step.stage, step.stageAction]), [
    ['plan', 'enter'], ['execute', 'plan'],
  ])
  assert.deepEqual(mainTrace.selected.steps.filter(step => step.kind === 'model').map(step => step.stage), ['plan', 'execute'])
  assert.deepEqual(mainTrace.selected.stageUsage.map(item => [item.stage, item.model, item.totalTokens]), [
    ['plan', 'planner-model', 15], ['execute', 'executor-model', 15],
  ])

  // Agent with enabled orchestration but no role models falls back to global defaults.
  const fallbackProfile = await f.profile('Fallback roles profile', {
    stageRouting: { enabled: true },
  })
  const fallbackSession = await f.session({ profile: fallbackProfile.id })
  assert.equal(fallbackSession.stageRouting.plan.modelId, 'planner-model')
  assert.equal(fallbackSession.stageRouting.execute.modelId, 'executor-model')
  assert.equal(fallbackSession.stageRouting.verify.modelId, 'verifier-model')
  assert.equal(fallbackSession.stageRouting.maxReplans, 2)

  // Re-plan escalation bounded by maxReplans.
  const replanProfile = await f.profile('Replan profile', {
    stageRouting: { enabled: true, plan: f.plan, execute: f.execute, verify: null, maxReplans: 1 },
  })
  const replan = await f.session({ profile: replanProfile.id })
  const replanRun = await f.send(replan, 'SCENARIO_REPLAN')
  const replanFrame = await f.completed(replan)
  assert.ok(replanFrame.messages.some(message => message.kind === 'assistant' && message.text.includes('REPLAN_EXECUTED')))
  assert.deepEqual(replanFrame.messages.filter(message => message.kind === 'stage').map(message => message.action), [
    'enter', 'plan', 'replan', 'plan',
  ])
  const replanCalls = requestsForMarker(f.requests, 'SCENARIO_REPLAN')
  assert.deepEqual(replanCalls.map(item => item.model), ['planner-model', 'executor-model', 'planner-model', 'executor-model'])
  const secondPlanner = replanCalls.filter(item => item.model === 'planner-model')[1]
  assert.match(lastUserText(secondPlanner.messages), /Missing dependency/)
  assert.match(lastUserText(secondPlanner.messages), /package not installed/)
  const replanTrace = await json(f.host, `/sessions/${replan.id}/trace?run=${replanRun}`)
  assert.ok(replanTrace.selected.steps.some(step => step.kind === 'stage' && step.stageAction === 'replan'))

  const limitProfile = await f.profile('Replan limit profile', {
    stageRouting: { enabled: true, plan: f.plan, execute: f.execute, verify: null, maxReplans: 0 },
  })
  const limited = await f.session({ profile: limitProfile.id })
  const limitedRun = await f.send(limited, 'SCENARIO_REPLAN_LIMIT')
  const limitedFrame = await f.completed(limited)
  assert.ok(limitedFrame.messages.some(message => message.kind === 'assistant' && message.text.includes('EXECUTOR_DONE')))
  const limitedCalls = requestsForMarker(f.requests, 'SCENARIO_REPLAN_LIMIT')
  assert.deepEqual(limitedCalls.map(item => item.model), ['planner-model', 'executor-model', 'executor-model'])
  const limitedTrace = await json(f.host, `/sessions/${limited.id}/trace?run=${limitedRun}`)
  const replanTool = limitedTrace.selected.steps.find(step => step.kind === 'tool' && step.name === 'request_replan')
  assert.equal(replanTool.status, 'failed')
  assert.match(replanTool.output, /Re-plan budget exhausted/)

  // Optional verification loop: verify -> fix -> verify -> approve.
  const verifyProfile = await f.profile('Verify profile', {
    stageRouting: { enabled: true, plan: f.plan, execute: f.execute, verify: f.verify, maxReplans: 2 },
  })
  const verified = await f.session({ profile: verifyProfile.id })
  assert.equal(verified.stageRouting.verify.modelId, 'verifier-model')
  const verifyRun = await f.send(verified, 'SCENARIO_VERIFY')
  const verifyFrame = await f.completed(verified)
  assert.ok(verifyFrame.messages.some(message => message.kind === 'assistant' && message.text.includes('VERIFIED_OK')))
  assert.deepEqual(verifyFrame.messages.filter(message => message.kind === 'stage').map(message => [message.stage, message.action]), [
    ['plan', 'enter'], ['execute', 'plan'], ['verify', 'verify'], ['execute', 'fix'], ['verify', 'verify'], ['verify', 'approve'],
  ])
  const verifyCalls = requestsForMarker(f.requests, 'SCENARIO_VERIFY')
  assert.deepEqual(verifyCalls.map(item => item.model), [
    'planner-model', 'executor-model', 'verifier-model', 'executor-model', 'verifier-model', 'verifier-model',
  ])
  const verifierRequest = verifyCalls.find(item => item.model === 'verifier-model')
  assert.ok(verifierRequest.tools.includes('approve_result'))
  assert.ok(verifierRequest.tools.includes('request_fix'))
  assert.ok(verifierRequest.tools.includes('bash'))
  assert.ok(!verifierRequest.tools.includes('write'))
  assert.ok(!verifierRequest.tools.includes('submit_plan'))
  const verifyTrace = await json(f.host, `/sessions/${verified.id}/trace?run=${verifyRun}`)
  assert.deepEqual(verifyTrace.selected.stageUsage.map(item => [item.stage, item.steps, item.totalTokens]), [
    ['plan', 1, 15], ['execute', 2, 30], ['verify', 3, 45],
  ])

  // Profile validation: invalid role models and default models are rejected.
  await json(f.host, '/profiles', { status: 400, body: {
    name: 'Bad stage model profile', description: '', instructions: 'x', skillIds: [], mcpServers: [],
    stageRouting: { enabled: true, plan: { provider: f.provider, modelId: 'missing-model' }, execute: f.execute },
  } })
  await json(f.host, '/profiles', { status: 400, body: {
    name: 'Bad default model profile', description: '', instructions: 'x', skillIds: [], mcpServers: [],
    defaultModel: { provider: f.provider, modelId: 'missing-model' },
  } })

  // Toggle on/off for an existing idle session with an orchestration-enabled agent; selecting a single model exits orchestration.
  const toggled = await f.session({ profile: mainProfile.id, stageRouting: { enabled: false } })
  assert.equal(toggled.stageRouting, undefined)
  const enabled = await json(f.host, `/sessions/${toggled.id}/stage-routing`, { body: { enabled: true } })
  assert.equal(enabled.stageRouting.enabled, true)
  const disabled = await json(f.host, `/sessions/${toggled.id}/stage-routing`, { body: { enabled: false } })
  assert.equal(disabled.stageRouting.enabled, false)
  const reenabled = await json(f.host, `/sessions/${toggled.id}/stage-routing`, { body: { enabled: true } })
  assert.equal(reenabled.stageRouting.enabled, true)
  const single = await json(f.host, `/sessions/${toggled.id}/model`, { body: f.execute })
  assert.equal(single.stageRouting.enabled, false)
  await f.send(toggled, 'NORMAL_CHAT toggled')
  await f.completed(toggled)
  const toggledCalls = requestsForMarker(f.requests, 'NORMAL_CHAT toggled')
  assert.equal(toggledCalls.every(item => item.model === 'executor-model'), true)

  // Restart keeps global defaults, agent config and existing sessions; default agent stays off.
  await f.host.stop()
  await f.start()
  const afterRestart = await json(f.host, '/models')
  assert.equal(afterRestart.stageRouting.verify.modelId, 'verifier-model')
  assert.equal(afterRestart.stageRouting.maxReplans, 2)
  const profilesAfter = await json(f.host, '/profiles')
  assert.equal(profilesAfter.find(item => item.id === 'default').stageRouting.enabled, false)
  assert.equal(profilesAfter.find(item => item.id === mainProfile.id).stageRouting.enabled, true)
  const sessionsAfter = await json(f.host, '/sessions')
  assert.ok(sessionsAfter.some(item => item.id === main.id))
  assert.ok(await json(f.host, `/sessions/${main.id}/trace?run=${mainRun}`))
  assert.ok(requestsForMarker(f.requests, 'SCENARIO_PLAN_EXECUTE').length > 0)
})

test('Settings defaults, Agent Model tab and New chat override shape orchestration UX', { timeout: 75_000 }, async t => {
  const f = await setup(t)
  let browser
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(chrome) ? chrome : undefined) })
    const page = await browser.newPage()
    page.setDefaultTimeout(10_000)
    await page.goto(f.host.url)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await dialog.getByRole('button', { name: 'Models', exact: true }).click()
    const tabs = dialog.getByRole('tablist', { name: 'Model types' })
    const stageTab = tabs.getByRole('tab', { name: 'Orchestration', exact: true })
    await stageTab.click()
    assert.equal(await stageTab.getAttribute('aria-selected'), 'true')
    const form = dialog.getByRole('form', { name: 'Default orchestration models' })
    await form.waitFor()
    assert.equal(await form.getByRole('switch').count(), 0)
    const textPaint = locator => locator.evaluate(element => {
      const style = getComputedStyle(element)
      return [style.fontSize, style.fontWeight, style.color]
    })
    const inputPaint = locator => locator.evaluate(element => {
      const style = getComputedStyle(element)
      return [style.borderRadius, style.backgroundColor, style.borderTopWidth, style.borderTopStyle, style.fontSize, style.height]
    })
    const replansField = form.locator('.stage-max-replans-field')
    const replansLabel = replansField.locator('.control-form-label')
    const replansHint = replansField.locator('.control-muted')
    const referenceLabel = form.locator('.stage-role-controls .control-form-label').first()
    const referenceHint = form.locator('.stage-role-heading p').first()
    assert.equal(await replansLabel.innerText(), 'Maximum re-plans / fix loops')
    assert.equal(await referenceLabel.innerText(), 'Planner model')
    assert.deepEqual(await textPaint(replansLabel), await textPaint(referenceLabel))
    assert.deepEqual((await textPaint(replansLabel)).slice(0, 2), ['12px', '500'])
    assert.deepEqual(await textPaint(replansHint), await textPaint(referenceHint))
    assert.equal((await textPaint(replansHint))[0], '12px')
    assert.equal(await form.evaluate(element => getComputedStyle(element).getPropertyValue('row-gap').trim()), '12px')
    const replansInput = form.getByLabel('Maximum re-plans / fix loops', { exact: true })
    await page.mouse.move(0, 0)
    const settingsReplansInputPaint = await inputPaint(replansInput)
    assert.equal(settingsReplansInputPaint[0], '10px')
    const canvasColor = await page.evaluate(() => {
      const probe = document.createElement('span')
      probe.style.color = 'var(--canvas)'
      document.body.append(probe)
      const color = getComputedStyle(probe).color
      probe.remove()
      return color
    })
    assert.equal(settingsReplansInputPaint[1], canvasColor)
    await replansLabel.click()
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Maximum re-plans / fix loops')
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    assert.equal(await replansField.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true)
    await page.setViewportSize({ width: 1280, height: 720 })
    const planValue = `${f.provider}::planner-model`
    const executeValue = `${f.provider}::executor-model`
    const verifyValue = `${f.provider}::verifier-model`
    await chooseOption(form.getByLabel('Planner model', { exact: true }), planValue)
    await chooseOption(form.getByLabel('Executor model', { exact: true }), executeValue)
    await chooseOption(form.getByLabel('Verifier model', { exact: true }), verifyValue)
    await form.getByLabel('Maximum re-plans / fix loops', { exact: true }).fill('2')
    const savedResponse = page.waitForResponse(response => response.url().endsWith('/api/models/stage-routing') && response.ok())
    await form.getByRole('button', { name: 'Save defaults', exact: true }).click()
    await savedResponse
    await form.getByText('Saved', { exact: true }).waitFor()
    const saved = await json(f.host, '/models')
    assert.equal(saved.stageRouting.plan.modelId, 'planner-model')
    assert.equal(saved.stageRouting.verify.modelId, 'verifier-model')
    assert.equal(saved.stageRouting.maxReplans, 2)
    assert.equal('enabled' in saved.stageRouting, false)
    await dialog.getByRole('button', { name: 'Close dialog' }).click()

    // Agent Model tab: off by default, configure default Provider/model, then enable orchestration with prefilled defaults.
    await page.getByRole('button', { name: 'Agents', exact: true }).click()
    await page.getByRole('heading', { name: 'Agents', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Edit Default agent', exact: true }).click()
    const profileDialog = page.getByRole('dialog', { name: 'Edit Default agent' })
    await page.mouse.move(0, 0)
    const profileInputPaint = await inputPaint(profileDialog.locator('input[name="description"]'))
    await profileDialog.getByRole('tab', { name: 'Model', exact: true }).click()
    const modelPanel = profileDialog.getByRole('tabpanel', { name: 'Model' })
    const orchestrationSwitch = modelPanel.getByRole('switch', { name: 'Enable orchestration for this agent' })
    assert.equal(await orchestrationSwitch.isChecked(), false)
    const providerField = modelPanel.getByRole('combobox', { name: 'Provider', exact: true })
    await chooseOption(providerField, f.provider)
    await chooseOption(modelPanel.getByRole('combobox', { name: 'Model', exact: true }), 'executor-model')
    let profileSaved = page.waitForResponse(response => response.url().includes('/api/profiles/') && response.ok())
    await profileDialog.getByRole('button', { name: 'Save', exact: true }).click()
    await profileSaved
    let profiles = await json(f.host, '/profiles')
    assert.equal(profiles.find(item => item.id === 'default').defaultModel.modelId, 'executor-model')
    assert.equal(profiles.find(item => item.id === 'default').stageRouting.enabled, false)

    await page.getByRole('button', { name: 'Edit Default agent', exact: true }).click()
    const profileDialog2 = page.getByRole('dialog', { name: 'Edit Default agent' })
    await profileDialog2.getByRole('tab', { name: 'Model', exact: true }).click()
    const modelPanel2 = profileDialog2.getByRole('tabpanel', { name: 'Model' })
    await modelPanel2.getByRole('switch', { name: 'Enable orchestration for this agent' }).check()
    assert.equal(await modelPanel2.getByRole('combobox', { name: 'Planner model', exact: true }).getAttribute('data-value'), planValue)
    assert.equal(await modelPanel2.getByRole('combobox', { name: 'Executor model', exact: true }).getAttribute('data-value'), executeValue)
    assert.equal(await modelPanel2.getByRole('combobox', { name: 'Verifier model', exact: true }).getAttribute('data-value'), verifyValue)
    const profileReplansField = modelPanel2.locator('.stage-max-replans-field')
    assert.deepEqual(await textPaint(profileReplansField.locator('.control-form-label')),
      await textPaint(modelPanel2.locator('.stage-role-controls .control-form-label').first()))
    assert.deepEqual(await textPaint(profileReplansField.locator('.control-muted')),
      await textPaint(modelPanel2.locator('.stage-role-heading p').first()))
    const profileReplansInput = modelPanel2.getByLabel('Maximum re-plans / fix loops', { exact: true })
    assert.equal(await profileReplansInput.inputValue(), '2')
    await page.mouse.move(0, 0)
    const profileReplansInputPaint = await inputPaint(profileReplansInput)
    assert.deepEqual(profileReplansInputPaint, profileInputPaint)
    assert.deepEqual(profileReplansInputPaint.filter((_, index) => index !== 1),
      settingsReplansInputPaint.filter((_, index) => index !== 1))
    profileSaved = page.waitForResponse(response => response.url().includes('/api/profiles/') && response.ok())
    await profileDialog2.getByRole('button', { name: 'Save', exact: true }).click()
    await profileSaved
    profiles = await json(f.host, '/profiles')
    assert.equal(profiles.find(item => item.id === 'default').stageRouting.enabled, true)
    assert.equal(profiles.find(item => item.id === 'default').stageRouting.plan.modelId, 'planner-model')
    assert.equal(profiles.find(item => item.id === 'default').stageRouting.verify.modelId, 'verifier-model')

    // New chat defaults to orchestration for the enabled agent; the model picker shows roles in the shared scroll area.
    await page.goto(f.host.url)
    const trigger = page.getByRole('button', { name: /^Select model, current model/ })
    await trigger.click()
    const region = page.getByRole('region', { name: 'Available models' })
    const scroller = region.locator('.model-groups')
    const orchestration = scroller.getByRole('region', { name: 'Orchestration' })
    await orchestration.waitFor()
    assert.equal(await scroller.evaluate(element => getComputedStyle(element).overflowY), 'auto')
    assert.equal(await scroller.evaluate(element => element.contains(element.querySelector('.model-orchestration'))), true)
    assert.match(await orchestration.locator('.model-orchestration-roles').innerText(), /Planner:\s*Planner Model/)
    assert.match(await orchestration.locator('.model-orchestration-roles').innerText(), /Executor:\s*Executor Model/)
    assert.match(await orchestration.locator('.model-orchestration-roles').innerText(), /Verifier:\s*Verifier Model/)
    assert.equal(await region.getByRole('button', { name: 'Executor Model', exact: true }).getAttribute('aria-pressed'), 'false')
    const stageSwitch = orchestration.getByRole('switch', { name: 'Use orchestration for this chat' })
    assert.equal(await stageSwitch.isChecked(), true)
    await page.keyboard.press('Escape')
    await page.getByRole('textbox', { name: 'Message' }).fill('UI_STAGE')
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.getByText('UI_STAGE_DONE', { exact: true }).waitFor()
    await page.waitForURL(url => url.searchParams.has('session'))
    assert.ok(await page.locator('.stage-message').count() >= 2)
    assert.ok(await page.locator('.model-trigger .model-stage-pill').count() === 1)
    const sessionId = Number(new URL(page.url()).searchParams.get('session'))
    const enabledSession = (await json(f.host, '/sessions')).find(item => item.id === sessionId)
    assert.equal(enabledSession.stageRouting.enabled, true)

    // Selecting a normal model in New chat overrides the agent-level orchestration default for that chat.
    await page.getByRole('button', { name: 'New chat', exact: true }).click()
    const draftTrigger = page.getByRole('button', { name: /^Select model, current model/ })
    await draftTrigger.click()
    const draftRegion = page.getByRole('region', { name: 'Available models' })
    await draftRegion.getByRole('button', { name: 'Executor Model', exact: true }).click()
    const draftSwitch = draftRegion.getByRole('switch', { name: 'Use orchestration for this chat' })
    assert.equal(await draftSwitch.isChecked(), false)
    assert.equal(await draftRegion.getByRole('button', { name: 'Executor Model', exact: true }).getAttribute('aria-pressed'), 'true')
    await page.keyboard.press('Escape')
    await page.getByRole('textbox', { name: 'Message' }).fill('UI_NORMAL')
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.getByText('UI_NORMAL_DONE', { exact: true }).waitFor()
    assert.equal(await page.locator('.stage-message').count(), 0)
    const normalSession = (await json(f.host, '/sessions')).find(item => item.id !== sessionId && item.title.includes('UI_NORMAL'))
    assert.ok(normalSession)
    assert.equal(normalSession.stageRouting, undefined)
    assert.equal(normalSession.modelChoice.modelId, 'executor-model')

    // Existing chat can turn orchestration off and keeps the selected single model.
    await page.goto(f.host.url + '?session=' + sessionId)
    await page.getByRole('button', { name: /^Select model, current model/ }).click()
    const offRegion = page.getByRole('region', { name: 'Available models' })
    const offSwitch = offRegion.getByRole('switch', { name: 'Use orchestration for this chat' })
    assert.equal(await offSwitch.isChecked(), true)
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/stage-routing') && response.ok()),
      offSwitch.click(),
    ])
    const disabledSession = (await json(f.host, '/sessions')).find(item => item.id === sessionId)
    assert.equal(disabledSession.stageRouting.enabled, false)
    assert.equal(await offRegion.getByRole('button', { name: 'Executor Model', exact: true }).getAttribute('aria-pressed'), 'true')
  } finally {
    await browser?.close()
  }
})
