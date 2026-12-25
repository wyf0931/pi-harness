import type {
  EvalGraderResult,
  EvalLlmJudgeGrader,
  EvalPairwiseResult,
  ModelChoice,
} from '../protocol/index.ts'
import type { ModelManager } from './models.ts'

const CHAT_JUDGE_TIMEOUT_MS = 60_000

function extractText(content: readonly { type: string; text?: string }[]): string {
  return content
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
    .trim()
}

function extractJsonObject(raw: string): Record<string, unknown> | undefined {
  const trimmed = raw.trim()
  const fence = /```(?:json)?\s*\n([\s\S]*?)\n```/i.exec(trimmed)
  const candidate = fence ? fence[1].trim() : trimmed
  try {
    const parsed: unknown = JSON.parse(candidate)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  } catch {
    const start = candidate.indexOf('{')
    const end = candidate.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        const parsed: unknown = JSON.parse(candidate.slice(start, end + 1))
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
      } catch { /* fall through */ }
    }
  }
  return undefined
}

export async function runChatModelJudge(
  modelManager: ModelManager,
  choice: ModelChoice,
  grader: EvalLlmJudgeGrader,
  graderName: string,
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
  const base = { graderId: grader.id, graderKind: grader.kind, graderName } as const
  const model = modelManager.models.getModel(choice.provider, choice.modelId)
  if (!model) {
    return { ...base, status: 'skipped', reason: `Judge model ${choice.provider}/${choice.modelId} is unavailable. Skipped.`, durationMs: Date.now() - started }
  }
  const timeout = AbortSignal.timeout(CHAT_JUDGE_TIMEOUT_MS)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  const authorized = await modelManager.models.checkAuth(choice.provider, { signal: combined }).catch(() => undefined)
  if (!authorized) {
    return { ...base, status: 'skipped', reason: `Credentials for judge provider "${choice.provider}" are not configured. Skipped.`, durationMs: Date.now() - started }
  }

  let schemaHint = ''
  if (grader.judgeType === 'bool') {
    schemaHint = `Return strict JSON: {"passed": true|false, "score": 0..1, "reason": "concise explanation"}.
Criteria for true: ${grader.criteria.true}
Criteria for false: ${grader.criteria.false}`
  } else if (grader.judgeType === 'score') {
    schemaHint = `Return strict JSON: {"score": number between 0 and 1, "reason": "concise explanation"}.
Ordered scoring levels (lowest to highest): ${grader.criteria.join(' | ')}`
  } else {
    const options = Object.entries(grader.criteria).map(([k, v]) => `- ${k}: ${v}`).join('\n')
    schemaHint = `Return strict JSON: {"choice": one of [${Object.keys(grader.criteria).join(', ')}], "reason": "concise explanation"}.
Choices:
${options}`
  }

  const userPrompt = [
    `Evaluation rubric: ${grader.instructions}`,
    schemaHint,
    '',
    '--- TASK INPUT ---',
    input.context ? `Context:\n${input.context.slice(0, 3000)}\n` : '',
    `Prompt:\n${input.prompt.slice(0, 6000)}`,
    input.expectedOutput ? `\nExpected reference:\n${input.expectedOutput.slice(0, 3000)}` : '',
    '',
    '--- AGENT OUTPUT ---',
    input.output.slice(0, 12000),
    '',
    `Execution metadata: turns=${input.turns}, toolCalls=${input.toolCalls}, toolErrors=${input.toolErrors}`,
  ].filter(Boolean).join('\n')

  try {
    const msg = await modelManager.models.completeSimple(model, {
      systemPrompt: 'You are an objective AI agent evaluation judge. Respond ONLY with a single valid JSON object matching the requested schema.',
      messages: [{ role: 'user', content: userPrompt, timestamp: Date.now() }],
    }, { signal: combined, maxRetries: 0 })

    const usage = msg.usage ? {
      provider: choice.provider,
      model: choice.modelId,
      totalTokens: msg.usage.totalTokens,
      cost: msg.usage.cost?.total,
    } : { provider: choice.provider, model: choice.modelId }

    if (msg.stopReason === 'error' || msg.stopReason === 'aborted') {
      return {
        ...base,
        status: 'error',
        reason: msg.errorMessage ? `Judge model failed: ${msg.errorMessage.slice(0, 200)}` : `Judge model stopped (${msg.stopReason}).`,
        durationMs: Date.now() - started,
        usage,
      }
    }

    const text = extractText(msg.content)
    const parsed = extractJsonObject(text)
    if (!parsed) {
      return { ...base, status: 'error', reason: `Judge returned non-JSON: ${text.slice(0, 160)}`, durationMs: Date.now() - started, usage }
    }
    const reason = typeof parsed.reason === 'string' && parsed.reason.trim()
      ? parsed.reason.trim().slice(0, 400)
      : 'Evaluated by Judge model.'

    if (grader.judgeType === 'bool') {
      const passed = typeof parsed.passed === 'boolean'
        ? parsed.passed
        : typeof parsed.score === 'number' ? parsed.score >= 0.5 : false
      const score = typeof parsed.score === 'number' ? Math.max(0, Math.min(1, parsed.score)) : (passed ? 1 : 0)
      return { ...base, status: passed ? 'passed' : 'failed', score: Number(score.toFixed(4)), reason, durationMs: Date.now() - started, usage }
    }
    if (grader.judgeType === 'score') {
      const score = typeof parsed.score === 'number' ? Math.max(0, Math.min(1, parsed.score)) : 0
      const threshold = grader.minScore ?? 0.5
      return { ...base, status: score >= threshold ? 'passed' : 'failed', score: Number(score.toFixed(4)), reason, durationMs: Date.now() - started, usage }
    }
    const chosen = typeof parsed.choice === 'string' ? parsed.choice.trim() : ''
    const passed = grader.passingChoices.includes(chosen)
    return { ...base, status: passed ? 'passed' : 'failed', score: passed ? 1 : 0, choice: chosen || undefined, reason, durationMs: Date.now() - started, usage }
  } catch (error) {
    return {
      ...base,
      status: 'error',
      reason: error instanceof Error ? error.message.slice(0, 200) : 'Judge model request failed.',
      durationMs: Date.now() - started,
    }
  }
}

export async function runPairwiseChatJudge(
  modelManager: ModelManager,
  choice: ModelChoice,
  input: {
    prompt: string
    expectedOutput?: string
    baseOutput: string
    candidateOutput: string
    instructions?: string
  },
  signal?: AbortSignal,
): Promise<EvalPairwiseResult> {
  const model = modelManager.models.getModel(choice.provider, choice.modelId)
  if (!model) throw new Error(`Judge model ${choice.provider}/${choice.modelId} is unavailable.`)
  const authorized = await modelManager.models.checkAuth(choice.provider, { signal }).catch(() => undefined)
  if (!authorized) throw new Error(`Credentials for judge provider "${choice.provider}" are not configured.`)

  const userPrompt = [
    input.instructions?.trim() || 'Compare Response A (Baseline) and Response B (Candidate) for accuracy, completeness, and helpfulness.',
    'Return ONLY strict JSON: {"winner": "base" | "candidate" | "tie", "reason": "concise explanation"}.',
    '',
    `Task Prompt:\n${input.prompt.slice(0, 4000)}`,
    input.expectedOutput ? `\nExpected Reference:\n${input.expectedOutput.slice(0, 2000)}` : '',
    '',
    `Response A (Baseline):\n${input.baseOutput.slice(0, 6000)}`,
    '',
    `Response B (Candidate):\n${input.candidateOutput.slice(0, 6000)}`,
  ].filter(Boolean).join('\n')

  const msg = await modelManager.models.completeSimple(model, {
    systemPrompt: 'You are an impartial pairwise evaluation judge. Respond ONLY with valid JSON.',
    messages: [{ role: 'user', content: userPrompt, timestamp: Date.now() }],
  }, { signal: signal ?? AbortSignal.timeout(CHAT_JUDGE_TIMEOUT_MS), maxRetries: 0 })

  const text = extractText(msg.content)
  const parsed = extractJsonObject(text)
  const rawWinner = typeof parsed?.winner === 'string' ? parsed.winner.toLowerCase() : 'tie'
  const winner: 'base' | 'candidate' | 'tie' = rawWinner === 'base' || rawWinner === 'candidate' ? rawWinner : 'tie'
  const reason = typeof parsed?.reason === 'string' && parsed.reason.trim()
    ? parsed.reason.trim().slice(0, 500)
    : text.slice(0, 300) || 'Pairwise judgment completed.'

  return {
    winner,
    reason,
    model: `${choice.provider}/${choice.modelId}`,
    usage: msg.usage ? { provider: choice.provider, model: choice.modelId, totalTokens: msg.usage.totalTokens } : undefined,
  }
}

export async function proposeHarnessWithModel(
  modelManager: ModelManager,
  choice: ModelChoice | undefined,
  input: {
    targetKind?: 'profile' | 'team'
    profileName: string
    baseInstructions: string
    failedCases: {
      title: string
      prompt: string
      output: string
      reasons: string[]
      diagnosticSummary?: string
    }[]
    priorReflections?: {
      summary: string
      passRateDelta?: number
      paretoStatus?: string
      rolledBack?: boolean
    }[]
  },
): Promise<{ proposedInstructions: string; rationale: string }> {
  const fallbackBlock = input.failedCases
    .map(item => `- For "${item.title}": address ${item.reasons.join('; ') || 'accuracy gap'}.`)
    .join('\n')
  const fallback = {
    proposedInstructions: `${input.baseInstructions.trim()}\n\nAdditional verification guardrails:\n${fallbackBlock}`,
    rationale: `Synthesized ${input.failedCases.length} targeted instruction guardrail(s) from failed evaluation cases.`,
  }

  if (!choice) return fallback
  const model = modelManager.models.getModel(choice.provider, choice.modelId)
  if (!model) return fallback
  const authorized = await modelManager.models.checkAuth(choice.provider).catch(() => undefined)
  if (!authorized) return fallback

  const targetLabel = input.targetKind === 'team' ? 'Team workflow' : 'Agent profile instructions'
  const failuresText = input.failedCases.slice(0, 8).map((item, idx) => [
    `${idx + 1}. Case "${item.title}"`,
    `Prompt: ${item.prompt.slice(0, 800)}`,
    `Output: ${item.output.slice(0, 800)}`,
    `Failure reasons: ${item.reasons.join(' | ')}`,
    ...(item.diagnosticSummary ? [`Execution trace diagnostics:\n${item.diagnosticSummary.slice(0, 1200)}`] : []),
  ].join('\n')).join('\n\n')

  const reflectionBlock = input.priorReflections?.length
    ? `\n\nPrior optimization reflections for "${input.profileName}" (avoid repeating regressed or rolled-back approaches):\n`
      + input.priorReflections.slice(0, 6).map((ref, idx) => {
        const delta = ref.passRateDelta !== undefined ? ` (ΔpassRate=${Math.round(ref.passRateDelta * 100)}%)` : ''
        const status = ref.rolledBack ? ' [ROLLED BACK]' : ref.paretoStatus ? ` [${ref.paretoStatus}]` : ''
        return `${idx + 1}.${status}${delta} ${ref.summary.slice(0, 300)}`
      }).join('\n')
    : ''

  try {
    const msg = await modelManager.models.completeSimple(model, {
      systemPrompt: 'You are a GEPA-inspired Harness² Optimizer. Analyze execution trace diagnostics, grader failures, and prior reflection memory to propose minimal, generalizable improvements to the target instructions/workflow. Fix root causes (tool misuse, repetitive loops, missing verification, weak delegation) without overfitting to specific test prompts or inflating token/latency cost. Return ONLY valid JSON: {"proposedInstructions": "full revised instructions", "rationale": "concise explanation of root causes and changes"}.',
      messages: [{
        role: 'user',
        content: `Target (${targetLabel}): ${input.profileName}\n\nCurrent instructions:\n${input.baseInstructions}\n\nObserved dev-set evaluation failures & trace diagnostics:\n${failuresText}${reflectionBlock}`,
        timestamp: Date.now(),
      }],
    }, { signal: AbortSignal.timeout(CHAT_JUDGE_TIMEOUT_MS), maxRetries: 0 })

    const parsed = extractJsonObject(extractText(msg.content))
    const proposedInstructions = typeof parsed?.proposedInstructions === 'string' && parsed.proposedInstructions.trim()
      ? parsed.proposedInstructions.trim()
      : fallback.proposedInstructions
    const rationale = typeof parsed?.rationale === 'string' && parsed.rationale.trim()
      ? parsed.rationale.trim().slice(0, 600)
      : fallback.rationale
    return { proposedInstructions, rationale }
  } catch {
    return fallback
  }
}
