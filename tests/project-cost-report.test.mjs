import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { eventUntil, fixture, json } from './host.mjs'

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

test('Workspace cost ledger aggregates multi-session/multi-agent/multi-model usage, persists JSON, and serves get_project_cost_report (#195)', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let pmSawReportToolOutput = ''

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model } = JSON.parse(Buffer.concat(chunks))
    const sys = systemText(messages)
    const tr = messages.filter(message => message.role === 'tool')

    // Worker uses model-b with high cache hit (prompt=200, cached=150 -> uncached input=50, cacheRead=150, output=60)
    if (sys.includes('COST_WORKER')) {
      return sseReply(response, model, { content: 'Worker finished feature.' }, 'stop', {
        prompt_tokens: 200,
        completion_tokens: 60,
        total_tokens: 260,
        prompt_tokens_details: { cached_tokens: 150 },
      })
    }

    // Team leader delegates once to Cost Worker, then summarizes
    if (sys.includes('COST_LEADER')) {
      if (tr.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_cost_del',
            type: 'function',
            function: { name: 'delegate_agent', arguments: JSON.stringify({ agent: 'Cost Coder', task: 'Build MVP.' }) },
          }],
        }, 'tool_calls', {
          prompt_tokens: 100,
          completion_tokens: 30,
          total_tokens: 130,
          prompt_tokens_details: { cached_tokens: 40 },
        })
      }
      return sseReply(response, model, { content: 'Team MVP complete.' }, 'stop', {
        prompt_tokens: 150,
        completion_tokens: 50,
        total_tokens: 200,
        prompt_tokens_details: { cached_tokens: 100 },
      })
    }

    // PM calls get_project_cost_report tool and summarizes
    if (sys.includes('COST_PM')) {
      if (tr.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_cost_report',
            type: 'function',
            function: { name: 'get_project_cost_report', arguments: JSON.stringify({ scope: 'workspace', persist: true }) },
          }],
        }, 'tool_calls', {
          prompt_tokens: 80,
          completion_tokens: 20,
          total_tokens: 100,
        })
      }
      pmSawReportToolOutput = String(tr[0]?.content ?? '')
      return sseReply(response, model, { content: 'PM_COST_REPORT_READY' }, 'stop', {
        prompt_tokens: 120,
        completion_tokens: 40,
        total_tokens: 160,
        prompt_tokens_details: { cached_tokens: 60 },
      })
    }

    return sseReply(response, model, { content: 'Chat reply.' }, 'stop', {
      prompt_tokens: 50,
      completion_tokens: 25,
      total_tokens: 75,
    })
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  try {
    const host = await temporary.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Cost Mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [
          { id: 'model-a', name: 'Model A', contextWindow: 8192, maxTokens: 512 },
          { id: 'model-b', name: 'Model B', contextWindow: 8192, maxTokens: 512 },
        ],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Cost Mock').id
    const modelA = { provider, modelId: 'model-a' }
    const modelB = { provider, modelId: 'model-b' }
    const { workspaces } = await json(host, '/settings')
    const workspaceId = workspaces[0].id

    // 1. Run a Team session with leader on model-a and worker on model-b
    const leader = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Cost Chief', description: 'Leader', instructions: 'COST_LEADER', tools: ['list_agents', 'delegate_agent'], skillIds: [], mcpServers: [], defaultModel: modelA },
    })
    const worker = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Cost Coder', description: 'Coder', instructions: 'COST_WORKER', tools: ['read'], skillIds: [], mcpServers: [], defaultModel: modelB },
    })
    const pm = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Project Manager', description: 'PM', instructions: 'COST_PM', tools: ['read', 'get_project_cost_report'], skillIds: [], mcpServers: [], defaultModel: modelA },
    })
    const team = await json(host, '/teams', {
      status: 201,
      body: {
        name: 'Cost Squad',
        workflow: 'Build and track costs.',
        mode: 'orchestrator',
        leaderProfileId: leader.id,
        members: [{ profileId: worker.id, role: 'Coder', artifact: 'app.py', handoff: '' }],
      },
    })
    const teamSession = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaceId, team: team.id, model: modelA },
    })
    await json(host, `/sessions/${teamSession.id}/messages`, {
      status: 202,
      body: { text: 'Build feature with cost tracking.', requestId: randomUUID() },
    })
    await eventUntil(host, teamSession.id, frame =>
      !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.final),
    'team session finished')

    // 2. Run a separate Chat session with Project Manager calling get_project_cost_report
    const pmSession = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaceId, profile: pm.id, model: modelA },
    })
    await json(host, `/sessions/${pmSession.id}/messages`, {
      status: 202,
      body: { text: 'Report project costs.', requestId: randomUUID() },
    })
    const pmDone = await eventUntil(host, pmSession.id, frame =>
      !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.final),
    'PM cost report session finished')
    assert.ok(pmDone.messages.some(m => m.kind === 'assistant' && m.text.includes('PM_COST_REPORT_READY')))
    assert.ok(pmSawReportToolOutput.includes('Project Cost & Usage Report'))
    assert.ok(pmSawReportToolOutput.includes('Cost Coder'))
    assert.ok(pmSawReportToolOutput.includes('model-b'))
    assert.ok(pmSawReportToolOutput.includes('.omatelier/project-usage.json'))

    // 3. Query HTTP endpoint for full workspace cost report & verify exact math + persisted JSON ledger
    const report = await json(host, `/workspaces/${workspaceId}/cost-report`)
    assert.equal(report.schemaVersion, 1)
    assert.equal(report.scope, 'workspace')
    assert.equal(report.totals.sessions, 2)
    assert.equal(report.totals.delegations, 1)
    // Total tokens: Team leader (130+200) + Cost Coder (260) + PM (100+160) = 850
    assert.equal(report.totals.totalTokens, 850)
    // Cache read: 40 + 100 + 150 + 0 + 60 = 350; total input (uncached + cacheRead) = 100+150+200+80+120 = 650
    assert.equal(report.totals.cacheRead, 350)
    assert.equal(report.totals.input, 300)
    assert.equal(report.totals.output, 200)
    assert.ok(Math.abs(report.totals.cacheHitRate - 350 / 650) < 0.001)

    const coderAgent = report.byAgent.find(a => a.agent === 'Cost Coder')
    const chiefAgent = report.byAgent.find(a => a.agent === 'Cost Chief')
    const pmAgent = report.byAgent.find(a => a.agent === 'Project Manager')
    assert.equal(coderAgent?.totalTokens, 260)
    assert.equal(coderAgent?.cacheRead, 150)
    assert.equal(chiefAgent?.totalTokens, 330)
    assert.equal(pmAgent?.totalTokens, 260)

    const modelAStat = report.byModel.find(m => m.model === 'model-a')
    const modelBStat = report.byModel.find(m => m.model === 'model-b')
    assert.equal(modelAStat?.totalTokens, 590)
    assert.equal(modelBStat?.totalTokens, 260)

    // Verify persisted JSON file on disk in workspace
    const ledgerPath = join(temporary.paths[0], '.omatelier', 'project-usage.json')
    const ledger = JSON.parse(await readFile(ledgerPath, 'utf8'))
    assert.equal(ledger.totals.totalTokens, 850)
    assert.equal(ledger.ledgerPath, '.omatelier/project-usage.json')

    // 4. Single-session scope filter works accurately
    const teamOnly = await json(host, `/workspaces/${workspaceId}/cost-report?scope=session&sessionId=${teamSession.id}`)
    assert.equal(teamOnly.scope, 'session')
    assert.equal(teamOnly.totals.sessions, 1)
    assert.equal(teamOnly.totals.totalTokens, 590)

    // 5. Per-project sessionIds whitelist excludes unrelated workspace sessions (#198)
    const miscChat = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaceId, model: modelA },
    })
    await json(host, `/sessions/${miscChat.id}/messages`, {
      status: 202,
      body: { text: 'Unrelated personal question.', requestId: randomUUID() },
    })
    await eventUntil(host, miscChat.id, frame =>
      !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.final),
    'misc chat finished')

    const fullWorkspace = await json(host, `/workspaces/${workspaceId}/cost-report`)
    assert.equal(fullWorkspace.totals.sessions, 3)
    assert.equal(fullWorkspace.totals.totalTokens, 925)

    const projectOnly = await json(host, `/workspaces/${workspaceId}/cost-report?sessionIds=${teamSession.id},${pmSession.id}`)
    assert.equal(projectOnly.scope, 'sessions')
    assert.deepEqual(projectOnly.sessionIds, [teamSession.id, pmSession.id])
    assert.equal(projectOnly.totals.sessions, 2)
    assert.equal(projectOnly.totals.totalTokens, 850)
  } finally {
    endpoint.closeAllConnections()
    endpoint.close()
    await temporary.close()
  }
})
