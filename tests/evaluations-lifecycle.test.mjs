import { strict as assert } from 'node:assert'
import { once } from 'node:events'
import { access } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { fixture, json } from './host.mjs'

const origin = endpoint => 'http://127.0.0.1:' + endpoint.address().port

async function waitForRunTerminal(host, runId) {
  for (let attempt = 0; attempt < 250; attempt++) {
    const run = await json(host, `/evals/runs/${runId}`)
    if (run.status !== 'running' && run.status !== 'queued') return run
    await setTimeout(50)
  }
  throw new Error(`Eval run ${runId} did not finish in time`)
}

async function setupLifecycleFixture(t) {
  const work = await fixture()
  t.after(() => work.close())

  let chatCalls = 0
  let flakyCount = 0
  let lastHfAuth = ''

  const mockLlm = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    if (req.url !== '/v1/chat/completions') {
      res.writeHead(404).end(JSON.stringify({ error: 'Not found' }))
      return
    }
    chatCalls++
    const { model, messages } = body
    const sys = messages.find(m => m.role === 'system')?.content ?? ''
    const userMsg = messages.findLast(m => m.role === 'user')?.content ?? ''
    const last = messages.at(-1)

    let content = ''
    let toolCalls
    let finishReason = 'stop'

    if (sys.includes('objective AI agent evaluation judge')) {
      const ok = !userMsg.includes('WRONG_ANSWER')
      content = JSON.stringify({ passed: ok, score: ok ? 0.95 : 0.1, reason: ok ? 'Accurate response.' : 'Incorrect response.' })
    } else if (sys.includes('impartial pairwise evaluation judge')) {
      content = JSON.stringify({ winner: 'candidate', reason: 'Candidate response is more complete.' })
    } else if (sys.includes('Harness² Agent Harness Optimizer')) {
      content = JSON.stringify({
        proposedInstructions: 'Always include the exact token IMPROVED_OK in your final reply.',
        rationale: 'Added explicit formatting requirement to fix observed failure.',
      })
    } else if (last.role !== 'tool' && userMsg.includes('WRITE_ISOLATED_FILE')) {
      toolCalls = [{
        index: 0,
        id: `write-call-${chatCalls}`,
        type: 'function',
        function: {
          name: 'write',
          arguments: JSON.stringify({ path: 'eval-created.txt', content: 'isolated-ok\n' }),
        },
      }]
      finishReason = 'tool_calls'
    } else if (userMsg.includes('FLAKY_TASK')) {
      flakyCount++
      content = flakyCount === 2 ? 'WRONG_ANSWER' : 'FLAKY_PASS_OK'
    } else if (sys.includes('IMPROVED_OK')) {
      content = 'IMPROVED_OK verified answer.'
    } else if (userMsg.includes('NEEDS_IMPROVEMENT')) {
      content = 'WRONG_ANSWER incomplete'
    } else {
      content = 'Standard mock response: 42.'
    }

    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const delta = toolCalls ? { role: 'assistant', tool_calls: toolCalls } : { role: 'assistant', content }
    res.end(
      'data: ' + JSON.stringify({
        id: `chatcmpl-lc-${chatCalls}`,
        object: 'chat.completion.chunk',
        created: 1,
        model,
        choices: [{ index: 0, delta, finish_reason: finishReason }],
        usage: { prompt_tokens: 25, completion_tokens: 15, total_tokens: 40 },
      }) + '\n\ndata: [DONE]\n\n',
    )
  })
  mockLlm.listen(0, '127.0.0.1')
  await once(mockLlm, 'listening')
  t.after(() => { mockLlm.closeAllConnections(); mockLlm.close() })

  const mockHf = createServer((req, res) => {
    lastHfAuth = req.headers.authorization ?? ''
    const url = new URL(req.url, 'http://127.0.0.1')
    res.setHeader('content-type', 'application/json')
    if (url.pathname === '/splits') {
      res.end(JSON.stringify({
        splits: [
          { dataset: 'openai/gsm8k', config: 'main', split: 'test' },
          { dataset: 'openai/gsm8k', config: 'main', split: 'train' },
        ],
      }))
      return
    }
    if (url.pathname === '/rows') {
      res.end(JSON.stringify({
        features: [{ name: 'question' }, { name: 'answer' }],
        num_rows_total: 2,
        rows: [
          { row: { question: 'What is 20 + 22?', answer: '42' } },
          { row: { question: 'What is 6 * 7?', answer: '42' } },
        ],
      }))
      return
    }
    res.writeHead(404).end(JSON.stringify({ error: 'Not found' }))
  })
  mockHf.listen(0, '127.0.0.1')
  await once(mockHf, 'listening')
  t.after(() => { mockHf.closeAllConnections(); mockHf.close() })

  let host
  async function start() {
    host = await work.start({
      coding: true,
      providerEnv: {
        PI_HF_DATASETS_ORIGIN: origin(mockHf),
      },
    })
    return host
  }
  await start()

  const catalog = await json(host, '/models/custom-provider', {
    body: {
      name: 'Lifecycle Mock LLM',
      api: 'openai-completions',
      baseUrl: origin(mockLlm) + '/v1',
      models: [
        { id: 'agent-model', name: 'Agent Model', contextWindow: 8192, maxTokens: 512 },
        { id: 'judge-model', name: 'Judge Model', contextWindow: 8192, maxTokens: 512 },
      ],
    },
  })
  const providerId = catalog.providers.find(p => p.name === 'Lifecycle Mock LLM').id
  const agentModel = { provider: providerId, modelId: 'agent-model' }
  const judgeModel = { provider: providerId, modelId: 'judge-model' }
  const [workspace] = await json(host, '/workspaces')
  const profiles = await json(host, '/profiles')

  return {
    get host() { return host },
    get chatCalls() { return chatCalls },
    get lastHfAuth() { return lastHfAuth },
    work,
    start,
    agentModel,
    judgeModel,
    workspace,
    defaultProfile: profiles[0],
  }
}

test('#94 HF Hub + JSONL/CSV + #96 Independent Judge & Budget Guardrails', async t => {
  const env = await setupLifecycleFixture(t)

  // Configure independent Chat Judge Model & HF token (verify token is never echoed back)
  const settings = await json(env.host, '/evals/settings', {
    body: { defaultJudgeModel: env.judgeModel, hfToken: 'hf_secret_fixture_token' },
  })
  assert.equal(settings.hfTokenConfigured, true)
  assert.equal(settings.defaultJudgeModel.modelId, 'judge-model')
  assert.equal('hfToken' in settings, false)

  // #94 Templates, HF splits, preview, import
  const templates = await json(env.host, '/evals/templates')
  assert.ok(templates.some(tpl => tpl.id === 'gsm8k'))
  const splits = await json(env.host, '/evals/hf/splits', { body: { dataset: 'openai/gsm8k' } })
  assert.equal(splits.length, 2)
  assert.equal(env.lastHfAuth, 'Bearer hf_secret_fixture_token')

  const preview = await json(env.host, '/evals/hf/preview', {
    body: { dataset: 'openai/gsm8k', config: 'main', split: 'test', offset: 0, length: 5 },
  })
  assert.deepEqual(preview.columns, ['question', 'answer'])
  assert.equal(preview.rows.length, 2)

  const hfImported = await json(env.host, '/evals/hf/import', {
    status: 201,
    body: {
      dataset: 'openai/gsm8k',
      config: 'main',
      split: 'test',
      limit: 2,
      newDatasetName: 'GSM8K Sample',
      mapping: { prompt: 'question', expectedOutput: 'answer' },
      defaultGraders: [{
        id: 'judge-1',
        kind: 'llm_judge',
        judgeType: 'bool',
        instructions: 'Verify the final answer is 42.',
        criteria: { true: 'Correct', false: 'Incorrect' },
      }],
    },
  })
  assert.equal(hfImported.importedCount, 2)
  const datasetId = hfImported.dataset.id

  // JSONL import & export
  const jsonlImported = await json(env.host, `/evals/datasets/${datasetId}/import`, {
    status: 201,
    body: {
      format: 'jsonl',
      content: '{"title":"Extra JSONL","prompt":"Third question","expectedOutput":"42"}\n',
      mapping: { title: 'title', prompt: 'prompt', expectedOutput: 'expectedOutput' },
    },
  })
  assert.equal(jsonlImported.importedCount, 1)

  const exportRes = await fetch(`${env.host.url}/api/evals/datasets/${datasetId}/export?format=csv`)
  assert.equal(exportRes.status, 200)
  const csvText = await exportRes.text()
  assert.match(csvText, /Extra JSONL/)

  // #96 Run with Independent Chat Judge Model -> should pass using judge-model!
  const started = await json(env.host, '/evals/runs', {
    status: 201,
    body: {
      datasetId,
      workspace: env.workspace.id,
      profile: env.defaultProfile.id,
      model: env.agentModel,
    },
  })
  const run = await waitForRunTerminal(env.host, started.id)
  assert.equal(run.status, 'completed')
  // 2 HF cases have llm_judge graders (passed); 1 JSONL case has 0 graders (honestly marked incomplete, #201)
  assert.equal(run.summary.passed, 2)
  assert.equal(run.summary.incomplete, 1)
  assert.ok((run.summary.judgeTokens ?? 0) > 0, 'judge tokens tracked separately from agent tokens')
  assert.equal(run.results[0].graderResults[0].status, 'passed')
  assert.equal(run.results[0].graderResults[0].usage.model, 'judge-model')

  // #96 Budget guardrail: set maxTotalTokens=20 on 3-case dataset -> stops after case 1!
  const budgeted = await json(env.host, '/evals/runs', {
    status: 201,
    body: {
      datasetId,
      workspace: env.workspace.id,
      profile: env.defaultProfile.id,
      model: env.agentModel,
      budget: { maxTotalTokens: 20, maxConcurrency: 1 },
    },
  })
  const stoppedRun = await waitForRunTerminal(env.host, budgeted.id)
  assert.equal(stoppedRun.status, 'stopped')
  assert.match(stoppedRun.budgetExceededReason, /Token budget reached/)
  assert.equal(stoppedRun.summary.passed, 1)
  assert.equal(stoppedRun.summary.stopped, 2)
})

test('#95 pass@k/pass^k + Matrix + Grader Library + #97 Isolation/Outcome/Human Calibration', async t => {
  const env = await setupLifecycleFixture(t)

  // #95 Reusable Grader preset
  const preset = await json(env.host, '/evals/graders', {
    status: 201,
    body: {
      name: 'Contains OK',
      grader: { id: 'p-1', kind: 'deterministic', mode: 'contains', value: 'FLAKY_PASS_OK' },
    },
  })
  const presets = await json(env.host, '/evals/graders')
  assert.equal(presets.length, 1)
  assert.equal(presets[0].id, preset.id)

  // #95 Flaky case with trials=3 -> pass@3 = 1.0, pass^3 = 0.0
  const ds = await json(env.host, '/evals/datasets', { status: 201, body: { name: 'Reliability Suite' } })
  const flakyCase = await json(env.host, `/evals/datasets/${ds.id}/cases`, {
    status: 201,
    body: {
      title: 'Flaky behavior',
      prompt: 'FLAKY_TASK',
      graders: [{ id: 'g-1', kind: 'deterministic', mode: 'contains', value: 'FLAKY_PASS_OK' }],
    },
  })
  const started = await json(env.host, '/evals/runs', {
    status: 201,
    body: {
      datasetId: ds.id,
      workspace: env.workspace.id,
      profile: env.defaultProfile.id,
      model: env.agentModel,
      trials: 3,
    },
  })
  const run = await waitForRunTerminal(env.host, started.id)
  assert.equal(run.status, 'completed')
  assert.equal(run.summary.passAtK, 1)
  assert.equal(run.summary.passPowK, 0)
  assert.ok(run.summary.p50DurationMs !== undefined)

  // #97 Human Review Override & Judge Agreement Calibration
  const reviewed = await json(env.host, `/evals/runs/${run.id}/cases/${flakyCase.id}/review`, {
    body: { trialIndex: 0, verdict: 'passed', note: 'Verified manually' },
  })
  assert.equal(reviewed.summary.humanReviewed, 1)
  assert.equal(reviewed.summary.humanJudgeAgreement, 1)

  // #97 Workspace isolation ('temp_copy') + Outcome Grader: real workspace stays clean!
  const isoDs = await json(env.host, '/evals/datasets', { status: 201, body: { name: 'Isolation Suite' } })
  await json(env.host, `/evals/datasets/${isoDs.id}/cases`, {
    status: 201,
    body: {
      title: 'Write isolated file',
      prompt: 'WRITE_ISOLATED_FILE',
      graders: [{
        id: 'out-1',
        kind: 'outcome',
        filesExist: ['eval-created.txt'],
        fileContains: [{ path: 'eval-created.txt', text: 'isolated-ok' }],
        command: 'test -f eval-created.txt',
      }],
    },
  })
  const isoStart = await json(env.host, '/evals/runs', {
    status: 201,
    body: {
      datasetId: isoDs.id,
      workspace: env.workspace.id,
      profile: env.defaultProfile.id,
      model: env.agentModel,
      isolation: 'temp_copy',
    },
  })
  const isoRun = await waitForRunTerminal(env.host, isoStart.id)
  assert.equal(isoRun.status, 'completed')
  assert.equal(isoRun.summary.passed, 1)
  // Real workspace must NOT have eval-created.txt!
  await assert.rejects(() => access(join(env.work.paths[0], 'eval-created.txt')))

  // #95 Matrix launch (2 profiles x 1 model)
  const secondProfile = await json(env.host, '/profiles', {
    status: 201,
    body: { name: 'Alt Profile', description: '', instructions: 'Be concise.', skillIds: [], mcpServers: [] },
  })
  const matrix = await json(env.host, '/evals/matrix', {
    status: 201,
    body: {
      datasetId: isoDs.id,
      workspace: env.workspace.id,
      targets: [
        { kind: 'profile', id: env.defaultProfile.id },
        { kind: 'profile', id: secondProfile.id },
      ],
      models: [env.agentModel],
      isolation: 'temp_copy',
    },
  })
  assert.equal(matrix.runs.length, 2)
  assert.equal(matrix.runs[0].matrixId, matrix.matrix.id)
  await Promise.all(matrix.runs.map(r => waitForRunTerminal(env.host, r.id)))
})

test('#91 Baselines & Compare + #98 Harness² Propose-Probe-Compose + Chrome 4-tab UI', async t => {
  const env = await setupLifecycleFixture(t)

  const ds = await json(env.host, '/evals/datasets', { status: 201, body: { name: 'Harness2 Suite' } })
  const c1 = await json(env.host, `/evals/datasets/${ds.id}/cases`, {
    status: 201,
    body: {
      title: 'Requires IMPROVED_OK',
      prompt: 'NEEDS_IMPROVEMENT',
      graders: [{ id: 'g-imp', kind: 'deterministic', mode: 'contains', value: 'IMPROVED_OK' }],
    },
  })

  // 1. Run baseline (fails because instructions don't mention IMPROVED_OK)
  const baseStart = await json(env.host, '/evals/runs', {
    status: 201,
    body: {
      datasetId: ds.id,
      workspace: env.workspace.id,
      profile: env.defaultProfile.id,
      model: env.agentModel,
    },
  })
  const baseRun = await waitForRunTerminal(env.host, baseStart.id)
  assert.equal(baseRun.summary.passed, 0)
  assert.equal(baseRun.summary.failed, 1)

  // #91 Set baseline
  const baselines = await json(env.host, `/evals/datasets/${ds.id}/baseline`, { body: { runId: baseRun.id } })
  assert.equal(baselines.length, 1)

  // #98 Propose -> Probe -> Compose!
  const proposal = await json(env.host, `/evals/runs/${baseRun.id}/propose`, { status: 201, body: {} })
  assert.equal(proposal.status, 'proposed')
  assert.match(proposal.proposedInstructions, /IMPROVED_OK/)

  const probed = await json(env.host, `/evals/proposals/${proposal.id}/probe`, { status: 201, body: {} })
  const probeRun = await waitForRunTerminal(env.host, probed.probeRun.id)
  assert.equal(probeRun.status, 'completed')
  assert.equal(probeRun.summary.passed, 1)

  // #91 Compare baseRun vs probeRun (zero model calls!)
  const callsBeforeCompare = env.chatCalls
  const cmp = await json(env.host, `/evals/compare?base=${baseRun.id}&candidate=${probeRun.id}`)
  assert.equal(env.chatCalls, callsBeforeCompare)
  assert.equal(cmp.comparable, true)
  assert.equal(cmp.summary.improved, 1)
  assert.equal(cmp.summary.passRateDelta, 1)
  assert.ok(cmp.harnessDiff.some(d => d.field === 'Instructions'))

  // #91 Pairwise Judge
  const pw = await json(env.host, '/evals/compare/pairwise', {
    body: { baseRunId: baseRun.id, candidateRunId: probeRun.id, caseId: c1.id, judgeModel: env.judgeModel },
  })
  assert.equal(pw.winner, 'candidate')

  // #91 Comparability check after case mutation
  await json(env.host, `/evals/datasets/${ds.id}/cases/${c1.id}`, {
    body: { title: 'Requires IMPROVED_OK (v2)', prompt: 'NEEDS_IMPROVEMENT v2', graders: c1.graders },
  })
  const v2Start = await json(env.host, '/evals/runs', {
    status: 201,
    body: { datasetId: ds.id, workspace: env.workspace.id, profile: env.defaultProfile.id, model: env.agentModel },
  })
  const v2Run = await waitForRunTerminal(env.host, v2Start.id)
  const incomp = await json(env.host, `/evals/compare?base=${baseRun.id}&candidate=${v2Run.id}`)
  assert.equal(incomp.comparable, false)
  assert.ok(incomp.incomparableReasons.length > 0)

  // #98 Compose as new Profile & verify Reflection Log persists across Host restart
  const composed = await json(env.host, `/evals/proposals/${proposal.id}/compose`, {
    body: { mode: 'save_new', newProfileName: 'Harness2 Optimized Profile' },
  })
  assert.equal(composed.proposal.status, 'composed')
  assert.equal(composed.reflection.passRateDelta, 1)

  await env.host.stop()
  await env.start()
  const reflections = await json(env.host, '/evals/reflections')
  assert.equal(reflections.length, 1)
  const profilesAfter = await json(env.host, '/profiles')
  assert.ok(profilesAfter.some(p => p.name === 'Harness2 Optimized Profile'))

  // Chrome 4-tab UI smoke test (Datasets, Runs, Compare, Graders + Eval Settings + 390px)
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.addInitScript(() => localStorage.setItem('ohmyagent.enabled-ui-plugins', 'developer-tools'))
  await page.goto(env.host.url)

  await page.getByRole('button', { name: 'Evaluations' }).click()
  await page.getByRole('tab', { name: /Compare/ }).click()
  await page.getByRole('heading', { name: 'Harness² Optimization Proposals' }).waitFor()
  await page.getByRole('tab', { name: /Graders/ }).click()
  await page.getByRole('heading', { name: 'No reusable grader presets yet' }).waitFor()
  await page.getByRole('button', { name: 'Eval settings' }).click()
  await page.getByRole('dialog', { name: 'Evaluation settings' }).waitFor()
  await page.getByRole('button', { name: 'Cancel' }).click()

  await page.setViewportSize({ width: 390, height: 844 })
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  assert.equal(overflow, false, 'Evaluations 4-tab UI must not overflow horizontally at 390px')
})
