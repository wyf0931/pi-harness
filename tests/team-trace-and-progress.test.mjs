import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { extractTeamTaskSummary } from '../packages/pi-adapter/team.ts'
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

test('Multi-agent Trace & live TeamProgressTree show member filter, seat badges, recent steps, and jump to trace (#187, #188)', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    const { messages, model } = body
    const sys = systemText(messages)
    const tr = messages.filter(message => message.role === 'tool')
    const usage = { prompt_tokens: 50, completion_tokens: 25, total_tokens: 75 }

    if (sys.includes('TRACE_WORKER_MARKER')) {
      if (tr.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_worker_write',
            type: 'function',
            function: {
              name: 'write',
              arguments: JSON.stringify({ path: 'trace-note.md', content: '# Trace Note\n\nVerified.' }),
            },
          }],
        }, 'tool_calls', usage)
      }
      return sseReply(response, model, { content: 'Worker completed trace-note.md.' }, 'stop', usage)
    }

    if (sys.includes('TRACE_LEADER_MARKER')) {
      if (tr.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_delegate_worker',
            type: 'function',
            function: {
              name: 'delegate_agent',
              arguments: JSON.stringify({
                agent: 'Trace Specialist',
                task: 'Write trace-note.md with verification summary.',
              }),
            },
          }],
        }, 'tool_calls', usage)
      }
      return sseReply(response, model, { content: 'TRACE_MULTI_DONE: delivered trace-note.md.' }, 'stop', usage)
    }

    return sseReply(response, model, { content: 'Unexpected.' }, 'stop', usage)
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  try {
    const host = await temporary.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Trace Mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'mock-trace', name: 'Mock Trace', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Trace Mock').id
    const model = { provider, modelId: 'mock-trace' }
    const { workspaces } = await json(host, '/settings')

    const leader = await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Trace Chief',
        description: 'Leader',
        instructions: 'TRACE_LEADER_MARKER',
        tools: ['read', 'write', 'list_agents', 'delegate_agent'],
        skillIds: [],
        mcpServers: [],
      },
    })
    const worker = await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Trace Specialist',
        description: 'Specialist',
        instructions: 'TRACE_WORKER_MARKER',
        tools: ['read', 'write'],
        skillIds: [],
        mcpServers: [],
      },
    })
    const team = await json(host, '/teams', {
      status: 201,
      body: {
        name: 'Trace Squad',
        workflow: 'Delegate trace note creation and summarize.',
        mode: 'orchestrator',
        leaderProfileId: leader.id,
        members: [
          { profileId: worker.id, role: 'Specialist', artifact: 'trace-note.md', handoff: 'Return summary.' },
        ],
      },
    })
    const session = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaces[0].id, team: team.id, model },
    })
    const requestId = randomUUID()
    await json(host, `/sessions/${session.id}/messages`, {
      status: 202,
      body: { text: 'Create trace-note.md.', requestId },
    })

    const finished = await eventUntil(host, session.id, frame =>
      !frame.busy && frame.messages.some(message => message.kind === 'assistant' && message.final),
    'multi-agent trace squad finished')

    // 1. Verify enriched teamProgress telemetry
    assert.ok(finished.teamProgress)
    assert.equal(finished.teamProgress.traceRunId, requestId)
    assert.ok(finished.teamProgress.startedAt)
    assert.ok(finished.teamProgress.lastActivityAt)
    const workerNode = finished.teamProgress.nodes.find(node => node.profileName === 'Trace Specialist')
    assert.ok(workerNode, 'expected delegated worker node in teamProgress')
    assert.ok(workerNode.recentSteps?.length > 0, 'expected recentSteps on worker node')
    assert.ok(workerNode.taskSummary, 'expected taskSummary on worker node')

    // 2. Verify multi-agent Trace API returns members summary & seats
    const traceRes = await json(host, `/sessions/${session.id}/trace?run=${encodeURIComponent(requestId)}`)
    assert.ok(traceRes.selected?.members?.length >= 2, `expected >=2 members, got ${JSON.stringify(traceRes.selected?.members)}`)
    const leaderMember = traceRes.selected.members.find(m => m.seat === 'Team leader')
    const specMember = traceRes.selected.members.find(m => m.seat.includes('Trace Specialist'))
    assert.ok(leaderMember && specMember)
    assert.ok(specMember.toolSteps >= 1)

    // 3. Verify Chrome UI: expandable TeamProgressTree + one-click View trace + member filter + 390px
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
    await page.addInitScript(() => localStorage.setItem('ohmyagent.enabled-ui-plugins', 'developer-tools'))
    await page.goto(`${host.url}/?session=${session.id}`)
    const tree = page.locator('.team-progress-tree')
    await tree.waitFor()
    await tree.getByRole('button', { name: /Toggle recent activity for Specialist/i }).click()
    await tree.locator('.team-progress-steps').getByText('trace-note.md', { exact: true }).waitFor()

    // One-click jump into Trace
    await tree.getByRole('button', { name: 'View trace' }).click()
    const overview = page.getByRole('region', { name: 'Timing overview' })
    await overview.waitFor()

    // Multi-agent Trace defaults to coarse-grained Agents swimlane timeline
    const switchGroup = overview.getByRole('group', { name: 'Overview display mode' })
    await switchGroup.waitFor()
    assert.equal(await switchGroup.getByRole('button', { name: 'Agents' }).getAttribute('aria-pressed'), 'true')
    assert.equal(await overview.locator('.trace-agent-row').count(), traceRes.selected.members.length)
    assert.ok(await overview.locator('.trace-agent-burst').count() >= 2, 'expected merged activity bursts on agent lanes')

    // Clicking an agent lane filters the Timeline rows below
    const specLane = overview.locator('.trace-agent-row').getByRole('button', { name: /Trace Specialist timeline/ })
    await specLane.click()
    assert.equal(await specLane.getAttribute('aria-pressed'), 'true')
    const laneFilteredRows = await page.locator('tr.trace-step').count()
    assert.ok(laneFilteredRows >= 1 && laneFilteredRows < traceRes.selected.steps.length, 'expected agent lane click to narrow rows')

    // Toggle to Model & tools detail view (scoped to selected agent)
    await switchGroup.getByRole('button', { name: 'Model & tools' }).click()
    assert.equal(await switchGroup.getByRole('button', { name: 'Model & tools' }).getAttribute('aria-pressed'), 'true')
    assert.equal(await overview.locator('.trace-overview-row').count(), 3, 'expected Input/Model/Tool lanes in details mode')
    await overview.getByText('Showing Trace Specialist').waitFor()
    await overview.getByRole('button', { name: 'Show all' }).click()

    // Toggle back to Agents view
    await switchGroup.getByRole('button', { name: 'Agents' }).click()
    assert.equal(await overview.locator('.trace-agent-row').count(), traceRes.selected.members.length)

    // Existing member filter bar works in sync
    const membersBar = page.getByRole('group', { name: 'Filter trace by agent' })
    await membersBar.waitFor()
    const specChip = membersBar.getByRole('button', { name: /Trace Specialist/ })
    await specChip.click()
    assert.equal(await specChip.getAttribute('aria-pressed'), 'true')
    const filteredRows = await page.locator('tr.trace-step').count()
    assert.ok(filteredRows >= 1 && filteredRows < traceRes.selected.steps.length, 'expected member filter to narrow rows')

    // Reset filter to All
    await membersBar.getByRole('button', { name: /^All \(/ }).click()
    assert.ok(await page.locator('.trace-seat-badge').count() >= 1, 'expected seat badges on multi-agent trace rows')

    // 390px mobile overflow safety in both Agents and Model & tools views
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true)
    await switchGroup.getByRole('button', { name: 'Model & tools' }).click()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true)

    // Multi-turn Team Trace: Runs SelectMenu must stack #1 and #2 vertically with zero horizontal clipping (#197)
    await page.setViewportSize({ width: 1280, height: 840 })
    const secondRunId = randomUUID()
    await json(host, `/sessions/${session.id}/messages`, {
      status: 202,
      body: { text: 'Second turn for multi-run trace picker check.', requestId: secondRunId },
    })
    await eventUntil(host, session.id, frame =>
      !frame.busy && frame.messages.filter(m => m.kind === 'assistant' && m.final).length >= 2,
    'second team turn finished')

    await page.goto(`${host.url}/?session=${session.id}&trace=latest`)
    const runPicker = page.getByRole('combobox', { name: 'Select run' })
    await runPicker.getByText(/^#2 · /).waitFor()
    await runPicker.click()
    const listbox = page.getByRole('listbox', { name: 'Select run' })
    await listbox.waitFor()
    const opt1 = listbox.getByRole('option', { name: /^#1 · / })
    const opt2 = listbox.getByRole('option', { name: /^#2 · / })
    await opt1.waitFor()
    await opt2.waitFor()
    const [box1, box2, groupsBox, groupsOverflow] = await Promise.all([
      opt1.boundingBox(),
      opt2.boundingBox(),
      listbox.locator('.select-menu-groups').boundingBox(),
      listbox.locator('.select-menu-groups').evaluate(el => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        scrollLeft: el.scrollLeft,
      })),
    ])
    assert.ok(box1 && box2 && groupsBox, 'both run options and menu container must have bounding boxes')
    assert.ok(Math.abs(box1.x - box2.x) <= 1, `run options must share one column (x1=${box1.x}, x2=${box2.x})`)
    assert.ok(box2.y >= box1.y + box1.height - 1, `run #2 must stack below run #1 (y1=${box1.y}, h1=${box1.height}, y2=${box2.y})`)
    assert.ok(box1.x >= groupsBox.x - 1 && box1.x + box1.width <= groupsBox.x + groupsBox.width + 1, 'run #1 must be inside listbox viewport')
    assert.ok(groupsOverflow.scrollWidth <= groupsOverflow.clientWidth + 1, `listbox must not overflow horizontally (${JSON.stringify(groupsOverflow)})`)
    assert.equal(groupsOverflow.scrollLeft, 0, 'listbox must not scroll horizontally when focusing selected run')

    // Clicking #1 switches Trace to Turn 1
    await opt1.click()
    await page.waitForURL(url => url.searchParams.get('trace') === requestId)
    await runPicker.getByText(/^#1 · /).waitFor()

    // #205: Trace Agents view must use borderless rounded spans & distinct multi-hue colors across agents
    const agentVisuals = await page.evaluate(() => {
      const spans = [...document.querySelectorAll('.trace-agent-span')].map(el => ({
        borderTopWidth: getComputedStyle(el).borderTopWidth,
        borderRadius: parseFloat(getComputedStyle(el).borderTopLeftRadius),
        background: getComputedStyle(el).backgroundColor,
      }))
      const rows = [...document.querySelectorAll('.trace-agent-row')].map(el => ({
        lane: el.getAttribute('data-lane'),
        burstBg: el.querySelector('.trace-agent-burst') ? getComputedStyle(el.querySelector('.trace-agent-burst')).backgroundColor : null,
      }))
      return { spans, rows }
    })
    assert.ok(agentVisuals.spans.length >= 2, 'expected >= 2 agent lane spans')
    for (const span of agentVisuals.spans) {
      assert.equal(span.borderTopWidth, '0px', 'trace agent span must be borderless')
      assert.ok(span.borderRadius >= 8, `trace agent span must be rounded, got ${span.borderRadius}px`)
    }
    const burstColors = new Set(agentVisuals.rows.map(r => r.burstBg).filter(Boolean))
    assert.ok(burstColors.size >= 2, `expected distinct multi-hue agent lane colors, got ${JSON.stringify(agentVisuals.rows)}`)

    // #205: TeamProgressTree on Turn 2 must show Turn 2's request (not Turn 1) and use rounded borderless card styling
    await page.goto(`${host.url}/?session=${session.id}`)
    const progressCard = page.locator('.team-progress-tree')
    await progressCard.waitFor()
    const cardStyle = await progressCard.evaluate(el => ({
      borderTopWidth: getComputedStyle(el).borderTopWidth,
      borderRadius: parseFloat(getComputedStyle(el).borderTopLeftRadius),
    }))
    assert.equal(cardStyle.borderTopWidth, '0px', 'team-progress-tree card should be borderless')
    assert.ok(cardStyle.borderRadius >= 10, `team-progress-tree card should have rounded corners, got ${cardStyle.borderRadius}px`)

    // Expand leader details and confirm taskSummary shows Turn 2 prompt, never stale Turn 1 prompt
    await progressCard.locator('.team-progress-toggle').first().click()
    await progressCard.getByText('Second turn for multi-run trace picker check.').waitFor()
  } finally {
    await browser?.close()
    endpoint.closeAllConnections()
    endpoint.close()
    await temporary.close()
  }
})

test('#205: extractTeamTaskSummary picks active User request, Assigned task, or latest live steer over stale Recent conversation', () => {
  const multiTurnBrief = [
    'Recent conversation:\nuser: 旧的第一轮消息\nassistant: 旧回复',
    'User request:\n我们的最终目标是recall@5 x 5 也就是最多 5 次的宽召回',
    'Configured workflow:\nDo work',
  ].join('\n\n')
  assert.equal(extractTeamTaskSummary([multiTurnBrief]), '我们的最终目标是recall@5 x 5 也就是最多 5 次的宽召回')

  const delegatedPrompt = [
    'Context from parent conversation:\nSome background',
    'Assigned task:\nRun smoke test on API',
    'Return your result directly and concisely.',
  ].join('\n\n')
  assert.equal(extractTeamTaskSummary([delegatedPrompt]), 'Run smoke test on API')

  const liveSteer = '[User live update while team is running]\n\n先交付 MVP，跳过指标调优\n\n<runtime_context>\ntime\n</runtime_context>'
  assert.equal(extractTeamTaskSummary([multiTurnBrief, liveSteer]), '先交付 MVP，跳过指标调优')
})

test('#206: Orchestrator TeamProgressTree displays in-flight delegated workers live before completion', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let releaseWorker
  const workerGate = new Promise(resolve => { releaseWorker = resolve })
  let workerEntered
  const workerStarted = new Promise(resolve => { workerEntered = resolve })

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model } = JSON.parse(Buffer.concat(chunks))
    const sys = systemText(messages)
    const tr = messages.filter(message => message.role === 'tool')
    const usage = { prompt_tokens: 80, completion_tokens: 20, total_tokens: 100 }

    if (sys.includes('LIVE_WORKER')) {
      workerEntered?.()
      await workerGate
      return sseReply(response, model, { content: 'Worker finished live task.' }, 'stop', usage)
    }
    if (sys.includes('LIVE_LEADER')) {
      if (tr.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_live_del',
            type: 'function',
            function: { name: 'delegate_agent', arguments: JSON.stringify({ agent: 'Live Coder', task: 'Implement wide recall helper' }) },
          }],
        }, 'tool_calls', usage)
      }
      return sseReply(response, model, { content: 'Leader synthesized live worker result.' }, 'stop', usage)
    }
    return sseReply(response, model, { content: 'OK' }, 'stop', usage)
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  try {
    const host = await temporary.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Live Progress Mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'mock-live', name: 'Mock Live', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Live Progress Mock').id
    const model = { provider, modelId: 'mock-live' }
    const { workspaces } = await json(host, '/settings')

    const leader = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Live Chief', description: 'Leader', instructions: 'LIVE_LEADER', tools: ['list_agents', 'delegate_agent'], skillIds: [], mcpServers: [] },
    })
    const worker = await json(host, '/profiles', {
      status: 201,
      body: { name: 'Live Coder', description: 'Worker', instructions: 'LIVE_WORKER', tools: ['read'], skillIds: [], mcpServers: [] },
    })
    const team = await json(host, '/teams', {
      status: 201,
      body: {
        name: 'Live Squad',
        workflow: 'Delegate live.',
        mode: 'orchestrator',
        leaderProfileId: leader.id,
        members: [{ profileId: worker.id, role: 'Coder', artifact: 'code.ts', handoff: '' }],
      },
    })
    const session = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaces[0].id, team: team.id, model },
    })
    await json(host, `/sessions/${session.id}/messages`, {
      status: 202,
      body: { text: 'Start live delegation', requestId: randomUUID() },
    })

    // Wait until delegated worker has entered its LLM call (still in-flight!)
    await workerStarted

    // While worker is still running (NOT completed yet), teamProgress MUST include it with status='running'
    const midFrame = await eventUntil(
      host,
      session.id,
      frame => Boolean(frame.teamProgress?.nodes?.some(node => node.profileName === 'Live Coder' && node.status === 'running')),
      'in-flight delegated worker appeared in TeamProgressTree',
    )
    const liveWorkerNode = midFrame.teamProgress.nodes.find(node => node.profileName === 'Live Coder')
    assert.equal(liveWorkerNode.status, 'running')
    assert.equal(liveWorkerNode.role, 'Coder')
    assert.equal(liveWorkerNode.taskSummary, 'Implement wide recall helper')

    // Release worker and verify it transitions cleanly to 'done'
    releaseWorker()
    const doneFrame = await eventUntil(
      host,
      session.id,
      frame => !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.final),
      'team finished after worker release',
    )
    const finishedWorkerNode = doneFrame.teamProgress.nodes.find(node => node.profileName === 'Live Coder')
    assert.equal(finishedWorkerNode.status, 'done')
  } finally {
    releaseWorker?.()
    endpoint.closeAllConnections()
    endpoint.close()
    await temporary.close()
  }
})

test('#207: Orchestrator worker write files appear in Chat files/Library and clicking TeamProgressTree chip opens preview directly', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model } = JSON.parse(Buffer.concat(chunks))
    const sys = systemText(messages)
    const tr = messages.filter(message => message.role === 'tool')
    const usage = { prompt_tokens: 90, completion_tokens: 30, total_tokens: 120 }

    if (sys.includes('FILE_WORKER')) {
      if (tr.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_write_doc',
            type: 'function',
            function: {
              name: 'write',
              arguments: JSON.stringify({
                path: 'METRIC_DECISION.md',
                content: '# Metric Decision\n\nRecall@5x5 wide retrieval adopted as primary gate.\n',
              }),
            },
          }],
        }, 'tool_calls', usage)
      }
      return sseReply(response, model, { content: 'Wrote METRIC_DECISION.md without publish_artifact.' }, 'stop', usage)
    }

    if (sys.includes('FILE_LEADER')) {
      if (tr.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_del_writer',
            type: 'function',
            function: { name: 'delegate_agent', arguments: JSON.stringify({ agent: 'File Worker', task: 'Write METRIC_DECISION.md' }) },
          }],
        }, 'tool_calls', usage)
      }
      return sseReply(response, model, { content: 'Team complete. See METRIC_DECISION.md.' }, 'stop', usage)
    }

    return sseReply(response, model, { content: 'OK' }, 'stop', usage)
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  try {
    const host = await temporary.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Team File Mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'mock-file', name: 'Mock File', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Team File Mock').id
    const model = { provider, modelId: 'mock-file' }
    const { workspaces } = await json(host, '/settings')

    const leader = await json(host, '/profiles', {
      status: 201,
      body: { name: 'File Chief', description: 'Leader', instructions: 'FILE_LEADER', tools: ['list_agents', 'delegate_agent'], skillIds: [], mcpServers: [] },
    })
    const worker = await json(host, '/profiles', {
      status: 201,
      body: { name: 'File Worker', description: 'Worker', instructions: 'FILE_WORKER', tools: ['write'], skillIds: [], mcpServers: [] },
    })
    const team = await json(host, '/teams', {
      status: 201,
      body: {
        name: 'File Squad',
        workflow: 'Write file.',
        mode: 'orchestrator',
        leaderProfileId: leader.id,
        members: [{ profileId: worker.id, role: 'Project Manager', artifact: 'METRIC_DECISION.md', handoff: '' }],
      },
    })
    const session = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaces[0].id, team: team.id, model },
    })
    await json(host, `/sessions/${session.id}/messages`, {
      status: 202,
      body: { text: 'Create metric decision doc.', requestId: randomUUID() },
    })
    await eventUntil(
      host,
      session.id,
      frame => !frame.busy && frame.messages.some(m => m.kind === 'assistant' && m.final),
      'file team finished',
    )

    // 1. API: /sessions/:id/files and /artifacts (Library) MUST include depth-2 worker's `write` file
    const chatFiles = await json(host, `/sessions/${session.id}/files`)
    const docFile = chatFiles.find(f => f.group === 'output' && f.title === 'METRIC_DECISION.md')
    assert.ok(docFile, `expected METRIC_DECISION.md in session files, got: ${JSON.stringify(chatFiles)}`)
    const preview = await json(host, `/sessions/${session.id}/files/${encodeURIComponent(docFile.id)}`)
    assert.match(preview.text ?? '', /Recall@5x5 wide retrieval adopted/)

    const library = await json(host, '/artifacts')
    assert.ok(library.some(a => a.title === 'METRIC_DECISION.md' && a.sessionId === session.id), 'expected worker file in Library')

    // 2. Chrome UI: clicking METRIC_DECISION.md chip in TeamProgressTree opens right drawer directly into file preview!
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
    await page.addInitScript(() => localStorage.setItem('ohmyagent.enabled-ui-plugins', 'developer-tools'))
    await page.goto(`${host.url}/?session=${session.id}`)
    const fileChip = page.locator('.team-progress-artifact', { hasText: 'METRIC_DECISION.md' }).first()
    await fileChip.waitFor()
    await fileChip.click()
    const drawer = page.locator('dialog.chat-files')
    await drawer.waitFor()
    await drawer.getByText('Recall@5x5 wide retrieval adopted as primary gate.').waitFor()

    // 3. #208: Library type filter pills separate Reports & docs from Code cleanly
    await page.goto(`${host.url}/?page=library`)
    const filterGroup = page.getByRole('group', { name: 'Filter deliverables by type' })
    await filterGroup.waitFor()
    await filterGroup.getByRole('button', { name: /^Reports & docs/ }).click()
    await page.getByText('METRIC_DECISION.md').waitFor()
    await filterGroup.getByRole('button', { name: /^Code/ }).click()
    await page.getByText('No matching deliverables.').waitFor()
  } finally {
    await browser?.close()
    endpoint.closeAllConnections()
    endpoint.close()
    await temporary.close()
  }
})

test('TeamProgressTree keeps long running tool pill from wrapping right-side stats and toggle', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let browser
  try {
    const host = await temporary.start({ coding: false })
    const { workspaces } = await json(host, '/settings')
    const session = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspaces[0].id },
    })

    const now = Date.now()
    const snapshot = {
      session,
      busy: true,
      hasOlder: false,
      messages: [
        { id: 'u1', kind: 'user', text: 'Run all requested changes and verify.' },
      ],
      inbox: [],
      teamProgress: {
        teamId: 'team-wrap-check',
        teamName: 'Engineering & RAG Squad',
        mode: 'orchestrator',
        status: 'working',
        startedAt: now - 1_733_000,
        lastActivityAt: now,
        nodes: [
          {
            id: 'worker-long',
            kind: 'delegated',
            role: 'Architect & Engineer',
            profileId: 'coder',
            profileName: 'coder',
            status: 'running',
            startedAt: now - 1_733_000,
            lastActivityAt: now,
            steps: 50,
            currentTool: 'bash',
            currentActivity: 'bash · cd /Users/scott/.pi-harness/worktrees/very-long-workspace-name && git diff --cached --stat',
            taskSummary: 'Implement requested features, verify tests, and prepare clean commit.',
            usage: { inputTokens: 3_000_000, outputTokens: 666_000, totalTokens: 3_666_000 },
            contextUsage: { totalTokens: 11_000, contextWindow: 100_000, systemTokens: 1_000, toolTokens: 2_000, messageTokens: 8_000 },
          },
        ],
      },
    }

    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.route(`**/api/sessions/${session.id}/events`, route => {
      route.fulfill({
        status: 200,
        headers: {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
        },
        body: `data: ${JSON.stringify(snapshot)}\n\n`,
      })
    })

    await page.goto(`${host.url}/?session=${session.id}`)
    const node = page.locator('.team-progress-node').first()
    await node.waitFor()

    // Desktop 1280x800: role, tool pill, meta stats, and toggle chevron stay on ONE single line.
    const desktopMetrics = await node.evaluate(el => {
      const card = el.closest('.team-progress-tree').getBoundingClientRect()
      const role = el.querySelector('.team-progress-role').getBoundingClientRect()
      const tool = el.querySelector('.team-progress-tool').getBoundingClientRect()
      const meta = el.querySelector('.team-progress-meta').getBoundingClientRect()
      const toggle = el.querySelector('.team-progress-toggle').getBoundingClientRect()
      return {
        cardLeft: card.left,
        cardRight: card.right,
        roleTop: role.top,
        toolTop: tool.top,
        toolRight: tool.right,
        toolLeft: tool.left,
        metaTop: meta.top,
        metaRight: meta.right,
        toggleTop: toggle.top,
        toggleRight: toggle.right,
        scrollWidth: document.documentElement.scrollWidth,
      }
    })
    assert.ok(Math.abs(desktopMetrics.roleTop - desktopMetrics.toolTop) <= 8, `role and tool should align on one line: ${JSON.stringify(desktopMetrics)}`)
    assert.ok(Math.abs(desktopMetrics.roleTop - desktopMetrics.metaTop) <= 8, `role and meta should align on one line: ${JSON.stringify(desktopMetrics)}`)
    assert.ok(Math.abs(desktopMetrics.roleTop - desktopMetrics.toggleTop) <= 8, `role and toggle should align on one line: ${JSON.stringify(desktopMetrics)}`)
    assert.ok(desktopMetrics.toolRight <= desktopMetrics.cardRight && desktopMetrics.toolLeft >= desktopMetrics.cardLeft, `tool pill must stay within card bounds: ${JSON.stringify(desktopMetrics)}`)
    assert.ok(desktopMetrics.toggleRight <= desktopMetrics.cardRight, `toggle chevron must stay within card bounds: ${JSON.stringify(desktopMetrics)}`)
    assert.ok(desktopMetrics.scrollWidth <= 1280, `desktop must have no horizontal overflow: ${desktopMetrics.scrollWidth}`)

    // Mobile 390x844: meta stats and toggle chevron stay glued on the same line (never orphan '>'), zero horizontal overflow.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForTimeout(150)
    const mobileMetrics = await node.evaluate(el => {
      const meta = el.querySelector('.team-progress-meta').getBoundingClientRect()
      const toggle = el.querySelector('.team-progress-toggle').getBoundingClientRect()
      return {
        metaTop: meta.top,
        toggleTop: toggle.top,
        scrollWidth: document.documentElement.scrollWidth,
      }
    })
    assert.ok(Math.abs(mobileMetrics.metaTop - mobileMetrics.toggleTop) <= 8, `meta and toggle must stay on same line at 390px: ${JSON.stringify(mobileMetrics)}`)
    assert.ok(mobileMetrics.scrollWidth <= 390, `390px mobile must have no horizontal overflow: ${mobileMetrics.scrollWidth}`)
  } finally {
    await browser?.close()
    await temporary.close()
  }
})
