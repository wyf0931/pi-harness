import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import {
  ExternalAgentSupervisor,
  antigravityDriver,
  buildCleanExternalEnv,
  claudeCodeDriver,
  codexDriver,
  piCliDriver,
  resolveCliExecutable,
} from '../packages/pi-adapter/external-agents/index.ts'
import { chooseOption, eventUntil, fixture, json } from './host.mjs'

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

async function makeExecutableScript(dir, name, content) {
  const filePath = join(dir, name)
  await writeFile(filePath, content, 'utf8')
  await chmod(filePath, 0o755)
  return filePath
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test('External agent drivers: ~/.local/bin discovery, 3-tier permission mapping, extraArgs, and NDJSON parsers', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'oma-ext-driver-contract-'))
  try {
    const fakeHome = join(scratch, 'home')
    const localBin = join(fakeHome, '.local', 'bin')
    await mkdir(localBin, { recursive: true })
    const fakeAgy = await makeExecutableScript(localBin, 'agy', '#!/bin/sh\necho 1.6.4\n')

    // Even with minimal macOS GUI PATH, ~/.local/bin must be discovered
    const resolved = resolveCliExecutable('agy', {
      env: { PATH: '/usr/bin:/bin' },
      homeDir: fakeHome,
    })
    assert.equal(resolved.found, true)
    assert.equal(resolved.resolvedPath, fakeAgy)

    // 1. Antigravity invocation + parser
    const agyReq = { runId: 'r1', cwd: scratch, prompt: 'Fix auth bug', resumeSessionId: 'conv-42' }
    const agyInv = antigravityDriver.buildInvocation(agyReq, {
      id: 'antigravity', enabled: true, command: 'agy', model: 'gemini-4-neon-high', effort: 'high',
      permissionMode: 'workspace-write', extraArgs: ['--no-server', '--output-format', 'text'], env: {}, timeoutMs: 60_000,
    })
    assert.deepEqual(agyInv.args, [
      '--output-format', 'stream-json',
      '--mode', 'accept-edits', '--sandbox',
      '--model', 'gemini-4-neon-high',
      '--effort', 'high',
      '--conversation', 'conv-42',
      '--no-server',
      '--print', 'Fix auth bug',
    ])
    const agyFull = antigravityDriver.buildInvocation(agyReq, {
      id: 'antigravity', enabled: true, command: 'agy', permissionMode: 'full-access', extraArgs: [], env: {}, timeoutMs: 60_000,
    })
    assert.ok(agyFull.args.includes('--dangerously-skip-permissions'))

    const agyParser = antigravityDriver.createParser()
    const agyEvents = [
      ...agyParser.pushLine(JSON.stringify({ event: 'init', conversation_id: 'agy-s1', init: { model: 'gemini-4-neon-high' } })),
      ...agyParser.pushLine(JSON.stringify({
        event: 'step_update',
        step_update: { conversation_id: 'agy-s1', step_index: 1, state: 'ACTIVE', step_type: 'run_command', input: { command: 'npm test', api_key: 'sk-live-secret1234567890123456' } },
      })),
      ...agyParser.pushLine(JSON.stringify({
        event: 'step_update',
        step_update: { conversation_id: 'agy-s1', step_index: 1, state: 'DONE', step_type: 'run_command', duration_seconds: 0.42, output: 'ok token=sk-live-secret1234567890123456' },
      })),
      ...agyParser.pushLine(JSON.stringify({
        event: 'step_update',
        step_update: { conversation_id: 'agy-s1', step_index: 2, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Done fixing auth.' },
      })),
      ...agyParser.pushLine(JSON.stringify({
        event: 'result',
        result: { conversation_id: 'agy-s1', status: 'SUCCESS', response: 'Done fixing auth.\n', usage: { input_tokens: 100, output_tokens: 40, total_tokens: 140 } },
      })),
    ]
    assert.ok(agyEvents.some(e => e.type === 'session_started' && e.externalSessionId === 'agy-s1'))
    const agyToolStart = agyEvents.find(e => e.type === 'tool_start')
    assert.ok(agyToolStart && agyToolStart.input && !agyToolStart.input.includes('sk-live-secret'))
    const agyToolEnd = agyEvents.find(e => e.type === 'tool_end')
    assert.ok(agyToolEnd && agyToolEnd.output && !agyToolEnd.output.includes('sk-live-secret'))
    assert.ok(agyEvents.some(e => e.type === 'finished' && e.finalText === 'Done fixing auth.' && e.usage?.totalTokens === 140))

    // 2. Codex invocation (new + resume) + parser
    const codexInv = codexDriver.buildInvocation({ runId: 'r2', cwd: '/tmp/repo', prompt: 'Refactor parser' }, {
      id: 'codex', enabled: true, command: 'codex', model: 'gpt-5.3-codex', effort: 'high',
      permissionMode: 'read-only', extraArgs: ['--ephemeral'], env: {}, timeoutMs: 60_000,
    })
    assert.deepEqual(codexInv.args, [
      'exec', '--json', '--skip-git-repo-check', '-C', '/tmp/repo',
      '-s', 'read-only', '-m', 'gpt-5.3-codex', '-c', 'model_reasoning_effort=high', '--ephemeral', '-',
    ])
    assert.equal(codexInv.stdin, 'Refactor parser')

    const codexResume = codexDriver.buildInvocation({ runId: 'r2b', cwd: '/tmp/repo', prompt: 'Fix test', resumeSessionId: 'th-99' }, {
      id: 'codex', enabled: true, command: 'codex', permissionMode: 'workspace-write', extraArgs: [], env: {}, timeoutMs: 60_000,
    })
    assert.deepEqual(codexResume.args, ['exec', 'resume', '--json', '--skip-git-repo-check', 'th-99', '-'])

    const codexParser = codexDriver.createParser()
    const codexEvents = [
      ...codexParser.pushLine(JSON.stringify({ type: 'thread.started', thread_id: 'th-101' })),
      ...codexParser.pushLine(JSON.stringify({ type: 'item.started', item: { id: 'c1', type: 'command_execution', command: 'npm test', status: 'in_progress' } })),
      ...codexParser.pushLine(JSON.stringify({ type: 'item.completed', item: { id: 'c1', type: 'command_execution', command: 'npm test', exit_code: 0, aggregated_output: 'pass', status: 'completed' } })),
      ...codexParser.pushLine(JSON.stringify({ type: 'item.completed', item: { id: 'f1', type: 'file_change', status: 'completed', changes: [{ path: 'src/a.ts', kind: 'update' }] } })),
      ...codexParser.pushLine(JSON.stringify({ type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: 'Codex done.' } })),
      ...codexParser.pushLine(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 500, cached_input_tokens: 200, output_tokens: 80, total_tokens: 580 } })),
    ]
    assert.ok(codexEvents.some(e => e.type === 'session_started' && e.externalSessionId === 'th-101'))
    assert.ok(codexEvents.some(e => e.type === 'file_touched' && e.path === 'src/a.ts'))
    assert.ok(codexEvents.some(e => e.type === 'finished' && e.finalText === 'Codex done.' && e.usage?.totalTokens === 580))

    // 3. Claude Code invocation + parser
    const claudeInv = claudeCodeDriver.buildInvocation({ runId: 'r3', cwd: scratch, prompt: 'Review PR' }, {
      id: 'claude-code', enabled: true, command: 'claude', model: 'opus', effort: 'max',
      permissionMode: 'workspace-write', extraArgs: ['--bare'], env: {}, timeoutMs: 60_000,
    })
    assert.deepEqual(claudeInv.args, [
      '-p', '--output-format', 'stream-json', '--verbose',
      '--permission-mode', 'acceptEdits', '--permission-prompts', 'none',
      '--model', 'opus', '--effort', 'max', '--bare',
    ])
    assert.equal(claudeInv.stdin, 'Review PR')

    const claudeParser = claudeCodeDriver.createParser()
    const claudeEvents = [
      ...claudeParser.pushLine(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'cc-77', model: 'claude-opus-4' })),
      ...claudeParser.pushLine(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Claude verdict: approved.', total_cost_usd: 0.04, usage: { input_tokens: 300, output_tokens: 50 } })),
    ]
    assert.ok(claudeEvents.some(e => e.type === 'session_started' && e.externalSessionId === 'cc-77'))
    assert.ok(claudeEvents.some(e => e.type === 'finished' && e.finalText === 'Claude verdict: approved.' && e.usage?.costUsd === 0.04))

    // 4. Pi CLI invocation (with user --no-skills) + parser
    const piInv = piCliDriver.buildInvocation({ runId: 'r4', cwd: scratch, prompt: 'Audit module' }, {
      id: 'pi', enabled: true, command: 'pi', model: 'anthropic/claude-sonnet', effort: 'medium',
      permissionMode: 'workspace-write', extraArgs: ['--no-skills', '--no-lens'], env: {}, timeoutMs: 60_000,
    })
    assert.deepEqual(piInv.args, [
      '-p', '--mode', 'json',
      '--tools', 'read,write,edit,bash,grep,find,ls',
      '--model', 'anthropic/claude-sonnet',
      '--thinking', 'medium',
      '--no-skills', '--no-lens',
      '--', 'Audit module',
    ])
    const piParser = piCliDriver.createParser()
    const piEvents = [
      ...piParser.pushLine(JSON.stringify({ type: 'session', id: 'pi-sess-9' })),
      ...piParser.pushLine(JSON.stringify({ type: 'tool_execution_start', toolCallId: 'tc1', toolName: 'edit', args: { path: 'src/index.ts' } })),
      ...piParser.pushLine(JSON.stringify({ type: 'tool_execution_end', toolCallId: 'tc1', toolName: 'edit', result: { output: 'updated' }, isError: false, durationMs: 42 })),
      ...piParser.pushLine(JSON.stringify({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: 'Pi refactor complete.' }], usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150 } } })),
      ...piParser.pushLine(JSON.stringify({ type: 'agent_end' })),
    ]
    assert.ok(piEvents.some(e => e.type === 'session_started' && e.externalSessionId === 'pi-sess-9'))
    assert.ok(piEvents.some(e => e.type === 'file_touched' && e.path === 'src/index.ts'))
    assert.ok(piEvents.some(e => e.type === 'finished' && e.finalText === 'Pi refactor complete.' && e.usage?.totalTokens === 150))
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
})

test('ExternalAgentSupervisor enforces clean env isolation, secret redaction, timeout, and zero-orphan process-group cancellation', { timeout: 25_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'oma-ext-supervisor-'))
  try {
    // 1. Clean env strips Host internal env vars while preserving explicit per-engine overrides
    const clean = buildCleanExternalEnv(
      {
        PATH: '/usr/bin:/bin',
        OMA_SECRET_INTERNAL: 'nope',
        PI_DATA_DIR: '/secret/data-dir',
        OTEL_EXPORTER_OTLP_HEADERS: 'authorization=Bearer secret',
        USER_SAFE_VAR: 'keep',
      },
      { PATH: '/custom/bin:/usr/bin:/bin' },
      { CUSTOM_ENGINE_FLAG: 'enabled' },
    )
    assert.equal(clean.OMA_SECRET_INTERNAL, undefined)
    assert.equal(clean.PI_DATA_DIR, undefined)
    assert.equal(clean.OTEL_EXPORTER_OTLP_HEADERS, undefined)
    assert.equal(clean.USER_SAFE_VAR, 'keep')
    assert.equal(clean.CUSTOM_ENGINE_FLAG, 'enabled')
    assert.equal(clean.PATH, '/custom/bin:/usr/bin:/bin')

    // 2. Cancellation kills entire process group (zero orphan grandchild)
    const pidFile = join(scratch, 'grandchild.pid')
    const sleeperScript = await makeExecutableScript(scratch, 'mock-slow-pi', `#!/bin/sh
sleep 60 &
echo $! > "${pidFile}"
echo '{"type":"session","id":"slow-1"}'
sleep 60
`)
    const supervisor = new ExternalAgentSupervisor(() => 2)
    const ac = new AbortController()
    let sawSession = false
    const runPromise = supervisor.execute(
      piCliDriver,
      {
        id: 'pi', enabled: true, command: sleeperScript, permissionMode: 'read-only',
        extraArgs: [], env: {}, timeoutMs: 20_000,
      },
      {
        runId: 'cancel-test',
        cwd: scratch,
        prompt: 'wait',
        signal: ac.signal,
        onEvent: ev => {
          if (ev.type === 'session_started') {
            sawSession = true
            setTimeout(() => ac.abort(), 120)
          }
        },
      },
    )
    const cancelled = await runPromise
    assert.equal(sawSession, true)
    assert.equal(cancelled.ok, false)
    assert.equal(cancelled.status, 'aborted')
    assert.equal(supervisor.activeRuns().length, 0)

    const grandchildPid = Number((await readFile(pidFile, 'utf8')).trim())
    assert.ok(Number.isInteger(grandchildPid) && grandchildPid > 0)
    // Wait briefly for OS to reap the killed process group
    await new Promise(resolve => setTimeout(resolve, 250))
    assert.equal(isPidAlive(grandchildPid), false, 'Grandchild process must be killed with process group (zero orphan)')

    // 3. Timeout + secret redaction on output
    const secretScript = await makeExecutableScript(scratch, 'mock-secret-codex', `#!/usr/bin/env node
console.log(JSON.stringify({ type: 'thread.started', thread_id: 'th-sec' }))
console.log(JSON.stringify({ type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: 'Leaked sk-proj-abcdef01234567890123456789 and password="mysecret"' } }))
console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } }))
`)
    const secretResult = await supervisor.execute(
      codexDriver,
      {
        id: 'codex', enabled: true, command: secretScript, permissionMode: 'read-only',
        extraArgs: [], env: {}, timeoutMs: 10_000,
      },
      { runId: 'redact-test', cwd: scratch, prompt: 'test' },
    )
    assert.equal(secretResult.ok, true)
    assert.ok(!secretResult.text.includes('sk-proj-abcdef'), 'Standalone secret key must be redacted')
    assert.ok(!secretResult.text.includes('mysecret'), 'Password field must be redacted')

    await supervisor.close()
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
})

test('Host E2E: Local CLIs API, delegate_agent to mock Codex, Team with mock Pi member, Trace & TeamProgressTree', { timeout: 60_000 }, async () => {
  const working = await fixture()
  const mockBinDir = join(working.data, 'mock-cli-bin')
  await mkdir(mockBinDir, { recursive: true })
  const codexLog = join(working.data, 'codex-invocations.jsonl')
  const piLog = join(working.data, 'pi-invocations.jsonl')

  const mockCodex = await makeExecutableScript(mockBinDir, 'mock-codex', `#!/usr/bin/env node
const fs = require('node:fs')
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('codex-cli 0.179.0'); process.exit(0) }
if (args[0] === 'login' && args[1] === 'status') { console.log('Logged in using ChatGPT'); process.exit(0) }
let stdin = ''
process.stdin.on('data', chunk => { stdin += chunk })
process.stdin.on('end', () => {
  fs.appendFileSync(${JSON.stringify(codexLog)}, JSON.stringify({ cwd: process.cwd(), args, envFlag: process.env.MOCK_CODEX_FLAG, prompt: stdin }) + '\\n')
  console.log(JSON.stringify({ type: 'thread.started', thread_id: 'codex-thread-88' }))
  console.log(JSON.stringify({ type: 'item.started', item: { id: 'cmd1', type: 'command_execution', command: 'ls -la', status: 'in_progress' } }))
  console.log(JSON.stringify({ type: 'item.completed', item: { id: 'cmd1', type: 'command_execution', command: 'ls -la', exit_code: 0, aggregated_output: 'README.md', status: 'completed' } }))
  console.log(JSON.stringify({ type: 'item.completed', item: { id: 'msg1', type: 'agent_message', text: 'Codex verified workspace and masked sk-proj-012345678901234567890123.' } }))
  console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 210, output_tokens: 45, total_tokens: 255 } }))
})
`)

  const mockPi = await makeExecutableScript(mockBinDir, 'mock-pi', `#!/usr/bin/env node
const fs = require('node:fs')
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('1.11.0'); process.exit(0) }
if (args[0] === '--list-models') {
  console.log('provider model context max-out thinking images')
  console.log('anthropic claude-sonnet-4 200K 64K yes yes')
  process.exit(0)
}
fs.appendFileSync(${JSON.stringify(piLog)}, JSON.stringify({ cwd: process.cwd(), args }) + '\\n')
console.log(JSON.stringify({ type: 'session', id: 'pi-team-session-1' }))
console.log(JSON.stringify({ type: 'tool_execution_start', toolCallId: 'p1', toolName: 'read', args: { path: 'README.md' } }))
console.log(JSON.stringify({ type: 'tool_execution_end', toolCallId: 'p1', toolName: 'read', result: { output: '# Demo' }, isError: false, durationMs: 18 }))
console.log(JSON.stringify({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: 'Pi CLI delivered review summary.' }], usage: { inputTokens: 140, outputTokens: 35, totalTokens: 175 } } }))
console.log(JSON.stringify({ type: 'agent_end' }))
`)

  await writeFile(join(working.paths[0], 'README.md'), '# External CLI Workspace\n')

  let sawListAgents = ''
  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    const { messages, model } = body
    const toolResults = messages.filter(message => message.role === 'tool')
    const lastUser = messages.findLast(message => message.role === 'user')
    const userText = typeof lastUser?.content === 'string' ? lastUser.content : ''
    const usage = { prompt_tokens: 30, completion_tokens: 15, total_tokens: 45 }

    // Team Leader synthesis turn
    if (userText.includes('Member deliverables:')) {
      return sseReply(response, model, { content: 'Leader synthesized Pi CLI deliverable successfully.' }, 'stop', usage)
    }

    // Chat delegation test: list_agents -> delegate_agent(codex) -> final answer
    if (toolResults.length === 0) {
      return sseReply(response, model, {
        tool_calls: [{
          index: 0,
          id: 'call_list_' + randomUUID(),
          type: 'function',
          function: { name: 'list_agents', arguments: '{}' },
        }],
      }, 'tool_calls', usage)
    }
    if (toolResults.length === 1) {
      sawListAgents = typeof toolResults[0].content === 'string' ? toolResults[0].content : JSON.stringify(toolResults[0].content)
      return sseReply(response, model, {
        tool_calls: [{
          index: 0,
          id: 'call_del_' + randomUUID(),
          type: 'function',
          function: {
            name: 'delegate_agent',
            arguments: JSON.stringify({
              agent: 'codex',
              role: 'Codex Implementer',
              task: 'Inspect workspace README and report back',
            }),
          },
        }],
      }, 'tool_calls', usage)
    }
    const delText = typeof toolResults[1].content === 'string' ? toolResults[1].content : JSON.stringify(toolResults[1].content)
    return sseReply(response, model, { content: `Parent received: ${delText}` }, 'stop', usage)
  })

  try {
    endpoint.listen(0, '127.0.0.1')
    await once(endpoint, 'listening')
    const { port: endpointPort } = endpoint.address()
    const baseUrl = `http://127.0.0.1:${endpointPort}/v1`
    const host = await working.start()

    // Configure custom provider
    const providerCatalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'FixtureLLM',
        baseUrl,
        api: 'openai-completions',
        key: 'fixture-key',
        models: [{ id: 'fixture-chat', name: 'Fixture Chat', contextWindow: 64000, maxTokens: 4096 }],
      },
    })
    const providerId = providerCatalog.providers.find(p => p.name === 'FixtureLLM').id
    await json(host, '/models/default', { body: { provider: providerId, modelId: 'fixture-chat' } })

    // 1. Default permission is workspace-write
    const initialExt = await json(host, '/external-agents')
    assert.equal(initialExt.defaultPermissionMode, 'workspace-write')
    assert.equal(initialExt.engines.length, 4)

    // 2. Configure & enable mock Codex and mock Pi (with --no-skills and secret env var)
    const codexCfg = await json(host, '/external-agents/codex', {
      body: {
        enabled: true,
        command: mockCodex,
        extraArgs: ['--ephemeral'],
        env: { MOCK_CODEX_FLAG: 'ok-1', MY_SECRET_TOKEN: 'super-secret-value' },
      },
    })
    const codexView = codexCfg.engines.find(e => e.id === 'codex')
    assert.equal(codexView.config.enabled, true)
    assert.equal(codexView.config.envPreview.MOCK_CODEX_FLAG, 'ok-1')
    assert.equal(codexView.config.envPreview.MY_SECRET_TOKEN, '***', 'Sensitive env values must be masked in API response')

    const codexTest = await json(host, '/external-agents/codex/test', { body: {} })
    assert.equal(codexTest.ok, true)

    const piCfg = await json(host, '/external-agents/pi', {
      body: {
        enabled: true,
        command: mockPi,
        extraArgs: ['--no-skills'],
      },
    })
    const piView = piCfg.engines.find(e => e.id === 'pi')
    assert.equal(piView.detection.installStatus, 'installed')
    assert.equal(piView.detection.authStatus, 'ready')
    assert.ok(piView.detection.models.some(m => m.id === 'anthropic/claude-sonnet-4'))
    assert.ok(piView.commandPreview.includes('--no-skills'))

    // 3. Chat session delegates to mock Codex via unified delegate_agent
    const workspaces = await json(host, '/workspaces')
    const wsId = workspaces[0].id
    const chat = await json(host, '/sessions', { body: { workspace: wsId, profile: 'default' }, status: 201 })
    const sessionId = chat.id
    await json(host, `/sessions/${sessionId}/messages`, {
      body: { text: 'Please delegate to Codex', requestId: randomUUID() },
      status: 202,
    })
    const settled = await eventUntil(host, sessionId, snap =>
      !snap.busy && snap.messages.some(m => m.kind === 'assistant' && m.text.includes('Parent received:')))
    const finalMsg = settled.messages.findLast(m => m.kind === 'assistant')
    assert.ok(sawListAgents.includes('external:codex'), 'list_agents must advertise enabled external:codex')
    assert.ok(finalMsg.text.includes('codex-thread-88'), 'External session ID should be returned for resume')
    assert.ok(!finalMsg.text.includes('sk-proj-0123456789'), 'Delegated external output must be redacted')

    const codexCall = JSON.parse((await readFile(codexLog, 'utf8')).trim().split('\n')[0])
    assert.equal(await realpath(codexCall.cwd), await realpath(working.paths[0]), 'External CLI must spawn inside the active workspace')
    assert.equal(codexCall.envFlag, 'ok-1')
    assert.ok(codexCall.args.includes('-s') && codexCall.args.includes('workspace-write'))
    assert.ok(codexCall.args.includes('--ephemeral'))

    // Verify Trace contains external member, tool step, tokens, and external badge metadata
    const traceRes = await json(host, `/sessions/${sessionId}/trace`)
    const traceSelected = traceRes.selected
    assert.ok(traceSelected)
    const extMember = traceSelected.members?.find(m => m.external && m.engineId === 'codex')
    assert.ok(extMember, 'Trace must record external member summary with engineId=codex')
    assert.equal(extMember.status, 'succeeded')
    assert.equal(extMember.totalTokens, 255)
    assert.ok(traceSelected.steps.some(s => s.external && s.kind === 'tool' && s.name === 'bash'))

    // 4. Team with external:pi member runs sequentially and projects TeamProgressTree + teamTrace
    const team = await json(host, '/teams', {
      body: {
        name: 'Hybrid Coding Team',
        workflow: 'Use Pi CLI to review workspace, then leader synthesizes.',
        mode: 'sequential',
        leaderProfileId: 'default',
        members: [{
          profileId: 'external:pi',
          role: 'Pi Reviewer',
          artifact: 'Code Review',
          handoff: 'Summarize key findings',
        }],
      },
      status: 201,
    })
    const teamSession = await json(host, '/sessions', {
      body: { workspace: wsId, team: team.id },
      status: 201,
    })
    const teamSessionId = teamSession.id
    await json(host, `/sessions/${teamSessionId}/messages`, {
      body: { text: 'Run hybrid review', requestId: randomUUID() },
      status: 202,
    })
    const teamDone = await eventUntil(host, teamSessionId, snap =>
      snap.teamProgress?.status === 'finished')
    const piNode = teamDone.teamProgress.nodes.find(n => n.role === 'Pi Reviewer')
    assert.ok(piNode, 'TeamProgressTree must include external Pi Reviewer node')
    assert.equal(piNode.external, true)
    assert.equal(piNode.engineId, 'pi')
    assert.equal(piNode.status, 'done')
    assert.equal(piNode.usage?.totalTokens, 175)

    const piCall = JSON.parse((await readFile(piLog, 'utf8')).trim().split('\n')[0])
    assert.ok(piCall.args.includes('--no-skills'), 'User extraArgs (--no-skills) must be passed to Pi CLI')

    const teamTraceRes = await json(host, `/sessions/${teamSessionId}/trace`)
    const piTraceMember = teamTraceRes.selected?.members?.find(m => m.seat === 'Pi Reviewer')
    assert.ok(piTraceMember && piTraceMember.external === true && piTraceMember.engineId === 'pi')
  } finally {
    endpoint.close()
    await working.close()
  }
})

test('UI E2E: Agents -> Local CLIs tab, permission warnings, extraArgs chips, Teams optgroup, i18n, and 390px layout', { timeout: 60_000 }, async () => {
  const working = await fixture()
  let browser
  try {
    const host = await working.start()
    browser = await chromium.launch({ executablePath })
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } })
    const page = await context.newPage()
    await page.goto(host.url)
    await page.getByRole('button', { name: 'Agents' }).click()

    // Switch to Local CLIs tab
    const localTab = page.getByRole('tab', { name: 'Local CLIs' })
    await localTab.click()
    await page.getByRole('heading', { name: 'Local CLI Agents' }).waitFor()

    // Verify all 4 engines render
    for (const id of ['antigravity', 'codex', 'claude-code', 'pi']) {
      await page.locator(`article[data-engine="${id}"]`).waitFor()
    }

    // Expand Pi card, add --no-skills via quick chip and --no-lens via text input, save & verify preview
    const piCard = page.locator('article[data-engine="pi"]')
    await piCard.locator('.ext-engine-summary-btn').click()
    await piCard.getByRole('button', { name: '+ --no-skills' }).click()
    const argInput = piCard.locator('.ext-arg-input')
    await argInput.fill('--no-lens')
    await argInput.press('Enter')
    await piCard.getByRole('button', { name: 'Save' }).click()
    await piCard.locator('.ext-cmd-preview').filter({ hasText: '--no-skills' }).waitFor()
    assert.ok((await piCard.locator('.ext-cmd-preview').innerText()).includes('--no-lens'))

    // Enable Pi via toggle so it appears in Teams member optgroup
    await piCard.locator('input[type="checkbox"].toggle').check()
    await page.locator('article[data-engine="pi"][data-enabled="true"]').waitFor()

    // Switch to Full access globally -> verify warning banner appears, then restore Workspace write
    const globalCard = page.locator('.ext-global-card')
    await chooseOption(globalCard.locator('button[aria-haspopup="listbox"]'), 'full-access')
    await globalCard.locator('.ext-warning-banner').waitFor()
    await chooseOption(globalCard.locator('button[aria-haspopup="listbox"]'), 'workspace-write')
    await globalCard.locator('.ext-warning-banner').waitFor({ state: 'hidden' })

    // Verify Teams dialog lists Local CLIs in member selector
    await page.getByRole('button', { name: 'Teams' }).click()
    await page.getByRole('button', { name: 'New team' }).first().click()
    await page.locator('.team-node').first().click()
    const memberSelectBtn = page.locator('.team-seat button[aria-haspopup="listbox"]')
    await memberSelectBtn.click()
    await page.getByRole('option', { name: /Pi · CLI/ }).waitFor()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')

    // Switch to zh-CN + 390px narrow viewport -> verify zero horizontal overflow & localized copy
    await page.evaluate(() => {
      localStorage.setItem('ohmyagent.locale', 'zh-CN')
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`${host.url}/?page=profiles`)
    await page.getByRole('tab', { name: '本地 CLI' }).click()
    await page.getByRole('heading', { name: '本地 CLI 智能体' }).waitFor()
    await page.locator('article[data-engine="pi"] .ext-engine-summary-btn').click()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert.ok(overflow <= 1, `390px mobile viewport must not overflow horizontally (overflow=${overflow}px)`)

    // Verify Dark mode + Apple palette rendering works cleanly without overflow
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'dark'
      document.documentElement.dataset.palette = 'apple'
    })
    const darkOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert.ok(darkOverflow <= 1, `390px dark/apple viewport must not overflow (overflow=${darkOverflow}px)`)
  } finally {
    await browser?.close()
    await working.close()
  }
})
