import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context'
import type { ClassifierQuestion } from '@earendil-works/pi-ai'
import { defineDoc, defineDocFamily, LiveDoc } from '@earendil-works/pi-durable'
import type { ConversationId, Harness, Storage } from '@earendil-works/pi-durable'
import type {
  AgentProfile,
  EvalCase,
  EvalCaseInput,
  EvalCaseResult,
  EvalDataset,
  EvalDatasetInput,
  EvalDeterministicGrader,
  EvalGrader,
  EvalGraderResult,
  EvalHarnessSnapshot,
  EvalLlmJudgeGrader,
  EvalRun,
  EvalRunBudget,
  EvalRunSummary,
  EvalTrajectoryGrader,
  ModelChoice,
  TracePage,
} from '../protocol/index.ts'
import type { ModelManager } from './models.ts'
import { submissionOutcome } from './runs.ts'
import { TeamState } from './team.ts'
import type { TeamConfiguration } from './team.ts'

const execFileAsync = promisify(execFile)

function toStrictJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

const EvalDatasetsDoc = defineDoc<{ datasets: EvalDataset[] }>({
  kind: 'app.eval-datasets',
  scope: 'session',
  version: 1,
  checkpointWhen: () => false,
  initial: () => ({ datasets: [] }),
})

const EvalRunIndexDoc = defineDoc<{ ids: string[] }>({
  kind: 'app.eval-run-index',
  scope: 'session',
  version: 1,
  checkpointWhen: () => false,
  initial: () => ({ ids: [] }),
})

const EvalRunDoc = defineDocFamily<{ run?: EvalRun }, null>({
  kind: 'app.eval-run',
  scope: 'session',
  family: true,
  version: 1,
  checkpointWhen: () => false,
  initial: () => ({}),
})

export type EvalWorkspace = { id: string; label: string; path: string }

export type EvalRuntimeBridge = {
  createInternalSession(
    workspace: EvalWorkspace,
    profile: AgentProfile,
    model: ModelChoice,
    evalRunId: string,
    team?: TeamConfiguration,
  ): Promise<{ id: number; modelLabel: string }>
  sendInternal(sessionId: number, prompt: string, requestId: string): Promise<'accepted' | 'missing' | 'busy'>
  stopInternal(sessionId: number): Promise<void>
  readInternalTrace(sessionId: number, requestId?: string): Promise<TracePage | undefined>
  readInternalOutput(sessionId: number): Promise<string>
  resolveWorkspace(id: string): EvalWorkspace | undefined
  resolveTarget(harness: EvalHarnessSnapshot): { profile: AgentProfile; team?: TeamConfiguration } | undefined
}

const DEFAULT_COMMAND_TIMEOUT_MS = 15_000
const MAX_COMMAND_TIMEOUT_MS = 60_000
const JUDGE_TIMEOUT_MS = 60_000

function graderLabel(grader: EvalGrader): string {
  if (grader.name?.trim()) return grader.name.trim()
  if (grader.kind === 'deterministic') {
    const labels: Record<EvalDeterministicGrader['mode'], string> = {
      contains: 'Contains',
      not_contains: 'Does not contain',
      regex: 'Regex match',
      json_schema: 'JSON Schema',
      command: 'Command exit code',
    }
    return labels[grader.mode]
  }
  if (grader.kind === 'trajectory') return 'Trajectory checks'
  return `LLM Judge (${grader.judgeType})`
}

function stripJsonFence(text: string): string {
  const trimmed = text.trim()
  const match = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(trimmed)
  return match ? match[1].trim() : trimmed
}

function validateJsonSchema(value: unknown, schema: Record<string, unknown>, path = '$'): string[] {
  const errors: string[] = []
  if (schema.const !== undefined && JSON.stringify(value) !== JSON.stringify(schema.const)) {
    errors.push(`${path}: expected constant ${JSON.stringify(schema.const)}`)
    return errors
  }
  if (Array.isArray(schema.enum) && !schema.enum.some(item => JSON.stringify(item) === JSON.stringify(value))) {
    errors.push(`${path}: value not in enum`)
    return errors
  }
  if (typeof schema.type === 'string') {
    const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
    const matches = schema.type === 'integer'
      ? typeof value === 'number' && Number.isInteger(value)
      : actual === schema.type
    if (!matches) {
      errors.push(`${path}: expected type ${schema.type}, got ${actual}`)
      return errors
    }
  }
  if (typeof value === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) {
      errors.push(`${path}: length ${value.length} < minLength ${schema.minLength}`)
    }
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) {
      errors.push(`${path}: length ${value.length} > maxLength ${schema.maxLength}`)
    }
  }
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) {
      errors.push(`${path}: ${value} < minimum ${schema.minimum}`)
    }
    if (typeof schema.maximum === 'number' && value > schema.maximum) {
      errors.push(`${path}: ${value} > maximum ${schema.maximum}`)
    }
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
      errors.push(`${path}: ${value.length} items < minItems ${schema.minItems}`)
    }
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
      errors.push(`${path}: ${value.length} items > maxItems ${schema.maxItems}`)
    }
    if (schema.items && typeof schema.items === 'object' && !Array.isArray(schema.items)) {
      const itemSchema = schema.items as Record<string, unknown>
      value.forEach((item, index) => {
        errors.push(...validateJsonSchema(item, itemSchema, `${path}[${index}]`))
      })
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (typeof key === 'string' && !Object.hasOwn(record, key)) {
          errors.push(`${path}: missing required property "${key}"`)
        }
      }
    }
    const props = schema.properties && typeof schema.properties === 'object' && !Array.isArray(schema.properties)
      ? schema.properties as Record<string, unknown>
      : undefined
    if (props) {
      for (const [key, propSchema] of Object.entries(props)) {
        if (Object.hasOwn(record, key) && propSchema && typeof propSchema === 'object' && !Array.isArray(propSchema)) {
          errors.push(...validateJsonSchema(record[key], propSchema as Record<string, unknown>, `${path}.${key}`))
        }
      }
    }
    if (schema.additionalProperties === false && props) {
      for (const key of Object.keys(record)) {
        if (!Object.hasOwn(props, key)) {
          errors.push(`${path}: unexpected property "${key}"`)
        }
      }
    }
  }
  return errors
}

export async function runDeterministicGrader(
  grader: EvalDeterministicGrader,
  input: { output: string; prompt: string; workspacePath?: string },
  signal?: AbortSignal,
): Promise<EvalGraderResult> {
  const started = Date.now()
  const name = graderLabel(grader)
  const base = { graderId: grader.id, graderKind: grader.kind, graderName: name } as const

  if (grader.mode === 'contains' || grader.mode === 'not_contains') {
    const haystack = grader.caseSensitive ? input.output : input.output.toLowerCase()
    const needle = grader.caseSensitive ? grader.value : grader.value.toLowerCase()
    const found = haystack.includes(needle)
    const passed = grader.mode === 'contains' ? found : !found
    return {
      ...base,
      status: passed ? 'passed' : 'failed',
      score: passed ? 1 : 0,
      reason: passed
        ? grader.mode === 'contains'
          ? `Output contains "${grader.value}".`
          : `Output does not contain "${grader.value}".`
        : grader.mode === 'contains'
          ? `Output did not contain "${grader.value}".`
          : `Output unexpectedly contained "${grader.value}".`,
      durationMs: Date.now() - started,
    }
  }

  if (grader.mode === 'regex') {
    let regex: RegExp
    try {
      regex = new RegExp(grader.value, grader.caseSensitive ? 'm' : 'im')
    } catch (error) {
      return {
        ...base,
        status: 'error',
        reason: `Invalid regex pattern: ${error instanceof Error ? error.message : String(error)}`,
        durationMs: Date.now() - started,
      }
    }
    const passed = regex.test(input.output)
    return {
      ...base,
      status: passed ? 'passed' : 'failed',
      score: passed ? 1 : 0,
      reason: passed ? `Output matched /${grader.value}/.` : `Output did not match /${grader.value}/.`,
      durationMs: Date.now() - started,
    }
  }

  if (grader.mode === 'json_schema') {
    let schema: unknown
    try {
      schema = JSON.parse(grader.value)
    } catch (error) {
      return {
        ...base,
        status: 'error',
        reason: `Invalid JSON Schema: ${error instanceof Error ? error.message : String(error)}`,
        durationMs: Date.now() - started,
      }
    }
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
      return { ...base, status: 'error', reason: 'JSON Schema must be a JSON object.', durationMs: Date.now() - started }
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(stripJsonFence(input.output))
    } catch {
      return {
        ...base,
        status: 'failed',
        score: 0,
        reason: 'Output is not valid JSON.',
        durationMs: Date.now() - started,
      }
    }
    const errors = validateJsonSchema(parsed, schema as Record<string, unknown>)
    const passed = errors.length === 0
    return {
      ...base,
      status: passed ? 'passed' : 'failed',
      score: passed ? 1 : 0,
      reason: passed ? 'Output conforms to JSON Schema.' : errors.slice(0, 4).join('; '),
      durationMs: Date.now() - started,
    }
  }

  // mode === 'command'
  if (!input.workspacePath) {
    return { ...base, status: 'error', reason: 'Workspace directory is unavailable for command grader.', durationMs: Date.now() - started }
  }
  const timeoutMs = Math.min(Math.max(grader.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS, 500), MAX_COMMAND_TIMEOUT_MS)
  try {
    const { stdout, stderr } = await execFileAsync('/bin/sh', ['-c', grader.value], {
      cwd: input.workspacePath,
      timeout: timeoutMs,
      maxBuffer: 256 * 1024,
      signal,
      env: {
        ...process.env,
        EVAL_OUTPUT: input.output.slice(0, 32_000),
        EVAL_PROMPT: input.prompt.slice(0, 16_000),
      },
    })
    const snippet = (stdout || stderr).trim().slice(0, 240)
    return {
      ...base,
      status: 'passed',
      score: 1,
      reason: snippet ? `Command exited 0: ${snippet}` : 'Command exited 0.',
      durationMs: Date.now() - started,
    }
  } catch (error) {
    const err = error as { code?: number | string; killed?: boolean; stderr?: string; stdout?: string; message?: string }
    const outputSnippet = (err.stderr || err.stdout || '').trim().slice(0, 240)
    const isAborted = signal?.aborted || err.code === 'ABORT_ERR'
    if (isAborted) {
      return { ...base, status: 'error', reason: 'Command grader was cancelled.', durationMs: Date.now() - started }
    }
    if (typeof err.code === 'number') {
      return {
        ...base,
        status: 'failed',
        score: 0,
        reason: outputSnippet ? `Command exited ${err.code}: ${outputSnippet}` : `Command exited ${err.code}.`,
        durationMs: Date.now() - started,
      }
    }
    return {
      ...base,
      status: 'error',
      reason: err.killed ? `Command timed out after ${timeoutMs}ms.` : (err.message ?? 'Command execution failed.'),
      durationMs: Date.now() - started,
    }
  }
}

function normalizeToolName(name: string): string {
  return name.replace(/^mcp__.+?__(?=.+)/, '')
}

export function runTrajectoryGrader(
  grader: EvalTrajectoryGrader,
  trace: TracePage['selected'] | undefined,
  metrics: { durationMs?: number; totalTokens?: number },
): EvalGraderResult {
  const name = graderLabel(grader)
  const base = { graderId: grader.id, graderKind: grader.kind, graderName: name } as const
  if (!trace) {
    return { ...base, status: 'error', reason: 'No trace recorded for this run.' }
  }
  const steps = trace.steps
  const toolSteps = steps.filter(step => step.kind === 'tool')
  const modelSteps = steps.filter(step => step.kind === 'model')
  const calledExact = new Set(toolSteps.map(step => step.name))
  const calledNormalized = new Set(toolSteps.map(step => normalizeToolName(step.name)))
  const hasTool = (tool: string) => calledExact.has(tool) || calledNormalized.has(tool)
  const failures: string[] = []

  if (grader.requiredTools?.length) {
    const missing = grader.requiredTools.filter(tool => !hasTool(tool))
    if (missing.length) failures.push(`Missing required tool(s): ${missing.join(', ')}`)
  }
  if (grader.forbiddenTools?.length) {
    const used = grader.forbiddenTools.filter(tool => hasTool(tool))
    if (used.length) failures.push(`Forbidden tool(s) called: ${used.join(', ')}`)
  }
  const toolErrors = toolSteps.filter(step => step.status === 'failed').length
  if (grader.zeroToolErrors && toolErrors > 0) {
    failures.push(`${toolErrors} tool error(s) occurred`)
  }
  if (grader.maxTurns !== undefined && modelSteps.length > grader.maxTurns) {
    failures.push(`Model turns ${modelSteps.length} exceeded limit ${grader.maxTurns}`)
  }
  const durationMs = metrics.durationMs
  if (grader.maxDurationMs !== undefined && durationMs !== undefined && durationMs > grader.maxDurationMs) {
    failures.push(`Duration ${durationMs}ms exceeded limit ${grader.maxDurationMs}ms`)
  }
  const totalTokens = metrics.totalTokens ?? trace.totalTokens
  if (grader.maxTotalTokens !== undefined && totalTokens !== undefined && totalTokens > grader.maxTotalTokens) {
    failures.push(`Tokens ${totalTokens} exceeded limit ${grader.maxTotalTokens}`)
  }

  const passed = failures.length === 0
  return {
    ...base,
    status: passed ? 'passed' : 'failed',
    score: passed ? 1 : 0,
    reason: passed
      ? `Trajectory passed (${modelSteps.length} turn(s), ${toolSteps.length} tool call(s), ${toolErrors} error(s)).`
      : failures.join('; '),
  }
}

export async function runLlmJudgeGrader(
  grader: EvalLlmJudgeGrader,
  modelManager: ModelManager,
  input: {
    prompt: string
    context?: string
    expectedOutput?: string
    output: string
    toolCalls: number
    toolErrors: number
    turns: number
  },
  signal?: AbortSignal,
): Promise<EvalGraderResult> {
  const started = Date.now()
  const name = graderLabel(grader)
  const base = { graderId: grader.id, graderKind: grader.kind, graderName: name } as const

  const config = modelManager.auxiliary('classifier')
  if (!config?.enabled || !config.choice) {
    return {
      ...base,
      status: 'skipped',
      reason: 'Decision model is not enabled in Settings → Models → Decision. Skipped.',
      durationMs: Date.now() - started,
    }
  }
  const { provider, modelId } = config.choice
  if (!modelManager.auxiliaryChoice('classifier', config.choice)) {
    return {
      ...base,
      status: 'skipped',
      reason: 'Selected Decision model is unavailable in the provider catalog. Skipped.',
      durationMs: Date.now() - started,
    }
  }
  const model = modelManager.models.getModelOfType('classifier', provider, modelId)
  if (!model) {
    return {
      ...base,
      status: 'skipped',
      reason: 'Decision model is unavailable. Skipped.',
      durationMs: Date.now() - started,
    }
  }
  const timeout = AbortSignal.timeout(JUDGE_TIMEOUT_MS)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  const authorized = await modelManager.models.checkAuth(provider, { signal: combined }).catch(() => undefined)
  if (!authorized) {
    return {
      ...base,
      status: 'skipped',
      reason: 'Decision model provider credentials are not configured in Settings → Models. Skipped.',
      durationMs: Date.now() - started,
    }
  }

  let question: ClassifierQuestion
  if (grader.judgeType === 'bool') {
    question = { type: 'bool', instructions: grader.instructions, criteria: grader.criteria }
  } else if (grader.judgeType === 'score') {
    question = { type: 'score', instructions: grader.instructions, criteria: grader.criteria }
  } else {
    question = { type: 'choice', instructions: grader.instructions, criteria: grader.criteria }
  }

  const state: Record<string, string | number | boolean> = {
    prompt: input.prompt.slice(0, 8_000),
    output: input.output.slice(0, 16_000),
    turns: input.turns,
    toolCalls: input.toolCalls,
    toolErrors: input.toolErrors,
  }
  if (input.context) state.context = input.context.slice(0, 4_000)
  if (input.expectedOutput) state.expectedOutput = input.expectedOutput.slice(0, 4_000)

  try {
    const result = await modelManager.models.classify(model, { state, questions: { verdict: question } }, {
      signal: combined,
      maxRetries: 0,
    })
    const usage = result.usage ? {
      provider,
      model: modelId,
      totalTokens: result.usage.totalTokens,
      cost: result.usage.cost.total,
    } : { provider, model: modelId }

    if (result.stopReason !== 'stop') {
      return {
        ...base,
        status: 'error',
        reason: result.errorMessage ? `Decision model failed: ${result.errorMessage.slice(0, 200)}` : 'Decision model request failed.',
        durationMs: Date.now() - started,
        usage,
      }
    }
    const answer = result.answers.verdict
    if (!answer) {
      return { ...base, status: 'error', reason: 'Decision model returned no verdict.', durationMs: Date.now() - started, usage }
    }

    if (answer.type === 'bool') {
      const passed = answer.probability >= 0.5
      return {
        ...base,
        status: passed ? 'passed' : 'failed',
        score: Number(answer.probability.toFixed(4)),
        reason: `Decision model probability ${(answer.probability * 100).toFixed(1)}% (${passed ? 'true' : 'false'}).`,
        durationMs: Date.now() - started,
        usage,
      }
    }
    if (answer.type === 'score') {
      const threshold = grader.judgeType === 'score' ? (grader.minScore ?? 0.5) : 0.5
      const passed = answer.score >= threshold
      return {
        ...base,
        status: passed ? 'passed' : 'failed',
        score: Number(answer.score.toFixed(4)),
        reason: `Decision model score ${answer.score.toFixed(2)} (threshold ${threshold.toFixed(2)}, confidence ${(answer.confidence * 100).toFixed(0)}%).`,
        durationMs: Date.now() - started,
        usage,
      }
    }
    // choice
    const passingChoices = grader.judgeType === 'choice' ? grader.passingChoices : []
    const passed = passingChoices.includes(answer.choice)
    return {
      ...base,
      status: passed ? 'passed' : 'failed',
      score: passed ? 1 : 0,
      choice: answer.choice,
      reason: `Decision model chose "${answer.choice}" (confidence ${(answer.confidence * 100).toFixed(0)}%; passing: ${passingChoices.join(', ') || 'none'}).`,
      durationMs: Date.now() - started,
      usage,
    }
  } catch (error) {
    return {
      ...base,
      status: 'error',
      reason: combined.aborted
        ? (timeout.aborted ? 'Decision model timed out.' : 'Decision model grading cancelled.')
        : (error instanceof Error ? error.message.slice(0, 200) : 'Decision model request failed.'),
      durationMs: Date.now() - started,
    }
  }
}

export function computeSummary(results: readonly EvalCaseResult[]): EvalRunSummary {
  const total = results.length
  let completed = 0
  let passed = 0
  let failed = 0
  let errored = 0
  let stopped = 0
  let totalTokens = 0
  let totalDurationMs = 0
  for (const item of results) {
    if (item.status !== 'pending' && item.status !== 'running') completed++
    if (item.status === 'passed') passed++
    else if (item.status === 'failed') failed++
    else if (item.status === 'error') errored++
    else if (item.status === 'stopped') stopped++
    if (item.totalTokens) totalTokens += item.totalTokens
    if (item.durationMs) totalDurationMs += item.durationMs
  }
  const passRate = completed > 0 ? Number((passed / completed).toFixed(4)) : 0
  return { total, completed, passed, failed, errored, stopped, passRate, totalTokens, totalDurationMs }
}

export function createEvalManager(
  harness: Harness,
  storage: Storage,
  modelManager: ModelManager,
  bridge: EvalRuntimeBridge,
) {
  const controllers = new Map<string, AbortController>()
  const activeRunners = new Map<string, Promise<void>>()

  async function listDatasets(): Promise<EvalDataset[]> {
    const doc = await harness.snapshot(EvalDatasetsDoc, ctx)
    return structuredClone(doc?.datasets ?? []).sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async function getDataset(id: string): Promise<EvalDataset | undefined> {
    const doc = await harness.snapshot(EvalDatasetsDoc, ctx)
    const found = doc?.datasets.find(item => item.id === id)
    return found ? structuredClone(found) : undefined
  }

  async function createDataset(input: EvalDatasetInput): Promise<EvalDataset> {
    const now = Date.now()
    const dataset: EvalDataset = toStrictJson({
      id: randomUUID(),
      name: input.name.trim(),
      description: input.description?.trim() || undefined,
      version: 1,
      cases: [],
      createdAt: now,
      updatedAt: now,
    })
    await harness.commit(async tx => {
      const doc = await tx.doc(EvalDatasetsDoc)
      doc.datasets.unshift(dataset)
    }, ctx)
    return structuredClone(dataset)
  }

  async function updateDataset(id: string, input: EvalDatasetInput): Promise<EvalDataset | undefined> {
    return harness.commit(async tx => {
      const doc = await tx.doc(EvalDatasetsDoc)
      const target = doc.datasets.find(item => item.id === id)
      if (!target) return undefined
      target.name = input.name.trim()
      const desc = input.description?.trim()
      if (desc) target.description = desc
      else delete target.description
      target.updatedAt = Date.now()
      return structuredClone(target)
    }, ctx)
  }

  async function deleteDataset(id: string): Promise<boolean> {
    return harness.commit(async tx => {
      const doc = await tx.doc(EvalDatasetsDoc)
      const index = doc.datasets.findIndex(item => item.id === id)
      if (index === -1) return false
      doc.datasets.splice(index, 1)
      return true
    }, ctx)
  }

  function normalizeGraders(graders: EvalGrader[]): EvalGrader[] {
    return graders.map(grader => ({ ...grader, id: grader.id || randomUUID() }))
  }

  async function addCase(datasetId: string, input: EvalCaseInput): Promise<EvalCase | undefined> {
    return harness.commit(async tx => {
      const doc = await tx.doc(EvalDatasetsDoc)
      const dataset = doc.datasets.find(item => item.id === datasetId)
      if (!dataset) return undefined
      const now = Date.now()
      const evalCase: EvalCase = toStrictJson({
        id: randomUUID(),
        title: input.title.trim(),
        prompt: input.prompt.trim(),
        context: input.context?.trim() || undefined,
        expectedOutput: input.expectedOutput?.trim() || undefined,
        graders: normalizeGraders(input.graders),
        source: input.source ?? { kind: 'manual' },
        version: 1,
        createdAt: now,
        updatedAt: now,
      })
      dataset.cases.push(evalCase)
      dataset.version += 1
      dataset.updatedAt = now
      return structuredClone(evalCase)
    }, ctx)
  }

  async function updateCase(datasetId: string, caseId: string, input: EvalCaseInput): Promise<EvalCase | undefined> {
    return harness.commit(async tx => {
      const doc = await tx.doc(EvalDatasetsDoc)
      const dataset = doc.datasets.find(item => item.id === datasetId)
      const index = dataset?.cases.findIndex(item => item.id === caseId) ?? -1
      if (!dataset || index === -1) return undefined
      const target = dataset.cases[index]
      const now = Date.now()
      const updated: EvalCase = toStrictJson({
        id: target.id,
        title: input.title.trim(),
        prompt: input.prompt.trim(),
        context: input.context?.trim() || undefined,
        expectedOutput: input.expectedOutput?.trim() || undefined,
        graders: normalizeGraders(input.graders),
        source: input.source ?? target.source,
        version: target.version + 1,
        createdAt: target.createdAt,
        updatedAt: now,
      })
      dataset.cases[index] = updated
      dataset.version += 1
      dataset.updatedAt = now
      return structuredClone(updated)
    }, ctx)
  }

  async function deleteCase(datasetId: string, caseId: string): Promise<boolean> {
    return harness.commit(async tx => {
      const doc = await tx.doc(EvalDatasetsDoc)
      const dataset = doc.datasets.find(item => item.id === datasetId)
      if (!dataset) return false
      const index = dataset.cases.findIndex(item => item.id === caseId)
      if (index === -1) return false
      dataset.cases.splice(index, 1)
      dataset.version += 1
      dataset.updatedAt = Date.now()
      return true
    }, ctx)
  }

  async function saveRun(run: EvalRun): Promise<void> {
    run.summary = computeSummary(run.results)
    await harness.commit(async tx => {
      const doc = await tx.doc(EvalRunDoc, run.id, null)
      doc.run = toStrictJson(run)
    }, ctx)
  }

  async function getRun(runId: string): Promise<EvalRun | undefined> {
    const doc = await harness.snapshot(EvalRunDoc, runId, ctx)
    return doc?.run ? structuredClone(doc.run) : undefined
  }

  async function listRuns(datasetId?: string): Promise<EvalRun[]> {
    const index = await harness.snapshot(EvalRunIndexDoc, ctx)
    const ids = index?.ids ?? []
    const runs = await Promise.all(ids.map(id => getRun(id)))
    return runs
      .filter((run): run is EvalRun => run !== undefined && (!datasetId || run.datasetId === datasetId))
  }

  async function deleteRun(runId: string): Promise<boolean> {
    await stopRun(runId)
    return harness.commit(async tx => {
      const index = await tx.doc(EvalRunIndexDoc)
      const pos = index.ids.indexOf(runId)
      if (pos === -1) return false
      index.ids.splice(pos, 1)
      const doc = await tx.doc(EvalRunDoc, runId, null)
      delete doc.run
      return true
    }, ctx)
  }

  async function waitForConversationTerminal(
    sessionId: number,
    requestId: string,
    isTeam: boolean,
    signal: AbortSignal,
  ): Promise<{ status: 'succeeded' | 'failed' | 'stopped' | 'interrupted'; reason?: string }> {
    const conversationId = sessionId as ConversationId
    while (!signal.aborted) {
      if (isTeam) {
        const state = await harness.snapshot(TeamState, conversationId, ctx)
        if (!state?.active) {
          const trace = await bridge.readInternalTrace(sessionId, requestId)
          const runStatus = trace?.selected?.run.status
          if (runStatus === 'succeeded') return { status: 'succeeded' }
          if (runStatus === 'stopped') return { status: 'stopped' }
          if (runStatus === 'interrupted') return { status: 'interrupted', reason: trace?.selected?.run.reason }
          return { status: 'failed', reason: trace?.selected?.run.reason }
        }
      } else {
        const outcome = await harness.commit(async tx => {
          const submission = await tx.submissionByRequest(conversationId, requestId)
          if (!submission || submission.type !== 'input') return undefined
          return submissionOutcome(tx, submission, await tx.doc(LiveDoc, conversationId))
        }, ctx)
        if (outcome && outcome.status !== 'starting' && outcome.status !== 'running' && outcome.status !== 'unknown') {
          return { status: outcome.status, reason: outcome.reason }
        }
      }
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 150)
        const onAbort = () => {
          clearTimeout(timer)
          resolve()
        }
        signal.addEventListener('abort', onAbort, { once: true })
      })
    }
    return { status: 'stopped' }
  }

  function launchRunner(runId: string, caseMap: Map<string, EvalCase>) {
    if (activeRunners.has(runId)) return
    const controller = new AbortController()
    controllers.set(runId, controller)
    const promise = (async () => {
      try {
        const run = await getRun(runId)
        if (!run || (run.status !== 'running' && run.status !== 'queued')) return
        const workspace = bridge.resolveWorkspace(run.harness.workspaceId)
        const target = bridge.resolveTarget(run.harness)
        if (!workspace || !target) {
          run.status = 'failed'
          run.error = !workspace ? 'Target workspace is unavailable.' : 'Target profile or team is unavailable.'
          run.endedAt = Date.now()
          await saveRun(run)
          return
        }
        run.status = 'running'
        run.startedAt ??= Date.now()
        await saveRun(run)

        for (const item of run.results) {
          if (item.status !== 'pending' && item.status !== 'running') continue
          if (controller.signal.aborted) {
            item.status = 'stopped'
            item.endedAt = Date.now()
            continue
          }
          const evalCase = caseMap.get(item.caseId)
          if (!evalCase) {
            item.status = 'error'
            item.error = 'Case definition is no longer available.'
            item.endedAt = Date.now()
            await saveRun(run)
            continue
          }

          item.status = 'running'
          item.startedAt ??= Date.now()
          await saveRun(run)

          try {
            let sessionId = item.sessionId
            let requestId = item.requestId
            if (!sessionId || !requestId) {
              const created = await bridge.createInternalSession(
                workspace,
                target.profile,
                run.harness.modelChoice,
                run.id,
                target.team,
              )
              sessionId = created.id
              requestId = randomUUID()
              item.sessionId = sessionId
              item.requestId = requestId
              await saveRun(run)

              const promptText = evalCase.context ? `${evalCase.context}\n\n${evalCase.prompt}` : evalCase.prompt
              const admitted = await bridge.sendInternal(sessionId, promptText, requestId)
              if (admitted !== 'accepted') {
                item.status = 'error'
                item.error = `Could not start evaluation session (${admitted}).`
                item.endedAt = Date.now()
                await saveRun(run)
                continue
              }
            }

            const execResult = await waitForConversationTerminal(
              sessionId,
              requestId,
              run.harness.targetKind === 'team',
              controller.signal,
            )

            if (controller.signal.aborted) {
              await bridge.stopInternal(sessionId).catch(() => {})
              item.status = 'stopped'
              item.endedAt = Date.now()
              await saveRun(run)
              continue
            }

            const tracePage = await bridge.readInternalTrace(sessionId, requestId)
            const selected = tracePage?.selected
            const output = await bridge.readInternalOutput(sessionId)
            const endedAt = Date.now()
            const durationMs = selected?.run.startedAt !== undefined && selected?.run.endedAt !== undefined
              ? Math.max(0, selected.run.endedAt - selected.run.startedAt)
              : Math.max(0, endedAt - (item.startedAt ?? endedAt))

            const steps = selected?.steps ?? []
            const toolSteps = steps.filter(step => step.kind === 'tool')
            const modelSteps = steps.filter(step => step.kind === 'model')
            const toolErrors = toolSteps.filter(step => step.status === 'failed').length

            item.output = output
            item.durationMs = durationMs
            item.totalTokens = selected?.totalTokens
            item.inputTokens = selected?.inputTokens
            item.outputTokens = selected?.outputTokens
            item.toolCalls = toolSteps.length
            item.toolErrors = toolErrors
            item.turns = modelSteps.length
            item.endedAt = endedAt

            if (execResult.status !== 'succeeded') {
              item.status = execResult.status === 'stopped' ? 'stopped' : 'error'
              item.error = execResult.reason ? `Agent run ended with ${execResult.status} (${execResult.reason}).` : `Agent run ended with ${execResult.status}.`
              item.graderResults = []
              await saveRun(run)
              continue
            }

            const graderResults: EvalGraderResult[] = []
            for (const grader of evalCase.graders) {
              if (controller.signal.aborted) break
              if (grader.kind === 'deterministic') {
                graderResults.push(await runDeterministicGrader(grader, {
                  output,
                  prompt: evalCase.prompt,
                  workspacePath: workspace.path,
                }, controller.signal))
              } else if (grader.kind === 'trajectory') {
                graderResults.push(runTrajectoryGrader(grader, selected, {
                  durationMs,
                  totalTokens: selected?.totalTokens,
                }))
              } else {
                graderResults.push(await runLlmJudgeGrader(grader, modelManager, {
                  prompt: evalCase.prompt,
                  context: evalCase.context,
                  expectedOutput: evalCase.expectedOutput,
                  output,
                  toolCalls: toolSteps.length,
                  toolErrors,
                  turns: modelSteps.length,
                }, controller.signal))
              }
            }

            item.graderResults = graderResults
            const hasError = graderResults.some(result => result.status === 'error')
            const hasFailed = graderResults.some(result => result.status === 'failed')
            item.status = hasError ? 'error' : hasFailed ? 'failed' : 'passed'
            await saveRun(run)
          } catch (error) {
            item.status = 'error'
            item.error = error instanceof Error ? error.message.slice(0, 300) : 'Case execution failed.'
            item.endedAt = Date.now()
            await saveRun(run)
          }
        }

        if (controller.signal.aborted) {
          for (const item of run.results) {
            if (item.status === 'pending' || item.status === 'running') {
              item.status = 'stopped'
              item.endedAt = Date.now()
            }
          }
          run.status = 'stopped'
        } else {
          run.status = 'completed'
        }
        run.endedAt = Date.now()
        await saveRun(run)
      } finally {
        controllers.delete(runId)
        activeRunners.delete(runId)
      }
    })()
    activeRunners.set(runId, promise)
  }

  async function startRun(params: {
    dataset: EvalDataset
    harness: EvalHarnessSnapshot
    trials?: number
    budget?: EvalRunBudget
  }): Promise<EvalRun> {
    const trials = Math.min(Math.max(params.trials ?? 1, 1), 10)
    const now = Date.now()
    const results: EvalCaseResult[] = []
    for (const evalCase of params.dataset.cases) {
      for (let trialIndex = 0; trialIndex < trials; trialIndex++) {
        results.push({
          caseId: evalCase.id,
          caseTitle: evalCase.title,
          caseVersion: evalCase.version,
          trialIndex,
          status: 'pending',
          graderResults: [],
        })
      }
    }
    const run: EvalRun = toStrictJson({
      id: randomUUID(),
      datasetId: params.dataset.id,
      datasetName: params.dataset.name,
      datasetVersion: params.dataset.version,
      status: 'running',
      trials,
      harness: params.harness,
      budget: params.budget,
      summary: computeSummary(results),
      results,
      createdAt: now,
      startedAt: now,
    })
    await harness.commit(async tx => {
      const index = await tx.doc(EvalRunIndexDoc)
      index.ids.unshift(run.id)
      const doc = await tx.doc(EvalRunDoc, run.id, null)
      doc.run = toStrictJson(run)
    }, ctx)
    const caseMap = new Map(params.dataset.cases.map(item => [item.id, structuredClone(item)]))
    launchRunner(run.id, caseMap)
    return structuredClone(run)
  }

  async function stopRun(runId: string): Promise<EvalRun | undefined> {
    const controller = controllers.get(runId)
    const run = await getRun(runId)
    if (!run) return undefined
    if (controller) {
      controller.abort()
      for (const item of run.results) {
        if (item.status === 'running' && item.sessionId) {
          await bridge.stopInternal(item.sessionId).catch(() => {})
        }
      }
      await activeRunners.get(runId)?.catch(() => {})
      return getRun(runId)
    }
    if (run.status === 'running' || run.status === 'queued') {
      for (const item of run.results) {
        if (item.status === 'pending' || item.status === 'running') {
          item.status = 'stopped'
          item.endedAt = Date.now()
        }
      }
      run.status = 'stopped'
      run.endedAt = Date.now()
      await saveRun(run)
    }
    return run
  }

  async function resumePendingRuns(): Promise<void> {
    const runs = await listRuns()
    for (const run of runs) {
      if (run.status !== 'running' && run.status !== 'queued') continue
      const dataset = await getDataset(run.datasetId)
      if (!dataset) {
        run.status = 'failed'
        run.error = 'Source dataset was deleted before this run could resume.'
        run.endedAt = Date.now()
        await saveRun(run)
        continue
      }
      const caseMap = new Map(dataset.cases.map(item => [item.id, structuredClone(item)]))
      launchRunner(run.id, caseMap)
    }
  }

  async function caseTrace(runId: string, caseId: string, trialIndex = 0): Promise<TracePage | undefined> {
    const run = await getRun(runId)
    const result = run?.results.find(item => item.caseId === caseId && item.trialIndex === trialIndex)
    if (!result?.sessionId) return undefined
    return bridge.readInternalTrace(result.sessionId, result.requestId)
  }

  async function close(): Promise<void> {
    for (const controller of controllers.values()) controller.abort()
    await Promise.allSettled(activeRunners.values())
  }

  return {
    listDatasets,
    getDataset,
    createDataset,
    updateDataset,
    deleteDataset,
    addCase,
    updateCase,
    deleteCase,
    listRuns,
    getRun,
    startRun,
    stopRun,
    deleteRun,
    caseTrace,
    resumePendingRuns,
    close,
    storage,
  }
}

export type EvalManager = ReturnType<typeof createEvalManager>
