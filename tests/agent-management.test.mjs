import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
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

function toolNamesOf(body) {
  return (body.tools ?? []).map(tool => tool?.function?.name).filter(Boolean)
}

test('Agent management tools enforce opt-in gating, anti-escalation, concurrency, audit, and delegation loop', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  const skillDir = join(temporary.paths[0], '.agents', 'skills', 'demo-audit-skill')
  await mkdir(skillDir, { recursive: true })
  await writeFile(join(skillDir, 'SKILL.md'), '---\nname: demo-audit-skill\ndescription: Demo skill for agent management test\n---\n\nAudit instructions.\n')

  const observed = {
    defaultTools: [],
    adminTools: [],
    childTools: [],
    results: [],
  }

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    const { messages, model } = body
    const sys = systemText(messages)
    const toolNames = toolNamesOf(body)
    const tr = messages.filter(message => message.role === 'tool')
    const usage = { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 }

    if (sys.includes('DEFAULT_CHECK_MARKER')) {
      observed.defaultTools = toolNames
      return sseReply(response, model, { content: 'DEFAULT_OK' }, 'stop', usage)
    }

    if (sys.includes('SMOKE_WORKER_MARKER')) {
      observed.childTools = toolNames
      return sseReply(response, model, { content: 'WORKER_V2_OK' }, 'stop', usage)
    }

    await writeFile(temporary.mcpConfig, JSON.stringify({
      mcpServers: {
        pi_only_server: {
          command: process.execPath,
          args: [temporary.mcpScript, join(temporary.paths[0], 'example.txt')],
        },
      },
    }))

    if (sys.includes('CHIEF_ADMIN_MARKER')) {
      observed.adminTools = toolNames
      const step = tr.length
      if (step > 0) observed.results.push(String(tr[step - 1].content ?? ''))
      const calls = [
        // 0: reserved name rejected
        { name: 'create_agent', args: { name: 'Chat', description: 'dup', instructions: 'nope' } },
        // 1: escalating admin tool rejected
        { name: 'create_agent', args: { name: 'Evil', description: 'bad', instructions: 'bad', tools: ['read', 'create_agent'] } },
        // 2: escalating missing caller tool (bash) rejected
        { name: 'create_agent', args: { name: 'EscalateBash', description: 'bad', instructions: 'bad', tools: ['read', 'bash'] } },
        // 3: create with unresolved MCP server aborts without force
        {
          name: 'create_agent',
          args: {
            name: 'Aborted Specialist',
            description: 'Should abort',
            instructions: 'NOPE',
            tools: ['read'],
            mcpServers: ['missing-mcp'],
          },
        },
        // 4: valid create with known skill + missing MCP warning (explicit force: true)
        {
          name: 'create_agent',
          args: {
            name: 'Eval Specialist',
            description: 'Evaluates RAG outputs',
            instructions: 'SMOKE_WORKER_MARKER v1',
            tools: ['read', 'grep'],
            skills: ['demo-audit-skill', 'nonexistent-skill'],
            mcpServers: ['missing-mcp'],
            force: true,
          },
        },
        // 5: self-modification blocked
        { name: 'update_agent', args: { agent: 'Chief Admin', description: 'self edit' } },
        // 6: default Chat protected update blocked without confirmProtected
        { name: 'update_agent', args: { agent: 'Chat', instructions: 'hacked' } },
        // 7: get_agent returns full detail + skill mapping + audit
        { name: 'get_agent', args: { agent: 'Eval Specialist' } },
        // 8: stale expectedRevision conflict
        { name: 'update_agent', args: { agent: 'Eval Specialist', description: 'stale', expectedRevision: 99 } },
        // 9: valid partial update with expectedRevision 1
        { name: 'update_agent', args: { agent: 'Eval Specialist', instructions: 'SMOKE_WORKER_MARKER v2', expectedRevision: 1 } },
        // 10: update_agent resolves pi-source MCP server (no false negative)
        { name: 'update_agent', args: { agent: 'Eval Specialist', mcpServers: ['pi_only_server'], expectedRevision: 2 } },
        // 11: update_agent aborts unresolved mcpServers and preserves existing value
        { name: 'update_agent', args: { agent: 'Eval Specialist', mcpServers: ['pi_only_server', 'nonexistent-mcp'], expectedRevision: 3 } },
        // 12: update_agent symmetrically aborts unresolved skills & extensions and preserves existing bindings
        { name: 'update_agent', args: { agent: 'Eval Specialist', skills: ['demo-audit-skill', 'ghost-skill'], extensions: ['ghost-ext'], expectedRevision: 3 } },
        // 13: update_agent with force: true explicitly drops unresolved mcpServers with warning
        { name: 'update_agent', args: { agent: 'Eval Specialist', mcpServers: ['pi_only_server', 'nonexistent-mcp'], expectedRevision: 3, force: true } },
        // 14: get_agent confirms pi_only_server and demo-audit-skill were preserved
        { name: 'get_agent', args: { agent: 'Eval Specialist' } },
        // 15: list_agents includes new agent
        { name: 'list_agents', args: {} },
        // 16: delegate_agent verifies child cannot see admin tools
        { name: 'delegate_agent', args: { agent: 'Eval Specialist', task: 'Run smoke check.' } },
        // 17: create_agent with omitted tools uses baseline fallback filtered by callerTools
        { name: 'create_agent', args: { name: 'Default Fallback Agent', description: 'Fallback baseline', instructions: 'FALLBACK_MARKER' } },
      ]
      if (step < calls.length) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: `call_${step}`,
            type: 'function',
            function: { name: calls[step].name, arguments: JSON.stringify(calls[step].args) },
          }],
        }, 'tool_calls', usage)
      }
      return sseReply(response, model, { content: 'CHIEF_LOOP_COMPLETE' }, 'stop', usage)
    }

    return sseReply(response, model, { content: 'Unexpected' }, 'stop', usage)
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  try {
    const host = await temporary.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Admin Mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'mock-admin', name: 'Mock Admin', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Admin Mock').id
    const model = { provider, modelId: 'mock-admin' }
    const { workspaces } = await json(host, '/settings')

    // 1. Default profile MUST NOT receive agent management tools
    await json(host, '/profiles/default', {
      body: {
        description: 'default',
        instructions: 'DEFAULT_CHECK_MARKER',
        inheritSkills: false,
        inheritMcp: false,
        skillIds: [],
        mcpServers: [],
      },
    })
    const defChat = await json(host, '/sessions', { status: 201, body: { workspace: workspaces[0].id, model } })
    await json(host, `/sessions/${defChat.id}/messages`, { status: 202, body: { text: 'check', requestId: randomUUID() } })
    await eventUntil(host, defChat.id, frame => !frame.busy && frame.messages.some(m => m.kind === 'assistant'))
    assert.equal(observed.defaultTools.includes('get_agent'), false)
    assert.equal(observed.defaultTools.includes('create_agent'), false)
    assert.equal(observed.defaultTools.includes('update_agent'), false)

    // 2. Chief Admin with explicit System tools (and intentionally NO bash!)
    const chief = await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Chief Admin',
        description: 'Governance leader',
        instructions: 'CHIEF_ADMIN_MARKER',
        tools: ['read', 'grep', 'find', 'ls', 'list_workspace_files', 'list_skills', 'load_skill', 'codemode', 'search_tools', 'list_mcp_servers', 'list_agents', 'delegate_agent', 'get_agent', 'create_agent', 'update_agent'],
        skillIds: [],
        mcpServers: [],
      },
    })
    const adminChat = await json(host, '/sessions', { status: 201, body: { workspace: workspaces[0].id, profile: chief.id, model } })
    await json(host, `/sessions/${adminChat.id}/messages`, { status: 202, body: { text: 'run governance loop', requestId: randomUUID() } })
    const done = await eventUntil(host, adminChat.id, frame => !frame.busy && frame.messages.some(m => m.kind === 'assistant'))
    assert.match(done.messages.findLast(m => m.kind === 'assistant').text, /CHIEF_LOOP_COMPLETE/)

    assert.ok(observed.adminTools.includes('get_agent'))
    assert.ok(observed.adminTools.includes('create_agent'))
    assert.ok(observed.adminTools.includes('update_agent'))

    assert.match(observed.results[0], /reserved/i)
    assert.match(observed.results[1], /Security boundary/i)
    assert.match(observed.results[2], /Privilege escalation blocked/i)
    assert.match(observed.results[3], /Aborted create_agent: unresolved MCP server\(s\): missing-mcp/i)
    const createdPayload = JSON.parse(observed.results[4])
    assert.equal(createdPayload.status, 'created')
    assert.equal(createdPayload.profile.name, 'Eval Specialist')
    assert.equal(createdPayload.profile.skills[0].name, 'demo-audit-skill')
    assert.ok(createdPayload.warnings.some(w => w.includes('nonexistent-skill')))
    assert.ok(createdPayload.warnings.some(w => w.includes('missing-mcp')))
    assert.match(observed.results[5], /Self-modification blocked/i)
    assert.match(observed.results[6], /Default Chat agent protection/i)
    const gotPayload = JSON.parse(observed.results[7])
    assert.equal(gotPayload.revision, 1)
    assert.ok(gotPayload.recentAudit.length >= 1)
    assert.match(observed.results[8], /Conflict/i)
    const updatedPayload = JSON.parse(observed.results[9])
    assert.equal(updatedPayload.revision, 2)
    assert.deepEqual(updatedPayload.changedFields, ['instructions'])
    const mcpUpdatedPayload = JSON.parse(observed.results[10])
    assert.equal(mcpUpdatedPayload.revision, 3)
    assert.deepEqual(mcpUpdatedPayload.diff.after.mcpServers, ['pi_only_server'])
    assert.match(observed.results[11], /Aborted update_agent: unresolved MCP server\(s\): nonexistent-mcp/i)
    assert.match(observed.results[12], /Aborted update_agent: unresolved Skill\(s\): ghost-skill; Extension\(s\): ghost-ext/i)
    const forcedUpdate = JSON.parse(observed.results[13])
    assert.equal(forcedUpdate.revision, 4)
    assert.deepEqual(forcedUpdate.diff.after.mcpServers, ['pi_only_server'])
    assert.ok(forcedUpdate.warnings.some(w => w.includes('nonexistent-mcp')))
    const preservedPayload = JSON.parse(observed.results[14])
    assert.deepEqual(preservedPayload.mcpServers, ['pi_only_server'])
    assert.deepEqual(preservedPayload.skills.map(s => s.name), ['demo-audit-skill'])
    assert.match(observed.results[15], /Eval Specialist/)
    assert.match(observed.results[16], /WORKER_V2_OK/)
    const fallbackCreated = JSON.parse(observed.results[17])
    assert.equal(fallbackCreated.status, 'created')
    assert.deepEqual(fallbackCreated.profile.tools, [
      'read', 'grep', 'find', 'ls', 'list_workspace_files',
      'list_skills', 'load_skill',
      'codemode', 'search_tools', 'list_mcp_servers',
    ])

    // Delegated child MUST NOT receive admin tools
    assert.equal(observed.childTools.includes('get_agent'), false)
    assert.equal(observed.childTools.includes('create_agent'), false)
    assert.equal(observed.childTools.includes('update_agent'), false)
  } finally {
    endpoint.closeAllConnections()
    endpoint.close()
    await temporary.close()
  }
})
