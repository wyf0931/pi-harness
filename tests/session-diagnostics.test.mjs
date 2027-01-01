import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { chromium } from 'playwright-core'
import { analyzeSessionDiagnostics, formatSessionDiagnosticMarkdown } from '../packages/pi-adapter/session-diagnostics.ts'
import { openPi } from '../packages/pi-adapter/index.ts'
import { configureModels } from '../packages/pi-adapter/models.ts'
import { openPreferences } from '../packages/pi-adapter/preferences.ts'
import { manageProfiles } from '../apps/server/profiles.ts'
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

test('Phase 1 (#200): session diagnostics, Failure Inbox anomalies, Harness Analyst tools, and Chrome Inbox/Trace Diagnose UI', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  let analystInspectOutput = ''
  let analystInboxOutput = ''
  let targetSessionId = 0

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model } = JSON.parse(Buffer.concat(chunks))
    const sys = systemText(messages)
    const tr = messages.filter(message => message.role === 'tool')
    const usage = { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 }

    // Worker inside a Team runs the same shell command 3 times with different pipes (triggers REPETITIVE_SHELL_COMMANDS + guardrail!)
    if (sys.includes('DIAG_WORKER')) {
      if (tr.length < 3) {
        const cmds = [
          'cd . && node -e "console.log(42)" 2>&1 | tail -1',
          'cd .; node -e "console.log(42)" 2>&1 | grep 42',
          'cd . && node -e "console.log(42)" > /tmp/diag_test.txt 2>&1; tail -1 /tmp/diag_test.txt',
        ]
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_diag_sh_' + tr.length,
            type: 'function',
            function: { name: 'bash', arguments: JSON.stringify({ command: cmds[tr.length] }) },
          }],
        }, 'tool_calls', usage)
      }
      return sseReply(response, model, { content: 'Worker done after repeated shell runs.' }, 'stop', usage)
    }

    if (sys.includes('DIAG_LEADER')) {
      if (tr.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_diag_del',
            type: 'function',
            function: { name: 'delegate_agent', arguments: JSON.stringify({ agent: 'Diag Worker', task: 'Run checks.' }) },
          }],
        }, 'tool_calls', usage)
      }
      return sseReply(response, model, { content: 'DIAG_TEAM_DONE' }, 'stop', usage)
    }

    if (sys.includes('DIAG_ANALYST')) {
      if (tr.length === 0) {
        return sseReply(response, model, {
          tool_calls: [
            {
              index: 0,
              id: 'call_inbox',
              type: 'function',
              function: { name: 'list_anomaly_sessions', arguments: JSON.stringify({ workspaceOnly: true, limit: 10 }) },
            },
            {
              index: 1,
              id: 'call_inspect',
              type: 'function',
              function: { name: 'inspect_session_trace', arguments: JSON.stringify({ sessionId: targetSessionId }) },
            },
          ],
        }, 'tool_calls', usage)
      }
      analystInboxOutput = String(tr[0]?.content ?? '')
      analystInspectOutput = String(tr[1]?.content ?? '')
      return sseReply(response, model, { content: 'ANALYST_RETRO_COMPLETE' }, 'stop', usage)
    }

    return sseReply(response, model, { content: 'OK' }, 'stop', usage)
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  try {
    const host = await temporary.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Diag Mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'mock-diag', name: 'Mock Diag', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Diag Mock').id
    const model = { provider, modelId: 'mock-diag' }
    const { workspaces } = await json(host, '/settings')
    const workspaceId = workspaces[0].id

    const leader = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Diag Chief', description: 'Leader', instructions: 'DIAG_LEADER', tools: ['list_agents', 'delegate_agent'], skillIds: [], mcpServers: [] },
    })
    const worker = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Diag Worker', description: 'Worker', instructions: 'DIAG_WORKER', tools: ['bash'], skillIds: [], mcpServers: [] },
    })
    const analyst = await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Trace Reviewer',
        description: 'Analyst',
        instructions: 'DIAG_ANALYST',
        tools: ['inspect_session_trace', 'list_anomaly_sessions', 'get_project_cost_report'],
        skillIds: [],
        mcpServers: [],
      },
    })
    const team = await json(host, '/teams', {
      status: 201,
      body: {
        name: 'Diag Squad',
        workflow: 'Run diagnostic test.',
        mode: 'orchestrator',
        leaderProfileId: leader.id,
        members: [{ profileId: worker.id, role: 'Worker', artifact: 'out.md', handoff: '' }],
      },
    })

    const teamSession = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaceId, team: team.id, model },
    })
    targetSessionId = teamSession.id
    await json(host, `/sessions/${teamSession.id}/messages`, {
      status: 202,
      body: { text: 'Run checks with repeated shell.', requestId: randomUUID() },
    })
    await eventUntil(host, teamSession.id, frame =>
      !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.final),
    'team session finished')

    // 1. Verify /api/sessions/:id/diagnostics detects REPETITIVE_SHELL_COMMANDS & GUARDRAIL_TRIGGERED
    const report = await json(host, `/sessions/${teamSession.id}/diagnostics`)
    assert.equal(report.sessionId, teamSession.id)
    assert.equal(report.kind, 'team')
    assert.equal(report.totals.delegations, 1)
    assert.ok(report.anomalies.some(a => a.code === 'REPETITIVE_SHELL_COMMANDS'), `expected REPETITIVE_SHELL_COMMANDS in ${JSON.stringify(report.anomalies)}`)
    assert.ok(report.repetitiveShells.some(r => r.command.includes('node -e') && r.count >= 3))

    // 2. Verify /api/evals/anomalies Failure Inbox surfaces this session
    const inbox = await json(host, `/evals/anomalies?workspace=${encodeURIComponent(workspaceId)}`)
    assert.ok(inbox.some(item => item.sessionId === teamSession.id && item.anomalyCodes.includes('REPETITIVE_SHELL_COMMANDS')))

    // 3. Verify Harness Analyst calling list_anomaly_sessions & inspect_session_trace tools
    const analystSession = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaceId, profile: analyst.id, model },
    })
    await json(host, `/sessions/${analystSession.id}/messages`, {
      status: 202,
      body: { text: 'Run session retro.', requestId: randomUUID() },
    })
    const analystDone = await eventUntil(host, analystSession.id, frame =>
      !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.final),
    'analyst finished')
    assert.ok(analystDone.messages.some(m => m.kind === 'assistant' && m.text.includes('ANALYST_RETRO_COMPLETE')))
    assert.ok(analystInboxOutput.includes('Anomaly Sessions Inbox'))
    assert.ok(analystInspectOutput.includes('REPETITIVE_SHELL_COMMANDS'))
    assert.ok(analystInspectOutput.includes('**Session Time**:'))

    // 4. Chrome UI: Evaluations -> Inbox tab & Trace -> Diagnose button
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
    await page.addInitScript(() => {
      localStorage.setItem('ohmyagent.enabled-ui-plugins', 'developer-tools')
    })
    await page.goto(`${host.url}/?page=evaluations`)
    const inboxTab = page.getByRole('tab', { name: /Inbox \(\d+\)/ })
    await inboxTab.click()
    await page.getByText(`#${teamSession.id}`).waitFor()
    await page.getByRole('button', { name: 'Diagnose' }).first().click()
    const composer = page.getByRole('textbox', { name: 'Message' })
    await composer.waitFor()
    const inboxPrompt = await composer.inputValue()
    assert.ok(inboxPrompt.includes(`Diagnose ONLY session #${teamSession.id}`))
    assert.ok(inboxPrompt.includes(`inspect_session_trace({ sessionId: ${teamSession.id} })`))
    assert.ok(inboxPrompt.includes(`sessionIds: [${teamSession.id}]`))
    assert.match(inboxPrompt, /do not scan other sessions/i)
    assert.doesNotMatch(inboxPrompt, /A-class|B-class|GitHub issue/i)
    await page.getByRole('combobox', { name: 'Agent' }).filter({ hasText: 'Trace Reviewer' }).waitFor()

    // TracePanel Diagnose button
    await page.goto(`${host.url}/?session=${teamSession.id}&trace=latest`)
    await page.getByRole('button', { name: 'Diagnose' }).click()
    await composer.waitFor()
    const tracePrompt = await composer.inputValue()
    assert.ok(tracePrompt.includes(`Diagnose ONLY session #${teamSession.id}`))
    assert.ok(tracePrompt.includes(`inspect_session_trace({ sessionId: ${teamSession.id} })`))
    assert.ok(tracePrompt.includes(`sessionIds: [${teamSession.id}]`))
    assert.doesNotMatch(tracePrompt, /A-class|B-class|GitHub issue/i)
    await page.getByRole('combobox', { name: 'Agent' }).filter({ hasText: 'Trace Reviewer' }).waitFor()
  } finally {
    await browser?.close()
    endpoint.closeAllConnections()
    endpoint.close()
    await temporary.close()
  }
})

test('#204: inspect_session_trace reports Session Time & failed tool details, and #227 enforces delegation depth limit', async () => {
  // 1. Unit check: failedTools + Session Time in markdown
  const diag = analyzeSessionDiagnostics({
    sessionId: 99,
    title: 'Tool Error Session',
    workspaceId: 'ws1',
    workspaceLabel: 'WS1',
    kind: 'chat',
    profileName: 'Chat',
    conversations: [{
      conversationId: 99,
      isRoot: true,
      profileName: 'Chat',
      entries: [
        {
          id: 1,
          conversationId: 99,
          kind: 'pi.user',
          model: [{ role: 'user', content: 'Inspect config', timestamp: Date.parse('2026-12-24T09:19:22Z') }],
        },
        {
          id: 2,
          conversationId: 99,
          kind: 'pi.assistant',
          model: [{
            role: 'assistant',
            provider: 'mock',
            model: 'mock-model',
            usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15 },
            content: [{ type: 'toolCall', id: 'tc1', name: 'bash', arguments: { command: 'grep foo ~/.pi/agent' } }],
            durationMs: 1200,
            timestamp: Date.parse('2026-12-24T09:19:24Z'),
          }],
        },
        {
          id: 3,
          conversationId: 99,
          kind: 'pi.tool-result',
          model: [{
            role: 'toolResult',
            toolCallId: 'tc1',
            toolName: 'bash',
            isError: true,
            durationMs: 320,
            content: [{ type: 'text', text: 'grep: ~/.pi/agent: No such file or directory' }],
            timestamp: Date.parse('2026-12-24T09:19:25Z'),
          }],
        },
      ],
    }],
  })
  assert.equal(diag.failedTools?.length, 1)
  assert.equal(diag.failedTools?.[0].name, 'bash')
  assert.match(diag.failedTools?.[0].error ?? '', /No such file or directory/)
  const md = formatSessionDiagnosticMarkdown(diag)
  assert.match(md, /\*\*Session Time\*\*: 2026-12-24T09:19:22\.000Z/)
  assert.match(md, /## Failed Tool Calls \(1 shown of 1\)/)
  assert.match(md, /grep foo ~\/\.pi\/agent/)

  // 2. Runtime check: maxDelegationDepth=0 enforces hard depth limit before creating any child
  const dir = await mkdtemp(join(tmpdir(), 'oma-depth-limit-'))
  const wsPath = join(dir, 'ws')
  await mkdir(wsPath, { recursive: true })
  await writeFile(join(wsPath, 'a.txt'), 'ok\n')
  const store = await openPreferences(join(dir, 'preferences.json'))
  const workspace = { id: 'ws1', label: 'WS1', path: wsPath }
  await store.update(draft => {
    draft.workspaces = [workspace]
    draft.defaultWorkspace = workspace.id
  })
  const profiles = manageProfiles(store)
  const modelManager = await configureModels(store)
  const pi = await openPi(
    join(dir, 'state.sqlite'),
    () => [workspace],
    true,
    modelManager,
    store,
    async () => [],
    () => workspace.id,
    { maxDelegationDepth: 0 },
  )
  try {
    const selfProfile = await profiles.add({
      name: 'Solo Agent',
      description: 'Hits delegation depth limit',
      instructions: 'Solo',
      skillIds: [],
      extensionIds: [],
      mcpServers: [],
      tools: ['read', 'list_agents', 'delegate_agent'],
    })
    assert.ok(selfProfile)
    const session = await pi.create(workspace, selfProfile)
    const conv = await pi.find(session.id)
    const agent = await conv.agent(BACKGROUND_CONTEXT)
    const delegateTool = agent.callable.find(tool => tool.name === 'delegate_agent')
    assert.ok(delegateTool)
    const res = await delegateTool.execute(
      { agent: 'Solo Agent', task: 'Exceed max depth' },
      { conversationId: session.id, taskId: 1 },
      BACKGROUND_CONTEXT,
    )
    assert.equal(res.isError, true)
    assert.match(res.output[0].text, /Delegation depth limit reached \(0\/0\)/i)
  } finally {
    await pi.close()
    await rm(dir, { recursive: true, force: true })
  }
})
