import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context'
import type { Models } from '@earendil-works/pi-ai'
import { AgentDoc, LiveDoc } from '@earendil-works/pi-durable'
import type { ConversationId, EntryId, EntryRecord, Harness, TaskId } from '@earendil-works/pi-durable'
import type {
  ContextUsage,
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
import { projectSessionStats } from './session-stats.ts'
import { TeamArtifactEntry, TeamRunEntry, TeamState, extractTeamTaskSummary, normalizeTeamBudget } from './team.ts'

export type TeamTelemetryResult = {
  teamProgress: TeamProgress | undefined
  usage: ReplyUsage | undefined
  stats: SessionStats | undefined
  contextUsage: ContextUsage | undefined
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
  externalLiveTracker?: ExternalLiveTracker
  collectConversationEntriesAscending: (conversation: NonNullable<Awaited<ReturnType<Harness['conversation']>>>) => Promise<EntryRecord[]>
}) {
  const { harness, conversationId, models, modelManager, getParentModelChoice, getChildExternalEngineId, externalLiveTracker, collectConversationEntriesAscending } = deps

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

  return async function projectTeamTelemetry(parentEntries: readonly EntryRecord[]): Promise<TeamTelemetryResult | undefined> {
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

      const inspectChild = async (
        childId: ConversationId | undefined,
        kind: 'member' | 'leader',
        id: string,
        role: string,
        profileName: string,
        deliverable?: string,
        inFlight?: boolean,
      ): Promise<TeamProgressNode> => {
        if (!childId) {
          return { id, kind, role, profileName, status: latestStatus === 'working' ? 'waiting' : 'failed', deliverable }
        }
        const transcript = await readChildTranscriptCached(childId)
        if (!transcript) {
          return { id, kind, role, profileName, status: latestStatus === 'working' ? 'waiting' : 'failed', deliverable }
        }
        const handoffEntry = kind === 'member'
          ? runArtifacts.find(entry => entry.data.role === role)
          : undefined
        const childLive = await harness.snapshot(LiveDoc, childId, ctx)

        const nodeCacheKey = `${childId}:${kind}:${id}:${role}:${profileName}:${deliverable ?? ''}`
        const cachedNode = terminalNodeCache.get(nodeCacheKey)
        if (
          !inFlight
          && !childLive?.run
          && cachedNode
          && cachedNode.lastEntryId === transcript.lastEntryId
          && cachedNode.handoffId === handoffEntry?.id
          && (cachedNode.node.status === 'done' || cachedNode.node.status === 'failed')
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
          const extStatus: TeamProgressNode['status'] = liveExt?.status === 'running' || inFlight
            ? 'running'
            : extCompleted
              ? (extCompleted.status === 'done' ? 'done' : 'failed')
              : latestStatus === 'working'
                ? (extStarted ? 'running' : 'waiting')
                : 'failed'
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
          const startedAt = liveExt?.startedAt ?? extStarted?.startedAt ?? extCompleted?.startedAt
          const finishedAt = extStatus === 'done' || extStatus === 'failed'
            ? (liveExt?.finishedAt ?? extCompleted?.endedAt)
            : undefined
          const lastActivityAt = liveExt?.lastActivityAt ?? finishedAt ?? startedAt
          const taskSummary = liveExt?.taskSummary ?? extStarted?.taskSummary ?? extCompleted?.taskSummary
          const stepCount = liveExt?.steps || stepMap.size || (extCompleted ? 1 : 0)
          const extNode: TeamProgressNode = {
            id,
            kind,
            role,
            profileName,
            status: extStatus,
            external: true,
            ...(extEngineId ? { engineId: extEngineId } : {}),
            ...(deliverable ? { deliverable } : {}),
            ...(liveExt?.currentTool ? { currentTool: liveExt.currentTool } : {}),
            ...(liveExt?.currentActivity ? { currentActivity: liveExt.currentActivity } : {}),
            ...(taskSummary ? { taskSummary } : {}),
            ...(stepCount > 0 ? { steps: stepCount } : {}),
            ...(startedAt !== undefined ? { startedAt } : {}),
            ...(finishedAt !== undefined ? { finishedAt } : {}),
            ...(lastActivityAt !== undefined ? { lastActivityAt } : {}),
            ...(extUsage ? { usage: extUsage } : {}),
            ...(recentSteps.length > 0 ? { recentSteps } : {}),
          }
          if (!inFlight && (extStatus === 'done' || extStatus === 'failed')) {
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
          .map(msg => typeof msg.content === 'string'
            ? msg.content
            : Array.isArray(msg.content)
              ? msg.content.flatMap(part => part.type === 'text' && part.text ? [part.text] : []).join('\n')
              : '')
          .filter(Boolean)
        const taskLine = extractTeamTaskSummary(userTexts)
        const taskSummary = taskLine ? redactTextFields(taskLine).slice(0, 120) : undefined
        const timestamps = childEntries.flatMap(entry => (entry.model ?? []).map(msg => msg.timestamp).filter((t): t is number => typeof t === 'number' && Number.isFinite(t)))
        const startedAt = timestamps.length ? Math.min(...timestamps) : undefined
        const lastActivityAt = timestamps.length ? Math.max(...timestamps) : startedAt
        const assistantSteps = childEntries.filter(entry => entry.model?.some(msg => msg.role === 'assistant')).length
        const hasStarted = childEntries.some(entry => entry.model?.some(msg => msg.role === 'user'))
        const hasFinished = childEntries.some(entry => entry.model?.some(msg => msg.role === 'assistant' && msg.stopReason === 'stop'))
        let status: TeamProgressNode['status']
        if (kind === 'member') {
          if (inFlight) status = 'running'
          else if (handoffEntry) status = handoffEntry.data.failed ? 'failed' : 'done'
          else if (childLive?.run || (hasStarted && !hasFinished && latestStatus === 'working')) status = 'running'
          else if (hasFinished) status = 'done'
          else if (latestStatus === 'working') status = 'waiting'
          else status = 'failed'
        } else {
          if (latestStatus === 'finished') status = 'done'
          else if (latestStatus === 'failed' || latestStatus === 'aborted') status = hasStarted ? 'failed' : 'waiting'
          else if (childLive?.run || hasStarted) status = 'running'
          else status = 'waiting'
        }
        const finishedAt = status === 'done' || status === 'failed' ? lastActivityAt : undefined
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
        const node: TeamProgressNode = {
          id,
          kind,
          role,
          profileName,
          status,
          ...(deliverable ? { deliverable } : {}),
          ...(activeTool ? { currentTool: activeTool } : {}),
          ...(currentActivity ? { currentActivity } : {}),
          ...(taskSummary ? { taskSummary } : {}),
          ...(assistantSteps > 0 ? { steps: assistantSteps } : {}),
          ...(startedAt !== undefined ? { startedAt } : {}),
          ...(finishedAt !== undefined ? { finishedAt } : {}),
          ...(lastActivityAt !== undefined ? { lastActivityAt } : {}),
          ...(childUsage ? { usage: childUsage } : {}),
          ...(childContext ? { contextUsage: childContext } : {}),
          ...(artifacts.length > 0 ? { artifacts } : {}),
          ...(trimmedSteps.length > 0 ? { recentSteps: trimmedSteps } : {}),
        }
        if (!inFlight && !childLive?.run && (status === 'done' || status === 'failed')) {
          terminalNodeCache.set(nodeCacheKey, {
            lastEntryId: transcript.lastEntryId,
            handoffId: handoffEntry?.id,
            node,
          })
        }
        return node
      }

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
}
