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

function sseReply(response, model, delta, finishReason, usage) {
  const frame = (part, reason, extra = {}) => 'data: ' + JSON.stringify({
    id: 'fixture-' + randomUUID(),
    object: 'chat.completion.chunk',
    model,
    choices: [{ index: 0, delta: part, finish_reason: reason }],
    ...extra,
  }) + '\n\n'
  response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
  response.end(
    frame({ role: 'assistant', ...delta }, null) +
    frame({}, finishReason, usage ? { usage } : {}) +
    'data: [DONE]\n\n',
  )
}

function systemText(messages) {
  return messages
    .filter(message => message.role === 'system' || message.role === 'developer')
    .map(message => typeof message.content === 'string' ? message.content : '')
    .join('\n')
}

test('Team maxTotalTokens budget soft-lands orchestrator and sequential runs without hard kill (#191)', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  let workerCalls = 0
  let member2Calls = 0
  let leaderSawBudgetNotice = false

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    const { messages, model } = body
    const sys = systemText(messages)
    const tr = messages.filter(message => message.role === 'tool')
    const usage = { prompt_tokens: 60, completion_tokens: 40, total_tokens: 100 }

    if (sys.includes('BUDGET_ORCH_WORKER')) {
      workerCalls += 1
      return sseReply(response, model, { content: `Worker run #${workerCalls} complete.` }, 'stop', usage)
    }

    if (sys.includes('BUDGET_ORCH_LEADER')) {
      if (tr.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_orch_1',
            type: 'function',
            function: { name: 'delegate_agent', arguments: JSON.stringify({ agent: 'Budget Worker', task: 'Do step 1.' }) },
          }],
        }, 'tool_calls', usage)
      }
      if (tr.length === 1) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_orch_2',
            type: 'function',
            function: { name: 'delegate_agent', arguments: JSON.stringify({ agent: 'Budget Worker', task: 'Do step 2.' }) },
          }],
        }, 'tool_calls', usage)
      }
      const secondResult = JSON.stringify(tr[1])
      if (secondResult.includes('Team budget exhausted')) leaderSawBudgetNotice = true
      return sseReply(response, model, { content: 'ORCH_SOFT_LANDED: summarized completed step 1 and unmet step 2.' }, 'stop', usage)
    }

    if (sys.includes('BUDGET_SEQ_M1')) {
      return sseReply(response, model, { content: 'Member 1 deliverable ready.' }, 'stop', { prompt_tokens: 80, completion_tokens: 40, total_tokens: 120 })
    }
    if (sys.includes('BUDGET_SEQ_M2')) {
      member2Calls += 1
      return sseReply(response, model, { content: 'Member 2 should be skipped.' }, 'stop', usage)
    }
    if (sys.includes('BUDGET_SEQ_LEADER')) {
      return sseReply(response, model, { content: 'SEQ_SOFT_LANDED: summarized partial pipeline.' }, 'stop', usage)
    }

    return sseReply(response, model, { content: 'Unexpected.' }, 'stop', usage)
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  try {
    const host = await temporary.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Budget Mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'mock-budget', name: 'Mock Budget', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Budget Mock').id
    const model = { provider, modelId: 'mock-budget' }
    const { workspaces } = await json(host, '/settings')

    const orchLeader = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Budget Chief', description: 'Leader', instructions: 'BUDGET_ORCH_LEADER', tools: ['list_agents', 'delegate_agent'], skillIds: [], mcpServers: [] },
    })
    const orchWorker = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Budget Worker', description: 'Worker', instructions: 'BUDGET_ORCH_WORKER', tools: ['read'], skillIds: [], mcpServers: [] },
    })
    const orchTeam = await json(host, '/teams', {
      status: 201,
      body: {
        name: 'Budget Orch Squad',
        workflow: 'Run steps within budget.',
        mode: 'orchestrator',
        leaderProfileId: orchLeader.id,
        members: [{ profileId: orchWorker.id, role: 'Worker', artifact: 'step.md', handoff: 'Return summary.' }],
        budget: { maxTotalTokens: 150 },
      },
    })
    assert.deepEqual(orchTeam.budget, { maxTotalTokens: 150 })

    const orchSession = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaces[0].id, team: orchTeam.id, model },
    })
    await json(host, `/sessions/${orchSession.id}/messages`, {
      status: 202,
      body: { text: 'Run two steps.', requestId: randomUUID() },
    })

    const orchDone = await eventUntil(host, orchSession.id, frame =>
      !frame.busy && frame.messages.some(message => message.kind === 'assistant' && message.final),
    'orchestrator budget soft landing finished')

    assert.equal(workerCalls, 1, 'second delegate_agent should be blocked once maxTotalTokens is reached')
    assert.equal(leaderSawBudgetNotice, true, 'leader should receive soft-landing notice')
    assert.ok(orchDone.teamProgress?.budgetExceededReason?.includes('Total token budget reached'))
    assert.ok(orchDone.messages.some(m => m.kind === 'assistant' && m.text.includes('ORCH_SOFT_LANDED')))

    // Sequential mode skips unstarted members once budget is exceeded
    const seqLeader = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Seq Chief', description: 'Leader', instructions: 'BUDGET_SEQ_LEADER', tools: [], skillIds: [], mcpServers: [] },
    })
    const seqM1 = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Seq M1', description: 'M1', instructions: 'BUDGET_SEQ_M1', tools: [], skillIds: [], mcpServers: [] },
    })
    const seqM2 = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Seq M2', description: 'M2', instructions: 'BUDGET_SEQ_M2', tools: [], skillIds: [], mcpServers: [] },
    })
    const seqTeam = await json(host, '/teams', {
      status: 201,
      body: {
        name: 'Budget Seq Squad',
        workflow: 'Two-step pipeline.',
        mode: 'sequential',
        leaderProfileId: seqLeader.id,
        members: [
          { profileId: seqM1.id, role: 'First', artifact: 'first.md', handoff: '' },
          { profileId: seqM2.id, role: 'Second', artifact: 'second.md', handoff: '' },
        ],
        budget: { maxTotalTokens: 100 },
      },
    })
    const seqSession = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaces[0].id, team: seqTeam.id, model },
    })
    await json(host, `/sessions/${seqSession.id}/messages`, {
      status: 202,
      body: { text: 'Run pipeline.', requestId: randomUUID() },
    })
    const seqDone = await eventUntil(host, seqSession.id, frame =>
      !frame.busy && frame.messages.some(message => message.kind === 'assistant' && message.final),
    'sequential budget soft landing finished')

    assert.equal(member2Calls, 0, 'member 2 should be skipped once member 1 exceeds maxTotalTokens')
    assert.ok(seqDone.teamProgress?.budgetExceededReason?.includes('Total token budget reached'))
    assert.ok(seqDone.messages.some(m => m.kind === 'assistant' && m.text.includes('SEQ_SOFT_LANDED')))

    // Chrome UI: Teams card shows budget summary, TeamProgressTree shows soft-landing alert, edit dialog persists/clears budget
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
    await page.goto(`${host.url}/?session=${orchSession.id}`)
    await page.locator('.team-progress-budget-alert').getByText(/Budget reached/i).waitFor()

    await page.getByRole('button', { name: 'Teams' }).click()
    const card = page.locator('.profile-card', { hasText: 'Budget Orch Squad' })
    await card.waitFor()
    await card.getByText('Budget · 150 tok').waitFor()
    await card.getByRole('button', { name: 'Edit team: Budget Orch Squad' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Max duration (minutes)').fill('30')
    await dialog.getByLabel('Max total tokens').fill('500000')
    await dialog.getByLabel('Max delegations').fill('8')
    await dialog.getByLabel('Max turns per worker').fill('25')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await card.getByText('Budget · 30m · 500k tok · 8 del · 25 turns').waitFor()

    const updatedTeams = await json(host, '/teams')
    const saved = updatedTeams.find(item => item.id === orchTeam.id)
    assert.deepEqual(saved.budget, { maxDurationMs: 1_800_000, maxTotalTokens: 500_000, maxDelegations: 8, maxChildTurns: 25 })

    // Clearing all budget fields removes budget
    await card.getByRole('button', { name: 'Edit team: Budget Orch Squad' }).click()
    await dialog.getByLabel('Max duration (minutes)').fill('')
    await dialog.getByLabel('Max total tokens').fill('')
    await dialog.getByLabel('Max delegations').fill('')
    await dialog.getByLabel('Max turns per worker').fill('')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await page.waitForTimeout(200)
    const cleared = (await json(host, '/teams')).find(item => item.id === orchTeam.id)
    assert.equal(cleared.budget, undefined)

    // 390px mobile overflow safety
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true)
  } finally {
    await browser?.close()
    endpoint.closeAllConnections()
    endpoint.close()
    await temporary.close()
  }
})

test('Team maxDelegations and maxChildTurns caps enforce hard bounds (#192)', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let workerInvocations = 0
  let workerLlmCalls = 0
  let leaderSawDelegationLimit = false

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    const { messages, model } = body
    const sys = systemText(messages)
    const tr = messages.filter(message => message.role === 'tool')
    const usage = { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 }

    if (sys.includes('CAP_WORKER')) {
      workerLlmCalls += 1
      if (tr.length === 0) workerInvocations += 1
      // Keep requesting ls tool forever so maxChildTurns must stop it at turn 2
      return sseReply(response, model, {
        tool_calls: [{
          index: 0,
          id: 'call_loop_' + workerLlmCalls,
          type: 'function',
          function: { name: 'ls', arguments: '{}' },
        }],
      }, 'tool_calls', usage)
    }

    if (sys.includes('CAP_LEADER')) {
      if (tr.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_cap_1',
            type: 'function',
            function: { name: 'delegate_agent', arguments: JSON.stringify({ agent: 'Cap Worker', task: 'Run bounded work 1.' }) },
          }],
        }, 'tool_calls', usage)
      }
      if (tr.length === 1) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_cap_2',
            type: 'function',
            function: { name: 'delegate_agent', arguments: JSON.stringify({ agent: 'Cap Worker', task: 'Run bounded work 2.' }) },
          }],
        }, 'tool_calls', usage)
      }
      if (JSON.stringify(tr[1]).includes('Delegation budget reached')) leaderSawDelegationLimit = true
      return sseReply(response, model, { content: 'CAP_SOFT_LANDED: stopped at maxDelegations=1.' }, 'stop', usage)
    }

    return sseReply(response, model, { content: 'Unexpected.' }, 'stop', usage)
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  try {
    const host = await temporary.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Cap Mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'mock-cap', name: 'Mock Cap', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Cap Mock').id
    const model = { provider, modelId: 'mock-cap' }
    const { workspaces } = await json(host, '/settings')

    const leader = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Cap Chief', description: 'Leader', instructions: 'CAP_LEADER', tools: ['list_agents', 'delegate_agent'], skillIds: [], mcpServers: [] },
    })
    const worker = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Cap Worker', description: 'Worker', instructions: 'CAP_WORKER', tools: ['ls'], skillIds: [], mcpServers: [] },
    })
    const team = await json(host, '/teams', {
      status: 201,
      body: {
        name: 'Bounded Squad',
        workflow: 'Enforce delegation and worker turn caps.',
        mode: 'orchestrator',
        leaderProfileId: leader.id,
        members: [{ profileId: worker.id, role: 'Worker', artifact: 'out.md', handoff: '' }],
        budget: { maxDelegations: 1, maxChildTurns: 2 },
      },
    })
    assert.deepEqual(team.budget, { maxDelegations: 1, maxChildTurns: 2 })

    const session = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaces[0].id, team: team.id, model },
    })
    await json(host, `/sessions/${session.id}/messages`, {
      status: 202,
      body: { text: 'Test caps.', requestId: randomUUID() },
    })

    const done = await eventUntil(host, session.id, frame =>
      !frame.busy && frame.messages.some(message => message.kind === 'assistant' && message.final),
    'bounded team soft landing finished')

    assert.equal(workerInvocations, 1, 'maxDelegations=1 should block second delegation')
    assert.equal(workerLlmCalls, 2, 'maxChildTurns=2 should stop looping worker after 2 LLM turns')
    assert.equal(leaderSawDelegationLimit, true, 'leader should see delegation budget reached notice')
    assert.ok(done.teamProgress?.budgetExceededReason?.includes('Delegation budget reached'))
    assert.ok(done.messages.some(m => m.kind === 'assistant' && m.text.includes('CAP_SOFT_LANDED')))
  } finally {
    endpoint.closeAllConnections()
    endpoint.close()
    await temporary.close()
  }
})
