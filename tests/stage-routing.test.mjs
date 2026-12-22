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

function markerOf(messages) {
  const text = lastUserText(messages)
  return text.match(/SCENARIO_[A-Z_]+|UI_[A-Z_]+|NORMAL_CHAT/)?.[0]
    ?? messages.filter(message => message.role === 'user').map(message => textOf(message.content)).join('\n')
      .match(/SCENARIO_[A-Z_]+|UI_[A-Z_]+|NORMAL_CHAT/)?.[0]
}

function lastUserText(messages) {
  const message = messages.findLast(item => item.role === 'user')
  return message ? textOf(message.content) : ''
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
    const entry = { model, messages, tools: toolNames(body) }
    requests.push(entry)
    const marker = markerOf(messages) ?? ''
    const state = stateOf(marker)
    const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
    const last = messages.at(-1)
    const lastTool = last?.role === 'tool' ? textOf(last.content) : ''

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
  const session = (body = {}) => json(host, '/sessions', { status: 201, body: { workspace: workspace.id, model: execute, ...body } })
  async function send(target, text) {
    const requestId = randomUUID()
    await json(host, `/sessions/${target.id}/messages`, { status: 202, body: { text, requestId } })
    return requestId
  }
  function completed(target) {
    return eventUntil(host, target.id, frame => !frame.busy &&
      (frame.failure || frame.messages.some(message => message.kind === 'assistant' && message.final)), 'stage run completed')
  }
  return { work, requests, provider, plan, execute, verify, choice, saveStage, session, send, completed, workspace, get host() { return host }, start }
}

function requestsFor(requests, model) {
  return requests.filter(item => item.model === model)
}

test('Stage routing plans, executes, replans, verifies, traces, falls back when disabled and persists', { timeout: 90_000 }, async t => {
  const f = await setup(t)
  const initial = await json(f.host, '/models')
  assert.equal(initial.stageRouting.status, 'disabled')
  assert.deepEqual(initial.stageRouting.options.map(item => item.modelId).sort(), ['executor-model', 'planner-model', 'verifier-model'])
  assert.ok(initial.stageRouting.options.every(item => item.providerName === 'Stage fixture'))

  const saved = await f.saveStage({
    enabled: true, plan: f.plan, execute: f.execute, maxReplans: 2,
  })
  assert.equal(saved.stageRouting.status, 'ready')
  assert.deepEqual(saved.stageRouting.plan, { ...f.plan, thinkingLevel: 'off' })
  await f.saveStage({ enabled: true, plan: f.plan, maxReplans: 1 }, 400)
  const settings = await json(f.host, '/settings')
  assert.equal(settings.stageRouting.status, 'ready')

  // Plan -> execute, with internal handoff hidden from the user transcript.
  const main = await f.session()
  assert.equal(main.stageRouting.enabled, true)
  assert.equal(main.stageRouting.plan.modelId, 'planner-model')
  assert.equal(main.stageRouting.execute.modelId, 'executor-model')
  const mainRun = await f.send(main, 'SCENARIO_PLAN_EXECUTE')
  const mainFrame = await f.completed(main)
  assert.equal(mainFrame.failure, undefined)
  assert.ok(mainFrame.messages.some(message => message.kind === 'assistant' && message.text.includes('EXECUTOR_DONE')))
  assert.deepEqual(mainFrame.messages.filter(message => message.kind === 'stage').map(message => [message.stage, message.action]), [
    ['plan', 'enter'], ['execute', 'plan'],
  ])
  assert.ok(mainFrame.messages.filter(message => message.kind === 'user').every(message => !message.text.includes('<orchestrator_handoff')))
  const mainCalls = f.requests.filter(item => item.messages.some(message => textOf(message.content).includes('SCENARIO_PLAN_EXECUTE')))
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

  // Disabled behavior is unchanged: one model call, no stage tools or stage entries.
  const normal = await f.session({ stageRouting: { enabled: false } })
  assert.equal(normal.stageRouting, undefined)
  const normalRun = await f.send(normal, 'NORMAL_CHAT')
  const normalFrame = await f.completed(normal)
  assert.ok(normalFrame.messages.some(message => message.kind === 'assistant' && message.text.includes('NORMAL_OK')))
  assert.equal(normalFrame.messages.filter(message => message.kind === 'stage').length, 0)
  const normalCalls = f.requests.filter(item => item.messages.some(message => textOf(message.content).includes('NORMAL_CHAT')))
  assert.deepEqual(normalCalls.map(item => item.model), ['executor-model'])
  assert.ok(!normalCalls[0].tools.includes('submit_plan'))
  assert.ok(!normalCalls[0].tools.includes('request_replan'))
  const normalTrace = await json(f.host, `/sessions/${normal.id}/trace?run=${normalRun}`)
  assert.equal(normalTrace.selected.steps.some(step => step.kind === 'stage'), false)
  assert.equal(normalTrace.selected.stageUsage, undefined)

  // Re-plan escalation bounded by maxReplans.
  await f.saveStage({ enabled: true, plan: f.plan, execute: f.execute, maxReplans: 1 })
  const replan = await f.session()
  const replanRun = await f.send(replan, 'SCENARIO_REPLAN')
  const replanFrame = await f.completed(replan)
  assert.ok(replanFrame.messages.some(message => message.kind === 'assistant' && message.text.includes('REPLAN_EXECUTED')))
  assert.deepEqual(replanFrame.messages.filter(message => message.kind === 'stage').map(message => message.action), [
    'enter', 'plan', 'replan', 'plan',
  ])
  const replanCalls = f.requests.filter(item => item.messages.some(message => textOf(message.content).includes('SCENARIO_REPLAN')))
  assert.deepEqual(replanCalls.map(item => item.model), ['planner-model', 'executor-model', 'planner-model', 'executor-model'])
  const secondPlanner = replanCalls.filter(item => item.model === 'planner-model')[1]
  assert.match(lastUserText(secondPlanner.messages), /Missing dependency/)
  assert.match(lastUserText(secondPlanner.messages), /package not installed/)
  const replanTrace = await json(f.host, `/sessions/${replan.id}/trace?run=${replanRun}`)
  assert.ok(replanTrace.selected.steps.some(step => step.kind === 'stage' && step.stageAction === 'replan'))
  const replannedSession = (await json(f.host, '/sessions')).find(item => item.id === replan.id)
  assert.equal(replannedSession.stageRouting.stage, 'plan')
  assert.equal(replannedSession.stageRouting.replans, 0)

  await f.saveStage({ enabled: true, plan: f.plan, execute: f.execute, maxReplans: 0 })
  const limited = await f.session()
  const limitedRun = await f.send(limited, 'SCENARIO_REPLAN_LIMIT')
  const limitedFrame = await f.completed(limited)
  assert.ok(limitedFrame.messages.some(message => message.kind === 'assistant' && message.text.includes('EXECUTOR_DONE')))
  const limitedCalls = f.requests.filter(item => item.messages.some(message => textOf(message.content).includes('SCENARIO_REPLAN_LIMIT')))
  assert.deepEqual(limitedCalls.map(item => item.model), ['planner-model', 'executor-model', 'executor-model'])
  assert.deepEqual(limitedFrame.messages.filter(message => message.kind === 'stage').map(message => message.action), ['enter', 'plan'])
  const limitedTrace = await json(f.host, `/sessions/${limited.id}/trace?run=${limitedRun}`)
  const replanTool = limitedTrace.selected.steps.find(step => step.kind === 'tool' && step.name === 'request_replan')
  assert.equal(replanTool.status, 'failed')
  assert.match(replanTool.output, /Re-plan budget exhausted/)

  // Optional verification loop: verify -> fix -> verify -> approve.
  await f.saveStage({ enabled: true, plan: f.plan, execute: f.execute, verify: f.verify, maxReplans: 2 })
  const verified = await f.session()
  assert.equal(verified.stageRouting.verify.modelId, 'verifier-model')
  const verifyRun = await f.send(verified, 'SCENARIO_VERIFY')
  const verifyFrame = await f.completed(verified)
  assert.ok(verifyFrame.messages.some(message => message.kind === 'assistant' && message.text.includes('VERIFIED_OK')))
  assert.deepEqual(verifyFrame.messages.filter(message => message.kind === 'stage').map(message => [message.stage, message.action]), [
    ['plan', 'enter'], ['execute', 'plan'], ['verify', 'verify'], ['execute', 'fix'], ['verify', 'verify'], ['verify', 'approve'],
  ])
  const verifyCalls = f.requests.filter(item => item.messages.some(message => textOf(message.content).includes('SCENARIO_VERIFY')))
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

  // Profile override: custom verify disabled, and off disables orchestration for the agent.
  const customProfile = await json(f.host, '/profiles', { status: 201, body: {
    name: 'Custom routing profile', description: 'Stage override', instructions: 'Custom instructions.', skillIds: [], mcpServers: [],
    stageRouting: { mode: 'custom', plan: f.plan, execute: f.execute, verify: null, maxReplans: 1 },
  } })
  assert.equal(customProfile.stageRouting.mode, 'custom')
  assert.equal(customProfile.stageRouting.verify, null)
  const customSession = await f.session({ profile: customProfile.id })
  assert.equal(customSession.stageRouting.enabled, true)
  assert.equal(customSession.stageRouting.verify, undefined)
  const offProfile = await json(f.host, '/profiles', { status: 201, body: {
    name: 'Off routing profile', description: 'No routing', instructions: 'Custom instructions.', skillIds: [], mcpServers: [],
    stageRouting: { mode: 'off' },
  } })
  const offSession = await f.session({ profile: offProfile.id })
  assert.equal(offSession.stageRouting, undefined)
  await json(f.host, '/profiles', { status: 400, body: {
    name: 'Bad routing profile', description: '', instructions: 'Custom instructions.', skillIds: [], mcpServers: [],
    stageRouting: { mode: 'custom', plan: { provider: f.provider, modelId: 'missing-model' } },
  } })

  // Toggle on/off for an existing idle session; selecting a single model also turns routing off.
  const toggled = await f.session({ stageRouting: { enabled: false } })
  const enabled = await json(f.host, `/sessions/${toggled.id}/stage-routing`, { body: { enabled: true } })
  assert.equal(enabled.stageRouting.enabled, true)
  const disabled = await json(f.host, `/sessions/${toggled.id}/stage-routing`, { body: { enabled: false } })
  assert.equal(disabled.stageRouting.enabled, false)
  const reenabled = await json(f.host, `/sessions/${toggled.id}/stage-routing`, { body: { enabled: true } })
  assert.equal(reenabled.stageRouting.enabled, true)
  const single = await json(f.host, `/sessions/${toggled.id}/model`, { body: f.execute })
  assert.equal(single.stageRouting.enabled, false)
  const searchable = await f.send(toggled, 'NORMAL_CHAT')
  const toggledFrame = await f.completed(toggled)
  assert.ok(toggledFrame.messages.some(message => message.kind === 'assistant' && message.text.includes('NORMAL_OK')))
  const toggledCalls = f.requests.filter(item => item.messages.some(message => textOf(message.content).includes('NORMAL_CHAT')))
  assert.equal(toggledCalls.every(item => item.model === 'executor-model'), true)
  assert.equal(searchable.length > 0, true)

  // Restart keeps stage configuration and existing sessions.
  await f.host.stop()
  await f.start()
  const afterRestart = await json(f.host, '/models')
  assert.equal(afterRestart.stageRouting.enabled, true)
  assert.equal(afterRestart.stageRouting.verify.modelId, 'verifier-model')
  const sessionsAfter = await json(f.host, '/sessions')
  assert.ok(sessionsAfter.some(item => item.id === main.id))
  assert.ok(await json(f.host, `/sessions/${main.id}/trace?run=${mainRun}`))
  assert.ok(requestsFor(f.requests, 'planner-model').length > 0)
})

test('Settings and Chat UI configure stage routing and switch it on per conversation', { timeout: 75_000 }, async t => {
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
    const form = dialog.getByRole('form', { name: 'Stage model orchestration' })
    await form.waitFor()
    assert.equal(await form.getByRole('status').first().textContent(), 'Off')
    await form.getByRole('switch', { name: 'Enable stage model orchestration' }).check()
    const planValue = `${f.provider}::planner-model`
    const executeValue = `${f.provider}::executor-model`
    await chooseOption(form.getByLabel('Planner model', { exact: true }), planValue)
    await chooseOption(form.getByLabel('Executor model', { exact: true }), executeValue)
    const savedResponse = page.waitForResponse(response => response.url().endsWith('/api/models/stage-routing') && response.ok())
    await form.getByRole('button', { name: 'Save orchestration', exact: true }).click()
    await savedResponse
    await form.getByText('Saved', { exact: true }).waitFor()
    const saved = await json(f.host, '/models')
    assert.equal(saved.stageRouting.enabled, true)
    assert.equal(saved.stageRouting.plan.modelId, 'planner-model')
    assert.equal(saved.stageRouting.execute.modelId, 'executor-model')
    await dialog.getByRole('button', { name: 'Close dialog' }).click()

    // Agent profile routing override.
    await page.getByRole('button', { name: 'Agents', exact: true }).click()
    await page.getByRole('heading', { name: 'Agents', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Edit Default agent', exact: true }).click()
    const profileDialog = page.getByRole('dialog', { name: 'Edit Default agent' })
    await profileDialog.getByRole('tab', { name: 'Routing', exact: true }).click()
    const routingPanel = profileDialog.getByRole('tabpanel', { name: 'Routing' })
    await chooseOption(routingPanel.getByRole('combobox', { name: 'Stage model routing' }), 'custom')
    await chooseOption(routingPanel.getByLabel('Planner model', { exact: true }), planValue)
    await chooseOption(routingPanel.getByLabel('Executor model', { exact: true }), executeValue)
    const profileSaved = page.waitForResponse(response => response.url().includes('/api/profiles/') && response.ok())
    await profileDialog.getByRole('button', { name: 'Save', exact: true }).click()
    await profileSaved
    const profiles = await json(f.host, '/profiles')
    assert.equal(profiles.find(item => item.id === 'default').stageRouting.mode, 'custom')
    assert.equal(profiles.find(item => item.id === 'default').stageRouting.plan.modelId, 'planner-model')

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
    assert.equal(await region.getByRole('button', { name: 'Executor Model', exact: true }).getAttribute('aria-pressed'), 'false')
    const stageSwitch = orchestration.getByRole('switch', { name: 'Use orchestration for this chat' })
    assert.equal(await stageSwitch.isChecked(), true)
    await page.getByRole('textbox', { name: 'Message' }).fill('UI_STAGE')
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.getByText('UI_STAGE_DONE', { exact: true }).waitFor()
    await page.waitForURL(url => url.searchParams.has('session'))
    assert.ok(await page.locator('.stage-message').count() >= 2)
    assert.ok(await page.locator('.model-trigger .model-stage-pill').count() === 1)
    const sessionId = Number(new URL(page.url()).searchParams.get('session'))
    const enabledSession = (await json(f.host, '/sessions')).find(item => item.id === sessionId)
    assert.equal(enabledSession.stageRouting.enabled, true)

    // Switching the same conversation back to a single model turns routing off.
    await trigger.click()
    const offRegion = page.getByRole('region', { name: 'Available models' })
    await offRegion.waitFor()
    const offSwitch = offRegion.getByRole('switch', { name: 'Use orchestration for this chat' })
    assert.equal(await offSwitch.isChecked(), true)
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/stage-routing') && response.ok()),
      offSwitch.click(),
    ])
    const disabledSession = (await json(f.host, '/sessions')).find(item => item.id === sessionId)
    assert.equal(disabledSession.stageRouting.enabled, false)
    assert.equal(await offRegion.getByRole('button', { name: 'Executor Model', exact: true }).getAttribute('aria-pressed'), 'true')
    await page.keyboard.press('Escape')
    await page.getByRole('textbox', { name: 'Message' }).fill('UI_NORMAL')
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.getByText('UI_NORMAL_DONE', { exact: true }).waitFor()
    assert.ok(await page.locator('.stage-message').count() >= 2)
    assert.equal(await page.locator('.model-trigger .model-stage-pill').count(), 0)
  } finally {
    await browser?.close()
  }
})
