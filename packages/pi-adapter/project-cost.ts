import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { EntryRecord } from '@earendil-works/pi-durable'
import { usageCacheHitRate } from '../protocol/index.ts'
import type {
  ProjectCostAgentBreakdown,
  ProjectCostBucket,
  ProjectCostModelBreakdown,
  ProjectCostReport,
  ProjectCostSessionBreakdown,
} from '../protocol/index.ts'
import { AuxiliaryModelEntry } from './runs.ts'
import { modelUsage } from './trace.ts'

export const PROJECT_USAGE_LEDGER_REL = '.omatelier/project-usage.json'

export type ConversationCostInput = {
  conversationId: number
  rootSessionId: number
  isRoot: boolean
  isTeamLeader?: boolean
  isTeam?: boolean
  title: string
  teamName?: string
  profileName?: string
  entries: readonly EntryRecord[]
}

function emptyBucket(): ProjectCostBucket {
  return {
    turns: 0,
    steps: 0,
    modelSteps: 0,
    toolSteps: 0,
    modelDurationMs: 0,
    toolDurationMs: 0,
    totalTokens: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
  }
}

function safeNum(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}

function addBucket(target: ProjectCostBucket, delta: Partial<ProjectCostBucket>) {
  target.turns += safeNum(delta.turns)
  target.steps += safeNum(delta.steps)
  target.modelSteps += safeNum(delta.modelSteps)
  target.toolSteps += safeNum(delta.toolSteps)
  target.modelDurationMs += safeNum(delta.modelDurationMs)
  target.toolDurationMs += safeNum(delta.toolDurationMs)
  target.totalTokens += safeNum(delta.totalTokens)
  target.input += safeNum(delta.input)
  target.output += safeNum(delta.output)
  target.cacheRead += safeNum(delta.cacheRead)
  target.cacheWrite += safeNum(delta.cacheWrite)
}

function finalizeBucket<T extends ProjectCostBucket>(bucket: T): T {
  const rate = usageCacheHitRate(bucket)
  if (rate !== undefined) {
    bucket.cacheHitRate = Math.round(rate * 10_000) / 10_000
  } else {
    delete bucket.cacheHitRate
  }
  return bucket
}

export function buildProjectCostReport(options: {
  workspaceId: string
  workspaceLabel: string
  scope: 'workspace' | 'session' | 'sessions'
  sessionId?: number
  sessionIds?: number[]
  conversations: readonly ConversationCostInput[]
  limitSessions?: number
  ledgerPath?: string
}): ProjectCostReport {
  const totals: ProjectCostReport['totals'] = {
    ...emptyBucket(),
    sessions: 0,
    delegations: 0,
  }
  const agents = new Map<string, ProjectCostAgentBreakdown>()
  const models = new Map<string, ProjectCostModelBreakdown>()
  const sessions = new Map<number, ProjectCostSessionBreakdown>()

  const getAgent = (name: string): ProjectCostAgentBreakdown => {
    let bucket = agents.get(name)
    if (!bucket) {
      bucket = { ...emptyBucket(), agent: name, invocations: 0 }
      agents.set(name, bucket)
    }
    return bucket
  }

  const getModel = (provider: string, model: string): ProjectCostModelBreakdown => {
    const key = `${provider || 'unknown'}/${model || 'unknown'}`
    let bucket = models.get(key)
    if (!bucket) {
      bucket = { ...emptyBucket(), provider: provider || 'unknown', model: model || 'unknown', calls: 0 }
      models.set(key, bucket)
    }
    return bucket
  }

  // First pass: register all root sessions so child conversations attach reliably.
  for (const conv of options.conversations) {
    if (!conv.isRoot) continue
    if (!sessions.has(conv.rootSessionId)) {
      sessions.set(conv.rootSessionId, {
        ...emptyBucket(),
        sessionId: conv.rootSessionId,
        title: conv.title || `Session #${conv.rootSessionId}`,
        kind: conv.isTeam ? 'team' : 'chat',
        ...(conv.teamName ? { teamName: conv.teamName } : {}),
        ...(conv.profileName ? { profileName: conv.profileName } : {}),
        delegations: 0,
      })
    }
  }

  for (const conv of options.conversations) {
    const session = sessions.get(conv.rootSessionId)
    if (!session) continue
    const isDelegatedChild = !conv.isRoot && !conv.isTeamLeader
    if (isDelegatedChild) {
      session.delegations += 1
      totals.delegations += 1
    }

    const agentLabel = conv.profileName || (conv.isTeam ? (conv.teamName || 'Team') : 'Chat')
    const convBucket = emptyBucket()
    const knownToolCalls = new Set<string>()
    let latestAt: number | undefined
    let hasModelActivity = false

    for (const entry of conv.entries) {
      if (AuxiliaryModelEntry.is(entry) && entry.data) {
        hasModelActivity = true
        const dur = safeNum(entry.data.durationMs)
        convBucket.steps += 1
        convBucket.modelSteps += 1
        convBucket.modelDurationMs += dur
        const mBucket = getModel(entry.data.provider ?? '', entry.data.model ?? '')
        mBucket.calls += 1
        addBucket(mBucket, { steps: 1, modelSteps: 1, modelDurationMs: dur })
        continue
      }
      for (const message of entry.model ?? []) {
        const ts = 'timestamp' in message ? safeNum(message.timestamp) : 0
        if (ts > 0 && (latestAt === undefined || ts > latestAt)) latestAt = ts

        if (message.role === 'user') {
          convBucket.turns += 1
          continue
        }
        if (message.role === 'assistant') {
          // Team root conversations mirror the leader's final assistant message for display;
          // skip it here so leader tokens/steps/durations are never double-counted.
          if (conv.isRoot && conv.isTeam) continue
          hasModelActivity = true
          const usage = modelUsage(message)
          const dur = safeNum(message.durationMs)
          let toolCallsInMsg = 0
          for (const part of message.content) {
            if (part.type !== 'toolCall') continue
            knownToolCalls.add(part.id)
            toolCallsInMsg += 1
          }
          const delta: Partial<ProjectCostBucket> = {
            steps: 1 + toolCallsInMsg,
            modelSteps: 1,
            toolSteps: toolCallsInMsg,
            modelDurationMs: dur,
            totalTokens: usage.totalTokens,
            input: usage.input,
            output: usage.output,
            cacheRead: usage.cacheRead,
            cacheWrite: usage.cacheWrite,
          }
          addBucket(convBucket, delta)
          if (usage.totalTokens > 0 || usage.model || usage.provider) {
            const mBucket = getModel(usage.provider, usage.model)
            mBucket.calls += 1
            addBucket(mBucket, {
              steps: 1,
              modelSteps: 1,
              modelDurationMs: dur,
              totalTokens: usage.totalTokens,
              input: usage.input,
              output: usage.output,
              cacheRead: usage.cacheRead,
              cacheWrite: usage.cacheWrite,
            })
          }
          continue
        }
        if (message.role === 'toolResult') {
          const extraToolStep = knownToolCalls.has(message.toolCallId) ? 0 : 1
          let toolDur = safeNum(message.durationMs)
          let nestedSteps = 0
          for (const nested of message.nestedCalls?.calls ?? []) {
            nestedSteps += 1
            toolDur += safeNum(nested.durationMs)
          }
          convBucket.steps += extraToolStep + nestedSteps
          convBucket.toolSteps += extraToolStep + nestedSteps
          convBucket.toolDurationMs += toolDur
        }
      }
    }

    if (latestAt !== undefined && (session.updatedAt === undefined || latestAt > session.updatedAt)) {
      session.updatedAt = latestAt
    }

    // For Team root wrapper conversations, user turns live on root while assistant work lives in child convs.
    // Avoid double-counting parent Team wrapper turns vs internal child prompt turns:
    // keep `session.turns` from the root conversation (actual user turns), and sum steps/tokens/durations across all convs.
    const sessionDelta: Partial<ProjectCostBucket> = {
      ...convBucket,
      turns: conv.isRoot ? convBucket.turns : 0,
    }
    addBucket(session, sessionDelta)
    addBucket(totals, sessionDelta)

    // Attribute agent stats for conversations that actually executed model/tool work (or non-team root chats).
    if (hasModelActivity || convBucket.toolSteps > 0 || (!conv.isTeam && convBucket.turns > 0)) {
      const aBucket = getAgent(agentLabel)
      aBucket.invocations += 1
      addBucket(aBucket, convBucket)
    }
  }

  totals.sessions = sessions.size
  finalizeBucket(totals)

  const byAgent = [...agents.values()]
    .map(finalizeBucket)
    .sort((a, b) => b.totalTokens - a.totalTokens || b.steps - a.steps || a.agent.localeCompare(b.agent))

  const byModel = [...models.values()]
    .map(finalizeBucket)
    .sort((a, b) => b.totalTokens - a.totalTokens || b.calls - a.calls || a.model.localeCompare(b.model))

  const limit = Math.max(1, Math.min(100, options.limitSessions ?? 20))
  const sessionList = [...sessions.values()]
    .map(finalizeBucket)
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || b.sessionId - a.sessionId)
    .slice(0, limit)

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    workspaceId: options.workspaceId,
    workspaceLabel: options.workspaceLabel,
    scope: options.scope,
    ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}),
    ...(options.sessionIds?.length ? { sessionIds: options.sessionIds } : {}),
    ...(options.ledgerPath ? { ledgerPath: options.ledgerPath } : {}),
    totals,
    byAgent,
    byModel,
    sessions: sessionList,
  }
}

export async function persistProjectCostLedger(workspacePath: string, report: ProjectCostReport): Promise<string> {
  const target = join(workspacePath, PROJECT_USAGE_LEDGER_REL)
  const dir = join(workspacePath, '.omatelier')
  await mkdir(dir, { recursive: true })
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
  const payload: ProjectCostReport = { ...report, ledgerPath: PROJECT_USAGE_LEDGER_REL }
  await writeFile(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8')
  await rename(tmp, target)
  return PROJECT_USAGE_LEDGER_REL
}

function fmtTokens(n: number): string {
  return Math.round(n).toLocaleString('en-US')
}

function fmtPct(rate?: number): string {
  return rate === undefined ? '—' : `${(rate * 100).toFixed(1)}%`
}

function fmtMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`
  const s = ms / 1000
  if (s < 60) return `${s.toFixed(1)}s`
  const m = Math.floor(s / 60)
  return `${m}m${(s - m * 60).toFixed(1)}s`
}

export function formatProjectCostReportMarkdown(report: ProjectCostReport): string {
  const t = report.totals
  const scopeDetail = report.scope === 'session' && report.sessionId !== undefined
    ? ` (session #${report.sessionId})`
    : report.scope === 'sessions' && report.sessionIds?.length
      ? ` (${report.sessionIds.map(id => `#${id}`).join(', ')})`
      : ''
  const lines: string[] = [
    `# Project Cost & Usage Report (${report.workspaceLabel})`,
    '',
    `- **Scope**: ${report.scope}${scopeDetail}`,
    `- **Generated**: ${report.generatedAt}`,
    ...(report.ledgerPath ? [`- **Ledger file**: \`${report.ledgerPath}\``] : []),
    '',
    '## Totals',
    `- **Sessions**: ${t.sessions} · **User turns**: ${t.turns} · **Steps**: ${t.steps} (${t.modelSteps} model / ${t.toolSteps} tool) · **Delegations**: ${t.delegations}`,
    `- **Total tokens**: ${fmtTokens(t.totalTokens)} (input: ${fmtTokens(t.input)}, output: ${fmtTokens(t.output)}, cacheRead: ${fmtTokens(t.cacheRead)}, cacheWrite: ${fmtTokens(t.cacheWrite)})`,
    `- **Cache hit rate**: ${fmtPct(t.cacheHitRate)}`,
    `- **Recorded duration**: model ${fmtMs(t.modelDurationMs)} · tool ${fmtMs(t.toolDurationMs)}`,
  ]

  if (report.byAgent.length) {
    lines.push(
      '',
      '## By Agent',
      '| Agent | Runs | Steps (M/T) | Total Tokens | Input | Output | Cache Read | Cache Hit | Model Time | Tool Time |',
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
      ...report.byAgent.map(a =>
        `| ${a.agent} | ${a.invocations} | ${a.steps} (${a.modelSteps}/${a.toolSteps}) | ${fmtTokens(a.totalTokens)} | ${fmtTokens(a.input)} | ${fmtTokens(a.output)} | ${fmtTokens(a.cacheRead)} | ${fmtPct(a.cacheHitRate)} | ${fmtMs(a.modelDurationMs)} | ${fmtMs(a.toolDurationMs)} |`,
      ),
    )
  }

  if (report.byModel.length) {
    lines.push(
      '',
      '## By Model',
      '| Model | Calls | Total Tokens | Input | Output | Cache Read | Cache Hit | Model Time |',
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
      ...report.byModel.map(m =>
        `| ${m.provider}/${m.model} | ${m.calls} | ${fmtTokens(m.totalTokens)} | ${fmtTokens(m.input)} | ${fmtTokens(m.output)} | ${fmtTokens(m.cacheRead)} | ${fmtPct(m.cacheHitRate)} | ${fmtMs(m.modelDurationMs)} |`,
      ),
    )
  }

  if (report.sessions.length) {
    lines.push(
      '',
      `## Recent Sessions (top ${report.sessions.length})`,
      '| Session | Kind | Turns | Steps | Delegations | Total Tokens | Cache Hit | Model Time | Tool Time |',
      '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
      ...report.sessions.map(s =>
        `| #${s.sessionId} ${s.title.replace(/\|/g, '/').slice(0, 48)} | ${s.kind}${s.teamName ? ` (${s.teamName})` : ''} | ${s.turns} | ${s.steps} | ${s.delegations} | ${fmtTokens(s.totalTokens)} | ${fmtPct(s.cacheHitRate)} | ${fmtMs(s.modelDurationMs)} | ${fmtMs(s.toolDurationMs)} |`,
      ),
    )
  }

  return lines.join('\n')
}
