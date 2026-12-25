import { randomUUID } from 'node:crypto'
import { create as contentDisposition } from 'content-disposition'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { DEFAULT_PROFILE_ID } from '../../packages/protocol/index.ts'
import type { EvalCaseInput, EvalGrader, EvalHarnessSnapshot } from '../../packages/protocol/index.ts'
import {
  EVAL_BENCHMARK_TEMPLATES,
  exportDatasetContent,
  fieldToString,
  listHfSplits,
  parseEvalImportRows,
  previewHfRows,
} from '../../packages/pi-adapter/eval-datasets.ts'
import type { EvalManager } from '../../packages/pi-adapter/evals.ts'
import { snapshotProfile, snapshotTeam } from '../../packages/pi-adapter/governance-log.ts'
import type { GovernanceLog } from '../../packages/pi-adapter/governance-log.ts'
import type { ModelManager } from '../../packages/pi-adapter/models.ts'
import type { PreferenceStore } from '../../packages/pi-adapter/preferences.ts'
import type { manageProfiles } from './profiles.ts'
import type { manageTeams } from './teams.ts'
import type { manageWorkspaces } from './workspaces.ts'

const idParam = z.object({ id: z.uuid() })
const caseParams = z.object({ id: z.uuid(), caseId: z.uuid() })
const modelChoice = z.object({ provider: z.string().min(1).max(64), modelId: z.string().min(1).max(240) })

const deterministicGrader = z.object({
  id: z.string().max(120).optional().transform(v => v || randomUUID()),
  kind: z.literal('deterministic'),
  name: z.string().trim().max(96).optional(),
  mode: z.enum(['contains', 'not_contains', 'regex', 'json_schema', 'command']),
  value: z.string().min(1).max(16_000),
  caseSensitive: z.boolean().optional(),
  timeoutMs: z.number().int().min(500).max(60_000).optional(),
})

const trajectoryGrader = z.object({
  id: z.string().max(120).optional().transform(v => v || randomUUID()),
  kind: z.literal('trajectory'),
  name: z.string().trim().max(96).optional(),
  requiredTools: z.array(z.string().trim().min(1).max(120)).max(30).optional(),
  forbiddenTools: z.array(z.string().trim().min(1).max(120)).max(30).optional(),
  zeroToolErrors: z.boolean().optional(),
  maxTurns: z.number().int().min(1).max(200).optional(),
  maxDurationMs: z.number().int().min(100).max(3_600_000).optional(),
  maxTotalTokens: z.number().int().min(1).max(10_000_000).optional(),
})

const outcomeGrader = z.object({
  id: z.string().max(120).optional().transform(v => v || randomUUID()),
  kind: z.literal('outcome'),
  name: z.string().trim().max(96).optional(),
  filesExist: z.array(z.string().trim().min(1).max(260)).max(30).optional(),
  fileContains: z.array(z.object({
    path: z.string().trim().min(1).max(260),
    text: z.string().min(1).max(4000),
  })).max(30).optional(),
  command: z.string().trim().max(4000).optional(),
  timeoutMs: z.number().int().min(500).max(60_000).optional(),
})

const judgeInstructions = z.string().trim().min(1).max(2_000)
const judgeBoolGrader = z.object({
  id: z.string().max(120).optional().transform(v => v || randomUUID()),
  kind: z.literal('llm_judge'),
  name: z.string().trim().max(96).optional(),
  instructions: judgeInstructions,
  judgeType: z.literal('bool'),
  criteria: z.object({ true: judgeInstructions, false: judgeInstructions }),
  judgeModel: modelChoice.optional(),
})
const judgeScoreGrader = z.object({
  id: z.string().max(120).optional().transform(v => v || randomUUID()),
  kind: z.literal('llm_judge'),
  name: z.string().trim().max(96).optional(),
  instructions: judgeInstructions,
  judgeType: z.literal('score'),
  criteria: z.array(judgeInstructions).min(2).max(20),
  minScore: z.number().min(0).max(1).optional(),
  judgeModel: modelChoice.optional(),
})
const judgeChoiceGrader = z.object({
  id: z.string().max(120).optional().transform(v => v || randomUUID()),
  kind: z.literal('llm_judge'),
  name: z.string().trim().max(96).optional(),
  instructions: judgeInstructions,
  judgeType: z.literal('choice'),
  criteria: z.record(z.string().min(1).max(80), judgeInstructions)
    .refine(v => Object.keys(v).length >= 2 && Object.keys(v).length <= 20, 'Choice criteria requires 2–20 options.'),
  passingChoices: z.array(z.string().min(1).max(80)).min(1).max(20),
  judgeModel: modelChoice.optional(),
})

const evalGrader = z.union([
  deterministicGrader,
  trajectoryGrader,
  outcomeGrader,
  judgeBoolGrader,
  judgeScoreGrader,
  judgeChoiceGrader,
]) satisfies z.ZodType<EvalGrader>

const datasetInput = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).optional(),
})

const caseSource = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('manual') }),
  z.object({
    kind: z.literal('trace'),
    sessionId: z.number().int().positive(),
    runId: z.string().max(120).optional(),
    messageId: z.string().max(120).optional(),
    vote: z.enum(['up', 'down']).optional(),
  }),
  z.object({ kind: z.literal('import'), origin: z.string().min(1).max(500) }),
])

const caseInput = z.object({
  title: z.string().trim().min(1).max(160),
  prompt: z.string().trim().min(1).max(64_000),
  context: z.string().trim().max(32_000).optional(),
  expectedOutput: z.string().trim().max(32_000).optional(),
  graders: z.array(evalGrader).max(20).default([]),
  source: caseSource.optional(),
  split: z.enum(['dev', 'holdout']).optional(),
  severity: z.enum(['core', 'normal']).optional(),
})

const importFromSessionInput = z.object({
  sessionId: z.number().int().positive(),
  messageId: z.string().regex(/^[1-9]\d*:(?:0|[1-9]\d*)$/).optional(),
  runId: z.string().max(120).optional(),
  title: z.string().trim().min(1).max(160).optional(),
  graders: z.array(evalGrader).max(20).optional(),
})

const isolationMode = z.enum(['none', 'temp_copy', 'git_worktree'])
const budgetInput = z.object({
  maxTotalTokens: z.number().int().positive().optional(),
  maxDurationMs: z.number().int().positive().optional(),
  maxCostUsd: z.number().positive().optional(),
  maxConcurrency: z.number().int().min(1).max(4).optional(),
})

const runInput = z.object({
  datasetId: z.uuid(),
  workspace: z.string().min(1).max(64),
  profile: z.string().min(1).max(64).optional(),
  team: z.uuid().optional(),
  model: modelChoice.optional(),
  judgeModel: modelChoice.optional(),
  trials: z.number().int().min(1).max(10).optional(),
  isolation: isolationMode.optional(),
  budget: budgetInput.optional(),
  instructionsOverride: z.string().trim().max(32_000).optional(),
})

const mappingSchema = z.object({
  prompt: z.string().trim().min(1).max(120),
  title: z.string().trim().max(120).optional(),
  context: z.string().trim().max(120).optional(),
  expectedOutput: z.string().trim().max(120).optional(),
})

export function registerEvals(
  server: FastifyInstance,
  deps: {
    evals: EvalManager
    governanceLog?: GovernanceLog
    preferences: PreferenceStore
    workspaces: Awaited<ReturnType<typeof manageWorkspaces>>
    profiles: ReturnType<typeof manageProfiles>
    teams: ReturnType<typeof manageTeams>
    models: ModelManager
    feedbackCandidates: () => Promise<import('../../packages/protocol/index.ts').EvalFeedbackCandidate[]>
    extractCaseFromSession: (sessionId: number, options?: { messageId?: string; runId?: string }) => Promise<{
      sessionTitle: string
      prompt: string
      output: string
      vote?: 'up' | 'down'
      messageId?: string
      runId?: string
      toolsUsed: string[]
    } | undefined>
  },
) {
  const { evals, governanceLog, preferences, workspaces, profiles, teams, models } = deps

  function buildHarnessSnapshot(
    workspace: { id: string; label: string },
    chosenModel: { provider: string; modelId: string },
    target: { profile?: string; team?: string; instructionsOverride?: string },
  ): EvalHarnessSnapshot | { error: string } {
    if (target.team) {
      const team = teams.find(target.team)
      const resolved = team && teams.resolve(team)
      if (!team || !resolved) return { error: 'Selected team is unavailable.' }
      return {
        targetKind: 'team',
        targetId: team.id,
        targetName: team.name,
        modelChoice: chosenModel,
        modelLabel: models.label(chosenModel),
        workspaceId: workspace.id,
        workspaceLabel: workspace.label,
        instructions: target.instructionsOverride ?? team.workflow,
        ...(team.budget ? { budget: { ...team.budget } } : {}),
      }
    }
    const profile = profiles.find(target.profile ?? DEFAULT_PROFILE_ID)
    if (!profile) return { error: 'Selected profile is unavailable.' }
    return {
      targetKind: 'profile',
      targetId: profile.id,
      targetName: profile.name,
      modelChoice: chosenModel,
      modelLabel: models.label(chosenModel),
      workspaceId: workspace.id,
      workspaceLabel: workspace.label,
      instructions: target.instructionsOverride ?? profile.instructions,
      tools: profile.tools ? [...profile.tools] : undefined,
      skillIds: [...profile.skillIds],
      extensionIds: profile.extensionIds ? [...profile.extensionIds] : undefined,
      mcpServers: [...profile.mcpServers],
    }
  }

  // #96 Eval Settings (default judge model & HF token)
  server.get('/api/evals/settings', async (_request, reply) => {
    const saved = preferences.read().evalSettings
    reply.header('Cache-Control', 'no-store')
    return {
      defaultJudgeModel: saved?.defaultJudgeModel,
      hfTokenConfigured: Boolean(saved?.hfToken),
    }
  })

  server.post('/api/evals/settings', async (request, reply) => {
    const body = z.object({
      defaultJudgeModel: modelChoice.nullable().optional(),
      hfToken: z.string().max(4096).nullable().optional(),
    }).parse(request.body)
    if (body.defaultJudgeModel && !await models.available(body.defaultJudgeModel)) {
      return reply.code(400).send({ error: 'Selected default judge model is unavailable.' })
    }
    await preferences.update(draft => {
      draft.evalSettings ??= {}
      if (body.defaultJudgeModel === null) delete draft.evalSettings.defaultJudgeModel
      else if (body.defaultJudgeModel) draft.evalSettings.defaultJudgeModel = body.defaultJudgeModel
      if (body.hfToken === null) delete draft.evalSettings.hfToken
      else if (typeof body.hfToken === 'string' && body.hfToken.trim()) draft.evalSettings.hfToken = body.hfToken.trim()
    })
    const saved = preferences.read().evalSettings
    reply.header('Cache-Control', 'no-store')
    return {
      defaultJudgeModel: saved?.defaultJudgeModel,
      hfTokenConfigured: Boolean(saved?.hfToken),
    }
  })

  // Datasets CRUD
  server.get('/api/evals/datasets', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store')
    return evals.listDatasets()
  })

  server.get('/api/evals/datasets/:id', async (request, reply) => {
    const { id } = idParam.parse(request.params)
    const dataset = await evals.getDataset(id)
    if (!dataset) return reply.code(404).send({ error: 'Eval dataset not found.' })
    reply.header('Cache-Control', 'no-store')
    return dataset
  })

  server.post('/api/evals/datasets', async (request, reply) => {
    const input = datasetInput.parse(request.body)
    return reply.code(201).send(await evals.createDataset(input))
  })

  server.post('/api/evals/datasets/:id', async (request, reply) => {
    const { id } = idParam.parse(request.params)
    const input = datasetInput.parse(request.body)
    const updated = await evals.updateDataset(id, input)
    return updated ?? reply.code(404).send({ error: 'Eval dataset not found.' })
  })

  server.post('/api/evals/datasets/:id/delete', async (request, reply) => {
    const { id } = idParam.parse(request.params)
    const deleted = await evals.deleteDataset(id)
    return deleted ? { deleted: true } : reply.code(404).send({ error: 'Eval dataset not found.' })
  })

  server.post('/api/evals/datasets/:id/cases', async (request, reply) => {
    const { id } = idParam.parse(request.params)
    const input = caseInput.parse(request.body)
    const created = await evals.addCase(id, input)
    return created ? reply.code(201).send(created) : reply.code(404).send({ error: 'Eval dataset not found.' })
  })

  server.post('/api/evals/datasets/:id/cases/:caseId', async (request, reply) => {
    const { id, caseId } = caseParams.parse(request.params)
    const input = caseInput.parse(request.body)
    const updated = await evals.updateCase(id, caseId, input)
    return updated ?? reply.code(404).send({ error: 'Eval case not found.' })
  })

  server.post('/api/evals/datasets/:id/cases/:caseId/delete', async (request, reply) => {
    const { id, caseId } = caseParams.parse(request.params)
    const deleted = await evals.deleteCase(id, caseId)
    return deleted ? { deleted: true } : reply.code(404).send({ error: 'Eval case not found.' })
  })

  server.post('/api/evals/datasets/:id/cases/from-session', async (request, reply) => {
    const { id } = idParam.parse(request.params)
    const body = importFromSessionInput.parse(request.body)
    const dataset = await evals.getDataset(id)
    if (!dataset) return reply.code(404).send({ error: 'Eval dataset not found.' })
    const extracted = await deps.extractCaseFromSession(body.sessionId, {
      messageId: body.messageId,
      runId: body.runId,
    })
    if (!extracted) return reply.code(404).send({ error: 'Could not extract a prompt from that session.' })

    const defaultGraders: EvalGrader[] = body.graders ?? (extracted.toolsUsed.length
      ? [{ id: randomUUID(), kind: 'trajectory', name: 'Zero tool errors', zeroToolErrors: true }]
      : [])
    const fallbackTitle = extracted.vote
      ? `[${extracted.vote === 'down' ? 'Disliked' : 'Liked'}] ${extracted.sessionTitle}`.slice(0, 160)
      : extracted.sessionTitle.slice(0, 160)
    const created = await evals.addCase(id, {
      title: body.title ?? fallbackTitle,
      prompt: extracted.prompt,
      expectedOutput: extracted.vote === 'up' && extracted.output ? extracted.output : undefined,
      graders: defaultGraders,
      source: {
        kind: 'trace',
        sessionId: body.sessionId,
        runId: extracted.runId,
        messageId: extracted.messageId,
        vote: extracted.vote,
      },
    })
    return created ? reply.code(201).send(created) : reply.code(404).send({ error: 'Eval dataset not found.' })
  })

  // #94 HuggingFace Datasets Hub, Benchmark Templates & JSONL/CSV Import/Export
  server.get('/api/evals/templates', async () => EVAL_BENCHMARK_TEMPLATES)

  server.post('/api/evals/hf/splits', async (request, reply) => {
    const { dataset } = z.object({ dataset: z.string().trim().min(1).max(200) }).parse(request.body)
    try {
      return await listHfSplits(dataset, preferences.read().evalSettings?.hfToken)
    } catch (error) {
      return reply.code(422).send({ error: error instanceof Error ? error.message : 'Failed to load HuggingFace splits.' })
    }
  })

  server.post('/api/evals/hf/preview', async (request, reply) => {
    const body = z.object({
      dataset: z.string().trim().min(1).max(200),
      config: z.string().trim().min(1).max(200),
      split: z.string().trim().min(1).max(120),
      offset: z.number().int().min(0).default(0),
      length: z.number().int().min(1).max(100).default(20),
    }).parse(request.body)
    try {
      return await previewHfRows(body.dataset, body.config, body.split, body.offset, body.length, preferences.read().evalSettings?.hfToken)
    } catch (error) {
      return reply.code(422).send({ error: error instanceof Error ? error.message : 'Failed to preview HuggingFace dataset.' })
    }
  })

  server.post('/api/evals/hf/import', async (request, reply) => {
    const body = z.object({
      dataset: z.string().trim().min(1).max(200),
      config: z.string().trim().min(1).max(200),
      split: z.string().trim().min(1).max(120),
      offset: z.number().int().min(0).default(0),
      limit: z.number().int().min(1).max(100).default(20),
      targetDatasetId: z.uuid().optional(),
      newDatasetName: z.string().trim().min(1).max(120).optional(),
      mapping: mappingSchema,
      defaultGraders: z.array(evalGrader).max(10).default([]),
    }).parse(request.body)

    let preview
    try {
      preview = await previewHfRows(body.dataset, body.config, body.split, body.offset, body.limit, preferences.read().evalSettings?.hfToken)
    } catch (error) {
      return reply.code(422).send({ error: error instanceof Error ? error.message : 'Failed to fetch HuggingFace rows.' })
    }

    let datasetId = body.targetDatasetId
    if (!datasetId) {
      const created = await evals.createDataset({
        name: body.newDatasetName ?? `${body.dataset} (${body.split})`.slice(0, 120),
        description: `Imported from HuggingFace ${body.dataset} · ${body.config}/${body.split}`,
      })
      datasetId = created.id
    }

    const origin = `hf://${body.dataset}/${body.config}/${body.split}`
    const cases: EvalCaseInput[] = []
    preview.rows.forEach((row, index) => {
      const prompt = fieldToString(row[body.mapping.prompt]).trim()
      if (!prompt) return
      const titleRaw = body.mapping.title ? fieldToString(row[body.mapping.title]).trim() : ''
      const context = body.mapping.context ? fieldToString(row[body.mapping.context]).trim() : ''
      const expected = body.mapping.expectedOutput ? fieldToString(row[body.mapping.expectedOutput]).trim() : ''
      const graders: EvalGrader[] = body.defaultGraders.length
        ? body.defaultGraders.map(g => ({ ...g, id: randomUUID() }))
        : expected
          ? [{ id: randomUUID(), kind: 'deterministic', name: 'Matches expected', mode: 'contains', value: expected.slice(0, 500) }]
          : []
      cases.push({
        title: (titleRaw || `Row #${body.offset + index + 1}`).slice(0, 160),
        prompt: prompt.slice(0, 64_000),
        ...(context ? { context: context.slice(0, 32_000) } : {}),
        ...(expected ? { expectedOutput: expected.slice(0, 32_000) } : {}),
        graders,
        source: { kind: 'import', origin },
      })
    })
    if (!cases.length) return reply.code(400).send({ error: `No non-empty rows found for column "${body.mapping.prompt}".` })
    const added = await evals.addCasesBulk(datasetId, cases)
    if (!added) return reply.code(404).send({ error: 'Target dataset not found.' })
    const updated = await evals.getDataset(datasetId)
    return reply.code(201).send({ dataset: updated, importedCount: added.length })
  })

  server.post('/api/evals/datasets/:id/import', { bodyLimit: 5_000_000 }, async (request, reply) => {
    const { id } = idParam.parse(request.params)
    const body = z.object({
      format: z.enum(['jsonl', 'csv']),
      content: z.string().min(1).max(4_000_000),
      mapping: mappingSchema,
      defaultGraders: z.array(evalGrader).max(10).default([]),
    }).parse(request.body)
    let rows: Record<string, unknown>[]
    try {
      rows = parseEvalImportRows(body.format, body.content)
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'Invalid file content.' })
    }
    const cases: EvalCaseInput[] = []
    rows.slice(0, 500).forEach((row, index) => {
      const prompt = fieldToString(row[body.mapping.prompt]).trim()
      if (!prompt) return
      const titleRaw = body.mapping.title ? fieldToString(row[body.mapping.title]).trim() : ''
      const context = body.mapping.context ? fieldToString(row[body.mapping.context]).trim() : ''
      const expected = body.mapping.expectedOutput ? fieldToString(row[body.mapping.expectedOutput]).trim() : ''
      cases.push({
        title: (titleRaw || `Imported #${index + 1}`).slice(0, 160),
        prompt: prompt.slice(0, 64_000),
        ...(context ? { context: context.slice(0, 32_000) } : {}),
        ...(expected ? { expectedOutput: expected.slice(0, 32_000) } : {}),
        graders: body.defaultGraders.map(g => ({ ...g, id: randomUUID() })),
        source: { kind: 'import', origin: `file:${body.format}` },
      })
    })
    if (!cases.length) return reply.code(400).send({ error: `No non-empty rows found for column "${body.mapping.prompt}".` })
    const added = await evals.addCasesBulk(id, cases)
    if (!added) return reply.code(404).send({ error: 'Eval dataset not found.' })
    return reply.code(201).send({ dataset: await evals.getDataset(id), importedCount: added.length })
  })

  server.get('/api/evals/datasets/:id/export', async (request, reply) => {
    const { id } = idParam.parse(request.params)
    const { format } = z.object({ format: z.enum(['jsonl', 'csv']).default('jsonl') }).parse(request.query)
    const dataset = await evals.getDataset(id)
    if (!dataset) return reply.code(404).send({ error: 'Eval dataset not found.' })
    const exported = exportDatasetContent(dataset, format)
    return reply
      .type(exported.mime)
      .header('Content-Disposition', contentDisposition(exported.filename))
      .header('Cache-Control', 'no-store')
      .send(exported.body)
  })

  server.get('/api/evals/feedback-candidates', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store')
    return deps.feedbackCandidates()
  })

  // Runs CRUD & execution
  server.get('/api/evals/runs', async (request, reply) => {
    const query = z.object({ datasetId: z.uuid().optional() }).parse(request.query)
    reply.header('Cache-Control', 'no-store')
    return evals.listRuns(query.datasetId)
  })

  server.get('/api/evals/runs/:id', async (request, reply) => {
    const { id } = idParam.parse(request.params)
    const run = await evals.getRun(id)
    if (!run) return reply.code(404).send({ error: 'Eval run not found.' })
    reply.header('Cache-Control', 'no-store')
    return run
  })

  server.post('/api/evals/runs', async (request, reply) => {
    const body = runInput.parse(request.body)
    const dataset = await evals.getDataset(body.datasetId)
    if (!dataset) return reply.code(404).send({ error: 'Eval dataset not found.' })
    if (!dataset.cases.length) return reply.code(400).send({ error: 'Add at least one case before starting an evaluation run.' })

    const workspace = workspaces.list().find(item => item.id === body.workspace)
    if (!workspace) return reply.code(404).send({ error: 'Workspace not found.' })

    const chosenModel = body.model ?? await models.current()
    if (!await models.available(chosenModel)) {
      return reply.code(400).send({ error: 'Selected model is unavailable.' })
    }
    if (body.judgeModel && !await models.available(body.judgeModel)) {
      return reply.code(400).send({ error: 'Selected judge model is unavailable.' })
    }

    const snapshot = buildHarnessSnapshot(workspace, chosenModel, body)
    if ('error' in snapshot) return reply.code(400).send(snapshot)

    const run = await evals.startRun({
      dataset,
      harness: snapshot,
      judgeModel: body.judgeModel,
      trials: body.trials,
      isolation: body.isolation,
      budget: body.budget,
    })
    return reply.code(201).send(run)
  })

  server.post('/api/evals/runs/:id/stop', async (request, reply) => {
    const { id } = idParam.parse(request.params)
    const run = await evals.stopRun(id)
    return run ?? reply.code(404).send({ error: 'Eval run not found.' })
  })

  server.post('/api/evals/runs/:id/delete', async (request, reply) => {
    const { id } = idParam.parse(request.params)
    const deleted = await evals.deleteRun(id)
    return deleted ? { deleted: true } : reply.code(404).send({ error: 'Eval run not found.' })
  })

  server.get('/api/evals/runs/:id/cases/:caseId/trace', async (request, reply) => {
    const { id, caseId } = caseParams.parse(request.params)
    const { trial } = z.object({ trial: z.coerce.number().int().min(0).max(100).default(0) }).parse(request.query)
    const trace = await evals.caseTrace(id, caseId, trial)
    if (!trace) return reply.code(404).send({ error: 'Trace not found for this evaluation case.' })
    reply.header('Cache-Control', 'no-store')
    return trace
  })

  // #97 Human Review Override & Judge Calibration
  server.post('/api/evals/runs/:id/cases/:caseId/review', async (request, reply) => {
    const { id, caseId } = caseParams.parse(request.params)
    const body = z.object({
      trialIndex: z.number().int().min(0).max(100).default(0),
      verdict: z.enum(['passed', 'failed']).nullable(),
      note: z.string().trim().max(2000).optional(),
    }).parse(request.body)
    const updated = await evals.reviewCase(
      id,
      caseId,
      body.trialIndex,
      body.verdict === null ? null : { verdict: body.verdict, note: body.note },
    )
    return updated ?? reply.code(404).send({ error: 'Eval run or case not found.' })
  })

  // #91 Baselines & Compare
  server.get('/api/evals/baselines', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store')
    return evals.listBaselines()
  })

  server.post('/api/evals/datasets/:id/baseline', async (request, reply) => {
    const { id } = idParam.parse(request.params)
    const { runId } = z.object({ runId: z.uuid().nullable() }).parse(request.body)
    if (runId !== null) {
      const run = await evals.getRun(runId)
      if (!run || run.datasetId !== id) return reply.code(400).send({ error: 'Run does not belong to this dataset.' })
    }
    return evals.setBaseline(id, runId)
  })

  server.get('/api/evals/compare', async (request, reply) => {
    const { base, candidate } = z.object({ base: z.uuid(), candidate: z.uuid() }).parse(request.query)
    const result = await evals.compareRuns(base, candidate)
    if (!result) return reply.code(404).send({ error: 'Base or candidate run not found.' })
    reply.header('Cache-Control', 'no-store')
    return result
  })

  server.post('/api/evals/compare/pairwise', async (request, reply) => {
    const body = z.object({
      baseRunId: z.uuid(),
      candidateRunId: z.uuid(),
      caseId: z.uuid(),
      instructions: z.string().trim().max(2000).optional(),
      judgeModel: modelChoice.optional(),
    }).parse(request.body)
    try {
      return await evals.pairwiseJudge(body)
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'Pairwise judgment failed.' })
    }
  })

  // #95 Matrix Experiments & Reusable Grader Library
  server.get('/api/evals/matrices', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store')
    return evals.listMatrices()
  })

  server.post('/api/evals/matrix', async (request, reply) => {
    const body = z.object({
      datasetId: z.uuid(),
      workspace: z.string().min(1).max(64),
      targets: z.array(z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('profile'), id: z.string().min(1).max(64) }),
        z.object({ kind: z.literal('team'), id: z.uuid() }),
      ])).min(1).max(6),
      models: z.array(modelChoice).min(1).max(6),
      judgeModel: modelChoice.optional(),
      trials: z.number().int().min(1).max(10).optional(),
      isolation: isolationMode.optional(),
      budget: budgetInput.optional(),
    }).parse(request.body)

    if (body.targets.length * body.models.length > 16) {
      return reply.code(400).send({ error: 'Matrix is limited to 16 combinations per launch.' })
    }
    const dataset = await evals.getDataset(body.datasetId)
    if (!dataset) return reply.code(404).send({ error: 'Eval dataset not found.' })
    if (!dataset.cases.length) return reply.code(400).send({ error: 'Dataset has no cases.' })
    const workspace = workspaces.list().find(item => item.id === body.workspace)
    if (!workspace) return reply.code(404).send({ error: 'Workspace not found.' })

    for (const chosen of body.models) {
      if (!await models.available(chosen)) {
        return reply.code(400).send({ error: `Model ${chosen.provider}/${chosen.modelId} is unavailable.` })
      }
    }

    const matrixId = randomUUID()
    const runs = []
    for (const target of body.targets) {
      for (const chosen of body.models) {
        const snapshot = buildHarnessSnapshot(workspace, chosen, target.kind === 'team' ? { team: target.id } : { profile: target.id })
        if ('error' in snapshot) return reply.code(400).send(snapshot)
        runs.push(await evals.startRun({
          dataset,
          harness: snapshot,
          judgeModel: body.judgeModel,
          trials: body.trials,
          isolation: body.isolation,
          matrixId,
          budget: body.budget,
        }))
      }
    }
    const matrix = await evals.recordMatrix({
      id: matrixId,
      datasetId: dataset.id,
      datasetName: dataset.name,
      runIds: runs.map(r => r.id),
      createdAt: Date.now(),
    })
    return reply.code(201).send({ matrix, runs })
  })

  server.get('/api/evals/graders', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store')
    return evals.listGraderPresets()
  })

  server.post('/api/evals/graders', async (request, reply) => {
    const body = z.object({
      name: z.string().trim().min(1).max(120),
      description: z.string().trim().max(500).optional(),
      grader: evalGrader,
    }).parse(request.body)
    return reply.code(201).send(await evals.createGraderPreset(body))
  })

  server.post('/api/evals/graders/:id/delete', async (request, reply) => {
    const { id } = idParam.parse(request.params)
    const deleted = await evals.deleteGraderPreset(id)
    return deleted ? { deleted: true } : reply.code(404).send({ error: 'Grader preset not found.' })
  })

  // #98 Harness² Propose-Probe-Compose
  server.get('/api/evals/proposals', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store')
    return evals.listProposals()
  })

  server.get('/api/evals/reflections', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store')
    return evals.listReflections()
  })

  server.post('/api/evals/runs/:id/propose', async (request, reply) => {
    const { id } = idParam.parse(request.params)
    const body = z.object({ judgeModel: modelChoice.optional() }).optional().parse(request.body ?? {})
    try {
      const proposal = await evals.proposeHarnessOptimization(id, body?.judgeModel)
      return reply.code(201).send(proposal)
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'Could not generate proposal.' })
    }
  })

  server.post('/api/evals/proposals/:id/probe', async (request, reply) => {
    const { id } = idParam.parse(request.params)
    const proposal = await evals.getProposal(id)
    if (!proposal) return reply.code(404).send({ error: 'Proposal not found.' })
    const baseRun = await evals.getRun(proposal.baseRunId)
    const dataset = await evals.getDataset(proposal.datasetId)
    if (!baseRun || !dataset) return reply.code(404).send({ error: 'Base run or dataset is no longer available.' })
    const workspace = workspaces.list().find(item => item.id === baseRun.harness.workspaceId)
    if (!workspace) return reply.code(404).send({ error: 'Workspace is unavailable.' })

    const snapshot = buildHarnessSnapshot(workspace, baseRun.harness.modelChoice, {
      ...(proposal.targetKind === 'team'
        ? { team: proposal.targetProfileId }
        : { profile: proposal.targetProfileId }),
      instructionsOverride: proposal.proposedInstructions,
    })
    if ('error' in snapshot) return reply.code(400).send(snapshot)

    const probeRun = await evals.startRun({
      dataset,
      harness: snapshot,
      judgeModel: baseRun.judgeModel,
      trials: baseRun.trials,
      isolation: baseRun.isolation,
      proposalId: proposal.id,
      budget: baseRun.budget,
    })
    const updatedProposal = await evals.recordProbeRun(proposal.id, probeRun.id)
    return reply.code(201).send({ proposal: updatedProposal, probeRun })
  })

  server.post('/api/evals/proposals/:id/compose', async (request, reply) => {
    const { id } = idParam.parse(request.params)
    const body = z.object({
      mode: z.enum(['apply', 'save_new']),
      newProfileName: z.string().trim().min(1).max(96).optional(),
      reflection: z.string().trim().max(2000).optional(),
      force: z.boolean().optional(),
    }).parse(request.body)

    const proposal = await evals.getProposal(id)
    if (!proposal) return reply.code(404).send({ error: 'Proposal not found.' })

    // Probe-before-Compose safety gate (#202): block applying unprobed or Pareto-regressed proposals unless force=true.
    if (body.mode === 'apply' && !body.force) {
      if (!proposal.probeRunId || proposal.status === 'proposed' || proposal.status === 'probing') {
        return reply.code(409).send({
          error: 'Run a Probe evaluation first to verify this proposal before applying (or pass force: true to override).',
        })
      }
      if (proposal.paretoVerdict?.status === 'regressed') {
        return reply.code(409).send({
          error: 'Probe detected a regression (Pareto verdict: regressed). Pass force: true only if you intentionally want to override.',
        })
      }
    }

    const isTeamTarget = proposal.targetKind === 'team'
    let composedProfileId = proposal.targetProfileId
    let previousSnapshot: { instructions?: string; tools?: string[]; workflow?: string; budget?: import('../../packages/protocol/index.ts').TeamBudget } | undefined
    let govBefore: import('../../packages/protocol/index.ts').GovernanceTargetSnapshot | undefined
    let govAfter: import('../../packages/protocol/index.ts').GovernanceTargetSnapshot | undefined

    if (isTeamTarget) {
      const targetTeam = teams.find(proposal.targetProfileId)
      if (!targetTeam) return reply.code(404).send({ error: 'Target team not found.' })
      govBefore = snapshotTeam(targetTeam)
      previousSnapshot = {
        workflow: targetTeam.workflow,
        ...(targetTeam.budget ? { budget: { ...targetTeam.budget } } : {}),
      }
      if (body.mode === 'apply') {
        const res = await teams.save(targetTeam.id, {
          name: targetTeam.name,
          workflow: proposal.proposedInstructions,
          mode: targetTeam.mode,
          leaderProfileId: targetTeam.leaderProfileId,
          members: targetTeam.members,
          ...(targetTeam.budget ? { budget: targetTeam.budget } : {}),
        })
        if ('error' in res) return reply.code(400).send({ error: res.error })
        govAfter = snapshotTeam(res.team)
      } else {
        const name = body.newProfileName?.trim() || `${targetTeam.name} (Optimized ${new Date().toISOString().slice(11, 16)})`
        const created = await teams.add({
          name,
          workflow: proposal.proposedInstructions,
          mode: targetTeam.mode,
          leaderProfileId: targetTeam.leaderProfileId,
          members: targetTeam.members,
          ...(targetTeam.budget ? { budget: targetTeam.budget } : {}),
        })
        if ('error' in created) return reply.code(409).send({ error: created.error })
        composedProfileId = created.team.id
      }
    } else {
      const target = profiles.find(proposal.targetProfileId)
      if (!target) return reply.code(404).send({ error: 'Target profile not found.' })
      govBefore = snapshotProfile(target)
      previousSnapshot = {
        instructions: target.instructions,
        ...(target.tools ? { tools: [...target.tools] } : {}),
      }

      composedProfileId = target.id
      if (body.mode === 'apply') {
        if (target.id === DEFAULT_PROFILE_ID) {
          await profiles.saveDefault({
            description: target.description,
            instructions: proposal.proposedInstructions,
            skillIds: target.skillIds,
            extensionIds: target.extensionIds ?? [],
            mcpServers: target.mcpServers,
            inheritSkills: target.inheritSkills ?? true,
            inheritExtensions: target.inheritExtensions ?? true,
            inheritMcp: target.inheritMcp ?? true,
            tools: target.tools,
            memory: target.memory,
          })
          const updated = profiles.find(DEFAULT_PROFILE_ID)
          if (updated) govAfter = snapshotProfile(updated)
        } else {
          const res = await profiles.save(target.id, {
            name: target.name,
            description: target.description,
            instructions: proposal.proposedInstructions,
            skillIds: target.skillIds,
            extensionIds: target.extensionIds ?? [],
            mcpServers: target.mcpServers,
            tools: target.tools,
            memory: target.memory,
          })
          if (!res.profile) return reply.code(400).send({ error: 'Could not update target profile.' })
          govAfter = snapshotProfile(res.profile)
        }
      } else {
        const name = body.newProfileName?.trim() || `${target.name} (Optimized ${new Date().toISOString().slice(11, 16)})`
        const created = await profiles.add({
          name,
          description: target.description || `Optimized from ${target.name} via Harness²`,
          instructions: proposal.proposedInstructions,
          skillIds: target.skillIds,
          extensionIds: target.extensionIds ?? [],
          mcpServers: target.mcpServers,
          tools: target.tools,
          memory: target.memory,
        })
        if (!created) return reply.code(409).send({ error: 'A profile with this name already exists.' })
        composedProfileId = created.id
      }
    }

    let passRateDelta: number | undefined
    if (proposal.probeRunId) {
      const cmp = await evals.compareRuns(proposal.baseRunId, proposal.probeRunId)
      if (cmp) passRateDelta = cmp.summary.passRateDelta
    }
    const result = await evals.markProposalComposed(
      proposal.id,
      composedProfileId,
      body.reflection ?? proposal.rationale,
      passRateDelta,
      {
        previousSnapshot: body.mode === 'apply' ? previousSnapshot : undefined,
        paretoStatus: proposal.paretoVerdict?.status,
      },
    )
    if (result && body.mode === 'apply') {
      const pareto = proposal.paretoVerdict
      await governanceLog?.append({
        kind: 'version_applied',
        actor: { kind: 'user', name: 'Evaluations Compose' },
        target: {
          kind: isTeamTarget ? 'team' : 'profile',
          id: proposal.targetProfileId,
          name: proposal.targetProfileName,
        },
        title: `Applied Harness² proposal to "${proposal.targetProfileName}"`,
        background: `Promoted from dataset "${proposal.datasetName}" (base run ${proposal.baseRunId.slice(0, 8)}).`,
        change: body.reflection ?? proposal.rationale,
        verification: {
          tier: proposal.probeRunId ? 'tier2_eval_ab' : 'tier0_none',
          status: pareto?.status === 'pareto_improved'
            ? 'met'
            : pareto?.status === 'regressed'
              ? 'regressed'
              : proposal.probeRunId ? 'partial' : 'skipped',
          summary: pareto?.reasons.join(' ') || (passRateDelta !== undefined ? `Pass rate delta: ${Math.round(passRateDelta * 100)}%.` : 'Applied directly.'),
          paretoStatus: pareto?.status,
          runId: proposal.probeRunId,
          proposalId: proposal.id,
        },
        beforeSnapshot: govBefore,
        afterSnapshot: govAfter,
      }).catch(() => {})
    }
    return result ?? reply.code(404).send({ error: 'Proposal not found.' })
  })

  server.post('/api/evals/proposals/:id/rollback', async (request, reply) => {
    const { id } = idParam.parse(request.params)
    const body = z.object({ reason: z.string().trim().max(1000).optional() }).optional().parse(request.body ?? {})
    const proposal = await evals.getProposal(id)
    if (!proposal) return reply.code(404).send({ error: 'Proposal not found.' })
    if (proposal.status !== 'composed' || !proposal.previousSnapshot) {
      return reply.code(409).send({ error: 'This proposal cannot be rolled back because no prior snapshot was recorded.' })
    }

    let govBefore: import('../../packages/protocol/index.ts').GovernanceTargetSnapshot | undefined
    let govAfter: import('../../packages/protocol/index.ts').GovernanceTargetSnapshot | undefined
    if (proposal.targetKind === 'team') {
      const targetTeam = teams.find(proposal.targetProfileId)
      if (!targetTeam) return reply.code(404).send({ error: 'Target team not found.' })
      govBefore = snapshotTeam(targetTeam)
      const res = await teams.save(targetTeam.id, {
        name: targetTeam.name,
        workflow: proposal.previousSnapshot.workflow ?? proposal.baseInstructions,
        mode: targetTeam.mode,
        leaderProfileId: targetTeam.leaderProfileId,
        members: targetTeam.members,
        ...(proposal.previousSnapshot.budget ? { budget: proposal.previousSnapshot.budget } : {}),
      })
      if ('error' in res) return reply.code(400).send({ error: res.error })
      govAfter = snapshotTeam(res.team)
    } else {
      const target = profiles.find(proposal.targetProfileId)
      if (!target) return reply.code(404).send({ error: 'Target profile not found.' })
      govBefore = snapshotProfile(target)
      const restoredInstructions = proposal.previousSnapshot.instructions ?? proposal.baseInstructions
      if (target.id === DEFAULT_PROFILE_ID) {
        await profiles.saveDefault({
          description: target.description,
          instructions: restoredInstructions,
          skillIds: target.skillIds,
          extensionIds: target.extensionIds ?? [],
          mcpServers: target.mcpServers,
          inheritSkills: target.inheritSkills ?? true,
          inheritExtensions: target.inheritExtensions ?? true,
          inheritMcp: target.inheritMcp ?? true,
          tools: target.tools,
          memory: target.memory,
        })
        const updated = profiles.find(DEFAULT_PROFILE_ID)
        if (updated) govAfter = snapshotProfile(updated)
      } else {
        const res = await profiles.save(target.id, {
          name: target.name,
          description: target.description,
          instructions: restoredInstructions,
          skillIds: target.skillIds,
          extensionIds: target.extensionIds ?? [],
          mcpServers: target.mcpServers,
          tools: target.tools,
          memory: target.memory,
        })
        if (!res.profile) return reply.code(400).send({ error: 'Could not restore target profile.' })
        govAfter = snapshotProfile(res.profile)
      }
    }

    const result = await evals.markProposalRolledBack(proposal.id, body?.reason)
    if (result) {
      await governanceLog?.append({
        kind: 'version_rolled_back',
        actor: { kind: 'user', name: 'Evaluations Rollback' },
        target: {
          kind: proposal.targetKind ?? 'profile',
          id: proposal.targetProfileId,
          name: proposal.targetProfileName,
        },
        title: `Rolled back "${proposal.targetProfileName}" to pre-proposal snapshot`,
        problem: body?.reason?.trim() || 'Proposal reverted by operator.',
        change: 'Restored prior instructions/workflow snapshot.',
        verification: { tier: 'tier0_none', status: 'met', summary: 'Prior snapshot restored.', proposalId: proposal.id },
        beforeSnapshot: govBefore,
        afterSnapshot: govAfter,
      }).catch(() => {})
    }
    return result ?? reply.code(404).send({ error: 'Proposal not found.' })
  })

  server.post('/api/evals/proposals/:id/dismiss', async (request, reply) => {
    const { id } = idParam.parse(request.params)
    const updated = await evals.dismissProposal(id)
    return updated ?? reply.code(404).send({ error: 'Proposal not found.' })
  })

  // #203 Governance Event Bus & Universal Version Rollback
  server.get('/api/governance/events', async (request, reply) => {
    if (!governanceLog) return []
    const query = z.object({
      targetKind: z.enum(['profile', 'team', 'platform']).optional(),
      targetId: z.string().max(128).optional(),
      kind: z.enum(['diagnosis', 'proposal_created', 'probe_completed', 'version_applied', 'version_rolled_back', 'issue_escalated', 'briefing']).optional(),
      status: z.enum(['pending', 'met', 'partial', 'missed', 'regressed', 'skipped']).optional(),
      limit: z.coerce.number().int().min(1).max(200).optional(),
    }).parse(request.query ?? {})
    reply.header('Cache-Control', 'no-store')
    return governanceLog.list(query)
  })

  server.post('/api/governance/events', async (request, reply) => {
    if (!governanceLog) return reply.code(503).send({ error: 'Governance log is unavailable.' })
    const body = z.object({
      kind: z.enum(['diagnosis', 'proposal_created', 'probe_completed', 'version_applied', 'version_rolled_back', 'issue_escalated', 'briefing']).default('briefing'),
      targetKind: z.enum(['profile', 'team', 'platform']),
      targetId: z.string().trim().min(1).max(128),
      targetName: z.string().trim().min(1).max(120),
      title: z.string().trim().min(1).max(240),
      background: z.string().max(4000).optional(),
      problem: z.string().max(4000).optional(),
      change: z.string().max(4000).optional(),
      expectedImpact: z.string().max(4000).optional(),
      verification: z.object({
        tier: z.enum(['tier0_none', 'tier1_smoke', 'tier2_eval_ab']).optional(),
        status: z.enum(['pending', 'met', 'partial', 'missed', 'regressed', 'skipped']),
        summary: z.string().max(2000).optional(),
        beforeSummary: z.string().max(1000).optional(),
        afterSummary: z.string().max(1000).optional(),
      }).optional(),
      risksAndSideEffects: z.string().max(2000).optional(),
      nextSteps: z.string().max(2000).optional(),
      sourceSessionIds: z.array(z.number().int().positive()).max(20).optional(),
      issueUrl: z.string().max(500).optional(),
    }).parse(request.body)

    const saved = await governanceLog.append({
      kind: body.kind,
      actor: { kind: 'user', name: 'Operator' },
      target: { kind: body.targetKind, id: body.targetId, name: body.targetName },
      title: body.title,
      background: body.background,
      problem: body.problem,
      change: body.change,
      expectedImpact: body.expectedImpact,
      verification: body.verification,
      risksAndSideEffects: body.risksAndSideEffects,
      nextSteps: body.nextSteps,
      sourceSessionIds: body.sourceSessionIds,
      issueUrl: body.issueUrl,
    })
    return reply.code(201).send(saved)
  })

  server.post('/api/governance/events/:id/rollback', async (request, reply) => {
    if (!governanceLog) return reply.code(503).send({ error: 'Governance log is unavailable.' })
    const { id } = idParam.parse(request.params)
    const body = z.object({ reason: z.string().trim().max(1000).optional() }).optional().parse(request.body ?? {})
    const event = await governanceLog.get(id)
    if (!event) return reply.code(404).send({ error: 'Governance event not found.' })
    if (event.kind !== 'version_applied' || !event.beforeSnapshot) {
      return reply.code(409).send({ error: 'This event does not have a restorable pre-change snapshot.' })
    }
    if (event.rolledBackByEventId) {
      return reply.code(409).send({ error: 'This version change has already been rolled back.' })
    }

    const snap = event.beforeSnapshot
    let currentBefore: import('../../packages/protocol/index.ts').GovernanceTargetSnapshot | undefined
    let restoredAfter: import('../../packages/protocol/index.ts').GovernanceTargetSnapshot | undefined

    if (snap.kind === 'team') {
      const targetTeam = teams.find(event.target.id)
      if (!targetTeam) return reply.code(404).send({ error: 'Target team not found.' })
      currentBefore = snapshotTeam(targetTeam)
      const res = await teams.save(targetTeam.id, {
        name: snap.name || targetTeam.name,
        workflow: snap.workflow ?? targetTeam.workflow,
        mode: snap.mode ?? targetTeam.mode,
        leaderProfileId: snap.leaderProfileId ?? targetTeam.leaderProfileId,
        members: snap.members ?? targetTeam.members,
        ...(snap.budget ? { budget: snap.budget } : {}),
      })
      if ('error' in res) return reply.code(400).send({ error: res.error })
      restoredAfter = snapshotTeam(res.team)
    } else {
      const target = profiles.find(event.target.id)
      if (!target) return reply.code(404).send({ error: 'Target profile not found.' })
      currentBefore = snapshotProfile(target)
      if (target.id === DEFAULT_PROFILE_ID) {
        await profiles.saveDefault({
          description: snap.description ?? target.description,
          instructions: snap.instructions ?? target.instructions,
          skillIds: snap.skillIds ?? target.skillIds,
          extensionIds: snap.extensionIds ?? target.extensionIds ?? [],
          mcpServers: snap.mcpServers ?? target.mcpServers,
          inheritSkills: target.inheritSkills ?? true,
          inheritExtensions: target.inheritExtensions ?? true,
          inheritMcp: target.inheritMcp ?? true,
          tools: snap.tools ?? target.tools,
          memory: snap.memory ?? target.memory,
        })
        const updated = profiles.find(DEFAULT_PROFILE_ID)
        if (updated) restoredAfter = snapshotProfile(updated)
      } else {
        const res = await profiles.save(target.id, {
          name: snap.name || target.name,
          description: snap.description ?? target.description,
          instructions: snap.instructions ?? target.instructions,
          skillIds: snap.skillIds ?? target.skillIds,
          extensionIds: snap.extensionIds ?? target.extensionIds ?? [],
          mcpServers: snap.mcpServers ?? target.mcpServers,
          tools: snap.tools ?? target.tools,
          memory: snap.memory ?? target.memory,
          worktreeDefault: snap.worktreeDefault ?? target.worktreeDefault,
        })
        if (!res.profile) return reply.code(400).send({ error: 'Could not restore target profile.' })
        restoredAfter = snapshotProfile(res.profile)
      }
    }

    const rolledEvent = await governanceLog.append({
      kind: 'version_rolled_back',
      actor: { kind: 'user', name: 'Governance Rollback' },
      target: {
        kind: event.target.kind,
        id: event.target.id,
        name: event.target.name,
      },
      title: `Rolled back "${event.target.name}" to v${event.target.fromVersion ?? 1} (reverted "${event.title.slice(0, 80)}")`,
      background: `Triggered from Governance Log event ${event.id.slice(0, 8)}.`,
      problem: body?.reason?.trim() || 'Change reverted by human operator.',
      change: `Restored full snapshot from before v${event.target.toVersion ?? '?'}.`,
      verification: { tier: 'tier0_none', status: 'met', summary: 'Configuration rolled back and persisted immediately.' },
      beforeSnapshot: currentBefore,
      afterSnapshot: restoredAfter,
      rollbackOfEventId: event.id,
    })
    return rolledEvent
  })
}
