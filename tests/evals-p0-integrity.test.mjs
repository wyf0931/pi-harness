import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { computeSummary, datasetRequiresIsolation } from '../packages/pi-adapter/evals.ts'
import { fixture, json } from './host.mjs'

function sseReply(response, model, content, usage) {
  const frame = (part, reason, extra = {}) => 'data: ' + JSON.stringify({
    id: 'fixture-' + randomUUID(),
    object: 'chat.completion.chunk',
    model,
    choices: [{ index: 0, delta: part, finish_reason: reason }],
    ...extra,
  }) + '\n\n'
  response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' })
  response.end(
    frame({ role: 'assistant', content }, null) +
    frame({}, 'stop', usage ? { usage } : {}) +
    'data: [DONE]\n\n',
  )
}

async function waitRun(host, runId, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const run = await json(host, `/evals/runs/${runId}`)
    if (run.status !== 'running' && run.status !== 'queued') return run
    await new Promise(resolve => setTimeout(resolve, 120))
  }
  throw new Error(`Timed out waiting for eval run ${runId}`)
}

test('Phase 2 (#201): computeSummary excludes incomplete/error/stopped from passRate and separates judgeTokens', () => {
  const summary = computeSummary([
    { caseId: 'c1', caseTitle: 'Pass', caseVersion: 1, trialIndex: 0, status: 'passed', totalTokens: 100, judgeTokens: 30, graderResults: [] },
    { caseId: 'c2', caseTitle: 'Fail', caseVersion: 1, trialIndex: 0, status: 'failed', totalTokens: 120, judgeTokens: 25, graderResults: [] },
    { caseId: 'c3', caseTitle: 'Incomplete', caseVersion: 1, trialIndex: 0, status: 'incomplete', totalTokens: 80, graderResults: [], humanReview: { verdict: 'failed', reviewedAt: 1 } },
    { caseId: 'c4', caseTitle: 'Error', caseVersion: 1, trialIndex: 0, status: 'error', totalTokens: 50, graderResults: [], humanReview: { verdict: 'failed', reviewedAt: 1 } },
    { caseId: 'c5', caseTitle: 'Stopped', caseVersion: 1, trialIndex: 0, status: 'stopped', graderResults: [] },
  ], 1)

  // Evaluated cases with passed/failed (including human overrides on c3/c4): c1 passed, c2/c3/c4 failed -> 1/4 = 0.25
  assert.equal(summary.passed, 1)
  assert.equal(summary.failed, 3)
  assert.equal(summary.passRate, 0.25)
  // Agent tokens must exclude judgeTokens (100 + 120 + 80 + 50 = 350), judgeTokens = 55
  assert.equal(summary.totalTokens, 350)
  assert.equal(summary.judgeTokens, 55)
  // humanJudgeAgreement must ignore c3(incomplete) and c4(error) since neither had a valid automated passed/failed verdict
  assert.equal(summary.humanReviewed, undefined)

  // Without human overrides, c3(incomplete) + c4(error) + c5(stopped) are excluded from passRate denominator (1 / 2 = 0.5)
  const noReview = computeSummary([
    { caseId: 'c1', caseTitle: 'Pass', caseVersion: 1, trialIndex: 0, status: 'passed', graderResults: [] },
    { caseId: 'c2', caseTitle: 'Fail', caseVersion: 1, trialIndex: 0, status: 'failed', graderResults: [] },
    { caseId: 'c3', caseTitle: 'Incomplete', caseVersion: 1, trialIndex: 0, status: 'incomplete', graderResults: [] },
    { caseId: 'c4', caseTitle: 'Error', caseVersion: 1, trialIndex: 0, status: 'error', graderResults: [] },
  ], 1)
  assert.equal(noReview.incomplete, 1)
  assert.equal(noReview.passRate, 0.5)

  assert.equal(datasetRequiresIsolation({ cases: [{ id: '1', title: 't', version: 1, prompt: 'p', graders: [{ id: 'g', kind: 'deterministic', mode: 'contains', value: 'ok' }], createdAt: 1, updatedAt: 1 }] }), false)
  assert.equal(datasetRequiresIsolation({ cases: [{ id: '1', title: 't', version: 1, prompt: 'p', graders: [{ id: 'g', kind: 'outcome', filesExist: ['a.txt'] }], createdAt: 1, updatedAt: 1 }] }), true)
  assert.equal(datasetRequiresIsolation({ cases: [{ id: '1', title: 't', version: 1, prompt: 'p', graders: [{ id: 'g', kind: 'deterministic', mode: 'command', value: 'true' }], createdAt: 1, updatedAt: 1 }] }), true)
})

test('Phase 2 (#201): zero-grader marks incomplete, safe temp_copy default isolation, and case-intersection compareRuns survive added cases', { timeout: 60_000 }, async () => {
  const temporary = await fixture()
  let replyCount = 0

  const endpoint = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, model } = JSON.parse(Buffer.concat(chunks))
    const userText = String(messages.findLast(m => m.role === 'user')?.content ?? '')
    replyCount += 1
    if (userText.includes('FLAKY_CASE')) {
      // First run (trials=2): 1 pass, 1 fail; Second run (trials=2): 2 pass
      const text = replyCount === 2 ? 'WRONG' : 'EXPECTED_OK'
      return sseReply(response, model, text, { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 })
    }
    return sseReply(response, model, 'EXPECTED_OK', { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 })
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')

  try {
    const host = await temporary.start()
    const catalog = await json(host, '/models/custom-provider', {
      body: {
        name: 'Eval P0 Mock',
        api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`,
        models: [{ id: 'mock-p0', name: 'Mock P0', contextWindow: 8192, maxTokens: 512 }],
      },
    })
    const provider = catalog.providers.find(item => item.name === 'Eval P0 Mock').id
    const model = { provider, modelId: 'mock-p0' }
    const { workspaces } = await json(host, '/settings')

    // 1. Zero-grader case MUST end as incomplete (NOT passed!)
    const dsZero = await json(host, '/evals/datasets', { status: 201, body: { name: 'Zero Grader DS', description: '' } })
    await json(host, `/evals/datasets/${dsZero.id}/cases`, {
      status: 201,
      body: { title: 'No Grader', prompt: 'Hello', graders: [] },
    })
    const runZero = await json(host, '/evals/runs', {
      status: 201,
      body: { datasetId: dsZero.id, workspace: workspaces[0].id, model },
    })
    const doneZero = await waitRun(host, runZero.id)
    assert.equal(doneZero.results[0].status, 'incomplete', 'zero graders must mark incomplete, never passed')
    assert.equal(doneZero.summary.passed, 0)
    assert.equal(doneZero.summary.incomplete, 1)

    // 2. Dataset with outcome grader automatically defaults to temp_copy isolation
    const dsOut = await json(host, '/evals/datasets', { status: 201, body: { name: 'Outcome Isolation DS', description: '' } })
    await json(host, `/evals/datasets/${dsOut.id}/cases`, {
      status: 201,
      body: { title: 'Side Effect Case', prompt: 'Check', graders: [{ id: 'g1', kind: 'outcome', command: 'true' }] },
    })
    const runOut = await json(host, '/evals/runs', {
      status: 201,
      body: { datasetId: dsOut.id, workspace: workspaces[0].id, model },
    })
    assert.equal(runOut.isolation, 'temp_copy', 'outcome dataset must default to temp_copy isolation')
    await waitRun(host, runOut.id)

    // 3. Multi-trial compareRuns detects 50% -> 100% improvement AND stays comparable when a new case is added
    const dsCmp = await json(host, '/evals/datasets', { status: 201, body: { name: 'Compare Multi-Trial DS', description: '' } })
    await json(host, `/evals/datasets/${dsCmp.id}/cases`, {
      status: 201,
      body: {
        title: 'Flaky Case',
        prompt: 'FLAKY_CASE',
        graders: [{ id: 'g_flaky', kind: 'deterministic', mode: 'contains', value: 'EXPECTED_OK' }],
      },
    })
    replyCount = 0
    const baseRun = await json(host, '/evals/runs', {
      status: 201,
      body: { datasetId: dsCmp.id, workspace: workspaces[0].id, model, trials: 2 },
    })
    await waitRun(host, baseRun.id)

    // Add a brand-new case to dataset (bumps datasetVersion from v2 -> v3)
    await json(host, `/evals/datasets/${dsCmp.id}/cases`, {
      status: 201,
      body: {
        title: 'Added Case',
        prompt: 'NEW_CASE',
        graders: [{ id: 'g_new', kind: 'deterministic', mode: 'contains', value: 'EXPECTED_OK' }],
      },
    })
    const candRun = await json(host, '/evals/runs', {
      status: 201,
      body: { datasetId: dsCmp.id, workspace: workspaces[0].id, model, trials: 2 },
    })
    await waitRun(host, candRun.id)

    const cmp = await json(host, `/evals/compare?base=${baseRun.id}&candidate=${candRun.id}`)
    assert.equal(cmp.comparable, true, 'adding a new case must not invalidate baseline comparison on common cases')
    assert.equal(cmp.summary.commonCases, 1)
    assert.equal(cmp.summary.addedCases, 1)
    assert.equal(cmp.summary.improved, 1, 'multi-trial pass rate 0.5 -> 1.0 must register as improved')
    const flakyCmp = cmp.cases.find(c => c.caseTitle === 'Flaky Case')
    assert.equal(flakyCmp.base.passRate, 0.5)
    assert.equal(flakyCmp.candidate.passRate, 1)
  } finally {
    endpoint.closeAllConnections()
    endpoint.close()
    await temporary.close()
  }
})
