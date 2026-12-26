import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context'
import type { ClassifierQuestion } from '@earendil-works/pi-ai'
import { defineDoc, defineDocFamily, LiveDoc } from '@earendil-works/pi-durable'
import type { ConversationId, Harness, Storage } from '@earendil-works/pi-durable'
import type {
  AgentProfile,
  EvalBaseline,
  EvalCase,
  EvalCaseInput,
  EvalCaseResult,
  EvalCompareCase,
  EvalCompareOutcome,
  EvalCompareResult,
  EvalDataset,
  EvalDatasetInput,
  EvalDeterministicGrader,
  EvalGrader,
  EvalGraderPreset,
  EvalGraderPresetInput,
  EvalGraderResult,
  EvalHarnessProposal,
  EvalHarnessReflection,
  EvalHarnessSnapshot,
  EvalHumanReview,
  EvalIsolationMode,
  EvalLlmJudgeGrader,
  EvalMatrixRun,
  EvalPairwiseInput,
  EvalPairwiseResult,
  EvalParetoStatus,
  EvalParetoVerdict,
  EvalProposalPreviousSnapshot,
  EvalRun,
  EvalRunBudget,
  EvalRunSummary,
  EvalTrajectoryGrader,
  ModelChoice,
  SessionDiagnosticReport,
  TracePage,
} from '../protocol/index.ts'
import { captureWorkspaceDiff, prepareIsolatedWorkspace, runOutcomeGrader } from './eval-isolation.ts'
import type { EvalSandboxContext } from './eval-isolation.ts'
import { proposeHarnessWithModel, runChatModelJudge, runPairwiseChatJudge } from './eval-judge.ts'
import { SandboxUnavailableError } from './sandbox.ts'
import type { GovernanceLog } from './governance-log.ts'
import type { ModelManager } from './models.ts'
import type { PreferenceStore } from './preferences.ts'
import { submissionOutcome } from './runs.ts'
import { formatSessionDiagnosticMarkdown } from './session-diagnostics.ts'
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

const EvalBaselinesDoc = defineDoc<{ baselines: EvalBaseline[] }>({
  kind: 'app.eval-baselines',
  scope: 'session',
  version: 1,
  checkpointWhen: () => false,
  initial: () => ({ baselines: [] }),
})

const EvalGraderPresetsDoc = defineDoc<{ presets: EvalGraderPreset[] }>({
  kind: 'app.eval-grader-presets',
  scope: 'session',
  version: 1,
  checkpointWhen: () => false,
  initial: () => ({ presets: [] }),
})

const EvalMatricesDoc = defineDoc<{ matrices: EvalMatrixRun[] }>({
  kind: 'app.eval-matrices',
  scope: 'session',
  version: 1,
  checkpointWhen: () => false,
  initial: () => ({ matrices: [] }),
})

const EvalProposalsDoc = defineDoc<{ proposals: EvalHarnessProposal[] }>({
  kind: 'app.eval-proposals',
  scope: 'session',
  version: 1,
  checkpointWhen: () => false,
  initial: () => ({ proposals: [] }),
})

const EvalReflectionsDoc = defineDoc<{ reflections: EvalHarnessReflection[] }>({
  kind: 'app.eval-reflections',
  scope: 'session',
  version: 1,
  checkpointWhen: () => false,
  initial: () => ({ reflections: [] }),
})

export type EvalWorkspace = { id: string; label: string; path: string }

export type EvalRuntimeBridge = {
  createInternalSession(
    workspace: EvalWorkspace,
    profile: AgentProfile,
    model: ModelChoice,
    evalRunId: string,
    team?: TeamConfiguration,
    options?: { cwdOverride?: string; instructionsOverride?: string },
  ): Promise<{ id: number; modelLabel: string }>
  sendInternal(sessionId: number, prompt: string, requestId: string): Promise<'accepted' | 'missing' | 'busy'>
  stopInternal(sessionId: number): Promise<void>
  readInternalTrace(sessionId: number, requestId?: string): Promise<TracePage | undefined>
  readInternalOutput(sessionId: number): Promise<string>
  diagnoseInternalSession?(sessionId: number): Promise<SessionDiagnosticReport | undefined>
  resolveWorkspace(id: string): EvalWorkspace | undefined
  resolveTarget(harness: EvalHarnessSnapshot): { profile: AgentProfile; team?: TeamConfiguration } | undefined
  registerEvalCwd(cwd: string): () => void
  resolveSandbox?(workspaceId: string, profileId: string, activeCwd: string): EvalSandboxContext | undefined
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
  if (grader.kind === 'outcome') return 'Workspace outcome'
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
  input: { output: string; prompt: string; workspacePath?: string; sandbox?: EvalSandboxContext },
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
      return { ...base, status: 'failed', score: 0, reason: 'Output is not valid JSON.', durationMs: Date.now() - started }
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

  if (!input.workspacePath) {
    return { ...base, status: 'error', reason: 'Workspace directory is unavailable for command grader.', durationMs: Date.now() - started }
  }
  const timeoutMs = Math.min(Math.max(grader.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS, 500), MAX_COMMAND_TIMEOUT_MS)
  const evalEnv = {
    EVAL_OUTPUT: input.output.slice(0, 32_000),
    EVAL_PROMPT: input.prompt.slice(0, 16_000),
  }
  if (input.sandbox) {
    try {
      const result = await input.sandbox.manager.runCommand(['/bin/sh', '-c', grader.value], {
        cwd: input.workspacePath,
        workspaceRoot: input.workspacePath,
        policy: input.sandbox.policy,
        workspaceId: input.sandbox.workspaceId,
        profileId: input.sandbox.profileId,
        otherWorkspaces: input.sandbox.otherWorkspaces,
        env: evalEnv,
        timeoutMs,
        maxBuffer: 256 * 1024,
        signal,
      })
      if (result.aborted) {
        return { ...base, status: 'error', reason: 'Command grader was cancelled.', durationMs: Date.now() - started }
      }
      if (result.code === 0) {
        const snippet = (result.stdout || result.stderr).trim().slice(0, 240)
        return {
          ...base,
          status: 'passed',
          score: 1,
          reason: snippet ? `Command exited 0: ${snippet}` : 'Command exited 0.',
          durationMs: Date.now() - started,
        }
      }
      if (result.killed) {
        return {
          ...base,
          status: 'error',
          reason: `Command timed out after ${timeoutMs}ms.`,
          durationMs: Date.now() - started,
        }
      }
      const outputSnippet = (result.stderr || result.stdout).trim().slice(0, 240)
      return {
        ...base,
        status: 'failed',
        score: 0,
        reason: outputSnippet ? `Command exited ${result.code}: ${outputSnippet}` : `Command exited ${result.code}.`,
        durationMs: Date.now() - started,
      }
    } catch (error) {
      if (error instanceof SandboxUnavailableError) {
        return { ...base, status: 'error', reason: error.message, durationMs: Date.now() - started }
      }
      return {
        ...base,
        status: 'error',
        reason: error instanceof Error ? error.message : 'Command execution failed.',
        durationMs: Date.now() - started,
      }
    }
  }
  try {
    const { stdout, stderr } = await execFileAsync('/bin/sh', ['-c', grader.value], {
      cwd: input.workspacePath,
      timeout: timeoutMs,
      maxBuffer: 256 * 1024,
      signal,
      env: {
        ...process.env,
        ...evalEnv,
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
    if (signal?.aborted || err.code === 'ABORT_ERR') {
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
  options?: {
    preferredJudgeModel?: ModelChoice
    signal?: AbortSignal
  },
): Promise<EvalGraderResult> {
  const started = Date.now()
  const name = graderLabel(grader)
  const base = { graderId: grader.id, graderKind: grader.kind, graderName: name } as const

  // Priority: grader.judgeModel -> run/default Judge Model -> F34 Decision Model
  const explicitJudge = grader.judgeModel ?? options?.preferredJudgeModel
  if (explicitJudge) {
    return runChatModelJudge(modelManager, explicitJudge, grader, name, input, options?.signal)
  }

  const config = modelManager.auxiliary('classifier')
  if (!config?.enabled || !config.choice) {
    return {
      ...base,
      status: 'skipped',
      reason: 'No Eval Judge model or Decision model is configured. Skipped.',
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
    return { ...base, status: 'skipped', reason: 'Decision model is unavailable. Skipped.', durationMs: Date.now() - started }
  }
  const timeout = AbortSignal.timeout(JUDGE_TIMEOUT_MS)
  const combined = options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout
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

function percentile(values: number[], p: number): number | undefined {
  if (!values.length) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1))
  return sorted[index]
}

export function datasetRequiresIsolation(dataset: Pick<EvalDataset, 'cases'>): boolean {
  return dataset.cases.some(evalCase =>
    evalCase.graders.some(grader =>
      grader.kind === 'outcome' || (grader.kind === 'deterministic' && grader.mode === 'command'),
    ),
  )
}

export function computeSummary(results: readonly EvalCaseResult[], trials = 1): EvalRunSummary {
  const total = results.length
  let completed = 0
  let passed = 0
  let failed = 0
  let errored = 0
  let stopped = 0
  let incomplete = 0
  let totalTokens = 0
  let totalCostUsd = 0
  let hasCost = false
  let judgeTokens = 0
  let judgeCostUsd = 0
  let hasJudgeCost = false
  let totalDurationMs = 0
  const durations: number[] = []
  let humanReviewed = 0
  let humanAgreed = 0

  const byCase = new Map<string, EvalCaseResult[]>()
  for (const item of results) {
    const effectiveStatus = item.humanReview ? item.humanReview.verdict : item.status
    if (item.status !== 'pending' && item.status !== 'running') completed++
    if (effectiveStatus === 'passed') passed++
    else if (effectiveStatus === 'failed') failed++
    else if (item.status === 'incomplete') incomplete++
    else if (item.status === 'error') errored++
    else if (item.status === 'stopped') stopped++

    if (item.totalTokens) totalTokens += item.totalTokens
    if (item.costUsd !== undefined) { totalCostUsd += item.costUsd; hasCost = true }
    if (item.judgeTokens) judgeTokens += item.judgeTokens
    if (item.judgeCostUsd !== undefined) { judgeCostUsd += item.judgeCostUsd; hasJudgeCost = true }
    if (item.durationMs !== undefined) {
      totalDurationMs += item.durationMs
      durations.push(item.durationMs)
    }
    if (item.humanReview && (item.status === 'passed' || item.status === 'failed')) {
      humanReviewed++
      if (item.status === item.humanReview.verdict) humanAgreed++
    }
    const list = byCase.get(item.caseId) ?? []
    list.push(item)
    byCase.set(item.caseId, list)
  }

  // Exclude errored, stopped, and incomplete cases from the passRate denominator (#201).
  const evaluated = passed + failed
  const passRate = evaluated > 0 ? Number((passed / evaluated).toFixed(4)) : 0
  const hasExplicitSplit = results.some(item => item.split === 'dev' || item.split === 'holdout')
  let devPassRate: number | undefined
  let holdoutPassRate: number | undefined
  if (hasExplicitSplit) {
    let devPassed = 0
    let devFailed = 0
    let holdoutPassed = 0
    let holdoutFailed = 0
    for (const item of results) {
      const effectiveStatus = item.humanReview ? item.humanReview.verdict : item.status
      if (effectiveStatus !== 'passed' && effectiveStatus !== 'failed') continue
      if (item.split === 'holdout') {
        if (effectiveStatus === 'passed') holdoutPassed++
        else holdoutFailed++
      } else {
        if (effectiveStatus === 'passed') devPassed++
        else devFailed++
      }
    }
    if (devPassed + devFailed > 0) devPassRate = Number((devPassed / (devPassed + devFailed)).toFixed(4))
    if (holdoutPassed + holdoutFailed > 0) holdoutPassRate = Number((holdoutPassed / (holdoutPassed + holdoutFailed)).toFixed(4))
  }
  let passAtK: number | undefined
  let passPowK: number | undefined
  if (trials > 1 && byCase.size > 0) {
    let atLeastOneCount = 0
    let allPassedCount = 0
    let evaluatedCases = 0
    for (const group of byCase.values()) {
      const done = group.filter(r => r.status !== 'pending' && r.status !== 'running')
      if (!done.length) continue
      evaluatedCases++
      const statuses = done.map(r => (r.humanReview ? r.humanReview.verdict : r.status))
      if (statuses.some(s => s === 'passed')) atLeastOneCount++
      if (done.length >= trials && statuses.every(s => s === 'passed')) allPassedCount++
    }
    if (evaluatedCases > 0) {
      passAtK = Number((atLeastOneCount / evaluatedCases).toFixed(4))
      passPowK = Number((allPassedCount / evaluatedCases).toFixed(4))
    }
  }

  return {
    total,
    completed,
    passed,
    failed,
    errored,
    stopped,
    ...(incomplete > 0 ? { incomplete } : {}),
    passRate,
    ...(devPassRate !== undefined ? { devPassRate } : {}),
    ...(holdoutPassRate !== undefined ? { holdoutPassRate } : {}),
    ...(passAtK !== undefined ? { passAtK, passPowK } : {}),
    ...(durations.length ? { p50DurationMs: percentile(durations, 0.5), p95DurationMs: percentile(durations, 0.95) } : {}),
    totalTokens,
    ...(hasCost ? { totalCostUsd: Number(totalCostUsd.toFixed(6)) } : {}),
    ...(judgeTokens > 0 ? { judgeTokens } : {}),
    ...(hasJudgeCost ? { judgeCostUsd: Number(judgeCostUsd.toFixed(6)) } : {}),
    totalDurationMs,
    ...(humanReviewed > 0 ? {
      humanReviewed,
      humanJudgeAgreement: Number((humanAgreed / humanReviewed).toFixed(4)),
    } : {}),
  }
}

function splitPassRate(run: EvalRun, split: 'dev' | 'holdout', caseSplits: Map<string, 'dev' | 'holdout'>): number | undefined {
  let passed = 0
  let failed = 0
  for (const item of run.results) {
    const effective = item.humanReview ? item.humanReview.verdict : item.status
    if (effective !== 'passed' && effective !== 'failed') continue
    const itemSplit = item.split ?? caseSplits.get(item.caseId)
    const matches = split === 'holdout' ? itemSplit === 'holdout' : itemSplit !== 'holdout'
    if (!matches) continue
    if (effective === 'passed') passed++
    else failed++
  }
  return passed + failed > 0 ? Number((passed / (passed + failed)).toFixed(4)) : undefined
}

export function evaluateParetoVerdict(baseRun: EvalRun, probeRun: EvalRun, dataset?: EvalDataset): EvalParetoVerdict {
  const caseSplits = new Map<string, 'dev' | 'holdout'>()
  for (const c of dataset?.cases ?? []) {
    if (c.split) caseSplits.set(c.id, c.split)
  }
  const hasHoldout = [...caseSplits.values()].includes('holdout')
    || baseRun.results.some(r => r.split === 'holdout')
    || probeRun.results.some(r => r.split === 'holdout')

  const baseDev = baseRun.summary.devPassRate ?? (hasHoldout ? splitPassRate(baseRun, 'dev', caseSplits) : undefined) ?? baseRun.summary.passRate
  const probeDev = probeRun.summary.devPassRate ?? (hasHoldout ? splitPassRate(probeRun, 'dev', caseSplits) : undefined) ?? probeRun.summary.passRate
  const devPassRateDelta = Number((probeDev - baseDev).toFixed(4))

  const baseHoldout = hasHoldout ? (baseRun.summary.holdoutPassRate ?? splitPassRate(baseRun, 'holdout', caseSplits)) : undefined
  const probeHoldout = hasHoldout ? (probeRun.summary.holdoutPassRate ?? splitPassRate(probeRun, 'holdout', caseSplits)) : undefined
  const holdoutPassRateDelta = baseHoldout !== undefined && probeHoldout !== undefined
    ? Number((probeHoldout - baseHoldout).toFixed(4))
    : undefined

  const p50DurationDeltaMs = baseRun.summary.p50DurationMs !== undefined && probeRun.summary.p50DurationMs !== undefined
    ? Math.round(probeRun.summary.p50DurationMs - baseRun.summary.p50DurationMs)
    : undefined

  const baseCompleted = Math.max(1, baseRun.summary.completed)
  const probeCompleted = Math.max(1, probeRun.summary.completed)
  const baseAvgTokens = baseRun.summary.totalTokens / baseCompleted
  const probeAvgTokens = probeRun.summary.totalTokens / probeCompleted
  const avgTokensDelta = baseRun.summary.totalTokens > 0 || probeRun.summary.totalTokens > 0
    ? Math.round(probeAvgTokens - baseAvgTokens)
    : undefined

  const baseToolErrors = baseRun.results.reduce((acc, r) => acc + (r.toolErrors ?? 0), 0)
  const probeToolErrors = probeRun.results.reduce((acc, r) => acc + (r.toolErrors ?? 0), 0)
  const toolErrorsDelta = probeToolErrors - baseToolErrors

  const reasons: string[] = []
  if (devPassRateDelta > 0) reasons.push(`Dev pass rate improved by +${Math.round(devPassRateDelta * 100)}%.`)
  else if (devPassRateDelta < 0) reasons.push(`Dev pass rate regressed by ${Math.round(devPassRateDelta * 100)}%.`)

  if (holdoutPassRateDelta !== undefined) {
    if (holdoutPassRateDelta > 0) reasons.push(`Holdout pass rate improved by +${Math.round(holdoutPassRateDelta * 100)}%.`)
    else if (holdoutPassRateDelta < 0) reasons.push(`Holdout pass rate regressed by ${Math.round(holdoutPassRateDelta * 100)}% (possible overfitting).`)
    else reasons.push('Holdout pass rate held steady.')
  }

  const latencyImproved = p50DurationDeltaMs !== undefined && baseRun.summary.p50DurationMs !== undefined
    && baseRun.summary.p50DurationMs > 0 && p50DurationDeltaMs <= -baseRun.summary.p50DurationMs * 0.1
  const latencyExploded = p50DurationDeltaMs !== undefined && baseRun.summary.p50DurationMs !== undefined
    && baseRun.summary.p50DurationMs > 0 && p50DurationDeltaMs > baseRun.summary.p50DurationMs * 0.5
  if (latencyImproved) reasons.push(`p50 latency improved by ${p50DurationDeltaMs}ms.`)
  else if (latencyExploded) reasons.push(`p50 latency increased significantly (+${p50DurationDeltaMs}ms).`)

  const tokensImproved = avgTokensDelta !== undefined && baseAvgTokens > 0 && avgTokensDelta <= -baseAvgTokens * 0.1
  const tokensExploded = avgTokensDelta !== undefined && baseAvgTokens > 0 && avgTokensDelta > baseAvgTokens * 0.5
  if (tokensImproved) reasons.push(`Average tokens decreased by ${Math.abs(avgTokensDelta!)}/case.`)
  else if (tokensExploded) reasons.push(`Average tokens increased significantly (+${avgTokensDelta}/case).`)

  if (toolErrorsDelta < 0) reasons.push(`Tool errors reduced by ${Math.abs(toolErrorsDelta)}.`)
  else if (toolErrorsDelta > 0) reasons.push(`Tool errors increased by +${toolErrorsDelta}.`)

  let status: EvalParetoStatus
  const qualityImproved = devPassRateDelta > 0 || (holdoutPassRateDelta !== undefined && holdoutPassRateDelta > 0)
  const efficiencyOrSafetyImproved = latencyImproved || tokensImproved || toolErrorsDelta < 0
  const hasSecondaryRegression = latencyExploded || tokensExploded || toolErrorsDelta > 0

  if ((holdoutPassRateDelta !== undefined && holdoutPassRateDelta < 0) || devPassRateDelta < 0) {
    status = 'regressed'
  } else if (!qualityImproved && !efficiencyOrSafetyImproved && hasSecondaryRegression) {
    status = 'regressed'
  } else if ((qualityImproved || efficiencyOrSafetyImproved) && !hasSecondaryRegression) {
    status = 'pareto_improved'
  } else {
    status = 'tradeoff'
    if (!reasons.length) reasons.push('No measurable delta across quality, latency, tokens, or tool errors.')
  }

  return {
    status,
    devPassRateDelta,
    ...(holdoutPassRateDelta !== undefined ? { holdoutPassRateDelta } : {}),
    ...(p50DurationDeltaMs !== undefined ? { p50DurationDeltaMs } : {}),
    ...(avgTokensDelta !== undefined ? { avgTokensDelta } : {}),
    ...(toolErrorsDelta !== 0 ? { toolErrorsDelta } : {}),
    reasons,
  }
}

export function createEvalManager(
  harness: Harness,
  storage: Storage,
  modelManager: ModelManager,
  store: PreferenceStore,
  bridge: EvalRuntimeBridge,
  governanceLog?: GovernanceLog,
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
      return toStrictJson(target)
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
        ...(input.split ? { split: input.split } : {}),
        ...(input.severity ? { severity: input.severity } : {}),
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

  async function addCasesBulk(datasetId: string, inputs: EvalCaseInput[]): Promise<EvalCase[] | undefined> {
    if (!inputs.length) return []
    return harness.commit(async tx => {
      const doc = await tx.doc(EvalDatasetsDoc)
      const dataset = doc.datasets.find(item => item.id === datasetId)
      if (!dataset) return undefined
      const now = Date.now()
      const created: EvalCase[] = inputs.map(input => toStrictJson({
        id: randomUUID(),
        title: input.title.trim(),
        prompt: input.prompt.trim(),
        context: input.context?.trim() || undefined,
        expectedOutput: input.expectedOutput?.trim() || undefined,
        graders: normalizeGraders(input.graders),
        source: input.source ?? { kind: 'manual' },
        ...(input.split ? { split: input.split } : {}),
        ...(input.severity ? { severity: input.severity } : {}),
        version: 1,
        createdAt: now,
        updatedAt: now,
      }))
      dataset.cases.push(...created)
      dataset.version += 1
      dataset.updatedAt = now
      return structuredClone(created)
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
        ...(input.split ? { split: input.split } : {}),
        ...(input.severity ? { severity: input.severity } : {}),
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
    run.summary = computeSummary(run.results, run.trials)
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
    return runs.filter((run): run is EvalRun => run !== undefined && (!datasetId || run.datasetId === datasetId))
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
    const checkTerminal = async (): Promise<{ status: 'succeeded' | 'failed' | 'stopped' | 'interrupted'; reason?: string } | undefined> => {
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
        return undefined
      }
      const outcome = await harness.commit(async tx => {
        const submission = await tx.submissionByRequest(conversationId, requestId)
        if (!submission || submission.type !== 'input') return undefined
        return submissionOutcome(tx, submission, await tx.doc(LiveDoc, conversationId))
      }, ctx)
      if (outcome && outcome.status !== 'starting' && outcome.status !== 'running' && outcome.status !== 'unknown') {
        return { status: outcome.status, reason: outcome.reason }
      }
      return undefined
    }

    if (signal.aborted) return { status: 'stopped' }
    const immediate = await checkTerminal()
    if (immediate) return immediate

    const conversation = await harness.conversation(conversationId, ctx)
    const watch = conversation ? await conversation.watch(ctx, { min: 1, max: 5 }) : undefined
    let submissionWaitPromise: Promise<void> | undefined
    if (!isTeam) {
      const subRecord = await storage.submissionByRequest(conversationId, requestId, ctx).catch(() => undefined)
      const sub = subRecord ? await harness.submission(subRecord.id, ctx).catch(() => undefined) : undefined
      if (sub) {
        submissionWaitPromise = sub.wait(ctx).then(() => undefined, () => undefined)
      }
    }

    try {
      const afterAttach = await checkTerminal()
      if (afterAttach) return afterAttach

      return await new Promise<{ status: 'succeeded' | 'failed' | 'stopped' | 'interrupted'; reason?: string }>(resolve => {
        let settled = false
        let checking = false
        let pendingCheck = false

        const finish = (result: { status: 'succeeded' | 'failed' | 'stopped' | 'interrupted'; reason?: string }) => {
          if (settled) return
          settled = true
          clearInterval(safetyTimer)
          signal.removeEventListener('abort', onAbort)
          resolve(result)
        }

        const onAbort = () => finish({ status: 'stopped' })
        signal.addEventListener('abort', onAbort, { once: true })
        if (signal.aborted) {
          finish({ status: 'stopped' })
          return
        }

        const triggerCheck = () => {
          if (settled) return
          if (checking) {
            pendingCheck = true
            return
          }
          checking = true
          void checkTerminal().then(result => {
            if (result) {
              finish(result)
            }
          }).catch(() => {
            // Transient inspection error; next watch event or safety check retries.
          }).finally(() => {
            checking = false
            if (!settled && pendingCheck) {
              pendingCheck = false
              triggerCheck()
            }
          })
        }

        if (submissionWaitPromise) {
          void submissionWaitPromise.then(() => triggerCheck())
        }

        if (watch) {
          watch.start(async call => {
            if (call.kind === 'value') {
              triggerCheck()
            } else {
              const finalResult = await checkTerminal().catch(() => undefined)
              finish(finalResult ?? { status: 'stopped' })
            }
          })
        }

        // Low-frequency safety net (2.5s) in case an external state transition doesn't trigger watch.
        const safetyTimer = setInterval(triggerCheck, 2500)
        if (typeof safetyTimer.unref === 'function') safetyTimer.unref()
      })
    } finally {
      await watch?.stop().catch(() => {})
    }
  }

  function checkBudgetExceeded(run: EvalRun): string | undefined {
    const budget = run.budget
    if (!budget) return undefined
    const summary = computeSummary(run.results, run.trials)
    if (budget.maxTotalTokens !== undefined && summary.totalTokens >= budget.maxTotalTokens) {
      return `Token budget reached (${summary.totalTokens.toLocaleString()} / ${budget.maxTotalTokens.toLocaleString()} tokens).`
    }
    if (budget.maxCostUsd !== undefined && (summary.totalCostUsd ?? 0) >= budget.maxCostUsd) {
      return `Cost budget reached ($${(summary.totalCostUsd ?? 0).toFixed(4)} / $${budget.maxCostUsd.toFixed(4)}).`
    }
    if (budget.maxDurationMs !== undefined && run.startedAt !== undefined && Date.now() - run.startedAt >= budget.maxDurationMs) {
      return `Run duration budget reached (${budget.maxDurationMs}ms).`
    }
    return undefined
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

        const activeRun = run
        const activeWorkspace = workspace
        const activeTarget = target
        const pendingItems = activeRun.results.filter(item => item.status === 'pending' || item.status === 'running')
        const concurrency = Math.min(Math.max(activeRun.budget?.maxConcurrency ?? 1, 1), 4)
        const isolationMode: EvalIsolationMode = activeRun.isolation ?? 'none'
        let nextIndex = 0
        let budgetReason: string | undefined
        let saveChain = Promise.resolve()
        const persist = () => {
          saveChain = saveChain.then(() => saveRun(activeRun))
          return saveChain
        }

        const preferredJudge = activeRun.judgeModel ?? store.read().evalSettings?.defaultJudgeModel
        // Frozen snapshot instructions are already applied in bridge.resolveTarget(run.harness) (#201).
        const instructionsOverride = activeRun.harness.targetKind === 'profile' ? activeRun.harness.instructions : undefined

        async function executeItem(item: EvalCaseResult) {
          const exceeded = checkBudgetExceeded(activeRun)
          if (exceeded) {
            budgetReason = exceeded
            item.status = 'stopped'
            item.endedAt = Date.now()
            await persist()
            return
          }
          if (controller.signal.aborted) {
            item.status = 'stopped'
            item.endedAt = Date.now()
            await persist()
            return
          }
          const evalCase = caseMap.get(item.caseId)
          if (!evalCase) {
            item.status = 'error'
            item.error = 'Case definition is no longer available.'
            item.endedAt = Date.now()
            await persist()
            return
          }

          item.status = 'running'
          item.startedAt ??= Date.now()
          await persist()

          const isolated = await prepareIsolatedWorkspace(activeWorkspace.path, isolationMode)
          const unregisterCwd = isolated.mode !== 'none' ? bridge.registerEvalCwd(isolated.cwd) : () => {}
          try {
            let sessionId = item.sessionId
            let requestId = item.requestId
            if (!sessionId || !requestId) {
              const created = await bridge.createInternalSession(
                activeWorkspace,
                activeTarget.profile,
                activeRun.harness.modelChoice,
                activeRun.id,
                activeTarget.team,
                {
                  ...(isolated.mode !== 'none' ? { cwdOverride: isolated.cwd } : {}),
                  ...(instructionsOverride ? { instructionsOverride } : {}),
                },
              )
              sessionId = created.id
              requestId = randomUUID()
              item.sessionId = sessionId
              item.requestId = requestId
              await persist()

              const promptText = evalCase.context ? `${evalCase.context}\n\n${evalCase.prompt}` : evalCase.prompt
              const admitted = await bridge.sendInternal(sessionId, promptText, requestId)
              if (admitted !== 'accepted') {
                item.status = 'error'
                item.error = `Could not start evaluation session (${admitted}).`
                item.endedAt = Date.now()
                await persist()
                return
              }
            }

            const execResult = await waitForConversationTerminal(
              sessionId,
              requestId,
              run!.harness.targetKind === 'team',
              controller.signal,
            )

            if (controller.signal.aborted) {
              await bridge.stopInternal(sessionId).catch(() => {})
              item.status = 'stopped'
              item.endedAt = Date.now()
              await persist()
              return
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
            item.gitDiffSummary = await captureWorkspaceDiff(isolated.cwd, isolated.mode)

            if (execResult.status !== 'succeeded') {
              item.status = execResult.status === 'stopped' ? 'stopped' : 'error'
              item.error = execResult.reason ? `Agent run ended with ${execResult.status} (${execResult.reason}).` : `Agent run ended with ${execResult.status}.`
              item.graderResults = []
              await persist()
              return
            }

            const graderSandbox = bridge.resolveSandbox?.(activeWorkspace.id, activeTarget.profile.id, isolated.cwd)
            const graderResults: EvalGraderResult[] = []
            let extraJudgeTokens = 0
            let extraJudgeCost = 0
            let hasJudgeCost = false
            for (const grader of evalCase.graders) {
              if (controller.signal.aborted) break
              if (grader.kind === 'deterministic') {
                graderResults.push(await runDeterministicGrader(grader, {
                  output,
                  prompt: evalCase.prompt,
                  workspacePath: isolated.cwd,
                  sandbox: graderSandbox,
                }, controller.signal))
              } else if (grader.kind === 'trajectory') {
                graderResults.push(runTrajectoryGrader(grader, selected, {
                  durationMs,
                  totalTokens: selected?.totalTokens,
                }))
              } else if (grader.kind === 'outcome') {
                graderResults.push(await runOutcomeGrader(grader, {
                  cwd: isolated.cwd,
                  output,
                  prompt: evalCase.prompt,
                  sandbox: graderSandbox,
                }, controller.signal))
              } else {
                const verdict = await runLlmJudgeGrader(grader, modelManager, {
                  prompt: evalCase.prompt,
                  context: evalCase.context,
                  expectedOutput: evalCase.expectedOutput,
                  output,
                  toolCalls: toolSteps.length,
                  toolErrors,
                  turns: modelSteps.length,
                }, { preferredJudgeModel: preferredJudge, signal: controller.signal })
                if (verdict.usage?.totalTokens) extraJudgeTokens += verdict.usage.totalTokens
                if (verdict.usage?.cost !== undefined) { extraJudgeCost += verdict.usage.cost; hasJudgeCost = true }
                graderResults.push(verdict)
              }
            }

            // Keep judge tokens/cost separate from tested agent tokens/cost (#201).
            if (extraJudgeTokens > 0) item.judgeTokens = extraJudgeTokens
            if (hasJudgeCost) item.judgeCostUsd = Number(extraJudgeCost.toFixed(6))
            item.graderResults = graderResults
            const hasError = graderResults.some(result => result.status === 'error')
            const hasFailed = graderResults.some(result => result.status === 'failed')
            const hasSkipped = graderResults.some(result => result.status === 'skipped')
            // Zero graders or skipped graders must never be treated as passed (#201).
            item.status = graderResults.length === 0
              ? 'incomplete'
              : hasError
                ? 'error'
                : hasFailed
                  ? 'failed'
                  : hasSkipped
                    ? 'incomplete'
                    : 'passed'
            await persist()
          } catch (error) {
            item.status = 'error'
            item.error = error instanceof Error ? error.message.slice(0, 300) : 'Case execution failed.'
            item.endedAt = Date.now()
            await persist()
          } finally {
            unregisterCwd()
            await isolated.cleanup()
          }
        }

        const workers = Array.from({ length: Math.min(concurrency, Math.max(1, pendingItems.length)) }, async () => {
          while (nextIndex < pendingItems.length) {
            const idx = nextIndex++
            await executeItem(pendingItems[idx])
          }
        })
        await Promise.all(workers)
        await saveChain

        if (budgetReason) {
          run.budgetExceededReason = budgetReason
          for (const item of run.results) {
            if (item.status === 'pending' || item.status === 'running') {
              item.status = 'stopped'
              item.endedAt = Date.now()
            }
          }
          run.status = 'stopped'
        } else if (controller.signal.aborted) {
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

        // If this run is a Harness² probe run, mark the proposal as probed and compute 4D Pareto verdict (#202)
        if (run.proposalId) {
          const proposalSnapshot = await getProposal(run.proposalId)
          const baseRun = proposalSnapshot ? await getRun(proposalSnapshot.baseRunId) : undefined
          const dataset = await getDataset(run.datasetId)
          const paretoVerdict = baseRun ? evaluateParetoVerdict(baseRun, run, dataset) : undefined
          await harness.commit(async tx => {
            const doc = await tx.doc(EvalProposalsDoc)
            const proposal = doc.proposals.find(p => p.id === run.proposalId)
            if (proposal && proposal.status === 'probing') {
              proposal.status = 'probed'
              if (paretoVerdict) proposal.paretoVerdict = toStrictJson(paretoVerdict)
              proposal.updatedAt = Date.now()
            }
          }, ctx)
          if (proposalSnapshot) {
            const verdictStatus = paretoVerdict?.status === 'pareto_improved'
              ? 'met'
              : paretoVerdict?.status === 'regressed'
                ? 'regressed'
                : 'partial'
            await governanceLog?.append({
              kind: 'probe_completed',
              actor: { kind: 'system', name: 'Evaluations Engine' },
              target: {
                kind: proposalSnapshot.targetKind ?? 'profile',
                id: proposalSnapshot.targetProfileId,
                name: proposalSnapshot.targetProfileName,
              },
              title: `Probe ${paretoVerdict?.status ?? 'completed'} for "${proposalSnapshot.targetProfileName}" on ${run.datasetName}`,
              background: `A/B Probe run against baseline ${proposalSnapshot.baseRunId.slice(0, 8)} on dataset "${run.datasetName}" (v${run.datasetVersion}).`,
              change: proposalSnapshot.rationale,
              verification: {
                tier: 'tier2_eval_ab',
                status: verdictStatus,
                summary: paretoVerdict?.reasons.join(' ') || `Probe finished with ${Math.round(run.summary.passRate * 100)}% pass rate.`,
                beforeSummary: baseRun
                  ? `Pass rate ${Math.round(baseRun.summary.passRate * 100)}% (${baseRun.summary.passed}/${baseRun.summary.total}), tokens ${baseRun.summary.totalTokens}`
                  : undefined,
                afterSummary: `Pass rate ${Math.round(run.summary.passRate * 100)}% (${run.summary.passed}/${run.summary.total}), tokens ${run.summary.totalTokens}`,
                paretoStatus: paretoVerdict?.status,
                runId: run.id,
                proposalId: proposalSnapshot.id,
              },
            }).catch(() => {})
          }
        }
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
    judgeModel?: ModelChoice
    trials?: number
    isolation?: EvalIsolationMode
    matrixId?: string
    proposalId?: string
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
          ...(evalCase.split ? { split: evalCase.split } : {}),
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
      isolation: params.isolation ?? (datasetRequiresIsolation(params.dataset) ? 'temp_copy' : 'none'),
      matrixId: params.matrixId,
      proposalId: params.proposalId,
      judgeModel: params.judgeModel,
      harness: params.harness,
      budget: params.budget,
      summary: computeSummary(results, trials),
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

  // #97 Human Review Override & Judge Calibration
  async function reviewCase(
    runId: string,
    caseId: string,
    trialIndex: number,
    review: { verdict: 'passed' | 'failed'; note?: string } | null,
  ): Promise<EvalRun | undefined> {
    const run = await getRun(runId)
    if (!run) return undefined
    const target = run.results.find(item => item.caseId === caseId && item.trialIndex === trialIndex)
    if (!target) return undefined
    if (review === null) {
      delete target.humanReview
    } else {
      const nextReview: EvalHumanReview = toStrictJson({
        verdict: review.verdict,
        note: review.note?.trim() || undefined,
        reviewedAt: Date.now(),
      })
      target.humanReview = nextReview
    }
    await saveRun(run)
    return getRun(runId)
  }

  // #91 Baselines & Run Compare
  async function listBaselines(): Promise<EvalBaseline[]> {
    const doc = await harness.snapshot(EvalBaselinesDoc, ctx)
    return structuredClone(doc?.baselines ?? [])
  }

  async function setBaseline(datasetId: string, runId: string | null): Promise<EvalBaseline[]> {
    return harness.commit(async tx => {
      const doc = await tx.doc(EvalBaselinesDoc)
      const idx = doc.baselines.findIndex(item => item.datasetId === datasetId)
      if (runId === null) {
        if (idx !== -1) doc.baselines.splice(idx, 1)
      } else {
        const entry: EvalBaseline = { datasetId, runId, setAt: Date.now() }
        if (idx !== -1) doc.baselines[idx] = entry
        else doc.baselines.push(entry)
      }
      return toStrictJson(doc.baselines)
    }, ctx)
  }

  async function compareRuns(baseRunId: string, candidateRunId: string): Promise<EvalCompareResult | undefined> {
    const [baseRun, candidateRun] = await Promise.all([getRun(baseRunId), getRun(candidateRunId)])
    if (!baseRun || !candidateRun) return undefined

    const incomparableReasons: string[] = []
    if (baseRun.datasetId !== candidateRun.datasetId) {
      incomparableReasons.push('Runs belong to different datasets.')
    }
    const baseJudgeKey = baseRun.judgeModel ? `${baseRun.judgeModel.provider}/${baseRun.judgeModel.modelId}` : ''
    const candJudgeKey = candidateRun.judgeModel ? `${candidateRun.judgeModel.provider}/${candidateRun.judgeModel.modelId}` : ''
    if (baseJudgeKey !== candJudgeKey) {
      incomparableReasons.push(`Judge model changed (${baseJudgeKey || 'default'} → ${candJudgeKey || 'default'}).`)
    }

    const groupTrials = (results: readonly EvalCaseResult[]) => {
      const map = new Map<string, EvalCaseResult[]>()
      for (const r of results) {
        const list = map.get(r.caseId) ?? []
        list.push(r)
        map.set(r.caseId, list)
      }
      return map
    }
    const aggregateTrials = (group: EvalCaseResult[]) => {
      const sorted = [...group].sort((a, b) => a.trialIndex - b.trialIndex)
      const first = sorted[0]
      let p = 0
      let f = 0
      let durSum = 0
      let durCount = 0
      let tokSum = 0
      let tokCount = 0
      for (const r of sorted) {
        const eff = r.humanReview?.verdict ?? r.status
        if (eff === 'passed') p++
        else if (eff === 'failed') f++
        if (r.durationMs !== undefined) { durSum += r.durationMs; durCount++ }
        if (r.totalTokens !== undefined) { tokSum += r.totalTokens; tokCount++ }
      }
      const evalCount = p + f
      const passRate = evalCount > 0 ? Number((p / evalCount).toFixed(4)) : 0
      const aggStatus: EvalCaseResult['status'] = evalCount === 0
        ? first.status
        : p === evalCount ? 'passed' : 'failed'
      return {
        first,
        trials: sorted.length,
        passRate,
        status: aggStatus,
        avgDurationMs: durCount > 0 ? Math.round(durSum / durCount) : first.durationMs,
        avgTokens: tokCount > 0 ? Math.round(tokSum / tokCount) : first.totalTokens,
      }
    }

    const baseGroups = groupTrials(baseRun.results)
    const candGroups = groupTrials(candidateRun.results)

    const allCaseIds = [...new Set([...baseGroups.keys(), ...candGroups.keys()])]
    const cases: EvalCompareCase[] = []
    let improved = 0
    let regressed = 0
    let unchanged = 0
    let incomparable = 0
    let commonCases = 0
    let addedCases = 0
    let removedCases = 0

    for (const caseId of allCaseIds) {
      const bGroup = baseGroups.get(caseId)
      const cGroup = candGroups.get(caseId)
      const bAgg = bGroup ? aggregateTrials(bGroup) : undefined
      const cAgg = cGroup ? aggregateTrials(cGroup) : undefined
      const b = bAgg?.first
      const c = cAgg?.first
      const caseTitle = c?.caseTitle ?? b?.caseTitle ?? caseId
      let outcome: EvalCompareOutcome = 'unchanged'
      let incomparableReason: string | undefined

      if (!b || !c || !bAgg || !cAgg) {
        outcome = 'incomparable'
        if (!b) {
          addedCases++
          incomparableReason = 'Case added after baseline run.'
        } else {
          removedCases++
          incomparableReason = 'Case removed from candidate run.'
        }
        incomparable++
      } else if (b.caseVersion !== c.caseVersion) {
        outcome = 'incomparable'
        incomparableReason = `Case version changed (v${b.caseVersion} → v${c.caseVersion}).`
        incomparable++
      } else {
        const bIds = b.graderResults.map(g => `${g.graderId}:${g.graderKind}`).sort().join(',')
        const cIds = c.graderResults.map(g => `${g.graderId}:${g.graderKind}`).sort().join(',')
        if (bIds !== cIds) {
          outcome = 'incomparable'
          incomparableReason = 'Grader configuration changed between runs.'
          incomparable++
        } else {
          commonCases++
          if (cAgg.passRate > bAgg.passRate) { outcome = 'improved'; improved++ }
          else if (cAgg.passRate < bAgg.passRate) { outcome = 'regressed'; regressed++ }
          else { outcome = 'unchanged'; unchanged++ }
        }
      }

      cases.push({
        caseId,
        caseTitle,
        outcome,
        ...(incomparableReason ? { incomparableReason } : {}),
        ...(b && bAgg ? {
          base: {
            status: bAgg.status,
            caseVersion: b.caseVersion,
            passRate: bAgg.passRate,
            trials: bAgg.trials,
            output: b.output,
            durationMs: bAgg.avgDurationMs,
            totalTokens: bAgg.avgTokens,
            graderResults: b.graderResults,
          },
        } : {}),
        ...(c && cAgg ? {
          candidate: {
            status: cAgg.status,
            caseVersion: c.caseVersion,
            passRate: cAgg.passRate,
            trials: cAgg.trials,
            output: c.output,
            durationMs: cAgg.avgDurationMs,
            totalTokens: cAgg.avgTokens,
            graderResults: c.graderResults,
          },
        } : {}),
        ...(bAgg?.avgDurationMs !== undefined && cAgg?.avgDurationMs !== undefined ? { durationDeltaMs: cAgg.avgDurationMs - bAgg.avgDurationMs } : {}),
        ...(bAgg?.avgTokens !== undefined && cAgg?.avgTokens !== undefined ? { tokensDelta: cAgg.avgTokens - bAgg.avgTokens } : {}),
      })
    }

    if (commonCases === 0 && incomparable > 0 && !incomparableReasons.length) {
      incomparableReasons.push('No comparable common cases exist between these two runs.')
    }

    const harnessDiff: { field: string; base: string; candidate: string }[] = []
    const compareField = (field: string, left: string | undefined, right: string | undefined) => {
      if ((left ?? '') !== (right ?? '')) harnessDiff.push({ field, base: left ?? '—', candidate: right ?? '—' })
    }
    compareField('Target', `${baseRun.harness.targetKind}: ${baseRun.harness.targetName}`, `${candidateRun.harness.targetKind}: ${candidateRun.harness.targetName}`)
    compareField('Model', baseRun.harness.modelLabel, candidateRun.harness.modelLabel)
    compareField('Judge model', baseJudgeKey || 'default', candJudgeKey || 'default')
    compareField('Workspace', baseRun.harness.workspaceLabel, candidateRun.harness.workspaceLabel)
    compareField('Instructions', baseRun.harness.instructions, candidateRun.harness.instructions)
    compareField('Tools', (baseRun.harness.tools ?? []).join(', '), (candidateRun.harness.tools ?? []).join(', '))

    return {
      baseRun,
      candidateRun,
      comparable: incomparableReasons.length === 0 && commonCases > 0,
      incomparableReasons,
      summary: {
        passRateDelta: Number((candidateRun.summary.passRate - baseRun.summary.passRate).toFixed(4)),
        improved,
        regressed,
        unchanged,
        incomparable,
        commonCases,
        addedCases,
        removedCases,
        tokensDelta: candidateRun.summary.totalTokens - baseRun.summary.totalTokens,
        durationDeltaMs: candidateRun.summary.totalDurationMs - baseRun.summary.totalDurationMs,
      },
      harnessDiff,
      cases,
    }
  }

  async function pairwiseJudge(input: EvalPairwiseInput): Promise<EvalPairwiseResult> {
    const [baseRun, candidateRun] = await Promise.all([getRun(input.baseRunId), getRun(input.candidateRunId)])
    if (!baseRun || !candidateRun) throw new Error('Base or candidate run not found.')
    const baseCase = baseRun.results.find(r => r.caseId === input.caseId)
    const candCase = candidateRun.results.find(r => r.caseId === input.caseId)
    if (!baseCase || !candCase) throw new Error('Case not found in both runs.')
    const dataset = await getDataset(baseRun.datasetId)
    const caseDef = dataset?.cases.find(c => c.id === input.caseId)
    const choice = input.judgeModel ?? store.read().evalSettings?.defaultJudgeModel ?? await modelManager.current()
    return runPairwiseChatJudge(modelManager, choice, {
      prompt: caseDef?.prompt ?? baseCase.caseTitle,
      expectedOutput: caseDef?.expectedOutput,
      baseOutput: baseCase.output ?? '',
      candidateOutput: candCase.output ?? '',
      instructions: input.instructions,
    })
  }

  // #95 Reusable Grader Library & Matrix Registry
  async function listGraderPresets(): Promise<EvalGraderPreset[]> {
    const doc = await harness.snapshot(EvalGraderPresetsDoc, ctx)
    return structuredClone(doc?.presets ?? []).sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async function createGraderPreset(input: EvalGraderPresetInput): Promise<EvalGraderPreset> {
    const now = Date.now()
    const preset: EvalGraderPreset = toStrictJson({
      id: randomUUID(),
      name: input.name.trim(),
      description: input.description?.trim() || undefined,
      grader: { ...input.grader, id: input.grader.id || randomUUID() },
      createdAt: now,
      updatedAt: now,
    })
    await harness.commit(async tx => {
      const doc = await tx.doc(EvalGraderPresetsDoc)
      doc.presets.unshift(preset)
    }, ctx)
    return structuredClone(preset)
  }

  async function deleteGraderPreset(id: string): Promise<boolean> {
    return harness.commit(async tx => {
      const doc = await tx.doc(EvalGraderPresetsDoc)
      const index = doc.presets.findIndex(item => item.id === id)
      if (index === -1) return false
      doc.presets.splice(index, 1)
      return true
    }, ctx)
  }

  async function recordMatrix(matrix: EvalMatrixRun): Promise<EvalMatrixRun> {
    await harness.commit(async tx => {
      const doc = await tx.doc(EvalMatricesDoc)
      doc.matrices.unshift(toStrictJson(matrix))
    }, ctx)
    return structuredClone(matrix)
  }

  async function listMatrices(): Promise<EvalMatrixRun[]> {
    const doc = await harness.snapshot(EvalMatricesDoc, ctx)
    return structuredClone(doc?.matrices ?? [])
  }

  // #98 Harness² Propose-Probe-Compose
  async function listProposals(): Promise<EvalHarnessProposal[]> {
    const doc = await harness.snapshot(EvalProposalsDoc, ctx)
    return structuredClone(doc?.proposals ?? []).sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async function getProposal(id: string): Promise<EvalHarnessProposal | undefined> {
    const doc = await harness.snapshot(EvalProposalsDoc, ctx)
    const found = doc?.proposals.find(item => item.id === id)
    return found ? structuredClone(found) : undefined
  }

  async function proposeHarnessOptimization(runId: string, judgeModel?: ModelChoice): Promise<EvalHarnessProposal> {
    const run = await getRun(runId)
    if (!run) throw new Error('Evaluation run not found.')
    const dataset = await getDataset(run.datasetId)
    const caseById = new Map((dataset?.cases ?? []).map(c => [c.id, c]))
    const hasHoldoutSplit = (dataset?.cases ?? []).some(c => c.split === 'holdout')
      || run.results.some(r => r.split === 'holdout')
    const allFailed = run.results.filter(r => (r.humanReview?.verdict ?? r.status) !== 'passed')
    // Exclude holdout cases from reflection input to prevent overfitting (#202).
    const devFailed = hasHoldoutSplit
      ? allFailed.filter(r => (r.split ?? caseById.get(r.caseId)?.split) !== 'holdout')
      : allFailed
    if (!allFailed.length) {
      throw new Error('All cases passed in this run; no failure trajectories to optimize.')
    }
    if (hasHoldoutSplit && !devFailed.length) {
      throw new Error('Only holdout cases failed in this run; holdout cases are excluded from optimization to prevent overfitting. Add representative dev cases first.')
    }
    const failedResults = devFailed
    const failedCases = await Promise.all(failedResults.slice(0, 8).map(async r => {
      const def = caseById.get(r.caseId)
      const reasons = [
        ...(r.error ? [r.error] : []),
        ...r.graderResults.filter(g => g.status === 'failed' || g.status === 'error').map(g => `${g.graderName}: ${g.reason}`),
        ...(r.humanReview?.verdict === 'failed' && r.humanReview.note ? [`Human review: ${r.humanReview.note}`] : []),
      ]
      let diagnosticSummary: string | undefined
      if (r.sessionId && bridge.diagnoseInternalSession) {
        const diag = await bridge.diagnoseInternalSession(r.sessionId).catch(() => undefined)
        if (diag) diagnosticSummary = formatSessionDiagnosticMarkdown(diag)
      }
      return {
        title: r.caseTitle,
        prompt: def?.prompt ?? r.caseTitle,
        output: r.output ?? '',
        reasons,
        ...(diagnosticSummary ? { diagnosticSummary } : {}),
      }
    }))

    const priorReflections = (await listReflections())
      .filter(ref => ref.profileName === run.harness.targetName)
      .slice(0, 6)
      .map(ref => ({
        summary: ref.summary,
        passRateDelta: ref.passRateDelta,
        paretoStatus: ref.paretoStatus,
        rolledBack: ref.rolledBack,
      }))

    const modelChoice = judgeModel ?? store.read().evalSettings?.defaultJudgeModel ?? run.harness.modelChoice
    const { proposedInstructions, rationale } = await proposeHarnessWithModel(modelManager, modelChoice, {
      targetKind: run.harness.targetKind,
      profileName: run.harness.targetName,
      baseInstructions: run.harness.instructions ?? '',
      failedCases,
      ...(priorReflections.length ? { priorReflections } : {}),
    })

    const now = Date.now()
    const proposal: EvalHarnessProposal = toStrictJson({
      id: randomUUID(),
      baseRunId: run.id,
      datasetId: run.datasetId,
      datasetName: run.datasetName,
      targetKind: run.harness.targetKind,
      targetProfileId: run.harness.targetId,
      targetProfileName: run.harness.targetName,
      status: 'proposed',
      baseInstructions: run.harness.instructions ?? '',
      proposedInstructions,
      rationale,
      failedCaseIds: [...new Set(failedResults.map(r => r.caseId))],
      createdAt: now,
      updatedAt: now,
    })
    await harness.commit(async tx => {
      const doc = await tx.doc(EvalProposalsDoc)
      doc.proposals.unshift(proposal)
    }, ctx)
    await governanceLog?.append({
      kind: 'proposal_created',
      actor: { kind: 'system', name: 'GEPA Optimizer' },
      target: {
        kind: proposal.targetKind ?? 'profile',
        id: proposal.targetProfileId,
        name: proposal.targetProfileName,
      },
      title: `Proposed optimization for "${proposal.targetProfileName}"`,
      background: `Triggered from eval run ${run.id.slice(0, 8)} on dataset "${run.datasetName}" (${failedResults.length} dev failure(s)).`,
      problem: failedCases.map(c => `${c.title}: ${c.reasons.join('; ')}`).join(' | ').slice(0, 1200),
      change: rationale,
      expectedImpact: 'Improve dev pass rate without regressing holdout cases, latency, token cost, or tool errors.',
      verification: {
        tier: 'tier2_eval_ab',
        status: 'pending',
        summary: 'Awaiting Probe run before Apply.',
        proposalId: proposal.id,
        runId: run.id,
      },
    }).catch(() => {})
    return structuredClone(proposal)
  }

  async function recordProbeRun(proposalId: string, probeRunId: string): Promise<EvalHarnessProposal | undefined> {
    return harness.commit(async tx => {
      const doc = await tx.doc(EvalProposalsDoc)
      const proposal = doc.proposals.find(item => item.id === proposalId)
      if (!proposal) return undefined
      proposal.probeRunId = probeRunId
      proposal.status = 'probing'
      proposal.updatedAt = Date.now()
      return toStrictJson(proposal)
    }, ctx)
  }

  async function markProposalComposed(
    proposalId: string,
    composedProfileId: string,
    summary: string,
    passRateDelta?: number,
    options?: { previousSnapshot?: EvalProposalPreviousSnapshot; paretoStatus?: EvalParetoStatus },
  ): Promise<{ proposal: EvalHarnessProposal; reflection: EvalHarnessReflection } | undefined> {
    return harness.commit(async tx => {
      const doc = await tx.doc(EvalProposalsDoc)
      const proposal = doc.proposals.find(item => item.id === proposalId)
      if (!proposal) return undefined
      const now = Date.now()
      proposal.status = 'composed'
      proposal.composedProfileId = composedProfileId
      if (options?.previousSnapshot) proposal.previousSnapshot = toStrictJson(options.previousSnapshot)
      proposal.updatedAt = now
      const paretoStatus = options?.paretoStatus ?? proposal.paretoVerdict?.status
      const reflection: EvalHarnessReflection = toStrictJson({
        id: randomUUID(),
        proposalId: proposal.id,
        datasetName: proposal.datasetName,
        profileName: proposal.targetProfileName,
        summary: summary.trim() || proposal.rationale,
        passRateDelta,
        ...(paretoStatus ? { paretoStatus } : {}),
        createdAt: now,
      })
      const refDoc = await tx.doc(EvalReflectionsDoc)
      refDoc.reflections.unshift(reflection)
      return { proposal: toStrictJson(proposal), reflection: toStrictJson(reflection) }
    }, ctx)
  }

  async function markProposalRolledBack(
    proposalId: string,
    reason?: string,
  ): Promise<{ proposal: EvalHarnessProposal; reflection: EvalHarnessReflection } | undefined> {
    return harness.commit(async tx => {
      const doc = await tx.doc(EvalProposalsDoc)
      const proposal = doc.proposals.find(item => item.id === proposalId)
      if (!proposal) return undefined
      const now = Date.now()
      proposal.status = 'rolled_back'
      proposal.rolledBackAt = now
      proposal.updatedAt = now
      const reflection: EvalHarnessReflection = toStrictJson({
        id: randomUUID(),
        proposalId: proposal.id,
        datasetName: proposal.datasetName,
        profileName: proposal.targetProfileName,
        summary: reason?.trim() ? `Rolled back: ${reason.trim()}` : `Rolled back optimization: ${proposal.rationale}`,
        paretoStatus: proposal.paretoVerdict?.status,
        rolledBack: true,
        createdAt: now,
      })
      const refDoc = await tx.doc(EvalReflectionsDoc)
      refDoc.reflections.unshift(reflection)
      return { proposal: toStrictJson(proposal), reflection: toStrictJson(reflection) }
    }, ctx)
  }

  async function dismissProposal(proposalId: string): Promise<EvalHarnessProposal | undefined> {
    return harness.commit(async tx => {
      const doc = await tx.doc(EvalProposalsDoc)
      const proposal = doc.proposals.find(item => item.id === proposalId)
      if (!proposal) return undefined
      proposal.status = 'dismissed'
      proposal.updatedAt = Date.now()
      return toStrictJson(proposal)
    }, ctx)
  }

  async function listReflections(): Promise<EvalHarnessReflection[]> {
    const doc = await harness.snapshot(EvalReflectionsDoc, ctx)
    return structuredClone(doc?.reflections ?? [])
  }

  function activeRuns(): string[] {
    return [...activeRunners.keys()]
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
    addCasesBulk,
    updateCase,
    deleteCase,
    listRuns,
    getRun,
    startRun,
    stopRun,
    deleteRun,
    caseTrace,
    reviewCase,
    listBaselines,
    setBaseline,
    compareRuns,
    pairwiseJudge,
    listGraderPresets,
    createGraderPreset,
    deleteGraderPreset,
    recordMatrix,
    listMatrices,
    listProposals,
    getProposal,
    proposeHarnessOptimization,
    recordProbeRun,
    markProposalComposed,
    markProposalRolledBack,
    dismissProposal,
    listReflections,
    resumePendingRuns,
    activeRuns,
    close,
    storage,
  }
}

export type EvalManager = ReturnType<typeof createEvalManager>
