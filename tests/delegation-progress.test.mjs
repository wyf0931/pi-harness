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

function latestUserText(messages) {
  const user = messages.findLast(message => message.role === 'user')
  if (!user) return ''
  return typeof user.content === 'string'
    ? user.content
    : Array.isArray(user.content)
      ? user.content.map(part => part?.text ?? '').join('\n')
      : ''
}

test('Single-agent delegation progress supports live state, parallel & recursive hierarchy, artifacts, trace jump, redaction, and compact ToolCard (#229)', { timeout: 90_000 }, async () => {
  const working = await fixture()
  const writerEntered = Promise.withResolvers()
  const releaseWriter = Promise.withResolvers()
  const secretToken = 'sk-proj-supersecretvalue1234567890'
  let browser

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model } = JSON.parse(Buffer.concat(chunks))
    const sys = systemText(messages)
    const user = latestUserText(messages)
    const tools = messages.filter(message => message.role === 'tool')
    const usage = { prompt_tokens: 60, completion_tokens: 30, total_tokens: 90 }

    if (sys.includes('DELEG_WRITER_MARKER')) {
      if (tools.length === 0) {
        writerEntered.resolve()
        await releaseWriter.promise
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_writer_file',
            type: 'function',
            function: {
              name: 'write',
              arguments: JSON.stringify({ path: 'delegation-brief.md', content: '# Delegation Brief\n\nVerified live progress.' }),
            },
          }],
        }, 'tool_calls', usage)
      }
      return sseReply(response, model, { content: 'Writer completed delegation-brief.md successfully.' }, 'stop', usage)
    }

    if (sys.includes('DELEG_RESEARCHER_MARKER')) {
      if (user.includes('LEAF_SUBTASK')) {
        return sseReply(response, model, { content: 'Leaf finding: latency improved by 40%.' }, 'stop', usage)
      }
      if (tools.length === 0) {
        return sseReply(response, model, {
          tool_calls: [{
            index: 0,
            id: 'call_recursive_sub',
            type: 'function',
            function: {
              name: 'delegate_agent',
              arguments: JSON.stringify({
                agent: 'Researcher',
                role: 'Sub Researcher',
                task: 'LEAF_SUBTASK: gather benchmark latency numbers.',
              }),
            },
          }],
        }, 'tool_calls', usage)
      }
      return sseReply(response, model, { content: 'Researcher synthesized leaf benchmark finding.' }, 'stop', usage)
    }

    if (user.includes('FOLLOW_UP_PLAIN')) {
      return sseReply(response, model, { content: 'Plain follow-up complete without delegation.' }, 'stop', usage)
    }

    if (tools.length === 0) {
      return sseReply(response, model, {
        tool_calls: [{
          index: 0,
          id: 'call_list_agents',
          type: 'function',
          function: { name: 'list_agents', arguments: '{}' },
        }],
      }, 'tool_calls', usage)
    }
    if (tools.length === 1) {
      return sseReply(response, model, {
        tool_calls: [
          {
            index: 0,
            id: 'call_deleg_writer',
            type: 'function',
            function: {
              name: 'delegate_agent',
              arguments: JSON.stringify({
                agent: 'Writer',
                role: 'Brief Writer',
                task: `Write delegation-brief.md summarizing progress with api_key=${secretToken}.`,
                context: `Long parent context block with token=${secretToken} that must stay collapsed by default.`,
              }),
            },
          },
          {
            index: 1,
            id: 'call_deleg_researcher',
            type: 'function',
            function: {
              name: 'delegate_agent',
              arguments: JSON.stringify({
                agent: 'Researcher',
                task: 'Research latency benchmarks and delegate a leaf check.',
              }),
            },
          },
          {
            index: 2,
            id: 'call_deleg_ghost',
            type: 'function',
            function: {
              name: 'delegate_agent',
              arguments: JSON.stringify({
                agent: 'GhostAgent',
                task: 'Non-existent agent check.',
              }),
            },
          },
        ],
      }, 'tool_calls', usage)
    }
    return sseReply(response, model, { content: 'ALL_DELEGATIONS_SYNTHESIZED' }, 'stop', usage)
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  try {
    let host = await working.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Delegation Progress Mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'mock-deleg', name: 'Mock Deleg', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Delegation Progress Mock').id
    const model = { provider, modelId: 'mock-deleg' }
    const [workspace] = await json(host, '/workspaces')

    await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Writer',
        description: 'Writes markdown briefs.',
        instructions: 'DELEG_WRITER_MARKER',
        tools: ['read', 'write'],
        skillIds: [],
        mcpServers: [],
      },
    })
    await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'Researcher',
        description: 'Researches with bounded self-delegation.',
        instructions: 'DELEG_RESEARCHER_MARKER',
        tools: ['read', 'list_agents', 'delegate_agent'],
        skillIds: [],
        mcpServers: [],
      },
    })

    const session = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspace.id, model },
    })
    const requestId = randomUUID()
    await json(host, `/sessions/${session.id}/messages`, {
      status: 202,
      body: { text: 'Coordinate Writer and Researcher.', requestId },
    })

    await writerEntered.promise
    const live = await eventUntil(
      host,
      session.id,
      frame => frame.busy
        && frame.delegationProgress?.status === 'working'
        && frame.delegationProgress.nodes.some(node => node.profileName === 'Writer' && node.status === 'running')
        && frame.delegationProgress.nodes.some(node => node.profileName === 'GhostAgent' && node.status === 'failed'),
      'live single-agent delegationProgress while Writer is running',
    )
    assert.ok(!live.teamProgress, 'single-agent session must not spoof teamProgress')
    assert.equal(live.delegationProgress.traceRunId, requestId)
    const liveWriter = live.delegationProgress.nodes.find(node => node.profileName === 'Writer')
    assert.ok(liveWriter.taskSummary, 'live Writer node must expose taskSummary')
    assert.ok(!liveWriter.taskSummary.includes(secretToken), 'taskSummary must redact secret token')

    // Launch Chrome while still running to verify live card renders before settlement
    browser = await chromium.launch({ executablePath })
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const consoleErrors = []
    page.on('console', msg => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    await page.addInitScript(() => {
      localStorage.setItem('ohmyagent.enabled-ui-plugins', 'developer-tools')
      localStorage.setItem('ohmyagent.locale', 'en')
    })
    await page.goto(`${host.url}/?session=${session.id}`)
    const tree = page.locator('.team-progress-tree.is-delegation')
    await tree.waitFor()
    assert.equal(await tree.getAttribute('data-status'), 'working')
    await tree.getByText('Subtasks', { exact: true }).waitFor()
    await tree.getByText('Parallel', { exact: true }).waitFor()
    await tree.getByText('Brief Writer', { exact: true }).waitFor()

    // Release Writer and wait for completion
    releaseWriter.resolve()
    const settled = await eventUntil(
      host,
      session.id,
      frame => !frame.busy && frame.messages.some(message => message.kind === 'assistant' && message.text.includes('ALL_DELEGATIONS_SYNTHESIZED')),
      'delegation run settled',
    )
    assert.ok(settled.delegationProgress)
    assert.equal(settled.delegationProgress.status, 'failed', 'mixed done+failed delegations should surface failed status')
    assert.equal(settled.delegationProgress.traceRunId, requestId)
    assert.ok((settled.delegationProgress.totalTokens ?? 0) >= 270, `expected aggregated child tokens, got ${settled.delegationProgress.totalTokens}`)

    const writerNode = settled.delegationProgress.nodes.find(node => node.profileName === 'Writer')
    const researcherNode = settled.delegationProgress.nodes.find(node => node.profileName === 'Researcher' && (node.depth ?? 0) === 0)
    const leafNode = settled.delegationProgress.nodes.find(node => node.role === 'Sub Researcher' && node.depth === 1)
    const ghostNode = settled.delegationProgress.nodes.find(node => node.profileName === 'GhostAgent')
    assert.ok(writerNode && researcherNode && leafNode && ghostNode)
    assert.equal(writerNode.status, 'done')
    assert.ok(writerNode.artifacts?.some(item => item.title === 'delegation-brief.md'), 'expected Writer artifact chip')
    assert.ok(writerNode.recentSteps?.length > 0, 'expected Writer recentSteps')
    assert.ok(writerNode.resultSummary?.includes('delegation-brief.md'))
    assert.equal(researcherNode.status, 'done')
    assert.equal(leafNode.status, 'done')
    assert.equal(leafNode.parentId, researcherNode.id, 'recursive leaf node must link to Researcher parentId')
    assert.equal(ghostNode.status, 'failed')
    assert.ok(ghostNode.error?.includes('Unknown agent profile'))

    // Verify ToolMessage delegation metadata & redaction
    const writerTool = settled.messages.find(message => message.kind === 'tool' && message.name === 'delegate_agent' && message.delegation?.agent === 'Writer')
    assert.ok(writerTool?.delegation)
    assert.equal(writerTool.delegation.role, 'Brief Writer')
    assert.ok(writerTool.delegation.taskSummary && !writerTool.delegation.taskSummary.includes(secretToken))
    assert.ok(writerTool.input && !writerTool.input.includes(secretToken))

    // Verify settled UI: nested node, keyboard expand recentSteps, artifact chip opens ChatFiles, View trace jumps to Trace
    await tree.locator('[data-status="done"]').first().waitFor()
    await tree.locator('.team-progress-node.is-nested[data-depth="1"]').waitFor()
    const writerToggle = tree.getByRole('button', { name: /Toggle recent activity for Brief Writer/i })
    await writerToggle.press('Enter')
    await tree.locator('.team-progress-steps').getByText('delegation-brief.md', { exact: true }).waitFor()

    // Artifact chip opens ChatFiles preview directly
    await tree.getByRole('button', { name: 'delegation-brief.md' }).click()
    await page.locator('.chat-files-drawer, .chat-files-body').first().getByText('Verified live progress.').waitFor()
    await page.keyboard.press('Escape')

    // Compact DelegationToolCard in TurnProcess hides raw JSON by default & leaves non-delegation ToolCard intact
    await page.locator('button.turn-process-toggle').first().click()
    const listAgentsCard = page.locator('.tool-card:not(.delegation-tool-card) summary').filter({ hasText: 'List agents' })
    await listAgentsCard.waitFor()
    const writerCard = page.locator('.delegation-tool-card').filter({ hasText: 'Brief Writer' })
    await writerCard.locator('> summary').click()
    await writerCard.getByText('Task', { exact: true }).waitFor()
    await writerCard.getByText('Result', { exact: true }).waitFor()
    const paramsDisclosure = writerCard.locator('details.delegation-raw-disclosure').filter({ hasText: 'View parameters' })
    assert.equal(await paramsDisclosure.getAttribute('open'), null, 'raw parameters must be collapsed by default')
    await paramsDisclosure.locator('summary').click()
    const preText = await paramsDisclosure.locator('pre').textContent()
    assert.ok(preText && !preText.includes(secretToken), 'raw parameters preview must redact secrets')

    // View trace button navigates to Trace view
    await tree.getByRole('button', { name: 'View trace' }).click()
    await page.getByRole('tab', { name: 'Trace', selected: true }).waitFor()
    await page.getByRole('tab', { name: 'Chat' }).click()
    await tree.waitFor()

    if (process.env.OMA_CAPTURE_DIR) {
      await page.screenshot({ path: `${process.env.OMA_CAPTURE_DIR}/delegation-1440-light.png`, fullPage: false })
    }

    // Verify zh-CN + dark theme + 390px narrow screen with zero horizontal overflow
    const zhPage = await browser.newPage({ viewport: { width: 390, height: 844 } })
    zhPage.on('console', msg => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    await zhPage.addInitScript(() => {
      localStorage.setItem('ohmyagent.enabled-ui-plugins', 'developer-tools')
      localStorage.setItem('ohmyagent.locale', 'zh-CN')
      localStorage.setItem('ohmyagent.appearance', JSON.stringify({ appearance: 'dark', theme: 'deepseek' }))
    })
    await zhPage.goto(`${host.url}/?session=${session.id}`)
    const zhTree = zhPage.locator('.team-progress-tree.is-delegation')
    await zhTree.waitFor()
    assert.equal(await zhPage.locator('html').getAttribute('lang'), 'zh-CN')
    assert.equal(await zhPage.locator('html').getAttribute('data-appearance'), 'dark')
    await zhTree.getByText('子任务', { exact: true }).waitFor()
    await zhTree.getByText('并行', { exact: true }).waitFor()
    await zhTree.getByRole('button', { name: '查看追踪' }).waitFor()
    const overflow390 = await zhPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)
    assert.equal(overflow390, false, 'expected no horizontal overflow at 390px')
    // Verify zh-CN compact DelegationToolCard disclosures
    await zhPage.locator('button.turn-process-toggle').first().click()
    const zhWriterCard = zhPage.locator('.delegation-tool-card').filter({ hasText: 'Brief Writer' })
    await zhWriterCard.locator('> summary').click()
    await zhWriterCard.getByText('查看参数', { exact: true }).waitFor()
    await zhWriterCard.getByText('查看结果', { exact: true }).waitFor()
    if (process.env.OMA_CAPTURE_DIR) {
      await zhPage.screenshot({ path: `${process.env.OMA_CAPTURE_DIR}/delegation-390-dark-zh.png`, fullPage: false })
    }
    await zhPage.close()
    await page.close()
    assert.deepEqual(consoleErrors, [], `unexpected console errors: ${consoleErrors.join('; ')}`)

    // Restart Host and verify persisted delegationProgress re-hydrates accurately without stale running status
    await host.stop()
    host = await working.start()
    const reloaded = await eventUntil(
      host,
      session.id,
      frame => !frame.busy && Boolean(frame.delegationProgress),
      'delegationProgress re-hydrated after Host restart',
    )
    assert.equal(reloaded.delegationProgress.status, 'failed')
    assert.ok(reloaded.delegationProgress.nodes.every(node => node.status !== 'running' && node.status !== 'waiting'))

    // Turn 2 without delegation clears bottom delegationProgress while preserving Turn 1's transcript delegation card
    await json(host, `/sessions/${session.id}/messages`, {
      status: 202,
      body: { text: 'FOLLOW_UP_PLAIN', requestId: randomUUID() },
    })
    const turn2 = await eventUntil(
      host,
      session.id,
      frame => !frame.busy && frame.messages.some(message => message.kind === 'assistant' && message.text.includes('Plain follow-up')),
      'plain follow-up settled',
    )
    assert.equal(turn2.delegationProgress, undefined, 'latest turn without delegations must not pin stale delegationProgress')
    assert.ok(turn2.messages.some(message => message.kind === 'tool' && message.name === 'delegate_agent' && message.delegation?.agent === 'Writer'))
  } finally {
    await browser?.close()
    endpoint.closeAllConnections()
    endpoint.close()
    await working.close()
  }
})

test('Single-agent delegationProgress reports aborted status promptly when stopped (#229)', { timeout: 45_000 }, async () => {
  const working = await fixture()
  const childEntered = Promise.withResolvers()
  let abortSeen = false

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model } = JSON.parse(Buffer.concat(chunks))
    const sys = systemText(messages)
    const usage = { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 }

    if (sys.includes('ABORT_WORKER_MARKER')) {
      childEntered.resolve()
      await new Promise(resolve => {
        const timer = setTimeout(resolve, 15_000)
        request.on('close', () => {
          abortSeen = true
          clearTimeout(timer)
          resolve()
        })
      })
      if (!response.writableEnded) {
        sseReply(response, model, { content: 'Should have been aborted.' }, 'stop', usage)
      }
      return
    }

    return sseReply(response, model, {
      tool_calls: [{
        index: 0,
        id: 'call_abort_deleg',
        type: 'function',
        function: {
          name: 'delegate_agent',
          arguments: JSON.stringify({ agent: 'SlowWorker', task: 'Wait until stopped.' }),
        },
      }],
    }, 'tool_calls', usage)
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  try {
    const host = await working.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Abort Mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'mock-abort', name: 'Mock Abort', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Abort Mock').id
    const model = { provider, modelId: 'mock-abort' }
    const [workspace] = await json(host, '/workspaces')
    await json(host, '/profiles', {
      status: 201,
      body: {
        name: 'SlowWorker',
        description: 'Waits for abort.',
        instructions: 'ABORT_WORKER_MARKER',
        tools: ['read'],
        skillIds: [],
        mcpServers: [],
      },
    })
    const session = await json(host, '/sessions', {
      status: 201,
      body: { workspace: workspace.id, model },
    })
    await json(host, `/sessions/${session.id}/messages`, {
      status: 202,
      body: { text: 'Start slow delegation.', requestId: randomUUID() },
    })
    await childEntered.promise
    await eventUntil(
      host,
      session.id,
      frame => frame.busy && frame.delegationProgress?.nodes.some(node => node.profileName === 'SlowWorker' && node.status === 'running'),
      'SlowWorker running in delegationProgress',
    )
    await json(host, `/sessions/${session.id}/stop`, { body: {} })
    const stopped = await eventUntil(
      host,
      session.id,
      frame => !frame.busy && frame.delegationProgress?.nodes.some(node => node.profileName === 'SlowWorker' && node.status !== 'running'),
      'SlowWorker settled after stop',
    )
    assert.ok(stopped.delegationProgress)
    assert.ok(stopped.delegationProgress.status === 'aborted' || stopped.delegationProgress.status === 'failed', `expected aborted/failed, got ${stopped.delegationProgress.status}`)
    const workerNode = stopped.delegationProgress.nodes[0]
    assert.ok(workerNode.status === 'aborted' || workerNode.status === 'failed', `expected node aborted/failed, got ${workerNode.status}`)
    assert.ok(workerNode.error, 'expected clear reason on aborted/failed node')
    assert.ok(abortSeen || stopped.delegationProgress.status === 'aborted')
  } finally {
    endpoint.closeAllConnections()
    endpoint.close()
    await working.close()
  }
})
