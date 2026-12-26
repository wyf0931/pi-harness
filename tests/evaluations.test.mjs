import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { eventUntil, fixture, json } from './host.mjs'

const decisionModel = 'typesafe/jev-1.14'
const auxKey = 'fixture-secret-eval-judge-key'
const origin = endpoint => 'http://127.0.0.1:' + endpoint.address().port

async function waitForRunTerminal(host, runId) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const run = await json(host, `/evals/runs/${runId}`)
    if (run.status !== 'running' && run.status !== 'queued') return run
    await setTimeout(50)
  }
  throw new Error(`Eval run ${runId} did not finish in time`)
}

async function setupEvalFixture(t) {
  const work = await fixture()
  t.after(() => work.close())
  let chatCalls = 0
  let judgeCalls = 0

  const endpoint = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))

    if (req.url === '/v1/chat/completions') {
      chatCalls++
      const { model, messages } = body
      const last = messages.at(-1)
      const userMsg = messages.findLast(m => m.role === 'user')?.content ?? ''
      let delta
      let finishReason = 'stop'

      if (last.role !== 'tool' && userMsg.includes('USE_LIST_TOOL')) {
        delta = {
          tool_calls: [{
            index: 0,
            id: 'eval-call-1',
            type: 'function',
            function: { name: 'list_workspace_files', arguments: '{}' },
          }],
        }
        finishReason = 'tool_calls'
      } else if (userMsg.includes('RETURN_JSON')) {
        delta = { content: '{"status":"ok","count":3}' }
      } else if (userMsg.includes('FAIL_CASE')) {
        delta = { content: 'wrong unexpected answer' }
      } else {
        delta = { content: 'Eval fixture reply: example.txt verified.' }
      }

      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(
        'data: ' + JSON.stringify({
          id: `chatcmpl-eval-${chatCalls}`,
          object: 'chat.completion.chunk',
          created: 1,
          model,
          choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: finishReason }],
          usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
        }) + '\n\ndata: [DONE]\n\n',
      )
      return
    }

    if (req.url === '/api/v1/systemone') {
      judgeCalls++
      res.setHeader('content-type', 'application/json')
      const verdictQuestion = body.questions?.verdict
      const output = String(body.state?.output ?? '')
      const isGood = !output.includes('wrong')
      let answer
      if (verdictQuestion?.type === 'choice') {
        answer = { type: 'choice', choice: isGood ? 'pass' : 'fail', probabilities: { pass: isGood ? 0.92 : 0.08, fail: isGood ? 0.08 : 0.92 }, confidence: 0.92 }
      } else if (verdictQuestion?.type === 'score') {
        answer = { type: 'score', score: isGood ? 0.85 : 0.2, confidence: 0.9 }
      } else {
        answer = { type: 'noul', noul: isGood ? 0.94 : 0.1 }
      }
      res.end(JSON.stringify({
        answers: { verdict: answer },
        usage: { input_tokens: 40, output_tokens: 5, cost: 0.0005 },
      }))
      return
    }

    res.writeHead(404).end(JSON.stringify({ error: 'Not found' }))
  })

  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')
  t.after(() => { endpoint.closeAllConnections(); endpoint.close() })

  const preload = fileURLToPath(new URL('fixtures/auxiliary-provider.mjs', import.meta.url))
  let host
  async function start() {
    host = await work.start({
      coding: true,
      providerEnv: {
        OPENROUTER_API_KEY: '',
        PI_TEST_AUXILIARY_ORIGIN: origin(endpoint),
        NODE_OPTIONS: `--import=${JSON.stringify(preload)}`,
      },
    })
    return host
  }
  await start()

  const catalog = await json(host, '/models/custom-provider', {
    body: {
      name: 'Eval mock provider',
      api: 'openai-completions',
      baseUrl: origin(endpoint) + '/v1',
      models: [{ id: 'eval-mock', name: 'Eval Mock', contextWindow: 8192, maxTokens: 512 }],
    },
  })
  const providerId = catalog.providers.find(item => item.name === 'Eval mock provider').id
  const model = { provider: providerId, modelId: 'eval-mock' }
  const [workspace] = await json(host, '/workspaces')
  const profiles = await json(host, '/profiles')
  const defaultProfile = profiles[0]

  return {
    get host() { return host },
    get chatCalls() { return chatCalls },
    get judgeCalls() { return judgeCalls },
    start,
    model,
    workspace,
    defaultProfile,
  }
}

test('agent evaluations core loop: deterministic, trajectory, decision-model graders, persistence & read-only trace', async t => {
  const env = await setupEvalFixture(t)

  // 1. Create dataset with 3 cases covering all grader types
  const dataset = await json(env.host, '/evals/datasets', {
    status: 201,
    body: { name: 'Core Eval Suite', description: 'Verifies deterministic, trajectory, and LLM judge graders.' },
  })
  assert.equal(dataset.version, 1)

  const case1 = await json(env.host, `/evals/datasets/${dataset.id}/cases`, {
    status: 201,
    body: {
      title: 'Tool + deterministic + skipped judge',
      prompt: 'USE_LIST_TOOL and verify workspace files',
      graders: [
        { id: 'g-contains', kind: 'deterministic', mode: 'contains', value: 'example.txt' },
        { id: 'g-cmd', kind: 'deterministic', mode: 'command', value: 'test -f example.txt' },
        { id: 'g-traj', kind: 'trajectory', requiredTools: ['list_workspace_files'], zeroToolErrors: true, maxTurns: 4 },
        {
          id: 'g-judge',
          kind: 'llm_judge',
          judgeType: 'bool',
          instructions: 'Did the assistant verify example.txt?',
          criteria: { true: 'Verified', false: 'Did not verify' },
        },
      ],
    },
  })

  const case2 = await json(env.host, `/evals/datasets/${dataset.id}/cases`, {
    status: 201,
    body: {
      title: 'JSON schema validation',
      prompt: 'RETURN_JSON',
      graders: [
        {
          id: 'g-schema',
          kind: 'deterministic',
          mode: 'json_schema',
          value: JSON.stringify({
            type: 'object',
            required: ['status', 'count'],
            properties: { status: { type: 'string', const: 'ok' }, count: { type: 'integer', minimum: 1 } },
          }),
        },
        { id: 'g-regex', kind: 'deterministic', mode: 'regex', value: '"count"\\s*:\\s*3' },
      ],
    },
  })

  const case3 = await json(env.host, `/evals/datasets/${dataset.id}/cases`, {
    status: 201,
    body: {
      title: 'Expected failure case',
      prompt: 'FAIL_CASE',
      graders: [
        { id: 'g-fail', kind: 'deterministic', mode: 'contains', value: 'must-exist-token' },
      ],
    },
  })
  assert.ok(case1.id && case2.id && case3.id)

  // 2. Run eval BEFORE configuring Decision Model -> LLM judge must be explicitly skipped
  const started = await json(env.host, '/evals/runs', {
    status: 201,
    body: {
      datasetId: dataset.id,
      workspace: env.workspace.id,
      profile: env.defaultProfile.id,
      model: env.model,
    },
  })
  const run1 = await waitForRunTerminal(env.host, started.id)
  assert.equal(run1.status, 'completed')
  assert.equal(run1.summary.total, 3)
  assert.equal(run1.summary.passed, 1)
  assert.equal(run1.summary.failed, 1)
  assert.equal(run1.summary.incomplete, 1)
  assert.equal(run1.harness.targetName, env.defaultProfile.name)

  const res1 = run1.results.find(r => r.caseId === case1.id)
  assert.equal(res1.status, 'incomplete')
  assert.equal(res1.graderResults.find(g => g.graderId === 'g-contains').status, 'passed')
  assert.equal(res1.graderResults.find(g => g.graderId === 'g-cmd').status, 'passed')
  assert.equal(res1.graderResults.find(g => g.graderId === 'g-traj').status, 'passed')
  const skippedJudge = res1.graderResults.find(g => g.graderId === 'g-judge')
  assert.equal(skippedJudge.status, 'skipped')
  assert.match(skippedJudge.reason, /Decision model/i)

  const res2 = run1.results.find(r => r.caseId === case2.id)
  assert.equal(res2.status, 'passed')
  const res3 = run1.results.find(r => r.caseId === case3.id)
  assert.equal(res3.status, 'failed')

  // Verify isolated eval conversations do NOT pollute main chat sidebar
  const visibleSessions = await json(env.host, '/sessions')
  assert.equal(visibleSessions.length, 0)

  // 3. Configure F34 Decision Model and re-run -> LLM Judge executes and scores
  await json(env.host, '/models/provider', { body: { provider: 'openrouter', fields: { key: auxKey }, add: true } })
  await json(env.host, '/models/auxiliary', {
    body: { kind: 'classifier', enabled: true, choice: { provider: 'openrouter', modelId: decisionModel } },
  })
  const started2 = await json(env.host, '/evals/runs', {
    status: 201,
    body: {
      datasetId: dataset.id,
      workspace: env.workspace.id,
      profile: env.defaultProfile.id,
      model: env.model,
    },
  })
  const run2 = await waitForRunTerminal(env.host, started2.id)
  assert.equal(run2.status, 'completed')
  assert.equal(env.judgeCalls, 1)
  const judged = run2.results.find(r => r.caseId === case1.id).graderResults.find(g => g.graderId === 'g-judge')
  assert.equal(judged.status, 'passed')
  assert.ok(judged.score >= 0.9)

  // 4. Restart Host -> verify persisted runs & read-only Trace with ZERO model/tool calls
  const callsBeforeRestart = env.chatCalls
  const judgeBeforeRestart = env.judgeCalls
  await env.host.stop()
  await env.start()

  const persistedRuns = await json(env.host, '/evals/runs')
  assert.equal(persistedRuns.length, 2)
  const persistedRun = await json(env.host, `/evals/runs/${run2.id}`)
  assert.equal(persistedRun.summary.passed, 2)
  const trace = await json(env.host, `/evals/runs/${run2.id}/cases/${case1.id}/trace`)
  assert.equal(trace.selected.run.status, 'succeeded')
  assert.ok(trace.selected.steps.some(step => step.kind === 'tool' && step.name === 'list_workspace_files'))

  // Assert zero model/judge invocations while viewing persisted report & read-only trace
  assert.equal(env.chatCalls, callsBeforeRestart)
  assert.equal(env.judgeCalls, judgeBeforeRestart)
})

test('one-click import from chat feedback & trace, plus Chrome Evaluations UI', async t => {
  const env = await setupEvalFixture(t)

  // 1. Create a real chat session, get an answer, leave thumbs-down feedback
  const session = await json(env.host, '/sessions', {
    status: 201,
    body: { workspace: env.workspace.id, profile: env.defaultProfile.id, model: env.model },
  })
  await json(env.host, `/sessions/${session.id}/messages`, {
    status: 202,
    body: { text: 'USE_LIST_TOOL please inspect files', requestId: randomUUID() },
  })
  const snapshot = await eventUntil(env.host, session.id, frame => !frame.busy && frame.messages.some(m => m.kind === 'assistant'))
  const assistantMsg = snapshot.messages.findLast(m => m.kind === 'assistant')
  assert.ok(assistantMsg)

  await json(env.host, `/sessions/${session.id}/messages/${encodeURIComponent(assistantMsg.id)}/feedback`, {
    body: { vote: 'down' },
  })

  const candidates = await json(env.host, '/evals/feedback-candidates')
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0].vote, 'down')
  assert.equal(candidates[0].prompt, 'USE_LIST_TOOL please inspect files')

  // 2. Import from feedback into a new dataset
  const dataset = await json(env.host, '/evals/datasets', {
    status: 201,
    body: { name: 'Feedback Regression', description: 'Imported from chat feedback' },
  })
  const imported = await json(env.host, `/evals/datasets/${dataset.id}/cases/from-session`, {
    status: 201,
    body: { sessionId: session.id, messageId: assistantMsg.id },
  })
  assert.equal(imported.source.kind, 'trace')
  assert.equal(imported.source.vote, 'down')
  assert.equal(imported.prompt, 'USE_LIST_TOOL please inspect files')
  assert.ok(imported.graders.some(g => g.kind === 'trajectory'))

  // Run the imported case
  const started = await json(env.host, '/evals/runs', {
    status: 201,
    body: { datasetId: dataset.id, workspace: env.workspace.id, profile: env.defaultProfile.id, model: env.model },
  })
  const run = await waitForRunTerminal(env.host, started.id)
  assert.equal(run.status, 'completed')
  assert.equal(run.summary.passed, 1)

  // 3. Verify Evaluations UI in headless Chrome (desktop & 390px narrow screen)
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.addInitScript(() => localStorage.setItem('ohmyagent.enabled-ui-plugins', 'developer-tools'))
  await page.goto(env.host.url)

  // Click Sidebar Evaluations entry
  await page.getByRole('button', { name: 'Evaluations' }).click()
  await page.getByRole('heading', { name: 'Evaluations' }).waitFor()
  await page.getByRole('button', { name: 'Feedback Regression', exact: true }).waitFor()

  // Verify toolbar and dataset grid have clean vertical separation (zero overlap)
  const datasetGap = await page.evaluate(() => {
    const toolbar = document.querySelector('.eval-toolbar')?.getBoundingClientRect()
    const grid = document.querySelector('.eval-grid')?.getBoundingClientRect()
    return toolbar && grid ? grid.top - toolbar.bottom : -1
  })
  assert.ok(datasetGap >= 12, `Expected >= 12px gap between toolbar and grid, got ${datasetGap}px`)

  // Switch to Runs tab and open report + read-only Trace modal
  await page.getByRole('tab', { name: /Runs/ }).click()
  await page.getByRole('button', { name: 'Report', exact: true }).click()
  await page.getByText('100%').waitFor()
  await page.getByRole('button', { name: 'Trace', exact: true }).click()
  const traceDialog = page.getByRole('dialog', { name: /Read-only Trace/ })
  await traceDialog.waitFor()
  await traceDialog.getByText('list_workspace_files', { exact: true }).waitFor()
  await traceDialog.getByRole('button', { name: 'Close', exact: true }).first().click()

  // Check 390px narrow screen has no horizontal overflow
  await page.setViewportSize({ width: 390, height: 844 })
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  assert.equal(overflow, false, 'Evaluations page should not overflow horizontally at 390px')
})
