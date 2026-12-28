import type { EntryRecord } from '@earendil-works/pi-durable'
import { usageCacheHitRate } from '../protocol/index.ts'
import type {
  UsageBreakdownRow,
  UsageDimension,
  UsageFilter,
  UsageMetrics,
  UsageRange,
  UsageReport,
  UsageTimePoint,
} from '../protocol/index.ts'
import { ExternalAgentRunEntry } from './external-agents/bridge.ts'
import { modelUsage } from './trace.ts'

export type UsageConversationInput = {
  conversationId: number
  rootSessionId: number
  isRoot: boolean
  isTeamLeader?: boolean
  isTeam?: boolean
  workspaceId: string
  workspaceLabel: string
  workspaceDeleted?: boolean
  profileId?: string
  profileName?: string
  profileDeleted?: boolean
  teamId?: string
  teamName?: string
  teamDeleted?: boolean
  externalEngineId?: string
  entries: readonly EntryRecord[]
}

export type UsageFilterInput = {
  dimension: UsageDimension
  id: string
}

type TokenSample = {
  at: number
  totalTokens: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  provider: string
  model: string
  external: boolean
}

type MutableMetrics = {
  totalTokens: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  calls: number
  sessionIds: Set<number>
}

type BucketSpec = {
  key: string
  label: string
  startAt: number
  endAt: number
  metrics: MutableMetrics
}

type DimensionMeta = {
  id: string
  label: string
  sublabel?: string
  deleted?: boolean
  metrics: MutableMetrics
}

const DAY_MS = 86_400_000

function safeNum(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}

function emptyMetrics(): MutableMetrics {
  return {
    totalTokens: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    calls: 0,
    sessionIds: new Set(),
  }
}

function addSample(target: MutableMetrics, sample: TokenSample, rootSessionId: number) {
  target.totalTokens += sample.totalTokens
  target.input += sample.input
  target.output += sample.output
  target.cacheRead += sample.cacheRead
  target.cacheWrite += sample.cacheWrite
  target.calls += 1
  target.sessionIds.add(rootSessionId)
}

function finalizeMetrics(m: MutableMetrics): UsageMetrics {
  const rate = usageCacheHitRate({
    input: m.input,
    cacheRead: m.cacheRead,
    cacheWrite: m.cacheWrite,
  })
  return {
    totalTokens: m.totalTokens,
    input: m.input,
    output: m.output,
    cacheRead: m.cacheRead,
    cacheWrite: m.cacheWrite,
    ...(rate !== undefined ? { cacheHitRate: Math.round(rate * 10_000) / 10_000 } : {}),
    calls: m.calls,
    sessions: m.sessionIds.size,
  }
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function normalizeTzOffset(tzOffsetMinutes?: number): number {
  if (typeof tzOffsetMinutes !== 'number' || !Number.isFinite(tzOffsetMinutes)) return 0
  return Math.max(-840, Math.min(840, Math.trunc(tzOffsetMinutes)))
}

/**
 * Generates zero-filled contiguous time buckets in the caller's timezone.
 * `tzOffsetMinutes` follows Date.prototype.getTimezoneOffset() (UTC - local, in minutes).
 */
export function buildUsageBuckets(range: UsageRange, nowMs: number, tzOffsetMinutes = 0): {
  granularity: 'day' | 'month'
  windowStartAt: number
  windowEndAt: number
  buckets: BucketSpec[]
} {
  const tz = normalizeTzOffset(tzOffsetMinutes)
  const shiftMs = tz * 60_000
  const localNow = new Date(nowMs - shiftMs)
  const buckets: BucketSpec[] = []

  if (range === '12m') {
    const endYear = localNow.getUTCFullYear()
    const endMonth = localNow.getUTCMonth()
    for (let offset = 11; offset >= 0; offset -= 1) {
      const monthDate = new Date(Date.UTC(endYear, endMonth - offset, 1))
      const nextMonthDate = new Date(Date.UTC(endYear, endMonth - offset + 1, 1))
      const y = monthDate.getUTCFullYear()
      const m = monthDate.getUTCMonth() + 1
      const key = `${y}-${pad2(m)}`
      buckets.push({
        key,
        label: key,
        startAt: monthDate.getTime() + shiftMs,
        endAt: nextMonthDate.getTime() + shiftMs - 1,
        metrics: emptyMetrics(),
      })
    }
    return {
      granularity: 'month',
      windowStartAt: buckets[0]!.startAt,
      windowEndAt: buckets[buckets.length - 1]!.endAt,
      buckets,
    }
  }

  const days = range === '30d' ? 30 : 7
  const localMidnightUtc = Date.UTC(
    localNow.getUTCFullYear(),
    localNow.getUTCMonth(),
    localNow.getUTCDate(),
  )
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const dayStartLocal = localMidnightUtc - offset * DAY_MS
    const d = new Date(dayStartLocal)
    const y = d.getUTCFullYear()
    const m = d.getUTCMonth() + 1
    const day = d.getUTCDate()
    buckets.push({
      key: `${y}-${pad2(m)}-${pad2(day)}`,
      label: `${pad2(m)}-${pad2(day)}`,
      startAt: dayStartLocal + shiftMs,
      endAt: dayStartLocal + DAY_MS + shiftMs - 1,
      metrics: emptyMetrics(),
    })
  }
  return {
    granularity: 'day',
    windowStartAt: buckets[0]!.startAt,
    windowEndAt: buckets[buckets.length - 1]!.endAt,
    buckets,
  }
}

function findBucketIndex(buckets: readonly BucketSpec[], timestamp: number): number {
  for (let i = buckets.length - 1; i >= 0; i -= 1) {
    const b = buckets[i]!
    if (timestamp >= b.startAt && timestamp <= b.endAt) return i
  }
  return -1
}

function extractSamples(conv: UsageConversationInput): TokenSample[] {
  const samples: TokenSample[] = []
  let fallbackTs = 0

  for (const entry of conv.entries) {
    if (ExternalAgentRunEntry.is(entry) && entry.data && entry.data.phase === 'completed') {
      const u = entry.data.usage
      const input = safeNum(u?.inputTokens)
      const output = safeNum(u?.outputTokens)
      const cacheRead = safeNum(u?.cacheReadTokens)
      const cacheWrite = safeNum(u?.cacheWriteTokens)
      const rawTotal = safeNum(u?.totalTokens)
      const totalTokens = rawTotal > 0 ? rawTotal : input + output + cacheRead + cacheWrite
      const at = safeNum(entry.data.endedAt) || safeNum(entry.data.startedAt)
      if (at > fallbackTs) fallbackTs = at
      if (totalTokens > 0 || input > 0 || output > 0 || cacheRead > 0 || cacheWrite > 0) {
        samples.push({
          at,
          totalTokens,
          input,
          output,
          cacheRead,
          cacheWrite,
          provider: `external:${entry.data.engineId}`,
          model: entry.data.model || entry.data.engineName || entry.data.engineId,
          external: true,
        })
      }
      continue
    }

    for (const message of entry.model ?? []) {
      const ts = 'timestamp' in message ? safeNum(message.timestamp) : 0
      if (ts > fallbackTs) fallbackTs = ts
      if (message.role !== 'assistant') continue
      // Team root conversations mirror the leader's final assistant message for display;
      // skip it here so leader tokens are never double-counted.
      if (conv.isRoot && conv.isTeam) continue
      const usage = modelUsage(message)
      if (
        usage.totalTokens <= 0 &&
        usage.input <= 0 &&
        usage.output <= 0 &&
        usage.cacheRead <= 0 &&
        usage.cacheWrite <= 0
      ) continue
      samples.push({
        at: ts || fallbackTs,
        totalTokens: usage.totalTokens,
        input: usage.input,
        output: usage.output,
        cacheRead: usage.cacheRead,
        cacheWrite: usage.cacheWrite,
        provider: usage.provider || 'unknown',
        model: usage.model || 'unknown',
        external: false,
      })
    }
  }

  return samples
}

function getOrCreateDimension(
  map: Map<string, DimensionMeta>,
  id: string,
  label: string,
  opts?: { sublabel?: string; deleted?: boolean },
): DimensionMeta {
  let item = map.get(id)
  if (!item) {
    item = {
      id,
      label,
      ...(opts?.sublabel ? { sublabel: opts.sublabel } : {}),
      ...(opts?.deleted ? { deleted: true } : {}),
      metrics: emptyMetrics(),
    }
    map.set(id, item)
  } else {
    if (opts?.deleted && !item.deleted) item.deleted = true
    if (label && item.label === item.id && label !== item.id) item.label = label
  }
  return item
}

function finalizeBreakdown(map: Map<string, DimensionMeta>): UsageBreakdownRow[] {
  let total = 0
  for (const item of map.values()) total += item.metrics.totalTokens
  return [...map.values()]
    .map(item => ({
      id: item.id,
      label: item.label,
      ...(item.sublabel ? { sublabel: item.sublabel } : {}),
      ...(item.deleted ? { deleted: true } : {}),
      ...finalizeMetrics(item.metrics),
      share: total > 0 ? Math.round((item.metrics.totalTokens / total) * 10_000) / 10_000 : 0,
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens || b.calls - a.calls || a.label.localeCompare(b.label))
}

export function buildUsageReport(options: {
  range: UsageRange
  tzOffsetMinutes?: number
  now?: number
  filter?: UsageFilterInput
  providerNames?: ReadonlyMap<string, string>
  modelNames?: ReadonlyMap<string, string>
  conversations: readonly UsageConversationInput[]
}): UsageReport {
  const tzOffsetMinutes = normalizeTzOffset(options.tzOffsetMinutes)
  const nowMs = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
  const { granularity, windowStartAt, windowEndAt, buckets } = buildUsageBuckets(options.range, nowMs, tzOffsetMinutes)

  const breakdownMaps: Record<UsageDimension, Map<string, DimensionMeta>> = {
    agent: new Map(),
    workspace: new Map(),
    team: new Map(),
    model: new Map(),
  }

  const totalMetrics = emptyMetrics()
  const chatSessions = new Set<number>()
  const teamSessions = new Set<number>()
  const delegatedConvs = new Set<number>()
  let externalRuns = 0

  const filter = options.filter?.id ? options.filter : undefined

  for (const conv of options.conversations) {
    const samples = extractSamples(conv)
    if (samples.length === 0) continue

    const agentId = conv.externalEngineId
      ? `external:${conv.externalEngineId}`
      : conv.profileId || (conv.isTeamLeader ? 'team-leader' : 'chat')
    const agentLabel = conv.profileName
      || (conv.externalEngineId ? conv.externalEngineId : conv.isTeamLeader ? 'Team leader' : 'Chat')
    const agentSublabel = conv.externalEngineId ? 'CLI' : undefined

    const workspaceId = conv.workspaceId || 'unknown'
    const workspaceLabel = conv.workspaceLabel || conv.workspaceId || 'Deleted workspace'

    const teamId = conv.teamId
    const teamLabel = conv.teamName || conv.teamId || 'Deleted team'

    let convMatchedFilterInWindow = false
    let convMatchedUnfilteredInWindow = false

    for (const sample of samples) {
      if (sample.at <= 0) continue
      const bucketIdx = findBucketIndex(buckets, sample.at)
      if (bucketIdx < 0) continue

      const modelId = `${sample.provider}/${sample.model}`
      const modelLabel = options.modelNames?.get(modelId) || sample.model || 'unknown'
      let modelSublabel: string | undefined
      let modelDeleted = false
      if (options.providerNames?.has(sample.provider)) {
        modelSublabel = options.providerNames.get(sample.provider)
      } else if (sample.provider.startsWith('external:')) {
        modelSublabel = sample.provider.slice('external:'.length) || 'CLI'
      } else if (sample.provider.startsWith('custom-')) {
        modelSublabel = undefined
        modelDeleted = true
      } else if (sample.provider && sample.provider !== 'unknown') {
        modelSublabel = sample.provider
      }

      convMatchedUnfilteredInWindow = true

      // Unfiltered breakdown lists allow effortless filter switching.
      addSample(
        getOrCreateDimension(breakdownMaps.agent, agentId, agentLabel, {
          sublabel: agentSublabel,
          deleted: conv.profileDeleted,
        }).metrics,
        sample,
        conv.rootSessionId,
      )
      addSample(
        getOrCreateDimension(breakdownMaps.workspace, workspaceId, workspaceLabel, {
          deleted: conv.workspaceDeleted,
        }).metrics,
        sample,
        conv.rootSessionId,
      )
      if (conv.isTeam && teamId) {
        addSample(
          getOrCreateDimension(breakdownMaps.team, teamId, teamLabel, {
            deleted: conv.teamDeleted,
          }).metrics,
          sample,
          conv.rootSessionId,
        )
      }
      addSample(
        getOrCreateDimension(breakdownMaps.model, modelId, modelLabel, {
          sublabel: modelSublabel,
          ...(modelDeleted ? { deleted: true } : {}),
        }).metrics,
        sample,
        conv.rootSessionId,
      )

      let matches = true
      if (filter) {
        if (filter.dimension === 'agent') matches = agentId === filter.id
        else if (filter.dimension === 'workspace') matches = workspaceId === filter.id
        else if (filter.dimension === 'team') matches = Boolean(conv.isTeam && teamId === filter.id)
        else if (filter.dimension === 'model') matches = modelId === filter.id
      }
      if (!matches) continue

      convMatchedFilterInWindow = true
      addSample(buckets[bucketIdx]!.metrics, sample, conv.rootSessionId)
      addSample(totalMetrics, sample, conv.rootSessionId)
      if (sample.external) externalRuns += 1
    }

    if (convMatchedFilterInWindow) {
      if (conv.isTeam) teamSessions.add(conv.rootSessionId)
      else chatSessions.add(conv.rootSessionId)
      if (!conv.isRoot && !conv.isTeamLeader) delegatedConvs.add(conv.conversationId)
    }
    void convMatchedUnfilteredInWindow
  }

  const breakdown: Record<UsageDimension, UsageBreakdownRow[]> = {
    agent: finalizeBreakdown(breakdownMaps.agent),
    workspace: finalizeBreakdown(breakdownMaps.workspace),
    team: finalizeBreakdown(breakdownMaps.team),
    model: finalizeBreakdown(breakdownMaps.model),
  }

  let activeFilter: UsageFilter | undefined
  if (filter) {
    const matched = breakdown[filter.dimension].find(row => row.id === filter.id)
    activeFilter = {
      dimension: filter.dimension,
      id: filter.id,
      label: matched?.label ?? filter.id,
    }
  }

  const series: UsageTimePoint[] = buckets.map(b => ({
    key: b.key,
    label: b.label,
    startAt: b.startAt,
    endAt: b.endAt,
    ...finalizeMetrics(b.metrics),
  }))

  return {
    schemaVersion: 1,
    generatedAt: new Date(nowMs).toISOString(),
    range: options.range,
    granularity,
    tzOffsetMinutes,
    windowStartAt,
    windowEndAt,
    ...(activeFilter ? { activeFilter } : {}),
    totals: {
      ...finalizeMetrics(totalMetrics),
      chats: chatSessions.size,
      teamRuns: teamSessions.size,
      externalRuns,
      delegations: delegatedConvs.size,
    },
    series,
    breakdown,
  }
}
