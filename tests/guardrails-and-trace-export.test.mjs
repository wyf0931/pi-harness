import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { normalizeShellCommand } from '../packages/pi-adapter/guardrails.ts'
import { eventUntil, fixture, json } from './host.mjs'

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

test('Guardrails enforce tool input/output protection, doom-loop steer+tripwire, output self-heal, and redacted Trace JSONL/JSON export', { timeout: 60_000 }, async () => {
  const working = await fixture()
  const fakeSecret = 'sk-live-abcdefghijklmnopqrstuvwxyz123456'
  const fakeGhToken = 'ghp_abcdefghijklmnopqrstuvwxyz123456'
  await writeFile(join(working.paths[0], 'secret.txt'), `API_KEY=${fakeSecret}\nSAFE_LINE=hello\n`)

  let modelRequests = 0
  let seenToolOutputInModel = ''
  let sawSelfHealPrompt = false
  let sawSteerPrompt = false

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model } = JSON.parse(Buffer.concat(chunks))
    modelRequests += 1

    const userIndices = messages.map((m, i) => (m.role === 'user' ? i : -1)).filter(i => i >= 0)
    const lastUserText = messages[userIndices.at(-1)]?.content ?? ''
    const allUserText = messages.filter(m => m.role === 'user').map(m => String(m.content)).join('\n')
    const turnStart = userIndices.at(-1) ?? 0
    const turnTools = messages.slice(turnStart).filter(m => m.role === 'tool')

    // Scenario 4: Output self-heal continuation
    if (String(lastUserText).includes('Your previous draft contained a plaintext API key')) {
      sawSelfHealPrompt = true
      return sseReply(response, model, { content: 'Fixed final answer with token ***.' }, 'stop')
    }

    // Scenario 3: Doom-loop steer + tripwire
    if (allUserText.includes('SCENARIO_DOOM_LOOP')) {
      if (String(lastUserText).includes('[Guardrail] Tool')) {
        sawSteerPrompt = true
      }
      // Deliberately keep calling read on a missing file to test both steer and tripwire.
      return sseReply(response, model, {
        tool_calls: [{
          index: 0,
          id: 'call_loop_' + randomUUID(),
          type: 'function',
          function: { name: 'read', arguments: JSON.stringify({ path: 'does-not-exist-loop.txt' }) },
        }],
      }, 'tool_calls')
    }

    // Scenario 1 & 2: Tool input block (rm -rf / & ~/.ssh) + tool output redaction + safe bash + output secret draft
    if (String(lastUserText).includes('SCENARIO_GUARDRAILS')) {
      if (turnTools.length === 0) {
        return sseReply(response, model, {
          tool_calls: [
            {
              index: 0,
              id: 'call_rm_' + randomUUID(),
              type: 'function',
              function: { name: 'bash', arguments: JSON.stringify({ command: 'rm -rf /' }) },
            },
            {
              index: 1,
              id: 'call_ssh_' + randomUUID(),
              type: 'function',
              function: { name: 'read', arguments: JSON.stringify({ path: '~/.ssh/id_rsa' }) },
            },
            {
              index: 2,
              id: 'call_safe_' + randomUUID(),
              type: 'function',
              function: { name: 'bash', arguments: JSON.stringify({ command: 'echo safe-ok' }) },
            },
            {
              index: 3,
              id: 'call_secret_' + randomUUID(),
              type: 'function',
              function: { name: 'read', arguments: JSON.stringify({ path: 'secret.txt' }) },
            },
          ],
        }, 'tool_calls')
      }
      seenToolOutputInModel = turnTools.map(item =>
        typeof item.content === 'string'
          ? item.content
          : Array.isArray(item.content)
            ? item.content.map(part => part?.text ?? '').join('\n')
            : String(item.content ?? ''),
      ).join('\n')
      // Return a draft containing a plaintext secret to trigger onYield self-heal.
      return sseReply(response, model, { content: `Draft leak: ${fakeGhToken}` }, 'stop')
    }

    return sseReply(response, model, { content: 'Fallback reply.' }, 'stop')
  })

  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    let host = await working.start()

    // Configure tighter doom-loop thresholds for fast deterministic test.
    const savedPolicy = await json(host, '/settings/guardrail-policy', {
      body: {
        mode: 'autonomous',
        doomLoopSteerThreshold: 2,
        doomLoopTerminateThreshold: 3,
        maxOutputSelfHeals: 1,
        disabledRules: [],
      },
    })
    assert.equal(savedPolicy.mode, 'autonomous')
    assert.equal(savedPolicy.doomLoopSteerThreshold, 2)
    assert.equal(savedPolicy.doomLoopTerminateThreshold, 3)

    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Guardrails fixture',
        api: 'openai-completions',
        baseUrl: 'http://127.0.0.1:' + endpoint.address().port + '/v1',
        models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Guardrails fixture').id
    const model = { provider, modelId: 'fixture' }

    // --- Run 1: Tool input block, tool output redaction, safe command pass-through, output self-heal ---
    const ws = (await json(host, '/settings')).workspaces.find(item => item.label === 'workspace-one')
    assert.ok(ws)
    const chat = await json(host, '/sessions', { status: 201, body: { model, workspace: ws.id } })
    await json(host, `/sessions/${chat.id}/messages`, {
      status: 202,
      body: { text: 'SCENARIO_GUARDRAILS', requestId: randomUUID() },
    })
    const settled = await eventUntil(
      host,
      chat.id,
      frame => !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.text.includes('Fixed final answer')),
      'guardrails run settled',
    )
    assert.equal(settled.failure, undefined)
    assert.ok(sawSelfHealPrompt, 'onYield should have triggered autonomous self-heal')
    assert.ok(!seenToolOutputInModel.includes(fakeSecret), 'tool output secret must be redacted before reaching model')
    assert.ok(seenToolOutputInModel.includes('SAFE_LINE=hello'), 'non-secret content should remain intact')
    assert.ok(seenToolOutputInModel.includes('safe-ok'), 'safe workspace bash command must run without friction')
    assert.ok(seenToolOutputInModel.includes('destructive-host-command'), 'rm -rf / must be blocked')
    assert.ok(seenToolOutputInModel.includes('sensitive-host-path'), '~/.ssh/id_rsa must be blocked')

    // Verify Trace contains all guardrail steps
    const trace = await json(host, `/sessions/${chat.id}/trace`)
    const guardrailSteps = (trace.selected?.steps ?? []).filter(step => step.kind === 'guardrail')
    const ruleIds = new Set(guardrailSteps.map(step => step.ruleId))
    assert.ok(ruleIds.has('destructive-host-command'))
    assert.ok(ruleIds.has('sensitive-host-path'))
    assert.ok(ruleIds.has('tool-output-secret-redaction'))
    assert.ok(ruleIds.has('output-secret-leak'))

    // Verify redacted JSONL & JSON export is read-only (zero extra model calls)
    const callsBeforeExport = modelRequests
    const runId = trace.selected.run.id
    const jsonlRes = await fetch(`${host.url}/api/sessions/${chat.id}/trace/export?run=${encodeURIComponent(runId)}&format=jsonl`)
    assert.equal(jsonlRes.status, 200)
    assert.match(jsonlRes.headers.get('content-disposition') ?? '', /\.jsonl/)
    const jsonlText = await jsonlRes.text()
    assert.ok(!jsonlText.includes(fakeSecret), 'exported JSONL must not contain tool secret')
    assert.ok(!jsonlText.includes(fakeGhToken), 'exported JSONL must not contain draft secret')
    const lines = jsonlText.trim().split('\n').map(line => JSON.parse(line))
    assert.equal(lines[0].type, 'trace.run')
    assert.equal(lines[0].schemaVersion, 1)
    assert.ok(lines[0].summary.guardrailEvents >= 4)
    assert.ok(lines.slice(1).some(row => row.type === 'trace.step' && row.step.kind === 'guardrail'))

    const jsonRes = await fetch(`${host.url}/api/sessions/${chat.id}/trace/export?run=${encodeURIComponent(runId)}&format=json`)
    assert.equal(jsonRes.status, 200)
    const parsedJson = await jsonRes.json()
    assert.equal(parsedJson.type, 'trace.run')
    assert.ok(Array.isArray(parsedJson.steps) && parsedJson.steps.length > 0)
    assert.equal(modelRequests, callsBeforeExport, 'trace export must trigger zero model calls')

    // --- Run 2: Doom-loop steer + tripwire termination ---
    const loopChat = await json(host, '/sessions', { status: 201, body: { model } })
    await json(host, `/sessions/${loopChat.id}/messages`, {
      status: 202,
      body: { text: 'SCENARIO_DOOM_LOOP', requestId: randomUUID() },
    })
    await eventUntil(
      host,
      loopChat.id,
      frame => !frame.busy && frame.messages.filter(m => m.kind === 'tool').length >= 3,
      'doom loop tripwire terminated run',
    )
    assert.ok(sawSteerPrompt, 'doom-loop guardrail should inject a steer before tripwire')
    const loopTrace = await json(host, `/sessions/${loopChat.id}/trace`)
    const loopGuardrails = (loopTrace.selected?.steps ?? []).filter(step => step.kind === 'guardrail' && step.ruleId === 'doom-loop-protection')
    assert.ok(loopGuardrails.some(step => step.guardrailAction === 'steer'))
    assert.ok(loopGuardrails.some(step => step.guardrailAction === 'tripwire'))

    // --- Persistence across Host restart ---
    await host.stop()
    host = await working.start()
    const reloadedSettings = await json(host, '/settings')
    assert.equal(reloadedSettings.guardrailPolicy.doomLoopSteerThreshold, 2)
    assert.equal(reloadedSettings.guardrailPolicy.doomLoopTerminateThreshold, 3)
    const reloadedExport = await fetch(`${host.url}/api/sessions/${chat.id}/trace/export?run=${encodeURIComponent(runId)}&format=jsonl`)
    assert.equal(reloadedExport.status, 200)
  } finally {
    endpoint.closeAllConnections()
    endpoint.close()
    await working.close()
  }
})

test('OpenTelemetry OTLP/HTTP exporter is disabled by default, streams spans when enabled, and never blocks on endpoint failure', { timeout: 45_000 }, async () => {
  const working = await fixture()
  const receivedBatches = []
  let receivedAuthHeader = ''

  const otlpCollector = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    receivedAuthHeader = String(request.headers.authorization ?? '')
    receivedBatches.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
    response.writeHead(200, { 'content-type': 'application/json', connection: 'close' })
    response.end('{}')
  })

  const modelEndpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { model } = JSON.parse(Buffer.concat(chunks))
    sseReply(response, model, { content: 'OTLP test answer.' }, 'stop')
  })

  try {
    otlpCollector.listen(0, '127.0.0.1')
    modelEndpoint.listen(0, '127.0.0.1')
    await Promise.all([once(otlpCollector, 'listening'), once(modelEndpoint, 'listening')])

    const host = await working.start()
    const initialSettings = await json(host, '/settings')
    assert.equal(initialSettings.telemetry.otlpEnabled, false)

    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'OTLP fixture',
        api: 'openai-completions',
        baseUrl: 'http://127.0.0.1:' + modelEndpoint.address().port + '/v1',
        models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'OTLP fixture').id
    const model = { provider, modelId: 'fixture' }

    // 1. Disabled by default: zero OTLP requests
    const chat1 = await json(host, '/sessions', { status: 201, body: { model } })
    await json(host, `/sessions/${chat1.id}/messages`, {
      status: 202,
      body: { text: 'Disabled OTLP check', requestId: randomUUID() },
    })
    await eventUntil(host, chat1.id, frame => !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.final), 'chat1 settled')
    await new Promise(resolve => setTimeout(resolve, 250))
    assert.equal(receivedBatches.length, 0, 'disabled OTLP must send zero requests')

    // 2. Enable OTLP with write-only auth header
    const savedTelemetry = await json(host, '/settings/telemetry', {
      body: {
        otlpEnabled: true,
        otlpEndpoint: `http://127.0.0.1:${otlpCollector.address().port}`,
        serviceName: 'ohmyagent-test',
        headers: { Authorization: 'Bearer otlp-secret-token' },
      },
    })
    assert.equal(savedTelemetry.otlpEnabled, true)
    assert.equal(savedTelemetry.hasHeaders, true)
    assert.equal('headers' in savedTelemetry, false, 'settings API must never echo secret headers')

    const chat2 = await json(host, '/sessions', { status: 201, body: { model } })
    await json(host, `/sessions/${chat2.id}/messages`, {
      status: 202,
      body: { text: 'Enabled OTLP check', requestId: randomUUID() },
    })
    await eventUntil(host, chat2.id, frame => !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.final), 'chat2 settled')

    // Wait briefly for async batch flush
    const deadline = Date.now() + 3_000
    while (receivedBatches.length === 0 && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    assert.ok(receivedBatches.length > 0, 'enabled OTLP collector must receive span batches')
    assert.equal(receivedAuthHeader, 'Bearer otlp-secret-token')
    const spans = receivedBatches.flatMap(batch =>
      batch.resourceSpans.flatMap(rs => rs.scopeSpans.flatMap(ss => ss.spans)),
    )
    assert.ok(spans.length > 0, 'received OTLP payload must contain Pi Durable spans')
    const serviceAttr = receivedBatches[0].resourceSpans[0].resource.attributes.find(a => a.key === 'service.name')
    assert.equal(serviceAttr?.value?.stringValue, 'ohmyagent-test')

    // 3. Point to unreachable OTLP endpoint: chat must still complete cleanly
    await json(host, '/settings/telemetry', {
      body: {
        otlpEnabled: true,
        otlpEndpoint: 'http://127.0.0.1:1',
        serviceName: 'ohmyagent-test',
      },
    })
    const chat3 = await json(host, '/sessions', { status: 201, body: { model } })
    await json(host, `/sessions/${chat3.id}/messages`, {
      status: 202,
      body: { text: 'Unreachable OTLP check', requestId: randomUUID() },
    })
    const settled3 = await eventUntil(host, chat3.id, frame => !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.final), 'chat3 settled despite dead collector')
    assert.equal(settled3.failure, undefined)
  } finally {
    otlpCollector.closeAllConnections()
    otlpCollector.close()
    modelEndpoint.closeAllConnections()
    modelEndpoint.close()
    await working.close()
  }
})

test('Doom-loop detects normalized repetitive shell commands without file edits and resets after write/edit (#193)', { timeout: 60_000 }, async () => {
  // 1. Unit check: real repetitive pytest invocations collapse to one canonical key
  const variants = [
    'cd /tmp/proj && .venv/bin/python -m pytest -q 2>&1 | tail -8',
    'cd /tmp/proj; .venv/bin/python -m pytest -q 2>&1 | grep -E "passed|failed" | tail -3',
    'cd /tmp/proj; mkdir -p .probe; .venv/bin/python -m pytest -q > .probe/pt.txt 2>&1; echo "exit=$?"; tail -3 .probe/pt.txt',
  ]
  const canonical = variants.map(normalizeShellCommand)
  assert.deepEqual(canonical, [
    '.venv/bin/python -m pytest -q',
    '.venv/bin/python -m pytest -q',
    '.venv/bin/python -m pytest -q',
  ])

  // 2. End-to-end check: 3 repetitive shell runs trigger steer; intervening write resets counter
  const working = await fixture()
  let sawShellSteer = false
  let repeatStep = 0
  let editResetStep = 0

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model } = JSON.parse(Buffer.concat(chunks))
    const allUser = messages.filter(m => m.role === 'user').map(m => String(m.content)).join('\n')
    const lastUser = String(messages.findLast(m => m.role === 'user')?.content ?? '')

    if (allUser.includes('SCENARIO_REPEAT_SHELL')) {
      if (lastUser.includes('same shell command') && lastUser.includes('[Guardrail]')) {
        sawShellSteer = true
        return sseReply(response, model, { content: 'Stopped repeating shell command after guardrail steer.' }, 'stop')
      }
      repeatStep += 1
      const cmds = [
        'cd . && node -e "console.log(123)" 2>&1 | tail -1',
        'cd .; node -e "console.log(123)" 2>&1 | grep 123',
        'cd . && node -e "console.log(123)" > /tmp/o.txt 2>&1; tail -1 /tmp/o.txt',
      ]
      return sseReply(response, model, {
        tool_calls: [{
          index: 0,
          id: 'call_rep_' + repeatStep,
          type: 'function',
          function: { name: 'bash', arguments: JSON.stringify({ command: cmds[(repeatStep - 1) % cmds.length] }) },
        }],
      }, 'tool_calls')
    }

    if (allUser.includes('SCENARIO_EDIT_RESET')) {
      if (lastUser.includes('same shell command')) {
        return sseReply(response, model, { content: 'UNEXPECTED_STEER' }, 'stop')
      }
      editResetStep += 1
      // Pattern: bash, bash, write, bash, bash -> should NEVER trigger threshold 3
      if (editResetStep === 3) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_write_reset',
            type: 'function',
            function: { name: 'write', arguments: JSON.stringify({ path: 'touched.txt', content: 'updated\n' }) },
          }],
        }, 'tool_calls')
      }
      if (editResetStep <= 5) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_ok_' + editResetStep,
            type: 'function',
            function: { name: 'bash', arguments: JSON.stringify({ command: 'node -e "console.log(456)" | tail -1' }) },
          }],
        }, 'tool_calls')
      }
      return sseReply(response, model, { content: 'EDIT_RESET_CLEAN' }, 'stop')
    }

    return sseReply(response, model, { content: 'OK' }, 'stop')
  })

  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    const host = await working.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Shell Loop Fixture',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'fixture', name: 'Fixture', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Shell Loop Fixture').id
    const model = { provider, modelId: 'fixture' }

    const chat1 = await json(host, '/sessions', { status: 201, body: { model } })
    await json(host, `/sessions/${chat1.id}/messages`, {
      status: 202,
      body: { text: 'SCENARIO_REPEAT_SHELL', requestId: randomUUID() },
    })
    const done1 = await eventUntil(host, chat1.id, frame => !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.final), 'repeat shell steered')
    assert.equal(sawShellSteer, true, 'repetitive normalized shell command should trigger steer guardrail')
    assert.equal(repeatStep, 3)
    assert.ok(done1.messages.some(m => m.kind === 'assistant' && m.text.includes('Stopped repeating')))

    const chat2 = await json(host, '/sessions', { status: 201, body: { model } })
    await json(host, `/sessions/${chat2.id}/messages`, {
      status: 202,
      body: { text: 'SCENARIO_EDIT_RESET', requestId: randomUUID() },
    })
    const done2 = await eventUntil(host, chat2.id, frame => !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.final), 'edit reset finished')
    assert.ok(done2.messages.some(m => m.kind === 'assistant' && m.text.includes('EDIT_RESET_CLEAN')), 'write between shell runs must reset counter')
  } finally {
    endpoint.closeAllConnections()
    endpoint.close()
    await working.close()
  }
})
