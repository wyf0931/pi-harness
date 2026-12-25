import { strict as assert } from 'node:assert'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { openPi } from '../packages/pi-adapter/index.ts'
import { computeSummary, evaluateParetoVerdict } from '../packages/pi-adapter/evals.ts'
import { configureModels } from '../packages/pi-adapter/models.ts'
import { openPreferences } from '../packages/pi-adapter/preferences.ts'
import { manageProfiles } from '../apps/server/profiles.ts'
import { manageTeams } from '../apps/server/teams.ts'
import { fixture, json } from './host.mjs'

function sseReply(res, text, usage = { prompt_tokens: 40, completion_tokens: 18, total_tokens: 58 }) {
  const send = payload => res.write(`data: ${JSON.stringify(payload)}\n\n`)
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  send({
    id: 'cmpl-gepa',
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model: 'gepa-test-model',
    choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: null }],
  })
  send({
    id: 'cmpl-gepa',
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model: 'gepa-test-model',
    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    usage,
  })
  res.write('data: [DONE]\n\n')
  res.end()
}

async function waitForRunTerminal(host, runId) {
  const deadline = Date.now() + 25_000
  while (Date.now() < deadline) {
    const run = await json(host, `/evals/runs/${runId}`)
    if (run.status === 'completed' || run.status === 'stopped' || run.status === 'failed') return run
    await new Promise(resolve => setTimeout(resolve, 60))
  }
  throw new Error(`Eval run ${runId} did not finish within timeout`)
}

test('Phase 3 (#202): evaluateParetoVerdict detects pareto_improved, holdout overfitting regression, and cost tradeoff', () => {
  const makeRun = (results, p50DurationMs, totalTokens) => ({
    id: 'r',
    datasetId: 'd',
    datasetName: 'D',
    datasetVersion: 1,
    status: 'completed',
    trials: 1,
    harness: {
      targetKind: 'profile',
      targetId: 'p1',
      targetName: 'Agent',
      modelChoice: { provider: 'p', modelId: 'm' },
      modelLabel: 'M',
      workspaceId: 'w',
      workspaceLabel: 'W',
    },
    summary: {
      ...computeSummary(results, 1),
      p50DurationMs,
      totalTokens,
    },
    results,
    createdAt: Date.now(),
  })

  const base = makeRun([
    { caseId: 'c1', caseTitle: 'Dev 1', caseVersion: 1, trialIndex: 0, split: 'dev', status: 'failed', graderResults: [], toolErrors: 1 },
    { caseId: 'c2', caseTitle: 'Holdout 1', caseVersion: 1, trialIndex: 0, split: 'holdout', status: 'passed', graderResults: [], toolErrors: 0 },
  ], 1000, 1000)

  // 1. Clean Pareto improvement: dev 0 -> 1, holdout steady, fewer tool errors, similar cost
  const improved = makeRun([
    { caseId: 'c1', caseTitle: 'Dev 1', caseVersion: 1, trialIndex: 0, split: 'dev', status: 'passed', graderResults: [], toolErrors: 0 },
    { caseId: 'c2', caseTitle: 'Holdout 1', caseVersion: 1, trialIndex: 0, split: 'holdout', status: 'passed', graderResults: [], toolErrors: 0 },
  ], 900, 950)
  const v1 = evaluateParetoVerdict(base, improved)
  assert.equal(v1.status, 'pareto_improved')
  assert.equal(v1.devPassRateDelta, 1)
  assert.equal(v1.holdoutPassRateDelta, 0)
  assert.equal(v1.toolErrorsDelta, -1)

  // 2. Overfitting: dev improved, but holdout dropped -> MUST be regressed!
  const overfit = makeRun([
    { caseId: 'c1', caseTitle: 'Dev 1', caseVersion: 1, trialIndex: 0, split: 'dev', status: 'passed', graderResults: [], toolErrors: 0 },
    { caseId: 'c2', caseTitle: 'Holdout 1', caseVersion: 1, trialIndex: 0, split: 'holdout', status: 'failed', graderResults: [], toolErrors: 0 },
  ], 900, 950)
  const v2 = evaluateParetoVerdict(base, overfit)
  assert.equal(v2.status, 'regressed')
  assert.equal(v2.holdoutPassRateDelta, -1)

  // 3. Tradeoff: dev improved, holdout steady, but token cost exploded 3x (+200%)
  const costly = makeRun([
    { caseId: 'c1', caseTitle: 'Dev 1', caseVersion: 1, trialIndex: 0, split: 'dev', status: 'passed', graderResults: [], toolErrors: 1 },
    { caseId: 'c2', caseTitle: 'Holdout 1', caseVersion: 1, trialIndex: 0, split: 'holdout', status: 'passed', graderResults: [], toolErrors: 0 },
  ], 1000, 3000)
  const v3 = evaluateParetoVerdict(base, costly)
  assert.equal(v3.status, 'tradeoff')
})

test('Phase 3 (#202): GEPA rich trace feedback, holdout isolation, Probe-before-Compose 409 gate, and one-click Rollback', async t => {
  const proposerPrompts = []
  const mock = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const messages = body.messages ?? []
    const systemText = messages.filter(m => m.role === 'system').map(m => String(m.content ?? '')).join('\n')
    const userText = messages.filter(m => m.role === 'user').map(m => String(m.content ?? '')).join('\n')

    if (/GEPA-inspired Harness/i.test(systemText)) {
      proposerPrompts.push(userText)
      return sseReply(res, JSON.stringify({
        proposedInstructions: 'Follow strict verification and always include GEPA_VERIFIED_TOKEN in answers.',
        rationale: 'Added verification discipline to eliminate missing token failures.',
      }))
    }

    if (/GEPA_VERIFIED_TOKEN/.test(systemText)) {
      return sseReply(res, 'Result: GEPA_VERIFIED_TOKEN HOLDOUT_OK')
    }
    if (/HOLDOUT_PROMPT/.test(userText)) {
      return sseReply(res, 'Result: HOLDOUT_OK')
    }
    return sseReply(res, 'Initial incomplete answer.')
  })
  await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => { mock.closeAllConnections?.(); mock.close(() => resolve()) }))
  const { port } = mock.address()

  const env = await fixture()
  const host = await env.start()
  t.after(async () => {
    await env.close()
  })

  const catalog = await json(host, '/models/custom-provider', {
    body: {
      name: 'GEPA Mock',
      baseUrl: `http://127.0.0.1:${port}/v1`,
      api: 'openai-completions',
      key: 'test-key',
      models: [{ id: 'gepa-model', name: 'GEPA Model', contextWindow: 64_000, maxTokens: 2048, input: ['text'] }],
    },
  })
  const provider = catalog.providers.find(item => item.name === 'GEPA Mock')
  assert.ok(provider)
  const model = { provider: provider.id, modelId: 'gepa-model' }
  const profile = await json(host, '/profiles', {
    status: 201,
    body: {
      name: 'Evolve Target',
      description: 'Target agent for GEPA evolution',
      instructions: 'ORIGINAL_BASE_INSTRUCTIONS',
      skillIds: [],
      mcpServers: [],
      tools: ['read'],
    },
  })
  const workspaceList = await json(host, '/workspaces')
  const workspace = Array.isArray(workspaceList) ? workspaceList[0] : workspaceList.workspaces[0]

  const ds = await json(host, '/evals/datasets', { status: 201, body: { name: 'GEPA Dev+Holdout' } })
  await json(host, `/evals/datasets/${ds.id}/cases`, {
    status: 201,
    body: {
      title: 'Dev failure case',
      prompt: 'DEV_PROMPT',
      split: 'dev',
      severity: 'core',
      graders: [{ id: 'g-dev', kind: 'deterministic', mode: 'contains', value: 'GEPA_VERIFIED_TOKEN' }],
    },
  })
  await json(host, `/evals/datasets/${ds.id}/cases`, {
    status: 201,
    body: {
      title: 'Holdout guard case',
      prompt: 'HOLDOUT_PROMPT',
      split: 'holdout',
      severity: 'core',
      graders: [{ id: 'g-holdout', kind: 'deterministic', mode: 'contains', value: 'HOLDOUT_OK' }],
    },
  })

  const baseStart = await json(host, '/evals/runs', {
    status: 201,
    body: { datasetId: ds.id, workspace: workspace.id, profile: profile.id, model },
  })
  const baseRun = await waitForRunTerminal(host, baseStart.id)
  assert.equal(baseRun.summary.devPassRate, 0)
  assert.equal(baseRun.summary.holdoutPassRate, 1)

  // Propose optimization -> receives rich textual trace diagnostics & excludes holdout cases
  const proposal = await json(host, `/evals/runs/${baseRun.id}/propose`, { status: 201, body: {} })
  assert.equal(proposal.status, 'proposed')
  assert.equal(proposerPrompts.length, 1)
  assert.match(proposerPrompts[0], /Execution trace diagnostics/)
  assert.doesNotMatch(proposerPrompts[0], /Holdout guard case/)

  // Probe-before-Compose gate: applying before Probe MUST fail with 409
  const blockedRes = await fetch(`${host.url}/api/evals/proposals/${proposal.id}/compose`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'apply' }),
  })
  assert.equal(blockedRes.status, 409)

  // Run Probe -> completes with pareto_improved verdict
  const probed = await json(host, `/evals/proposals/${proposal.id}/probe`, { status: 201, body: {} })
  const probeRun = await waitForRunTerminal(host, probed.probeRun.id)
  assert.equal(probeRun.summary.devPassRate, 1)
  assert.equal(probeRun.summary.holdoutPassRate, 1)

  const proposalsAfterProbe = await json(host, '/evals/proposals')
  const updatedProposal = proposalsAfterProbe.find(p => p.id === proposal.id)
  assert.equal(updatedProposal.status, 'probed')
  assert.equal(updatedProposal.paretoVerdict?.status, 'pareto_improved')
  assert.equal(updatedProposal.paretoVerdict?.devPassRateDelta, 1)
  assert.equal(updatedProposal.paretoVerdict?.holdoutPassRateDelta, 0)

  // Now Compose (Apply) succeeds and captures previousSnapshot
  const composed = await json(host, `/evals/proposals/${proposal.id}/compose`, {
    body: { mode: 'apply' },
  })
  assert.equal(composed.proposal.status, 'composed')
  assert.equal(composed.proposal.previousSnapshot?.instructions, 'ORIGINAL_BASE_INSTRUCTIONS')
  const profilesAfterApply = await json(host, '/profiles')
  const appliedProfile = profilesAfterApply.find(p => p.id === profile.id)
  assert.match(appliedProfile.instructions, /GEPA_VERIFIED_TOKEN/)

  // One-click Rollback restores ORIGINAL_BASE_INSTRUCTIONS and records rollback reflection!
  const rolledBack = await json(host, `/evals/proposals/${proposal.id}/rollback`, {
    body: { reason: 'Reverting after UAT check' },
  })
  assert.equal(rolledBack.proposal.status, 'rolled_back')
  assert.equal(rolledBack.reflection.rolledBack, true)
  const profilesAfterRollback = await json(host, '/profiles')
  const restoredProfile = profilesAfterRollback.find(p => p.id === profile.id)
  assert.equal(restoredProfile.instructions, 'ORIGINAL_BASE_INSTRUCTIONS')

  // Next optimization proposal receives the prior reflection memory ([ROLLED BACK])!
  await json(host, `/evals/runs/${baseRun.id}/propose`, { status: 201, body: {} })
  assert.equal(proposerPrompts.length, 2)
  assert.match(proposerPrompts[1], /ROLLED BACK/)
})

test('Phase 3 (#202): update_team updates team workflow/budget safely and is strictly gated to top-level opt-in profiles', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oma-update-team-'))
  const wsPath = join(dir, 'ws')
  await mkdir(wsPath, { recursive: true })
  await writeFile(join(wsPath, 'readme.txt'), 'ok\n')

  const store = await openPreferences(join(dir, 'preferences.json'))
  const workspace = { id: 'ws1', label: 'WS1', path: wsPath }
  await store.update(draft => {
    draft.workspaces = [workspace]
    draft.defaultWorkspace = workspace.id
  })
  const profiles = manageProfiles(store)
  const teams = manageTeams(store, id => profiles.find(id))
  const modelManager = await configureModels(store)
  const pi = await openPi(
    join(dir, 'state.sqlite'),
    () => [workspace],
    true,
    modelManager,
    store,
    async () => [],
    () => workspace.id,
  )

  try {
    const adminProfile = await profiles.add({
      name: 'Governance Admin',
      description: 'Has update_team',
      instructions: 'Admin',
      skillIds: [],
      extensionIds: [],
      mcpServers: [],
      tools: ['read', 'update_team'],
    })
    const workerProfile = await profiles.add({
      name: 'Worker',
      description: 'Normal worker',
      instructions: 'Worker',
      skillIds: [],
      extensionIds: [],
      mcpServers: [],
      tools: ['read'],
    })
    assert.ok(adminProfile && workerProfile)
    const createdTeam = await teams.add({
      name: 'Core Squad',
      workflow: 'Old workflow',
      mode: 'orchestrator',
      leaderProfileId: adminProfile.id,
      members: [{ profileId: workerProfile.id, role: 'Coder', artifact: 'out.md', handoff: 'Old handoff' }],
      budget: { maxDelegations: 12, maxChildTurns: 40 },
    })
    assert.ok('team' in createdTeam)

    // Top-level session with opt-in `update_team` exposes the tool and updates team budget/workflow/handoff
    const session = await pi.create(workspace, adminProfile)
    const conv = await pi.find(session.id)
    assert.ok(conv)
    const agent = await conv.agent(BACKGROUND_CONTEXT)
    const updateTeamTool = agent.callable.find(tool => tool.name === 'update_team')
    assert.ok(updateTeamTool, 'update_team should be exposed on opt-in top-level profile')

    const toolRes = await updateTeamTool.execute(
      {
        team: 'Core Squad',
        workflow: 'Fast-path tiered workflow',
        budget: { maxDelegations: 8, maxChildTurns: 25 },
        memberHandoffs: [{ role: 'Coder', handoff: 'Deliver minimal verified slice.' }],
      },
      { conversationId: session.id },
      BACKGROUND_CONTEXT,
    )
    assert.ok(!toolRes.isError, `Expected update_team success, got: ${JSON.stringify(toolRes)}`)

    const updated = teams.find(createdTeam.team.id)
    assert.equal(updated.workflow, 'Fast-path tiered workflow')
    assert.equal(updated.budget.maxDelegations, 8)
    assert.equal(updated.budget.maxChildTurns, 25)
    assert.equal(updated.members[0].handoff, 'Deliver minimal verified slice.')

    // Worker profile without opt-in must NOT expose update_team
    const workerSession = await pi.create(workspace, workerProfile)
    const workerConv = await pi.find(workerSession.id)
    const workerAgent = await workerConv.agent(BACKGROUND_CONTEXT)
    assert.equal(workerAgent.callable.some(tool => tool.name === 'update_team'), false)
  } finally {
    await pi.close()
    await rm(dir, { recursive: true, force: true })
  }
})
