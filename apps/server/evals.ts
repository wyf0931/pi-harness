import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { DEFAULT_PROFILE_ID } from '../../packages/protocol/index.ts'
import type { EvalGrader, EvalHarnessSnapshot } from '../../packages/protocol/index.ts'
import type { EvalManager } from '../../packages/pi-adapter/evals.ts'
import type { ModelManager } from '../../packages/pi-adapter/models.ts'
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
})

const importFromSessionInput = z.object({
  sessionId: z.number().int().positive(),
  messageId: z.string().regex(/^[1-9]\d*:(?:0|[1-9]\d*)$/).optional(),
  runId: z.string().max(120).optional(),
  title: z.string().trim().min(1).max(160).optional(),
  graders: z.array(evalGrader).max(20).optional(),
})

const runInput = z.object({
  datasetId: z.uuid(),
  workspace: z.string().min(1).max(64),
  profile: z.string().min(1).max(64).optional(),
  team: z.uuid().optional(),
  model: modelChoice.optional(),
  trials: z.number().int().min(1).max(10).optional(),
  budget: z.object({
    maxTotalTokens: z.number().int().positive().optional(),
    maxDurationMs: z.number().int().positive().optional(),
  }).optional(),
})

export function registerEvals(
  server: FastifyInstance,
  deps: {
    evals: EvalManager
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
  const { evals, workspaces, profiles, teams, models } = deps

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
      ? [{
        id: randomUUID(),
        kind: 'trajectory',
        name: 'Zero tool errors',
        zeroToolErrors: true,
      }]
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

  server.get('/api/evals/feedback-candidates', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store')
    return deps.feedbackCandidates()
  })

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

    let harnessSnapshot: EvalHarnessSnapshot
    if (body.team) {
      const team = teams.find(body.team)
      const resolved = team && teams.resolve(team)
      if (!team || !resolved) return reply.code(400).send({ error: 'Selected team is unavailable.' })
      harnessSnapshot = {
        targetKind: 'team',
        targetId: team.id,
        targetName: team.name,
        modelChoice: chosenModel,
        modelLabel: models.label(chosenModel),
        workspaceId: workspace.id,
        workspaceLabel: workspace.label,
        instructions: team.workflow,
      }
    } else {
      const profile = profiles.find(body.profile ?? DEFAULT_PROFILE_ID)
      if (!profile) return reply.code(400).send({ error: 'Selected profile is unavailable.' })
      harnessSnapshot = {
        targetKind: 'profile',
        targetId: profile.id,
        targetName: profile.name,
        modelChoice: chosenModel,
        modelLabel: models.label(chosenModel),
        workspaceId: workspace.id,
        workspaceLabel: workspace.label,
        instructions: profile.instructions,
        tools: profile.tools ? [...profile.tools] : undefined,
        skillIds: [...profile.skillIds],
        extensionIds: profile.extensionIds ? [...profile.extensionIds] : undefined,
        mcpServers: [...profile.mcpServers],
      }
    }

    const run = await evals.startRun({
      dataset,
      harness: harnessSnapshot,
      trials: body.trials,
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
}
