import type { EntryRecord } from '@earendil-works/pi-durable'
import { usageCacheHitRate } from '../protocol/index.ts'
import type {
  AnomalySessionSummary,
  SessionAnomaly,
  SessionDiagnosticAgentSummary,
  SessionDiagnosticFailedTool,
  SessionDiagnosticReport,
  SessionDiagnosticSlowStep,
} from '../protocol/index.ts'
import { GuardrailEventEntry, normalizeShellCommand } from './guardrails.ts'
import { redactOutput } from './redaction.ts'
import { AuxiliaryModelEntry, BusyInputEntry } from './runs.ts'
import { TeamRunEntry } from './team.ts'
import { modelUsage } from './trace.ts'

export type DiagnosticConversationInput = {
  conversationId: number
  isRoot: boolean
  isTeamLeader?: boolean
  isTeam?: boolean
  profileName?: string
  teamName?: string
  entries: readonly EntryRecord[]
}

const LONG_MODEL_TAIL_MS = 120_000
const REPETITIVE_SHELL_THRESHOLD = 3
const HIGH_TOOL_ERROR_RATE = 0.25
const MIN_TOOL_CALLS_FOR_ERROR_RATE = 4
const OVER_DELEGATION_THRESHOLD = 5
const FILE_MUTATING_TOOLS = new Set(['write', 'edit'])
const TRIVIAL_SHELL_PREFIXES = /^(?:pwd|ls|ll|date|whoami|uname|echo|printf|true|false|git\s+status|git\s+branch|git\s+log)\b/i

function safeNum(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .flatMap(part => part && typeof part === 'object' && 'type' in part && part.type === 'text' && 'text' in part && typeof part.text === 'string' ? [part.text] : [])
    .join('\n')
}

function previewOfArgs(name: string, args: unknown): string {
  if (!args || typeof args !== 'object') return ''
  const record = args as Record<string, unknown>
  for (const key of ['command', 'cmd', 'path', 'agent', 'query', 'pattern', 'scope']) {
    if (typeof record[key] === 'string' && record[key].trim()) {
      return redactOutput(record[key].trim()).slice(0, 120)
    }
  }
  return redactOutput(name).slice(0, 80)
}

export function analyzeSessionDiagnostics(options: {
  sessionId: number
  title: string
  workspaceId: string
  workspaceLabel: string
  kind: 'chat' | 'team'
  teamName?: string
  profileName?: string
  thumbsDownCount?: number
  conversations: readonly DiagnosticConversationInput[]
}): SessionDiagnosticReport {
  let turns = 0
  let steps = 0
  let modelSteps = 0
  let toolSteps = 0
  let failedToolSteps = 0
  let delegations = 0
  let guardrailEvents = 0
  let abortedRuns = 0
  let budgetExceededRuns = 0
  let liveSteers = 0
  let modelDurationMs = 0
  let toolDurationMs = 0
  let totalTokens = 0
  let input = 0
  let output = 0
  let cacheRead = 0
  let cacheWrite = 0
  let startedAt: number | undefined
  let endedAt: number | undefined
  let sandboxErrorCount = 0

  const slowSteps: SessionDiagnosticSlowStep[] = []
  const failedTools: SessionDiagnosticFailedTool[] = []
  const repetitiveShellMap = new Map<string, { command: string; count: number; totalDurationMs: number }>()
  const agentMap = new Map<string, SessionDiagnosticAgentSummary>()
  const budgetReasons: string[] = []
  const guardrailRules = new Map<string, number>()

  const getAgent = (seat: string): SessionDiagnosticAgentSummary => {
    let bucket = agentMap.get(seat)
    if (!bucket) {
      bucket = {
        agent: seat,
        invocations: 0,
        steps: 0,
        modelSteps: 0,
        toolSteps: 0,
        failedToolSteps: 0,
        modelDurationMs: 0,
        toolDurationMs: 0,
        totalTokens: 0,
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
      }
      agentMap.set(seat, bucket)
    }
    return bucket
  }

  for (const conv of options.conversations) {
    const isDelegated = !conv.isRoot && !conv.isTeamLeader
    if (isDelegated) delegations += 1
    const seat = conv.profileName || (conv.isTeamLeader ? 'Team leader' : conv.isTeam ? (conv.teamName || 'Team') : 'Chat')
    let convHasWork = false
    let convSteps = 0
    let convModelSteps = 0
    let convToolSteps = 0
    let convFailedTools = 0
    let convModelDur = 0
    let convToolDur = 0
    let convTokens = 0
    let convIn = 0
    let convOut = 0
    let convCacheR = 0
    let convCacheW = 0

    // Map toolCallId -> { name, preview, normalizedShell? } inside this conversation
    const callInfo = new Map<string, { name: string; preview: string; normalizedShell?: string }>()
    // Track consecutive shell runs without intervening write/edit inside this conversation
    let streakShellKey = ''
    let streakShellCount = 0
    let streakShellDur = 0

    const flushStreak = () => {
      if (streakShellKey && streakShellCount >= REPETITIVE_SHELL_THRESHOLD) {
        const prev = repetitiveShellMap.get(streakShellKey)
        if (prev) {
          prev.count += streakShellCount
          prev.totalDurationMs += streakShellDur
        } else {
          repetitiveShellMap.set(streakShellKey, {
            command: streakShellKey,
            count: streakShellCount,
            totalDurationMs: streakShellDur,
          })
        }
      }
      streakShellKey = ''
      streakShellCount = 0
      streakShellDur = 0
    }

    for (const entry of conv.entries) {
      if (TeamRunEntry.is(entry) && entry.data) {
        const at = safeNum(entry.data.at)
        if (at > 0) {
          if (startedAt === undefined || at < startedAt) startedAt = at
          if (endedAt === undefined || at > endedAt) endedAt = at
        }
        if (entry.data.status === 'aborted') abortedRuns += 1
        if (entry.data.budgetExceededReason) {
          budgetExceededRuns += 1
          budgetReasons.push(entry.data.budgetExceededReason)
        }
      }
      if (BusyInputEntry.is(entry) && entry.data?.mode === 'steer') {
        liveSteers += 1
      }
      if (GuardrailEventEntry.is(entry) && entry.data) {
        guardrailEvents += 1
        const rule = entry.data.ruleId || 'unknown'
        guardrailRules.set(rule, (guardrailRules.get(rule) ?? 0) + 1)
      }
      if (AuxiliaryModelEntry.is(entry) && entry.data) {
        convHasWork = true
        const dur = safeNum(entry.data.durationMs)
        convSteps += 1
        convModelSteps += 1
        convModelDur += dur
      }

      for (const message of entry.model ?? []) {
        const ts = 'timestamp' in message ? safeNum(message.timestamp) : 0
        if (ts > 0) {
          if (startedAt === undefined || ts < startedAt) startedAt = ts
          if (endedAt === undefined || ts > endedAt) endedAt = ts
        }

        if (message.role === 'user') {
          if (conv.isRoot) turns += 1
          continue
        }

        if (message.role === 'assistant') {
          // Skip mirrored final assistant summary on Team root wrapper to avoid double-counting.
          if (conv.isRoot && conv.isTeam) continue
          convHasWork = true
          const usage = modelUsage(message)
          const dur = safeNum(message.durationMs)
          let toolCallsInMsg = 0
          let mutatedFile = false
          const msgShells: string[] = []

          for (const part of message.content) {
            if (part.type !== 'toolCall') continue
            toolCallsInMsg += 1
            if (FILE_MUTATING_TOOLS.has(part.name)) mutatedFile = true
            let normalizedShell: string | undefined
            if (part.name === 'bash' && part.arguments && typeof part.arguments === 'object') {
              const rawCmd = (part.arguments as Record<string, unknown>).command ?? (part.arguments as Record<string, unknown>).cmd
              if (typeof rawCmd === 'string') {
                const norm = normalizeShellCommand(rawCmd)
                if (norm.length >= 6 && !TRIVIAL_SHELL_PREFIXES.test(norm)) {
                  normalizedShell = norm
                  msgShells.push(norm)
                }
              }
            }
            callInfo.set(part.id, {
              name: part.name,
              preview: previewOfArgs(part.name, part.arguments),
              normalizedShell,
            })
          }

          if (mutatedFile) {
            flushStreak()
          } else if (msgShells.length > 0 && toolCallsInMsg === msgShells.length) {
            const key = [...new Set(msgShells)].sort().join(' || ')
            if (key === streakShellKey) {
              streakShellCount += 1
            } else {
              flushStreak()
              streakShellKey = key
              streakShellCount = 1
              streakShellDur = 0
            }
          }

          convSteps += 1 + toolCallsInMsg
          convModelSteps += 1
          convToolSteps += toolCallsInMsg
          convModelDur += dur
          convTokens += usage.totalTokens
          convIn += usage.input
          convOut += usage.output
          convCacheR += usage.cacheRead
          convCacheW += usage.cacheWrite

          if (dur > 0) {
            slowSteps.push({
              kind: 'model',
              agent: seat,
              name: usage.model || 'model',
              preview: usage.provider ? `${usage.provider}/${usage.model}` : usage.model,
              durationMs: dur,
              tokens: usage.totalTokens || undefined,
              failed: message.stopReason === 'error' || message.stopReason === 'aborted' || undefined,
            })
          }
          if (message.stopReason === 'aborted' && !conv.isTeam) {
            abortedRuns += 1
          }
          continue
        }

        if (message.role === 'toolResult') {
          const info = callInfo.get(message.toolCallId)
          const dur = safeNum(message.durationMs)
          convToolDur += dur
          if (info?.normalizedShell && info.normalizedShell === streakShellKey) {
            streakShellDur += dur
          }
          if (message.isError) {
            convFailedTools += 1
            const errText = textOf(message.content)
            if (/Operation not permitted|EPERM|EACCES|ProcessSingleton/i.test(errText)) {
              sandboxErrorCount += 1
            }
            if (failedTools.length < 15) {
              const redactedErr = redactOutput(errText.replace(/\s+/g, ' ').trim()).slice(0, 220) || 'Tool returned an error.'
              failedTools.push({
                agent: seat,
                name: message.toolName,
                ...(info?.preview ? { preview: info.preview } : {}),
                error: redactedErr,
                ...(dur > 0 ? { durationMs: dur } : {}),
              })
            }
          }
          if (dur > 0) {
            slowSteps.push({
              kind: 'tool',
              agent: seat,
              name: message.toolName,
              preview: info?.preview || message.toolName,
              durationMs: dur,
              failed: message.isError || undefined,
            })
          }
        }
      }
    }

    flushStreak()

    steps += convSteps
    modelSteps += convModelSteps
    toolSteps += convToolSteps
    failedToolSteps += convFailedTools
    modelDurationMs += convModelDur
    toolDurationMs += convToolDur
    totalTokens += convTokens
    input += convIn
    output += convOut
    cacheRead += convCacheR
    cacheWrite += convCacheW

    if (convHasWork || convToolSteps > 0) {
      const a = getAgent(seat)
      a.invocations += 1
      a.steps += convSteps
      a.modelSteps += convModelSteps
      a.toolSteps += convToolSteps
      a.failedToolSteps += convFailedTools
      a.modelDurationMs += convModelDur
      a.toolDurationMs += convToolDur
      a.totalTokens += convTokens
      a.input += convIn
      a.output += convOut
      a.cacheRead += convCacheR
      a.cacheWrite += convCacheW
    }
  }

  const cacheHitRateRaw = usageCacheHitRate({ input, cacheRead, cacheWrite })
  const cacheHitRate = cacheHitRateRaw !== undefined ? Math.round(cacheHitRateRaw * 10_000) / 10_000 : undefined

  const anomalies: SessionAnomaly[] = []

  // 1. Long-tail single model generation (platform timeout / model latency)
  const longModelSteps = slowSteps.filter(step => step.kind === 'model' && step.durationMs >= LONG_MODEL_TAIL_MS)
  if (longModelSteps.length > 0) {
    const worst = longModelSteps.reduce((a, b) => (b.durationMs > a.durationMs ? b : a))
    anomalies.push({
      code: 'LONG_MODEL_TAIL',
      severity: worst.durationMs >= 300_000 ? 'high' : 'medium',
      category: 'platform',
      summary: `${longModelSteps.length} single LLM call(s) exceeded 2m (max ${(worst.durationMs / 1000).toFixed(1)}s on ${worst.name}).`,
      evidence: `agent=${worst.agent}, model=${worst.name}, durationMs=${worst.durationMs}`,
    })
  }

  // 2. Repetitive shell commands without intervening edits (in-product agent discipline / doom-loop)
  const repetitiveShells = [...repetitiveShellMap.values()].sort((a, b) => b.totalDurationMs - a.totalDurationMs || b.count - a.count)
  if (repetitiveShells.length > 0) {
    const worst = repetitiveShells[0]
    anomalies.push({
      code: 'REPETITIVE_SHELL_COMMANDS',
      severity: worst.count >= 4 || worst.totalDurationMs >= 60_000 ? 'high' : 'medium',
      category: 'in_product',
      summary: `Repeated shell command "${worst.command.slice(0, 80)}" ${worst.count} times without file edits (${(worst.totalDurationMs / 1000).toFixed(1)}s).`,
      evidence: repetitiveShells.slice(0, 3).map(item => `${item.command} x${item.count}`).join('; '),
    })
  }

  // 3. Budget exceeded
  if (budgetExceededRuns > 0) {
    anomalies.push({
      code: 'BUDGET_EXCEEDED',
      severity: 'high',
      category: 'in_product',
      summary: `Team budget limit reached ${budgetExceededRuns} time(s): ${budgetReasons[0] ?? 'budget reached'}.`,
      evidence: budgetReasons.slice(0, 2).join('; '),
    })
  }

  // 4. Aborted runs
  if (abortedRuns > 0) {
    anomalies.push({
      code: 'ABORTED_RUN',
      severity: 'medium',
      category: 'in_product',
      summary: `${abortedRuns} run(s) were aborted by user or timeout.`,
    })
  }

  // 5. High tool error rate
  if (toolSteps >= MIN_TOOL_CALLS_FOR_ERROR_RATE && failedToolSteps / toolSteps >= HIGH_TOOL_ERROR_RATE) {
    anomalies.push({
      code: 'HIGH_TOOL_ERROR_RATE',
      severity: 'medium',
      category: 'in_product',
      summary: `High tool error rate: ${failedToolSteps}/${toolSteps} (${Math.round((failedToolSteps / toolSteps) * 100)}%) tool calls failed.`,
    })
  }

  // 6. Sandbox / permission retry
  if (sandboxErrorCount >= 2) {
    anomalies.push({
      code: 'SANDBOX_OR_ENV_RETRY',
      severity: 'medium',
      category: 'in_product',
      summary: `${sandboxErrorCount} permission/sandbox errors detected; agent should fail-fast and mark UNVERIFIED after first block.`,
    })
  }

  // 7. Over-delegation
  if (delegations >= OVER_DELEGATION_THRESHOLD && turns > 0 && delegations / turns >= OVER_DELEGATION_THRESHOLD) {
    anomalies.push({
      code: 'OVER_DELEGATION',
      severity: 'medium',
      category: 'in_product',
      summary: `High delegation density: ${delegations} delegations across ${turns} user turn(s). Check S/M/L fast-path triage.`,
    })
  }

  // 8. Guardrail triggered
  if (guardrailEvents > 0) {
    const topRules = [...guardrailRules.entries()].map(([rule, cnt]) => `${rule} x${cnt}`).join(', ')
    anomalies.push({
      code: 'GUARDRAIL_TRIGGERED',
      severity: 'low',
      category: 'in_product',
      summary: `${guardrailEvents} guardrail event(s) fired (${topRules}).`,
    })
  }

  // 9. User thumbs-down feedback
  const thumbsDown = options.thumbsDownCount ?? 0
  if (thumbsDown > 0) {
    anomalies.push({
      code: 'USER_NEGATIVE_FEEDBACK',
      severity: 'high',
      category: 'in_product',
      summary: `User gave thumbs-down feedback on ${thumbsDown} reply(ies) in this session.`,
    })
  }

  const byAgent = [...agentMap.values()]
    .map(a => {
      const rate = usageCacheHitRate(a)
      return rate !== undefined ? { ...a, cacheHitRate: Math.round(rate * 10_000) / 10_000 } : a
    })
    .sort((a, b) => b.totalTokens - a.totalTokens || b.steps - a.steps)

  const topSlowSteps = [...slowSteps]
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, 8)

  const durationMs = startedAt !== undefined && endedAt !== undefined && endedAt >= startedAt
    ? endedAt - startedAt
    : modelDurationMs + toolDurationMs

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    sessionId: options.sessionId,
    title: options.title || `Session #${options.sessionId}`,
    workspaceId: options.workspaceId,
    workspaceLabel: options.workspaceLabel,
    kind: options.kind,
    ...(options.teamName ? { teamName: options.teamName } : {}),
    ...(options.profileName ? { profileName: options.profileName } : {}),
    ...(startedAt !== undefined ? { startedAt } : {}),
    ...(endedAt !== undefined ? { endedAt } : {}),
    durationMs,
    totals: {
      turns,
      steps,
      modelSteps,
      toolSteps,
      failedToolSteps,
      delegations,
      guardrailEvents,
      abortedRuns,
      budgetExceededRuns,
      liveSteers,
      modelDurationMs,
      toolDurationMs,
      totalTokens,
      input,
      output,
      cacheRead,
      cacheWrite,
      ...(cacheHitRate !== undefined ? { cacheHitRate } : {}),
    },
    anomalies,
    topSlowSteps,
    ...(failedTools.length ? { failedTools } : {}),
    repetitiveShells,
    byAgent,
  }
}

export function summarizeAnomalySession(report: SessionDiagnosticReport): AnomalySessionSummary | undefined {
  if (!report.anomalies.length) return undefined
  const highCount = report.anomalies.filter(item => item.severity === 'high').length
  const mediumCount = report.anomalies.filter(item => item.severity === 'medium').length
  const severity: AnomalySessionSummary['severity'] = highCount > 0 ? 'high' : mediumCount > 0 ? 'medium' : 'low'
  return {
    sessionId: report.sessionId,
    title: report.title,
    workspaceId: report.workspaceId,
    workspaceLabel: report.workspaceLabel,
    kind: report.kind,
    ...(report.teamName ? { teamName: report.teamName } : {}),
    ...(report.profileName ? { profileName: report.profileName } : {}),
    severity,
    anomalyCodes: report.anomalies.map(item => item.code),
    headline: report.anomalies[0].summary,
    totalTokens: report.totals.totalTokens,
    steps: report.totals.steps,
    delegations: report.totals.delegations,
    durationMs: report.durationMs,
    updatedAt: report.endedAt ?? report.startedAt ?? Date.now(),
  }
}

function fmtDur(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`
  const s = ms / 1000
  if (s < 60) return `${s.toFixed(1)}s`
  const m = Math.floor(s / 60)
  return `${m}m${(s - m * 60).toFixed(1)}s`
}

export function formatSessionDiagnosticMarkdown(report: SessionDiagnosticReport): string {
  const t = report.totals
  const timeRange = report.startedAt !== undefined
    ? `${new Date(report.startedAt).toISOString()}${report.endedAt !== undefined && report.endedAt !== report.startedAt ? ` → ${new Date(report.endedAt).toISOString()}` : ''}`
    : undefined
  const lines: string[] = [
    `# Session Diagnostic Report — #${report.sessionId} (${report.title})`,
    '',
    `- **Type**: ${report.kind}${report.teamName ? ` (${report.teamName})` : report.profileName ? ` (${report.profileName})` : ''} · **Workspace**: ${report.workspaceLabel}`,
    ...(timeRange ? [`- **Session Time**: ${timeRange}`] : []),
    `- **Totals**: ${t.turns} turns · ${t.steps} steps (${t.modelSteps} model / ${t.toolSteps} tool, ${t.failedToolSteps} tool errors) · ${t.delegations} delegations · ${t.liveSteers} live steers`,
    `- **Tokens**: ${t.totalTokens.toLocaleString('en-US')} (in ${t.input.toLocaleString('en-US')} / out ${t.output.toLocaleString('en-US')} / cacheRead ${t.cacheRead.toLocaleString('en-US')}, cache hit ${t.cacheHitRate !== undefined ? `${(t.cacheHitRate * 100).toFixed(1)}%` : '—'})`,
    `- **Duration**: model ${fmtDur(t.modelDurationMs)} · tool ${fmtDur(t.toolDurationMs)}`,
  ]

  if (report.anomalies.length) {
    lines.push(
      '',
      '## Detected Anomalies (A/B Triage Hints)',
      ...report.anomalies.map(a =>
        `- **[${a.severity.toUpperCase()} · ${a.category === 'platform' ? 'B:Platform' : 'A:In-Product'} · ${a.code}]** ${a.summary}${a.evidence ? ` (${a.evidence})` : ''}`,
      ),
    )
  } else {
    lines.push('', '## Detected Anomalies', '- None detected by automated heuristics.')
  }

  if (report.byAgent.length) {
    lines.push(
      '',
      '## By Agent',
      '| Agent | Runs | Steps (M/T) | Tool Errs | Tokens | Model Time | Tool Time |',
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
      ...report.byAgent.map(a =>
        `| ${a.agent} | ${a.invocations} | ${a.steps} (${a.modelSteps}/${a.toolSteps}) | ${a.failedToolSteps} | ${a.totalTokens.toLocaleString('en-US')} | ${fmtDur(a.modelDurationMs)} | ${fmtDur(a.toolDurationMs)} |`,
      ),
    )
  }

  if (report.topSlowSteps.length) {
    lines.push(
      '',
      '## Slowest Steps',
      ...report.topSlowSteps.slice(0, 6).map(s =>
        `- **${fmtDur(s.durationMs)}** [${s.kind} · ${s.agent}] \`${s.name}\`${s.preview ? ` — ${s.preview}` : ''}${s.failed ? ' *(failed)*' : ''}`,
      ),
    )
  }

  if (report.failedTools?.length) {
    lines.push(
      '',
      `## Failed Tool Calls (${report.failedTools.length} shown of ${t.failedToolSteps})`,
      ...report.failedTools.map(f =>
        `- [${f.agent}] \`${f.name}\`${f.preview ? ` (${f.preview})` : ''}${f.durationMs ? ` · ${fmtDur(f.durationMs)}` : ''}: ${f.error}`,
      ),
    )
  }

  if (report.repetitiveShells.length) {
    lines.push(
      '',
      '## Repetitive Shell Commands (Without File Edits)',
      ...report.repetitiveShells.map(r => `- \`${r.command}\` × ${r.count} (${fmtDur(r.totalDurationMs)})`),
    )
  }

  return lines.join('\n')
}
