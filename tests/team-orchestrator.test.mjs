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

function toolNamesOf(body) {
  return (body.tools ?? []).map(tool => tool?.function?.name).filter(Boolean)
}

test('Orchestrator team scopes roster, forwards leader ask_user to parent chat, and blocks worker escalation', { timeout: 25_000 }, async () => {
  const temporary = await fixture()
  const observed = {
    leaderTools: [],
    workerTools: [],
    rosterText: '',
    outsiderError: false,
  }

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    const { messages, model } = body
    const sys = systemText(messages)
    const toolNames = toolNamesOf(body)
    const toolResults = messages.filter(message => message.role === 'tool')
    const usage = { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 }

    // Worker response
    if (sys.includes('ORCH_WORKER_MARKER')) {
      observed.workerTools = toolNames
      return sseReply(response, model, { content: 'WORKER_RESULT_VERIFIED: summary saved to research-brief.md' }, 'stop', usage)
    }

    // Orchestrator leader flow
    if (sys.includes('ORCH_LEADER_MARKER')) {
      observed.leaderTools = toolNames
      if (toolResults.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_list_agents',
            type: 'function',
            function: { name: 'list_agents', arguments: '{}' },
          }],
        }, 'tool_calls', usage)
      }
      if (toolResults.length === 1) {
        observed.rosterText = String(toolResults[0].content ?? '')
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_outsider',
            type: 'function',
            function: { name: 'delegate_agent', arguments: JSON.stringify({ agent: 'Outsider Agent', task: 'Should fail.' }) },
          }],
        }, 'tool_calls', usage)
      }
      if (toolResults.length === 2) {
        const text = String(toolResults[1].content ?? '')
        observed.outsiderError = /Unknown agent profile/i.test(text)
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_ask_user',
            type: 'function',
            function: {
              name: 'ask_user',
              arguments: JSON.stringify({
                title: 'Confirm target scope',
                questions: [{
                  id: 'scope',
                  header: 'Scope',
                  question: 'Which delivery tier do you want?',
                  type: 'single_select',
                  options: [
                    { id: 'mvp', label: 'MVP', recommended: true },
                    { id: 'prod', label: 'Production RAG' },
                  ],
                }],
              }),
            },
          }],
        }, 'tool_calls', usage)
      }
      if (toolResults.length === 3) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_worker',
            type: 'function',
            function: {
              name: 'delegate_agent',
              arguments: JSON.stringify({
                agent: 'Research Specialist',
                task: 'Produce concise findings.',
                context: 'See HANDBOOK.md',
              }),
            },
          }],
        }, 'tool_calls', usage)
      }
      const workerOutput = String(toolResults[3].content ?? '')
      return sseReply(response, model, {
        content: `ORCH_FINAL_OK | ${workerOutput}`,
      }, 'stop', usage)
    }

    return sseReply(response, model, { content: 'Unexpected call.' }, 'stop', usage)
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  try {
    const port = endpoint.address().port
    const host = await temporary.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Mock Orchestrator',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        models: [{ id: 'mock-orch', name: 'Mock Orch', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Mock Orchestrator').id
    const model = { provider, modelId: 'mock-orch' }

    const leader = await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Chief Orch',
        description: 'Hub leader',
        instructions: 'ORCH_LEADER_MARKER',
        tools: ['read', 'write', 'list_agents', 'delegate_agent', 'ask_user'],
        skillIds: [],
        mcpServers: [],
      },
    })
    const worker = await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Research Specialist',
        description: 'Focused worker',
        instructions: 'ORCH_WORKER_MARKER',
        tools: ['read', 'write', 'list_agents', 'delegate_agent', 'ask_user'],
        skillIds: [],
        mcpServers: [],
      },
    })
    await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Outsider Agent',
        description: 'Not on this team',
        instructions: 'OUTSIDER_MARKER',
        tools: ['read'],
        skillIds: [],
        mcpServers: [],
      },
    })

    const team = await json(host, '/teams', {
      status: 201,
      body: {
        name: 'Orch Studio',
        workflow: 'Check roster, clarify scope, delegate research, synthesize.',
        mode: 'orchestrator',
        leaderProfileId: leader.id,
        members: [
          { profileId: worker.id, role: 'Researcher', artifact: 'research-brief.md', handoff: 'Return pointer summary.' },
        ],
      },
    })
    const { workspaces } = await json(host, '/settings')
    const session = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaces[0].id, team: team.id, model },
    })
    await json(host, `/sessions/${session.id}/messages`, {
      status: 202,
      body: { text: 'Design a production RAG team.', requestId: randomUUID() },
    })

    // Wait for forwarded ask_user card to appear on the parent Team conversation
    const waiting = await eventUntil(host, session.id, frame =>
      frame.messages.some(message => message.kind === 'user-question' && message.status === 'pending'),
    'leader ask_user card forwarded to parent chat', 12_000)
    const questionCard = waiting.messages.find(message => message.kind === 'user-question' && message.status === 'pending')
    assert.ok(questionCard, 'expected pending question card on parent chat')
    assert.equal(questionCard.title, 'Confirm target scope')

    // Answer the forwarded question on the parent Team session
    const reply = await json(host, `/sessions/${session.id}/questions/${encodeURIComponent(questionCard.questionId)}/reply`, {
      body: {
        action: 'submit',
        answers: {
          scope: { kind: 'single_select', optionId: 'prod' },
        },
      },
    })
    assert.equal(reply.status, 'answered')

    const finished = await eventUntil(host, session.id, frame =>
      !frame.busy && frame.messages.some(message => message.kind === 'assistant'),
    'orchestrator run completed')
    const assistant = finished.messages.findLast(message => message.kind === 'assistant')
    assert.match(assistant.text, /ORCH_FINAL_OK/)
    assert.match(assistant.text, /WORKER_RESULT_VERIFIED/)

    // Assertions: roster isolation + tool gating + outsider rejection
    assert.ok(observed.leaderTools.includes('list_agents'))
    assert.ok(observed.leaderTools.includes('delegate_agent'))
    assert.ok(observed.leaderTools.includes('ask_user'))
    assert.match(observed.rosterText, /Research Specialist/)
    assert.doesNotMatch(observed.rosterText, /Outsider Agent/)
    assert.equal(observed.outsiderError, true, 'outsider delegation must be rejected')
    assert.equal(observed.workerTools.includes('delegate_agent'), false, 'worker must not get delegate_agent')
    assert.equal(observed.workerTools.includes('list_agents'), false, 'worker must not get list_agents')
    assert.equal(observed.workerTools.includes('ask_user'), false, 'worker must not get ask_user')
  } finally {
    endpoint.closeAllConnections()
    endpoint.close()
    await temporary.close()
  }
})
