import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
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

test('Teams and delegate_agent honor profile.defaultModel and fall back to parent model when unset or unavailable', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  const observedModels = {}

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    const { messages, model } = body
    const sys = systemText(messages)
    const tr = messages.filter(message => message.role === 'tool')
    const usage = { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 }

    if (sys.includes('ROLE_CUSTOM_WORKER')) {
      observedModels.customWorker = model
      return sseReply(response, model, { content: `CUSTOM_OK:${model}` }, 'stop', usage)
    }
    if (sys.includes('ROLE_FALLBACK_WORKER')) {
      observedModels.fallbackWorker = model
      return sseReply(response, model, { content: `FALLBACK_OK:${model}` }, 'stop', usage)
    }
    if (sys.includes('ROLE_SEQ_LEADER')) {
      observedModels.seqLeader = model
      return sseReply(response, model, { content: `SEQ_LEADER_OK:${model}` }, 'stop', usage)
    }
    if (sys.includes('ROLE_ORCH_LEADER')) {
      observedModels.orchLeader = model
      if (tr.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_w1',
            type: 'function',
            function: { name: 'delegate_agent', arguments: JSON.stringify({ agent: 'Custom Worker', task: 'ping' }) },
          }],
        }, 'tool_calls', usage)
      }
      if (tr.length === 1) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_w2',
            type: 'function',
            function: { name: 'delegate_agent', arguments: JSON.stringify({ agent: 'Fallback Worker', task: 'ping' }) },
          }],
        }, 'tool_calls', usage)
      }
      return sseReply(response, model, { content: `ORCH_OK:${model}` }, 'stop', usage)
    }
    return sseReply(response, model, { content: `DEFAULT_OK:${model}` }, 'stop', usage)
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  try {
    const host = await temporary.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Routing Mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [
          { id: 'model-parent', name: 'Parent Model', contextWindow: 8192, maxTokens: 512 },
          { id: 'model-leader', name: 'Leader Model', contextWindow: 8192, maxTokens: 512 },
          { id: 'model-worker', name: 'Worker Model', contextWindow: 8192, maxTokens: 512 },
        ],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Routing Mock').id
    const parentModel = { provider, modelId: 'model-parent' }
    const leaderModel = { provider, modelId: 'model-leader' }
    const workerModel = { provider, modelId: 'model-worker' }
    const { workspaces } = await json(host, '/settings')

    const orchLeader = await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Orch Leader',
        description: 'Leader with custom model',
        instructions: 'ROLE_ORCH_LEADER',
        tools: ['list_agents', 'delegate_agent'],
        skillIds: [],
        mcpServers: [],
        defaultModel: leaderModel,
      },
    })
    const customWorker = await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Custom Worker',
        description: 'Worker with custom model',
        instructions: 'ROLE_CUSTOM_WORKER',
        tools: ['read'],
        skillIds: [],
        mcpServers: [],
        defaultModel: workerModel,
      },
    })
    const tempCatalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Temp Routing Mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'model-removed', name: 'Removed Model', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const tempProvider = tempCatalog.providers.find(item => item.name === 'Temp Routing Mock').id
    const fallbackWorker = await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Fallback Worker',
        description: 'Worker whose default model provider is removed after save',
        instructions: 'ROLE_FALLBACK_WORKER',
        tools: ['read'],
        skillIds: [],
        mcpServers: [],
        defaultModel: { provider: tempProvider, modelId: 'model-removed' },
      },
    })
    // Remove the temporary provider so fallbackWorker.defaultModel becomes unavailable at runtime.
    await json(host, '/models/custom-provider/remove', { body: { provider: tempProvider } })

    // 1. Orchestrator Team: parent chat uses model-parent; leader uses model-leader;
    //    customWorker uses model-worker; fallbackWorker falls back to leader's model-leader.
    const orchTeam = await json(host, '/teams', {
      status: 201,
      body: {
        name: 'Model Routing Orch',
        workflow: 'Delegate both workers.',
        mode: 'orchestrator',
        leaderProfileId: orchLeader.id,
        members: [
          { profileId: customWorker.id, role: 'Custom', artifact: 'a.md', handoff: '' },
          { profileId: fallbackWorker.id, role: 'Fallback', artifact: 'b.md', handoff: '' },
        ],
      },
    })
    const orchSession = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaces[0].id, team: orchTeam.id, model: parentModel },
    })
    await json(host, `/sessions/${orchSession.id}/messages`, {
      status: 202,
      body: { text: 'run', requestId: randomUUID() },
    })
    await eventUntil(host, orchSession.id, frame =>
      !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.final),
    'orchestrator routing finished')

    assert.equal(observedModels.orchLeader, 'model-leader')
    assert.equal(observedModels.customWorker, 'model-worker')
    assert.equal(observedModels.fallbackWorker, 'model-leader')

    // 2. Sequential Team: leader has no defaultModel (uses model-parent); member uses model-worker.
    const seqLeader = await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Seq Leader',
        description: 'Leader using parent model',
        instructions: 'ROLE_SEQ_LEADER',
        tools: ['read'],
        skillIds: [],
        mcpServers: [],
      },
    })
    observedModels.customWorker = undefined
    const seqTeam = await json(host, '/teams', {
      status: 201,
      body: {
        name: 'Model Routing Seq',
        workflow: 'Run member then leader.',
        mode: 'sequential',
        leaderProfileId: seqLeader.id,
        members: [
          { profileId: customWorker.id, role: 'Custom', artifact: 'a.md', handoff: '' },
        ],
      },
    })
    const seqSession = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaces[0].id, team: seqTeam.id, model: parentModel },
    })
    await json(host, `/sessions/${seqSession.id}/messages`, {
      status: 202,
      body: { text: 'run', requestId: randomUUID() },
    })
    await eventUntil(host, seqSession.id, frame =>
      !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.final),
    'sequential routing finished')

    assert.equal(observedModels.customWorker, 'model-worker')
    assert.equal(observedModels.seqLeader, 'model-parent')
  } finally {
    endpoint.closeAllConnections()
    endpoint.close()
    await temporary.close()
  }
})
