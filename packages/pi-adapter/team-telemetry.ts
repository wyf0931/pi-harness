import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context'
import type { Models } from '@earendil-works/pi-ai'
import { AgentDoc, LiveDoc, ToolResultEntry } from '@earendil-works/pi-durable'
import type { ConversationId, EntryId, EntryRecord, Harness, LiveState, TaskId } from '@earendil-works/pi-durable'
import type {
  ContextUsage,
  DelegationProgress,
  ExternalEngineId,
  ReplyUsage,
  SessionStats,
  TeamProgress,
  TeamProgressArtifact,
  TeamProgressNode,
  TeamProgressStep,
} from '../protocol/index.ts'
import { artifactFormat, artifactFrom } from './artifacts.ts'
import { estimateContextUsage } from './context-usage.ts'
import { delegationDetailsFrom, delegationDetailsOf } from './delegation.ts'
import { ExternalAgentRunEntry, ExternalAgentStepEntry } from './external-agents/bridge.ts'
import type { ExternalLiveTracker } from './external-agents/bridge.ts'
import type { ModelManager } from './models.ts'
import { projectSessionUsage } from './project.ts'
import { redactTextFields } from './redaction.ts'
import { BusyInputEntry, ChatUploadEntry } from './runs.ts'
import { projectSessionStats } from './session-stats.ts'
import { TeamArtifactEntry, TeamRunEntry, TeamState, extractTeamTaskSummary, normalizeTeamBudget } from './team.ts'

export type TeamTelemetryResult = {
  teamProgress: TeamProgress | undefined
  usage: ReplyUsage | undefined
  stats: SessionStats | undefined
  contextUsage: ContextUsage | undefined
  active: boolean
}

export type DelegationTelemetryResult = {
  delegationProgress: DelegationProgress | undefined
  usage: ReplyUsage | undefined
  active: boolean
}

type CachedChildTranscript = {
  lastEntryId: EntryId | undefined
  entries: EntryRecord[]
  usage: ReplyUsage | undefined
}

type CachedTerminalNode = {
  lastEntryId: EntryId | undefined
  handoffId: EntryId | undefined
  node: TeamProgressNode
}

type DiscoveredDelegation = {
  callId: string
  agent: string
  role: string
  taskSummary?: string
  callAt?: number
  entryId?: EntryId
  details?: ReturnType<typeof delegationDetailsOf>
  hasResult: boolean
  isError: boolean
  stopped: boolean
  resultText?: string
  resultAt?: number
  durationMs?: number
  inFlight: boolean
  liveStatus?: 'pending' | 'running' | 'waiting' | 'sleeping'
}

const MAX_DISPLAY_DELEGATION_DEPTH = 6

function textFromContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.flatMap(part =>
    part && typeof part === 'object' && (part as { type?: unknown }).type === 'text' && typeof (part as { text?: unknown }).text === 'string'
      ? [(part as { text: string }).text]
      : [],
  ).join('\n')
}

function cleanDelegationLine(raw: unknown, maxLen = 140): string | undefined {
  if (typeof raw !== 'string') return undefined
  const cleaned = raw.replace(/<runtime_context>[\s\S]*?<\/runtime_context>/gi, '')
  const line = cleaned
    .split(/\r?\n/)
    .map(item => item.trim())
    .find(item => item.length > 0 && !/^(Context from parent|Assigned task:|Return your result|\[External CLI:)/i.test(item))
  if (!line) return undefined
  const redacted = redactTextFields(line).replace(/\s+/g, ' ').trim()
  if (!redacted) return undefined
  return redacted.length > maxLen ? redacted.slice(0, maxLen - 1) + '…' : redacted
}

export function hasDelegationCall(entries: readonly EntryRecord[], live?: Readonly<LiveState>): boolean {
  for (const slot of [...(live?.tools ?? []), ...(live?.nestedTools ?? [])]) {
    if (slot.name === 'delegate_agent') return true
  }
  for (let i = entries.length - 1; i >= 0; i--) {
    for (const msg of entries[i].model ?? []) {
      if (msg.role === 'assistant' && msg.content.some(part => part.type === 'toolCall' && part.name === 'delegate_agent')) {
        return true
      }
      if (msg.role === 'toolResult' && msg.toolName === 'delegate_agent') {
        return true
      }
    }
  }
  return false
}

function latestTurnEntries(entries: readonly EntryRecord[]): readonly EntryRecord[] {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]
    const hasUser = entry.model?.some(msg => msg.role === 'user')
    if (!hasUser) continue
    const isSteer = (ChatUploadEntry.is(entry) || BusyInputEntry.is(entry)) && entry.data?.mode === 'steer'
    if (!isSteer) return entries.slice(i)
  }
  return entries
}

function discoverDelegationsInEntries(
  entries: readonly EntryRecord[],
  live?: Readonly<LiveState>,
): DiscoveredDelegation[] {
  const byCallId = new Map<string, DiscoveredDelegation>()
  const order: DiscoveredDelegation[] = []
  const liveSlots = [...(live?.tools ?? []), ...(live?.nestedTools ?? [])]
  const liveByCallId = new Map(liveSlots.map(slot => [slot.callId, slot]))

  for (const entry of entries) {
    for (const msg of entry.model ?? []) {
      if (msg.role === 'assistant') {
        for (const part of msg.content) {
          if (part.type !== 'toolCall' || part.name !== 'delegate_agent') continue
          const args = (part.arguments && typeof part.arguments === 'object') ? part.arguments as Record<string, unknown> : {}
          const slot = liveByCallId.get(part.id)
          const slotDetails = delegationDetailsOf((slot as { details?: unknown } | undefined)?.details)
          const agent = cleanDelegationLine(slotDetails?.profileName ?? args.agent, 80) ?? 'Agent'
          const role = cleanDelegationLine(slotDetails?.role ?? args.role, 80) ?? agent
          const taskSummary = cleanDelegationLine(args.task, 140)
          const record: DiscoveredDelegation = {
            callId: part.id,
            agent,
            role,
            ...(taskSummary ? { taskSummary } : {}),
            ...(typeof msg.timestamp === 'number' && Number.isFinite(msg.timestamp) ? { callAt: msg.timestamp } : {}),
            entryId: entry.id,
            ...(slotDetails ? { details: slotDetails } : {}),
            hasResult: false,
            isError: false,
            stopped: false,
            inFlight: Boolean(slot && slot.status !== 'done'),
            ...(slot && slot.status !== 'done' ? { liveStatus: slot.status as DiscoveredDelegation['liveStatus'] } : {}),
          }
          if (!byCallId.has(part.id)) {
            byCallId.set(part.id, record)
            order.push(record)
          }
        }
      } else if (msg.role === 'toolResult' && msg.toolName === 'delegate_agent') {
        const resultDetails = delegationDetailsOf((msg as { details?: unknown }).details)
        const stopped = ToolResultEntry.is(entry) && Boolean(entry.data?.diagnostics.some(item => item.code === 'aborted'))
        const resultText = textFromContent(msg.content)
        const existing = byCallId.get(msg.toolCallId)
        if (existing) {
          existing.hasResult = true
          existing.isError = Boolean(msg.isError)
          existing.stopped = stopped
          existing.resultText = resultText
          existing.resultAt = typeof msg.timestamp === 'number' && Number.isFinite(msg.timestamp) ? msg.timestamp : existing.resultAt
          existing.durationMs = msg.durationMs
          existing.inFlight = false
          existing.liveStatus = undefined
          if (resultDetails) {
            existing.details = resultDetails
            existing.agent = cleanDelegationLine(resultDetails.profileName, 80) ?? existing.agent
            existing.role = cleanDelegationLine(resultDetails.role, 80) ?? existing.role
          }
        } else {
          const agent = cleanDelegationLine(resultDetails?.profileName, 80) ?? 'Agent'
          const role = cleanDelegationLine(resultDetails?.role, 80) ?? agent
          const record: DiscoveredDelegation = {
            callId: msg.toolCallId,
            agent,
            role,
            entryId: entry.id,
            ...(resultDetails ? { details: resultDetails } : {}),
            hasResult: true,
            isError: Boolean(msg.isError),
            stopped,
            resultText,
            ...(typeof msg.timestamp === 'number' && Number.isFinite(msg.timestamp) ? { resultAt: msg.timestamp } : {}),
            ...(msg.durationMs !== undefined ? { durationMs: msg.durationMs } : {}),
            inFlight: false,
          }
          byCallId.set(msg.toolCallId, record)
          order.push(record)
        }
      }
    }
  }

  for (const slot of liveSlots) {
    if (slot.name !== 'delegate_agent' || slot.status === 'done') continue
    if (byCallId.has(slot.callId)) continue
    const slotDetails = delegationDetailsOf((slot as { details?: unknown }).details)
    const agent = cleanDelegationLine(slotDetails?.profileName, 80) ?? 'Agent'
    const role = cleanDelegationLine(slotDetails?.role, 80) ?? agent
    const record: DiscoveredDelegation = {
      callId: slot.callId,
      agent,
      role,
      ...(slotDetails ? { details: slotDetails } : {}),
      hasResult: false,
      isError: false,
      stopped: false,
      inFlight: true,
      liveStatus: slot.status as DiscoveredDelegation['liveStatus'],
    }
    byCallId.set(slot.callId, record)
    order.push(record)
  }

  return order
}

function toolArgPreview(args: unknown): string | undefined {
  if (!args || typeof args !== 'object') return undefined
  const record = args as Record<string, unknown>
  for (const key of ['command', 'cmd', 'path', 'file_path', 'filePath', 'agent', 'pattern', 'query', 'url', 'title']) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) {
      return redactTextFields(value).replace(/\s+/g, ' ').trim().slice(0, 100)
    }
  }
  return undefined
}

function addUsage(totalUsage: ReplyUsage, childUsage: ReplyUsage | undefined) {
  if (!childUsage) return
  if (!totalUsage.provider && childUsage.provider) totalUsage.provider = childUsage.provider
  if (!totalUsage.model && childUsage.model) totalUsage.model = childUsage.model
  totalUsage.totalTokens += childUsage.totalTokens
  totalUsage.input += childUsage.input
  totalUsage.output += childUsage.output
  totalUsage.cacheRead += childUsage.cacheRead
  totalUsage.cacheWrite += childUsage.cacheWrite
}

export function createTeamTelemetryProjector(deps: {
  harness: Harness
  conversationId: ConversationId
  models: Models
  modelManager: ModelManager
  getParentModelChoice: () => Promise<{ provider: string; modelId: string } | undefined>
  getChildExternalEngineId?: (childId: ConversationId) => Promise<ExternalEngineId | undefined>
  getLatestTraceRunId?: () => Promise<string | undefined>
  externalLiveTracker?: ExternalLiveTracker
  collectConversationEntriesAscending: (conversation: NonNullable<Awaited<ReturnType<Harness['conversation']>>>) => Promise<EntryRecord[]>
}) {
  const { harness, conversationId, models, modelManager, getParentModelChoice, getChildExternalEngineId, getLatestTraceRunId, externalLiveTracker, collectConversationEntriesAscending } = deps

  // Per-watch caches so active 1.2s telemetry ticks only re-scan running children
  // instead of re-reading every completed historical member's full transcript.
  const taskChildrenCache = new Map<TaskId, ConversationId[]>()
  const childTranscriptCache = new Map<ConversationId, CachedChildTranscript>()
  const terminalNodeCache = new Map<string, CachedTerminalNode>()

  async function readChildTranscriptCached(childId: ConversationId): Promise<CachedChildTranscript | undefined> {
    const headPage = await harness.commit(
      tx => tx.scanEntries({ conversationId: childId, order: 'descending' }, 1),
      ctx,
    )
    const lastEntryId = headPage.items[0]?.id
    const cached = childTranscriptCache.get(childId)
    if (cached && cached.lastEntryId === lastEntryId) {
      return cached
    }
    const childConv = await harness.conversation(childId, ctx)
    if (!childConv) return undefined
    const entries = await collectConversationEntriesAscending(childConv)
    const usage = projectSessionUsage(entries, undefined)
    const next: CachedChildTranscript = { lastEntryId, entries, usage }
    childTranscriptCache.set(childId, next)
    return next
  }

  async function inspectChildNode(params: {
    childId: ConversationId | undefined
    kind: 'member' | 'leader'
    id: string
    role: string
    profileName: string
    deliverable?: string
    inFlight?: boolean
    latestStatus: 'working' | 'finished' | 'failed' | 'aborted'
    handoffEntry?: { id: EntryId; data: { label: string; failed?: boolean } }
    statusOverride?: TeamProgressNode['status']
    fallbackTaskSummary?: string
    fallbackError?: string
    fallbackResultSummary?: string
    fallbackStartedAt?: number
    fallbackFinishedAt?: number
    parentId?: string
    depth?: number
  }): Promise<TeamProgressNode> {
    const {
      childId, kind, id, role, profileName, deliverable, inFlight, latestStatus,
      handoffEntry, statusOverride, fallbackTaskSummary, fallbackError, fallbackResultSummary,
      fallbackStartedAt, fallbackFinishedAt, parentId, depth,
    } = params
    const hierarchy = {
      ...(childId !== undefined ? { conversationId: childId } : {}),
      ...(parentId !== undefined ? { parentId } : {}),
      ...(depth !== undefined ? { depth } : {}),
    }
    const fallbackStatus: TeamProgressNode['status'] = statusOverride ?? (latestStatus === 'working' ? 'waiting' : latestStatus === 'aborted' ? 'aborted' : 'failed')
    if (!childId) {
      return {
        id, kind, role, profileName, status: fallbackStatus,
        ...hierarchy,
        ...(deliverable ? { deliverable } : {}),
        ...(fallbackTaskSummary ? { taskSummary: fallbackTaskSummary } : {}),
        ...(fallbackError && (fallbackStatus === 'failed' || fallbackStatus === 'aborted') ? { error: fallbackError } : {}),
        ...(fallbackResultSummary && fallbackStatus === 'done' ? { resultSummary: fallbackResultSummary } : {}),
        ...(fallbackStartedAt !== undefined ? { startedAt: fallbackStartedAt } : {}),
        ...(fallbackFinishedAt !== undefined ? { finishedAt: fallbackFinishedAt } : {}),
        ...(fallbackFinishedAt !== undefined || fallbackStartedAt !== undefined ? { lastActivityAt: fallbackFinishedAt ?? fallbackStartedAt } : {}),
      }
    }
    const transcript = await readChildTranscriptCached(childId)
    if (!transcript) {
      return {
        id, kind, role, profileName, status: fallbackStatus,
        ...hierarchy,
        ...(deliverable ? { deliverable } : {}),
        ...(fallbackTaskSummary ? { taskSummary: fallbackTaskSummary } : {}),
        ...(fallbackError && (fallbackStatus === 'failed' || fallbackStatus === 'aborted') ? { error: fallbackError } : {}),
        ...(fallbackResultSummary && fallbackStatus === 'done' ? { resultSummary: fallbackResultSummary } : {}),
        ...(fallbackStartedAt !== undefined ? { startedAt: fallbackStartedAt } : {}),
        ...(fallbackFinishedAt !== undefined ? { finishedAt: fallbackFinishedAt } : {}),
        ...(fallbackFinishedAt !== undefined || fallbackStartedAt !== undefined ? { lastActivityAt: fallbackFinishedAt ?? fallbackStartedAt } : {}),
      }
    }
    const childLive = await harness.snapshot(LiveDoc, childId, ctx)

    const nodeCacheKey = `${childId}:${kind}:${id}:${role}:${profileName}:${deliverable ?? ''}:${statusOverride ?? ''}:${parentId ?? ''}:${depth ?? ''}:${fallbackError ?? ''}:${fallbackResultSummary ?? ''}`
    const cachedNode = terminalNodeCache.get(nodeCacheKey)
    if (
      !inFlight
      && !childLive?.run
      && cachedNode
      && cachedNode.lastEntryId === transcript.lastEntryId
      && cachedNode.handoffId === handoffEntry?.id
      && (cachedNode.node.status === 'done' || cachedNode.node.status === 'failed' || cachedNode.node.status === 'aborted')
    ) {
      return cachedNode.node
    }

    const childEntries = transcript.entries
    const liveExt = externalLiveTracker?.get(childId)
    const extRunDatas = childEntries.flatMap(entry => ExternalAgentRunEntry.is(entry) && entry.data ? [entry.data] : [])
    const extCompleted = extRunDatas.findLast(item => item.phase === 'completed')
    const extStarted = extRunDatas.find(item => item.phase === 'started')
    const extEngineId = (await getChildExternalEngineId?.(childId)) ?? liveExt?.engineId ?? extCompleted?.engineId ?? extStarted?.engineId
    if (extEngineId || liveExt || extStarted || extCompleted) {
      const extStatus: TeamProgressNode['status'] = statusOverride
        ?? (liveExt?.status === 'running' || inFlight
          ? 'running'
          : extCompleted
            ? (extCompleted.status === 'done' ? 'done' : extCompleted.status === 'aborted' ? 'aborted' : 'failed')
            : latestStatus === 'working'
              ? (extStarted ? 'running' : 'waiting')
              : latestStatus === 'aborted' ? 'aborted' : 'failed')
      const extStepRecords = childEntries.flatMap(entry =>
        ExternalAgentStepEntry.is(entry) && entry.data?.kind === 'tool' ? [entry.data] : [])
      const stepMap = new Map<string, TeamProgressStep>()
      for (const rec of extStepRecords) {
        const existing = stepMap.get(rec.callId)
        const mappedStatus: TeamProgressStep['status'] = rec.status === 'running' ? 'running' : rec.status === 'error' ? 'failed' : 'done'
        if (existing) {
          existing.status = mappedStatus
          if (rec.durationMs !== undefined) existing.durationMs = rec.durationMs
        } else {
          stepMap.set(rec.callId, {
            id: rec.callId,
            kind: 'tool',
            label: rec.name,
            ...(rec.summary ? { preview: rec.summary } : {}),
            status: mappedStatus,
            at: rec.at,
            ...(rec.durationMs !== undefined ? { durationMs: rec.durationMs } : {}),
          })
        }
      }
      const recentSteps = liveExt?.recentSteps.length ? liveExt.recentSteps.slice(-6) : [...stepMap.values()].slice(-6)
      const extUsageRaw = liveExt?.usage ?? extCompleted?.usage
      const extUsage: ReplyUsage | undefined = extUsageRaw && (extUsageRaw.totalTokens || extUsageRaw.inputTokens || extUsageRaw.outputTokens)
        ? {
            provider: `external:${extEngineId ?? 'cli'}`,
            model: extCompleted?.model ?? liveExt?.engineName ?? profileName,
            totalTokens: extUsageRaw.totalTokens ?? ((extUsageRaw.inputTokens ?? 0) + (extUsageRaw.outputTokens ?? 0)),
            input: extUsageRaw.inputTokens ?? 0,
            output: extUsageRaw.outputTokens ?? 0,
            cacheRead: extUsageRaw.cacheReadTokens ?? 0,
            cacheWrite: extUsageRaw.cacheWriteTokens ?? 0,
          }
        : undefined
      const startedAt = liveExt?.startedAt ?? extStarted?.startedAt ?? extCompleted?.startedAt ?? fallbackStartedAt
      const finishedAt = extStatus === 'done' || extStatus === 'failed' || extStatus === 'aborted'
        ? (liveExt?.finishedAt ?? extCompleted?.endedAt ?? fallbackFinishedAt)
        : undefined
      const lastActivityAt = liveExt?.lastActivityAt ?? finishedAt ?? startedAt
      const taskSummary = liveExt?.taskSummary ?? extStarted?.taskSummary ?? extCompleted?.taskSummary ?? fallbackTaskSummary
      const stepCount = liveExt?.steps || stepMap.size || (extCompleted ? 1 : 0)
      const extError = (extStatus === 'failed' || extStatus === 'aborted')
        ? (fallbackError ?? cleanDelegationLine(extCompleted?.error, 160))
        : undefined
      const extNode: TeamProgressNode = {
        id,
        kind,
        role,
        profileName,
        status: extStatus,
        ...hierarchy,
        external: true,
        ...(extEngineId ? { engineId: extEngineId } : {}),
        ...(deliverable ? { deliverable } : {}),
        ...(liveExt?.currentTool ? { currentTool: liveExt.currentTool } : {}),
        ...(liveExt?.currentActivity ? { currentActivity: liveExt.currentActivity } : {}),
        ...(taskSummary ? { taskSummary } : {}),
        ...(extStatus === 'done' && fallbackResultSummary ? { resultSummary: fallbackResultSummary } : {}),
        ...(extError ? { error: extError } : {}),
        ...(stepCount > 0 ? { steps: stepCount } : {}),
        ...(startedAt !== undefined ? { startedAt } : {}),
        ...(finishedAt !== undefined ? { finishedAt } : {}),
        ...(lastActivityAt !== undefined ? { lastActivityAt } : {}),
        ...(extUsage ? { usage: extUsage } : {}),
        ...(recentSteps.length > 0 ? { recentSteps } : {}),
      }
      if (!inFlight && (extStatus === 'done' || extStatus === 'failed' || extStatus === 'aborted')) {
        terminalNodeCache.set(nodeCacheKey, { lastEntryId: transcript.lastEntryId, handoffId: handoffEntry?.id, node: extNode })
      }
      return extNode
    }
    const childUsage = transcript.usage
    const childConv = await harness.conversation(childId, ctx)
    const childAgent = await harness.snapshot(AgentDoc, childId, ctx)
    const childModel = childAgent?.model ?? await getParentModelChoice() ?? await modelManager.current()
    let childContext: ContextUsage | undefined
    if (childConv) {
      try {
        const childCtx = await childConv.context(ctx)
        childContext = estimateContextUsage(childCtx.messages, models.getModel(childModel.provider, childModel.modelId)?.contextWindow, childModel)
      } catch {
        childContext = undefined
      }
    }
    const activeToolSlot = childLive?.tools ? Object.values(childLive.tools).find(item => item.status === 'running' || item.status === 'pending') : undefined
    const liveToolCall = childLive?.generation?.message?.content.findLast(part => part.type === 'toolCall')
    const activeTool = liveToolCall?.name ?? activeToolSlot?.name
    const userTexts = childEntries
      .flatMap(entry => (entry.model ?? []).filter(msg => msg.role === 'user'))
      .map(msg => textFromContent(msg.content))
      .filter(Boolean)
    const taskLine = extractTeamTaskSummary(userTexts)
    const taskSummary = taskLine ? redactTextFields(taskLine).slice(0, 120) : fallbackTaskSummary
    const timestamps = childEntries.flatMap(entry => (entry.model ?? []).map(msg => msg.timestamp).filter((t): t is number => typeof t === 'number' && Number.isFinite(t)))
    const startedAt = timestamps.length ? Math.min(...timestamps) : fallbackStartedAt
    const lastActivityAt = timestamps.length ? Math.max(...timestamps) : (fallbackFinishedAt ?? startedAt)
    const assistantSteps = childEntries.filter(entry => entry.model?.some(msg => msg.role === 'assistant')).length
    const hasStarted = childEntries.some(entry => entry.model?.some(msg => msg.role === 'user'))
    const hasFinished = childEntries.some(entry => entry.model?.some(msg => msg.role === 'assistant' && msg.stopReason === 'stop'))
    let status: TeamProgressNode['status']
    if (statusOverride) {
      status = statusOverride
    } else if (kind === 'member') {
      if (inFlight) status = 'running'
      else if (handoffEntry) status = handoffEntry.data.failed ? 'failed' : 'done'
      else if (childLive?.run || (hasStarted && !hasFinished && latestStatus === 'working')) status = 'running'
      else if (hasFinished) status = 'done'
      else if (latestStatus === 'working') status = 'waiting'
      else if (latestStatus === 'aborted') status = 'aborted'
      else status = 'failed'
    } else {
      if (latestStatus === 'finished') status = 'done'
      else if (latestStatus === 'aborted') status = hasStarted ? 'aborted' : 'waiting'
      else if (latestStatus === 'failed') status = hasStarted ? 'failed' : 'waiting'
      else if (childLive?.run || hasStarted) status = 'running'
      else status = 'waiting'
    }
    const finishedAt = status === 'done' || status === 'failed' || status === 'aborted'
      ? (fallbackFinishedAt ?? lastActivityAt)
      : undefined
    const recentSteps: TeamProgressStep[] = []
    const stepByCallId = new Map<string, TeamProgressStep>()
    for (const entry of childEntries) {
      for (const msg of entry.model ?? []) {
        if (msg.role === 'assistant') {
          const calls = msg.content.filter((part): part is Extract<typeof part, { type: 'toolCall' }> => part.type === 'toolCall')
          if (calls.length > 0) {
            for (const part of calls) {
              const step: TeamProgressStep = {
                id: `${entry.id}-${part.id}`,
                kind: 'tool',
                label: part.name.replace(/^mcp__.+?__(?=.+)/, ''),
                preview: toolArgPreview(part.arguments),
                status: status === 'running' ? 'running' : 'done',
                at: msg.timestamp,
              }
              stepByCallId.set(part.id, step)
              recentSteps.push(step)
            }
          } else {
            const txt = msg.content.flatMap(part => part.type === 'text' && part.text ? [part.text] : []).join(' ').replace(/\s+/g, ' ').trim()
            if (txt) {
              recentSteps.push({
                id: `${entry.id}-msg`,
                kind: 'model',
                label: msg.model || 'Response',
                preview: redactTextFields(txt).slice(0, 100),
                status: msg.stopReason === 'error' ? 'failed' : 'done',
                at: msg.timestamp,
                durationMs: msg.durationMs,
              })
            }
          }
        } else if (msg.role === 'toolResult') {
          const matched = stepByCallId.get(msg.toolCallId)
          if (matched) {
            matched.status = msg.isError ? 'failed' : 'done'
            if (msg.durationMs !== undefined) matched.durationMs = msg.durationMs
          }
        }
      }
    }
    const liveThinking = childLive?.generation?.message?.content.findLast(part => part.type === 'thinking')
    const liveArgPreview = liveToolCall ? toolArgPreview(liveToolCall.arguments) : undefined
    const currentActivity = activeTool
      ? `${activeTool.replace(/^mcp__.+?__(?=.+)/, '')}${liveArgPreview ? ` · ${liveArgPreview}` : ''}`
      : liveThinking && 'thinking' in liveThinking && liveThinking.thinking.trim()
        ? redactTextFields(liveThinking.thinking).replace(/\s+/g, ' ').trim().slice(0, 100)
        : recentSteps.at(-1)?.preview
          ? `${recentSteps.at(-1)!.label} · ${recentSteps.at(-1)!.preview}`
          : recentSteps.at(-1)?.label
    const trimmedSteps = recentSteps.slice(-6)
    const artifacts: TeamProgressArtifact[] = []
    for (const entry of childEntries) {
      const content = artifactFrom(entry)
      if (!content) continue
      artifacts.push({
        id: entry.id,
        title: content.title,
        source: content.source,
        kind: content.image ? 'image' : artifactFormat(content.path ?? content.title, content.text, content.source).kind,
        path: content.path,
      })
    }
    if (handoffEntry && !handoffEntry.data.failed) {
      artifacts.push({
        id: handoffEntry.id,
        title: handoffEntry.data.label,
        source: 'team',
        kind: 'markdown',
      })
    }
    const nodeError = (status === 'failed' || status === 'aborted')
      ? (fallbackError ?? (childLive?.runFailure?.detail ? cleanDelegationLine(childLive.runFailure.detail, 160) : undefined))
      : undefined
    const node: TeamProgressNode = {
      id,
      kind,
      role,
      profileName,
      status,
      ...hierarchy,
      ...(deliverable ? { deliverable } : {}),
      ...(activeTool ? { currentTool: activeTool } : {}),
      ...(currentActivity ? { currentActivity } : {}),
      ...(taskSummary ? { taskSummary } : {}),
      ...(status === 'done' && fallbackResultSummary ? { resultSummary: fallbackResultSummary } : {}),
      ...(nodeError ? { error: nodeError } : {}),
      ...(assistantSteps > 0 ? { steps: assistantSteps } : {}),
      ...(startedAt !== undefined ? { startedAt } : {}),
      ...(finishedAt !== undefined ? { finishedAt } : {}),
      ...(lastActivityAt !== undefined ? { lastActivityAt } : {}),
      ...(childUsage ? { usage: childUsage } : {}),
      ...(childContext ? { contextUsage: childContext } : {}),
      ...(artifacts.length > 0 ? { artifacts } : {}),
      ...(trimmedSteps.length > 0 ? { recentSteps: trimmedSteps } : {}),
    }
    if (!inFlight && !childLive?.run && (status === 'done' || status === 'failed' || status === 'aborted')) {
      terminalNodeCache.set(nodeCacheKey, {
        lastEntryId: transcript.lastEntryId,
        handoffId: handoffEntry?.id,
        node,
      })
    }
    return node
  }

  async function projectTeamTelemetry(parentEntries: readonly EntryRecord[]): Promise<TeamTelemetryResult | undefined> {
    const state = await harness.snapshot(TeamState, conversationId, ctx)
    const config = state?.team
    if (!config) return undefined

    const runEntries = parentEntries.filter(TeamRunEntry.is)
    const taskIds = [...new Set(runEntries.map(entry => entry.data?.taskId).filter((id): id is TaskId => id !== undefined))]
    const latestRunEntry = runEntries.at(-1)
    const latestStatus = latestRunEntry?.data?.status ?? (state.active ? 'working' : undefined)
    const latestStartEntry = runEntries.findLast(entry => entry.data?.status === 'working')
    const latestTaskId = latestStartEntry?.data?.taskId ?? latestRunEntry?.byTaskId

    const totalUsage: ReplyUsage = { provider: '', model: '', totalTokens: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    const allEntries: EntryRecord[] = [...parentEntries]
    let latestChildren: ConversationId[] = []

    for (const taskId of taskIds) {
      let childIds: ConversationId[]
      if (taskId !== latestTaskId && taskChildrenCache.has(taskId)) {
        childIds = taskChildrenCache.get(taskId)!
      } else {
        const children = (await harness.commit(tx => tx.scanConversations({ ownerTaskId: taskId, order: 'ascending' }, 20), ctx)).items
        childIds = children.map(item => item.id)
        if (taskId !== latestTaskId) {
          taskChildrenCache.set(taskId, childIds)
        }
      }
      if (taskId === latestTaskId) latestChildren = childIds
      for (const childId of childIds) {
        const transcript = await readChildTranscriptCached(childId)
        if (!transcript) continue
        allEntries.push(...transcript.entries)
        addUsage(totalUsage, transcript.usage)
      }
    }

    let selectedContext: ContextUsage | undefined
    let teamProgress: TeamProgress | undefined

    if (latestStatus && latestStartEntry) {
      const runArtifacts = parentEntries.flatMap(entry =>
        entry.id > latestStartEntry.id && TeamArtifactEntry.is(entry) && entry.data
          ? [{ id: entry.id, data: entry.data }]
          : [])

      const inspectChild = (
        childId: ConversationId | undefined,
        kind: 'member' | 'leader',
        id: string,
        role: string,
        profileName: string,
        deliverable?: string,
        inFlight?: boolean,
      ) => inspectChildNode({
        childId,
        kind,
        id,
        role,
        profileName,
        deliverable,
        inFlight,
        latestStatus,
        handoffEntry: kind === 'member' ? runArtifacts.find(entry => entry.data.role === role) : undefined,
      })

      let nodes: TeamProgressNode[]
      if (config.mode === 'orchestrator') {
        const leaderId = latestChildren[0]
        const leaderNode = await inspectChild(leaderId, 'leader', 'leader', 'Leader', config.leader.name)
        const delegatedNodes: TeamProgressNode[] = []
        if (leaderId) {
          const [leaderTranscript, leaderLive] = await Promise.all([
            readChildTranscriptCached(leaderId),
            harness.snapshot(LiveDoc, leaderId, ctx),
          ])
          if (leaderTranscript) {
            const seenDelegated = new Set<ConversationId>()
            const discovered: { details: { conversationId: number; profileId: string; profileName: string; role: string }; inFlight: boolean }[] = []
            for (const entry of leaderTranscript.entries) {
              for (const delegated of delegationDetailsFrom(entry)) {
                const childId = delegated.conversationId as ConversationId
                if (seenDelegated.has(childId)) continue
                seenDelegated.add(childId)
                discovered.push({ details: delegated, inFlight: false })
              }
            }
            // Include in-flight delegated workers from LiveDoc.tools so running agents appear immediately (#206).
            for (const slot of [...(leaderLive?.tools ?? []), ...(leaderLive?.nestedTools ?? [])]) {
              if (slot.status === 'done') continue
              const delegated = delegationDetailsOf((slot as { details?: unknown }).details)
              if (!delegated) continue
              const childId = delegated.conversationId as ConversationId
              if (seenDelegated.has(childId)) continue
              seenDelegated.add(childId)
              discovered.push({ details: delegated, inFlight: true })
            }
            for (const { details: delegated, inFlight } of discovered) {
              const childId = delegated.conversationId as ConversationId
              const matchedMember = config.members.find(m => m.profile.id === delegated.profileId || m.profile.name === delegated.profileName)
              const childNode = await inspectChild(
                childId,
                'member',
                `delegated-${childId}`,
                matchedMember?.role ?? delegated.role ?? delegated.profileName ?? 'Specialist',
                matchedMember?.profile.name ?? delegated.profileName ?? 'Agent',
                matchedMember?.artifact,
                inFlight,
              )
              delegatedNodes.push(childNode)
              const dTranscript = await readChildTranscriptCached(childId)
              if (dTranscript) {
                allEntries.push(...dTranscript.entries)
                addUsage(totalUsage, dTranscript.usage)
              }
            }
          }
        }
        nodes = [leaderNode, ...delegatedNodes]
      } else {
        const memberNodes = await Promise.all(config.members.map((member, index) =>
          inspectChild(latestChildren[index + 1], 'member', `member-${index}`, member.role, member.profile.name, member.artifact)))
        const leaderNode = await inspectChild(latestChildren[0], 'leader', 'leader', 'Leader', config.leader.name)
        nodes = [...memberNodes, leaderNode]
      }
      const nodeStarts = nodes.map(node => node.startedAt).filter((t): t is number => t !== undefined)
      const nodeActivity = nodes.map(node => node.lastActivityAt).filter((t): t is number => t !== undefined)
      const teamStartedAt = latestStartEntry.data?.at ?? (nodeStarts.length ? Math.min(...nodeStarts) : undefined)
      const teamLastActivityAt = nodeActivity.length ? Math.max(...nodeActivity) : teamStartedAt
      const budgetExceededReason = latestRunEntry?.data?.budgetExceededReason
        ?? (state.active?.requestId === latestStartEntry.data?.requestId ? state.active?.budgetExceededReason : undefined)
      const normalizedBudget = normalizeTeamBudget(config.budget)
      teamProgress = {
        teamName: config.name,
        mode: config.mode,
        status: latestStatus,
        ...(latestStartEntry.data?.requestId ? { traceRunId: latestStartEntry.data.requestId } : {}),
        ...(teamStartedAt !== undefined ? { startedAt: teamStartedAt } : {}),
        ...(teamLastActivityAt !== undefined ? { lastActivityAt: teamLastActivityAt } : {}),
        ...(totalUsage.totalTokens > 0 ? { totalTokens: totalUsage.totalTokens } : {}),
        ...(normalizedBudget ? { budget: normalizedBudget } : {}),
        ...(budgetExceededReason ? { budgetExceededReason } : {}),
        nodes,
      }

      const contextRatio = (ctxUsage?: ContextUsage) =>
        ctxUsage?.contextWindow ? ctxUsage.totalTokens / ctxUsage.contextWindow : 0
      const runningWithCtx = nodes.filter(node => node.status === 'running' && node.contextUsage)
      if (runningWithCtx.length > 0) {
        selectedContext = runningWithCtx.sort((a, b) => contextRatio(b.contextUsage) - contextRatio(a.contextUsage))[0]?.contextUsage
      } else {
        selectedContext = nodes.find(node => node.kind === 'leader')?.contextUsage ?? nodes.findLast(node => node.contextUsage)?.contextUsage
      }
    }

    const aggregatedUsage = totalUsage.totalTokens > 0 ? totalUsage : undefined
    const aggregatedStats = projectSessionStats(allEntries)
    return { teamProgress, usage: aggregatedUsage, stats: aggregatedStats, contextUsage: selectedContext, active: Boolean(state.active) }
  }

  async function projectDelegationTelemetry(
    parentEntries: readonly EntryRecord[],
    parentLive?: Readonly<LiveState>,
  ): Promise<DelegationTelemetryResult | undefined> {
    const turnEntries = latestTurnEntries(parentEntries)
    const rootDelegations = discoverDelegationsInEntries(turnEntries, parentLive)
    if (rootDelegations.length === 0) return undefined

    const parentRunning = Boolean(parentLive?.run)
    const parentAborted = parentLive?.runFailure?.reason === 'aborted'
    const nodes: TeamProgressNode[] = []
    const totalChildUsage: ReplyUsage = { provider: '', model: '', totalTokens: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    const seenConversations = new Set<ConversationId>([conversationId])

    const resolveStatus = (
      item: DiscoveredDelegation,
      callerRunning: boolean,
      callerAborted: boolean,
    ): { status: TeamProgressNode['status']; error?: string; resultSummary?: string } => {
      if (item.stopped) {
        return { status: 'aborted', error: cleanDelegationLine(item.resultText, 160) }
      }
      if (item.hasResult) {
        if (item.isError) {
          return { status: 'failed', error: cleanDelegationLine(item.resultText, 160) ?? 'Delegated task failed.' }
        }
        return { status: 'done', resultSummary: cleanDelegationLine(item.resultText, 160) }
      }
      if (item.inFlight || callerRunning) {
        return {
          status: item.liveStatus === 'pending' && !item.details?.conversationId ? 'waiting' : 'running',
        }
      }
      if (callerAborted) {
        return { status: 'aborted', error: 'Stopped before returning a result.' }
      }
      return { status: 'failed', error: 'Interrupted before returning a result.' }
    }

    const visit = async (
      item: DiscoveredDelegation,
      depth: number,
      parentId: string | undefined,
      callerRunning: boolean,
      callerAborted: boolean,
    ) => {
      const childId = item.details?.conversationId as ConversationId | undefined
      if (childId !== undefined && seenConversations.has(childId)) return
      if (childId !== undefined) seenConversations.add(childId)

      const nodeId = childId !== undefined ? `delegated-${childId}` : `delegation-${item.callId}`
      const resolved = resolveStatus(item, callerRunning, callerAborted)
      const fallbackFinishedAt = item.resultAt ?? (item.callAt !== undefined && item.durationMs !== undefined ? item.callAt + item.durationMs : undefined)
      const node = await inspectChildNode({
        childId,
        kind: 'member',
        id: nodeId,
        role: item.role,
        profileName: item.agent,
        inFlight: item.inFlight || (callerRunning && !item.hasResult),
        latestStatus: callerRunning ? 'working' : callerAborted ? 'aborted' : 'failed',
        statusOverride: resolved.status,
        fallbackTaskSummary: item.taskSummary,
        fallbackError: resolved.error,
        fallbackResultSummary: resolved.resultSummary,
        fallbackStartedAt: item.callAt,
        fallbackFinishedAt: resolved.status === 'done' || resolved.status === 'failed' || resolved.status === 'aborted' ? fallbackFinishedAt : undefined,
        parentId,
        depth,
      })
      nodes.push(node)

      if (childId !== undefined) {
        const transcript = await readChildTranscriptCached(childId)
        if (transcript) {
          addUsage(totalChildUsage, transcript.usage)
          if (depth < MAX_DISPLAY_DELEGATION_DEPTH) {
            const childLive = await harness.snapshot(LiveDoc, childId, ctx)
            const nested = discoverDelegationsInEntries(transcript.entries, childLive)
            const childRunning = Boolean(childLive?.run) || (callerRunning && !item.hasResult)
            const childAborted = childLive?.runFailure?.reason === 'aborted' || callerAborted
            for (const sub of nested) {
              await visit(sub, depth + 1, nodeId, childRunning, childAborted)
            }
          }
        }
      }
    }

    for (const item of rootDelegations) {
      await visit(item, 0, undefined, parentRunning, parentAborted)
    }

    const hasRunningOrWaiting = nodes.some(node => node.status === 'running' || node.status === 'waiting')
    const hasFailed = nodes.some(node => node.status === 'failed')
    const hasAborted = nodes.some(node => node.status === 'aborted')
    const status: DelegationProgress['status'] = parentRunning && hasRunningOrWaiting
      ? 'working'
      : hasAborted && !hasFailed
        ? 'aborted'
        : hasFailed
          ? 'failed'
          : 'finished'

    const nodeStarts = nodes.map(node => node.startedAt).filter((t): t is number => t !== undefined)
    const nodeActivity = nodes.map(node => node.finishedAt ?? node.lastActivityAt).filter((t): t is number => t !== undefined)
    const startedAt = nodeStarts.length ? Math.min(...nodeStarts) : undefined
    const lastActivityAt = nodeActivity.length ? Math.max(...nodeActivity) : startedAt
    const traceRunId = getLatestTraceRunId ? await getLatestTraceRunId() : undefined

    const delegationProgress: DelegationProgress = {
      status,
      ...(traceRunId ? { traceRunId } : {}),
      ...(startedAt !== undefined ? { startedAt } : {}),
      ...(lastActivityAt !== undefined ? { lastActivityAt } : {}),
      ...(totalChildUsage.totalTokens > 0 ? { totalTokens: totalChildUsage.totalTokens } : {}),
      nodes,
    }
    return {
      delegationProgress,
      usage: totalChildUsage.totalTokens > 0 ? totalChildUsage : undefined,
      active: parentRunning && hasRunningOrWaiting,
    }
  }

  return { projectTeamTelemetry, projectDelegationTelemetry }
}
