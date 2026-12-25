import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { eventUntil, fixture, json } from './host.mjs'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined)

function sseReply(response, model, delta, finishReason) {
  const frame = (part, reason) => 'data: ' + JSON.stringify({
    id: 'fixture-' + randomUUID(),
    object: 'chat.completion.chunk',
    model,
    choices: [{ index: 0, delta: part, finish_reason: reason }],
  }) + '\n\n'
  response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
  response.end(
    frame({ role: 'assistant', ...delta }, null) +
    frame({}, finishReason) +
    'data: [DONE]\n\n',
  )
}

function systemText(messages) {
  return messages
    .filter(message => message.role === 'system' || message.role === 'developer')
    .map(message => typeof message.content === 'string' ? message.content : '')
    .join('\n')
}

test('Running Team accepts live user steering in orchestrator and sequential modes + Chrome UI (#194)', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  let releaseWorker1
  const worker1Started = new Promise(resolve => { releaseWorker1 = resolve })
  let worker1Gate
  const waitWorker1 = new Promise(resolve => { worker1Gate = resolve })

  let releaseSeqM1
  const seqM1Started = new Promise(resolve => { releaseSeqM1 = resolve })
  let seqM1Gate
  const waitSeqM1 = new Promise(resolve => { seqM1Gate = resolve })

  let workerCalls = 0
  let leaderSawLiveSteer = false
  let seqM2SawLiveUpdate = false
  let seqLeaderSawLiveUpdate = false

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model } = JSON.parse(Buffer.concat(chunks))
    const sys = systemText(messages)
    const tr = messages.filter(message => message.role === 'tool')
    const allUserText = messages.filter(message => message.role === 'user').map(message => String(message.content)).join('\n')

    if (sys.includes('STEER_ORCH_WORKER')) {
      workerCalls += 1
      if (workerCalls === 1) {
        releaseWorker1()
        await waitWorker1
      }
      return sseReply(response, model, { content: `Worker #${workerCalls} done.` }, 'stop')
    }

    if (sys.includes('STEER_ORCH_LEADER')) {
      if (tr.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_steer_1',
            type: 'function',
            function: { name: 'delegate_agent', arguments: JSON.stringify({ agent: 'Steer Worker', task: 'Run initial build.' }) },
          }],
        }, 'tool_calls')
      }
      if (allUserText.includes('User live update while team is running') && allUserText.includes('SHOW_DEMO_NOW')) {
        leaderSawLiveSteer = true
        return sseReply(response, model, { content: 'PIVOTED_TO_DEMO: stopped extra steps and showing MVP now.' }, 'stop')
      }
      // Without steer, leader would have called a second worker
      return sseReply(response, model, {
        tool_calls: [{
          index: 0,
          id: 'call_steer_2',
          type: 'function',
          function: { name: 'delegate_agent', arguments: JSON.stringify({ agent: 'Steer Worker', task: 'Extra optimization.' }) },
        }],
      }, 'tool_calls')
    }

    if (sys.includes('STEER_SEQ_M1')) {
      releaseSeqM1()
      await waitSeqM1
      return sseReply(response, model, { content: 'Seq M1 finished.' }, 'stop')
    }
    if (sys.includes('STEER_SEQ_M2')) {
      if (allUserText.includes('SEQ_PIVOT_NOTE')) seqM2SawLiveUpdate = true
      return sseReply(response, model, { content: 'Seq M2 finished with update.' }, 'stop')
    }
    if (sys.includes('STEER_SEQ_LEADER')) {
      if (allUserText.includes('SEQ_PIVOT_NOTE')) seqLeaderSawLiveUpdate = true
      return sseReply(response, model, { content: 'SEQ_FINAL_WITH_STEER' }, 'stop')
    }

    return sseReply(response, model, { content: 'Fallback.' }, 'stop')
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  try {
    const host = await temporary.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Steer Mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'mock-steer', name: 'Mock Steer', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Steer Mock').id
    const model = { provider, modelId: 'mock-steer' }
    const { workspaces } = await json(host, '/settings')

    // 1. Orchestrator live steering via Chrome UI
    const orchLeader = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Steer Chief', description: 'Leader', instructions: 'STEER_ORCH_LEADER', tools: ['list_agents', 'delegate_agent'], skillIds: [], mcpServers: [] },
    })
    const orchWorker = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Steer Worker', description: 'Worker', instructions: 'STEER_ORCH_WORKER', tools: ['read'], skillIds: [], mcpServers: [] },
    })
    const orchTeam = await json(host, '/teams', {
      status: 201,
      body: {
        name: 'Steer Orch Squad',
        workflow: 'Build and pivot when user steers.',
        mode: 'orchestrator',
        leaderProfileId: orchLeader.id,
        members: [{ profileId: orchWorker.id, role: 'Worker', artifact: 'mvp.md', handoff: '' }],
      },
    })
    const orchSession = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaces[0].id, team: orchTeam.id, model },
    })
    await json(host, `/sessions/${orchSession.id}/messages`, {
      status: 202,
      body: { text: 'Start full build.', requestId: randomUUID() },
    })
    await worker1Started

    // Open Chrome while Team is running, verify composer accepts live steer and retains Stop button
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
    await page.goto(`${host.url}/?session=${orchSession.id}`)
    const composer = page.getByRole('textbox', { name: 'Message' })
    await composer.waitFor()
    await composer.fill('SHOW_DEMO_NOW: skip extra optimization')
    await page.locator('.stop-secondary').waitFor()
    // Regression #199: model picker, secondary stop, and send button must stay tightly right-aligned (no centered gap)
    const [modelBox, stopBox, sendBox] = await Promise.all([
      page.locator('.composer-toolbar > .model-picker').boundingBox(),
      page.locator('.composer-toolbar > .stop-secondary').boundingBox(),
      page.locator('.composer-toolbar > .send').boundingBox(),
    ])
    assert.ok(modelBox && stopBox && sendBox, 'composer toolbar right-side controls must render')
    const gapModelToStop = stopBox.x - (modelBox.x + modelBox.width)
    const gapStopToSend = sendBox.x - (stopBox.x + stopBox.width)
    assert.ok(gapModelToStop >= 0 && gapModelToStop <= 20, `model picker should stay next to stop button (gap=${gapModelToStop})`)
    assert.ok(gapStopToSend >= 0 && gapStopToSend <= 20, `stop button should stay next to send button (gap=${gapStopToSend})`)
    const steerPost = page.waitForResponse(response =>
      response.url().includes(`/sessions/${orchSession.id}/messages`) && response.status() === 202)
    await composer.press('Enter')
    await steerPost

    // Unblock worker 1 so leader immediately sees the steer on the next turn
    worker1Gate()
    const orchDone = await eventUntil(host, orchSession.id, frame =>
      !frame.busy && frame.messages.some(message => message.kind === 'assistant' && message.final),
    'steered orchestrator finished')

    assert.equal(leaderSawLiveSteer, true, 'orchestrator leader should receive live steer mid-run')
    assert.equal(workerCalls, 1, 'leader should skip worker 2 after user steer')
    assert.ok(orchDone.messages.some(m => m.kind === 'user' && m.delivery === 'steer' && m.text.includes('SHOW_DEMO_NOW')))
    assert.ok(orchDone.messages.some(m => m.kind === 'assistant' && m.text.includes('PIVOTED_TO_DEMO')))

    // 2. Sequential Team accepts live update while Member 1 is running
    const seqLeader = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Seq Steer Chief', description: 'Leader', instructions: 'STEER_SEQ_LEADER', tools: [], skillIds: [], mcpServers: [] },
    })
    const seqM1 = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Seq Steer M1', description: 'M1', instructions: 'STEER_SEQ_M1', tools: [], skillIds: [], mcpServers: [] },
    })
    const seqM2 = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Seq Steer M2', description: 'M2', instructions: 'STEER_SEQ_M2', tools: [], skillIds: [], mcpServers: [] },
    })
    const seqTeam = await json(host, '/teams', {
      status: 201,
      body: {
        name: 'Steer Seq Squad',
        workflow: 'Two-step pipeline.',
        mode: 'sequential',
        leaderProfileId: seqLeader.id,
        members: [
          { profileId: seqM1.id, role: 'First', artifact: 'a.md', handoff: '' },
          { profileId: seqM2.id, role: 'Second', artifact: 'b.md', handoff: '' },
        ],
      },
    })
    const seqSession = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaces[0].id, team: seqTeam.id, model },
    })
    await json(host, `/sessions/${seqSession.id}/messages`, {
      status: 202,
      body: { text: 'Run sequential pipeline.', requestId: randomUUID() },
    })
    await seqM1Started
    await json(host, `/sessions/${seqSession.id}/messages`, {
      status: 202,
      body: { text: 'SEQ_PIVOT_NOTE: focus on demo only', requestId: randomUUID(), whenBusy: 'steer' },
    })
    seqM1Gate()

    const seqDone = await eventUntil(host, seqSession.id, frame =>
      !frame.busy && frame.messages.some(message => message.kind === 'assistant' && message.final),
    'steered sequential finished')
    assert.equal(seqM2SawLiveUpdate, true, 'sequential member 2 should see pending live user update')
    assert.equal(seqLeaderSawLiveUpdate, true, 'sequential leader should see pending live user update')
    assert.ok(seqDone.messages.some(m => m.kind === 'assistant' && m.text.includes('SEQ_FINAL_WITH_STEER')))
  } finally {
    await browser?.close()
    endpoint.closeAllConnections()
    endpoint.close()
    await temporary.close()
  }
})
