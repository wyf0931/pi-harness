import { BusyInputEntry, ChatUploadEntry, CommandEntry, GeneratedImageEntry } from './runs.ts'
import { ToolResultEntry } from '@earendil-works/pi-durable'
import type { ConversationView, EntryRecord, InboxState, LiveState } from '@earendil-works/pi-durable'
import { TeamArtifactEntry, TeamRunEntry } from './team.ts'
import { DEFAULT_RETRY_POLICY } from '../protocol/index.ts'
import type { CommandRun, ContextUsage, DelegationProgress, Message, QueuedInput, ReplyUsage, SessionStageRouting, SessionStats, Snapshot, TeamProgress, ToolApprovalMessage, ToolMessage, ToolMessageDelegation } from '../protocol/index.ts'
import { delegationDetailsOf } from './delegation.ts'
import type { DelegationDetails } from './delegation.ts'
import { redactOutput, redactToolInput, redactTextFields, sensitiveField } from './redaction.ts'
import { modelUsage } from './trace.ts'
import { artifactFrom } from './artifacts.ts'
import { uploadedFiles } from './chat-uploads.ts'
import { isRuntimeContextBlock, stripRuntimeContext } from './runtime-context.ts'
import { StageEntry, isOrchestratorHandoff } from './orchestrator.ts'
import { UserQuestionEntry, projectUserQuestionMessage } from './user-questions.ts'
import type { UserQuestionRecord } from './user-questions.ts'
import { ToolApprovalEntry, projectToolApprovalMessage } from './tool-approval.ts'
import type { ToolApprovalRecord } from './tool-approval.ts'

function textOf(content: string | readonly { type: string; text?: string }[]) {
  return typeof content === 'string'
    ? content
    : content.flatMap(block => block.type === 'text' ? [block.text ?? ''] : []).join('\n')
}

function userTextOf(content: string | readonly { type: string; text?: string }[], upload: boolean) {
  if (typeof content === 'string') return stripRuntimeContext(content)
  if (upload) return stripRuntimeContext(textOf(content.slice(0, 1)))
  const visible = content.filter(block => block.type !== 'text' || !isRuntimeContextBlock(block.text ?? ''))
  return stripRuntimeContext(textOf(visible))
}

const isHiddenTranscriptTool = (name: string) => name === 'bash'

const toolActions: Record<string, readonly [string, string?]> = {
  read: ['Read', 'path'], write: ['Write', 'path'], edit: ['Edit', 'path'],
  grep: ['Search', 'pattern'], find: ['Find files', 'pattern'], ls: ['List files', 'path'],
  search_tools: ['Find tools', 'query'], list_mcp_servers: ['List MCP servers'], bash: ['Run command'], load_skill: ['Load skill'],
  list_workspace_files: ['List workspace files'], list_skills: ['List skills'],
  get_project_cost_report: ['Get project cost report', 'scope'],
  inspect_session_trace: ['Inspect session trace', 'sessionId'],
  list_anomaly_sessions: ['List anomaly sessions'],
  search_memory: ['Search memory', 'query'], read_memory: ['Read memory', 'id'],
  save_memory: ['Save memory', 'title'], delete_memory: ['Delete memory', 'id'],
  list_agents: ['List agents'], delegate_agent: ['Delegate to', 'agent'], ask_user: ['Ask user'],
}

function extractDelegationLine(raw: unknown, maxLen = 140): string | undefined {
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

function buildToolDelegation(args: Record<string, unknown>, details?: DelegationDetails): ToolMessageDelegation {
  const rawAgent = details?.profileName ?? (typeof args.agent === 'string' ? args.agent : '')
  const agent = extractDelegationLine(rawAgent, 80) ?? 'Agent'
  const rawRole = details?.role ?? (typeof args.role === 'string' ? args.role : '')
  const roleCandidate = extractDelegationLine(rawRole, 80)
  const role = roleCandidate && roleCandidate !== agent ? roleCandidate : undefined
  const taskSummary = extractDelegationLine(args.task, 140)
  return {
    agent,
    ...(role ? { role } : {}),
    ...(taskSummary ? { taskSummary } : {}),
    ...(details?.conversationId !== undefined ? { conversationId: details.conversationId } : {}),
    ...(details?.external ? { external: true as const } : {}),
    ...(details?.engineId ? { engineId: details.engineId } : {}),
    ...(details?.externalSessionId ? { externalSessionId: details.externalSessionId } : {}),
  }
}

function mergeToolDelegation(
  existing: ToolMessageDelegation | undefined,
  details: DelegationDetails | undefined,
  resultText: string,
): ToolMessageDelegation | undefined {
  if (!existing && !details) return undefined
  const agent = details?.profileName
    ? (extractDelegationLine(details.profileName, 80) ?? existing?.agent ?? 'Agent')
    : (existing?.agent ?? 'Agent')
  const roleCandidate = details?.role ? extractDelegationLine(details.role, 80) : existing?.role
  const role = roleCandidate && roleCandidate !== agent ? roleCandidate : undefined
  const resultSummary = extractDelegationLine(resultText, 160) ?? existing?.resultSummary
  return {
    agent,
    ...(role ? { role } : {}),
    ...(existing?.taskSummary ? { taskSummary: existing.taskSummary } : {}),
    ...(resultSummary ? { resultSummary } : {}),
    ...(details?.conversationId !== undefined ? { conversationId: details.conversationId } : existing?.conversationId !== undefined ? { conversationId: existing.conversationId } : {}),
    ...(details?.external || existing?.external ? { external: true as const } : {}),
    ...(details?.engineId ? { engineId: details.engineId } : existing?.engineId ? { engineId: existing.engineId } : {}),
    ...(details?.externalSessionId ? { externalSessionId: details.externalSessionId } : existing?.externalSessionId ? { externalSessionId: existing.externalSessionId } : {}),
  }
}

function toolSummary(name: string, args: Record<string, unknown>) {
  const action = Object.hasOwn(toolActions, name) ? toolActions[name] : undefined
  if (!action) {
    const mcp = name.startsWith('mcp__')
    const label = mcp ? 'MCP tool' : 'Tool'
    const readable = (mcp ? name.split('__').at(-1) ?? '' : name)
      .replace(/\p{Cc}/gu, '').replaceAll('_', ' ').trim().slice(0, 80)
    return readable ? label + ' · ' + readable : label
  }
  const [label, field] = action
  const value = field ? args?.[field] : undefined
  if (typeof value !== 'string' || !value.trim() || sensitiveField.test(value) ||
    /[\p{Cc}]|https?:|[A-Za-z0-9_=-]{24,}/u.test(value)) return label
  const target = value.trim()
  return label + ' · ' + (target.length > 80 ? target.slice(0, 79) + '…' : target)
}

type UsageTotals = Pick<ReplyUsage, 'totalTokens' | 'input' | 'output' | 'cacheRead' | 'cacheWrite'>

type UsageMetric = keyof UsageTotals

const usageMetrics: readonly UsageMetric[] = ['totalTokens', 'input', 'output', 'cacheRead', 'cacheWrite']

function usageCount(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}

function addUsageMetrics(target: UsageTotals, source: Partial<Record<UsageMetric, unknown>>) {
  const input = usageCount(source.input)
  const output = usageCount(source.output)
  const cacheRead = usageCount(source.cacheRead)
  const cacheWrite = usageCount(source.cacheWrite)
  const totalTokens = typeof source.totalTokens === 'number' && Number.isFinite(source.totalTokens)
    ? Math.max(0, source.totalTokens)
    : input + output + cacheRead + cacheWrite
  target.input += input
  target.output += output
  target.cacheRead += cacheRead
  target.cacheWrite += cacheWrite
  target.totalTokens += totalTokens
}

function hasUsage(totals: UsageTotals) {
  return totals.totalTokens > 0 || totals.input > 0 || totals.output > 0 || totals.cacheRead > 0 || totals.cacheWrite > 0
}

function usageFromDoc(doc: unknown): UsageTotals | undefined {
  if (!doc || typeof doc !== 'object') return undefined
  const state = doc as { models?: unknown; tools?: unknown }
  const totals: UsageTotals = { totalTokens: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  let found = false
  for (const bucket of [state.models, state.tools]) {
    if (!bucket || typeof bucket !== 'object') continue
    for (const item of Object.values(bucket as Record<string, unknown>)) {
      if (!item || typeof item !== 'object') continue
      const record = item as Record<string, unknown>
      if (!usageMetrics.some(metric => typeof record[metric] === 'number')) continue
      found = true
      addUsageMetrics(totals, record)
    }
  }
  return found ? totals : undefined
}

function usageFromEntries(entries: readonly EntryRecord[]): UsageTotals | undefined {
  const totals: UsageTotals = { totalTokens: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  let found = false
  for (const entry of entries) {
    for (const message of entry.model ?? []) {
      if (message.role !== 'assistant') continue
      found = true
      addUsageMetrics(totals, modelUsage(message))
    }
  }
  return found ? totals : undefined
}

function latestUsageIdentity(entries: readonly EntryRecord[], doc: unknown) {
  for (const entry of [...entries].reverse()) {
    for (const message of [...(entry.model ?? [])].reverse()) {
      if (message.role !== 'assistant') continue
      const { provider, model } = modelUsage(message)
      return { provider, model }
    }
  }
  if (!doc || typeof doc !== 'object') return { provider: '', model: '' }
  const models = (doc as { models?: Record<string, unknown> }).models
  if (!models || typeof models !== 'object') return { provider: '', model: '' }
  const key = Object.keys(models).at(-1)
  if (!key) return { provider: '', model: '' }
  const index = key.indexOf('/')
  return index > 0 ? { provider: key.slice(0, index), model: key.slice(index + 1) } : { provider: '', model: key }
}

export function projectSessionUsage(entries: readonly EntryRecord[], doc: unknown): ReplyUsage | undefined {
  const docTotals = usageFromDoc(doc)
  const totals = docTotals && hasUsage(docTotals) ? docTotals : usageFromEntries(entries)
  if (!totals || !hasUsage(totals)) return undefined
  return { ...latestUsageIdentity(entries, doc), ...totals }
}

export function projectEntries(
  entries: readonly EntryRecord[],
  live?: LiveState,
  privateCode = false,
  userQuestions?: ReadonlyMap<string, Readonly<UserQuestionRecord>>,
  toolApprovals?: ReadonlyMap<string, Readonly<ToolApprovalRecord>>,
): Message[] {
  const messages: Message[] = []
  const tools = new Map<string, ToolMessage>()
  const seenQuestions = new Set<string>()
  const seenApprovals = new Set<string>()
  let turnUsage: ReplyUsage | undefined
  let pendingCommand: { id: string; command: CommandRun } | undefined
  for (const entry of entries) {
    if (UserQuestionEntry.is(entry) && entry.data) {
      if (!seenQuestions.has(entry.data.questionId)) {
        seenQuestions.add(entry.data.questionId)
        messages.push(projectUserQuestionMessage(entry.id, entry.data, userQuestions?.get(entry.data.questionId)))
      }
    }
    if (ToolApprovalEntry.is(entry) && entry.data) {
      if (!seenApprovals.has(entry.data.approvalId)) {
        seenApprovals.add(entry.data.approvalId)
        messages.push(projectToolApprovalMessage(entry.id, entry.data, toolApprovals?.get(entry.data.approvalId)))
      }
    }
    if (GeneratedImageEntry.is(entry) && entry.data) {
      messages.push({ id: 'output-' + entry.id, kind: 'generated-image', artifactId: entry.id, title: entry.data.title })
    }
    if (CommandEntry.is(entry) && entry.data) {
      const command = entry.data
      const display = `/${command.name}${command.args ? ' ' + command.args : ''}`
      const previous = messages.at(-1)
      if (previous?.kind === 'user') {
        previous.text = display
        previous.command = command
      } else {
        pendingCommand = { id: String(entry.id), command }
      }
    }
    if (TeamArtifactEntry.is(entry) && entry.data) {
      messages.push({ id: String(entry.id), kind: 'team-artifact', ...entry.data })
    }
    if (StageEntry.is(entry) && entry.data) {
      const { at, ...stage } = entry.data
      messages.push({ id: String(entry.id), kind: 'stage', createdAt: at, ...stage })
    }
    for (const [index, message] of (entry.model ?? []).entries()) {
      const id = `${entry.id}:${index}`
      if (message.role === 'user') {
        turnUsage = undefined
        const files = index === 0 ? uploadedFiles(entry).map(file => file.name) : []
        const upload = ChatUploadEntry.is(entry)
        const rawText = userTextOf(message.content, upload)
        const command = (upload && index === 0 ? entry.data?.command : undefined) ?? pendingCommand?.command
        pendingCommand = undefined
        const text = command ? `/${command.name}${command.args ? ' ' + command.args : ''}` : rawText
        const handoff = !command && isOrchestratorHandoff(rawText)
        if (!handoff && (text || files.length)) messages.push({
          id, kind: 'user', text, createdAt: message.timestamp, files: files.length ? files : undefined,
          ...(command ? { command } : {}),
          delivery: upload || BusyInputEntry.is(entry) ? entry.data?.mode : undefined,
        })
      }
      if (message.role === 'assistant') {
        const usage = modelUsage(message)
        if (turnUsage) {
          usage.totalTokens += turnUsage.totalTokens
          usage.input += turnUsage.input
          usage.output += turnUsage.output
          usage.cacheRead += turnUsage.cacheRead
          usage.cacheWrite += turnUsage.cacheWrite
        }
        turnUsage = usage
        const text = textOf(message.content)
        const final = message.stopReason === 'stop' && !message.content.some(part => part.type === 'toolCall')
        const firstText = message.content.findIndex(part => part.type === 'text')
        for (const [partIndex, call] of message.content.entries()) {
          if (partIndex === firstText && text.trim()) messages.push({
            id, kind: 'assistant', final, text, createdAt: message.timestamp,
            endedAt: final && message.durationMs !== undefined ? message.timestamp + message.durationMs : undefined,
            interrupted: message.stopReason === 'aborted' || message.stopReason === 'error' ? true : undefined,
            usage: usage.totalTokens > 0 ? usage : undefined,
          })
          // Omit internal reasoning/thinking blocks and noisy shell tool steps from the chat transcript.
          if (call.type !== 'toolCall' || isHiddenTranscriptTool(call.name)) continue
          const progress = live?.tools?.find(slot => slot.callId === call.id)
          const liveDetails = call.name === 'delegate_agent'
            ? delegationDetailsOf((progress as { details?: unknown } | undefined)?.details)
            : undefined
          const tool: ToolMessage = {
            id: `${id}:${call.id}`, kind: 'tool', name: call.name, callId: call.id,
            summary: toolSummary(call.name, call.arguments),
            input: redactToolInput(call.name, call.arguments, privateCode),
            text: redactOutput(progress?.output ?? '', true),
            status: progress?.unoffered || progress?.status === 'pending' ? 'queued'
              : progress?.status === 'running' ? 'running'
              : progress?.status === 'waiting' || progress?.status === 'sleeping' ? 'waiting'
              : live?.runFailure?.reason === 'aborted' && live.runFailure.first !== undefined && entry.id >= live.runFailure.first
                ? 'stopped' : 'unknown',
            ...(call.name === 'delegate_agent' ? { delegation: buildToolDelegation(call.arguments, liveDetails) } : {}),
          }
          messages.push(tool)
          tools.set(call.id, tool)
        }
      }
      if (message.role === 'toolResult') {
        if (isHiddenTranscriptTool(message.toolName)) continue
        const stopped = ToolResultEntry.is(entry) && entry.data?.diagnostics.some(item => item.code === 'aborted')
        const rawText = textOf(message.content)
        const resultDetails = message.toolName === 'delegate_agent'
          ? delegationDetailsOf((message as { details?: unknown }).details)
          : undefined
        const result = {
          kind: 'tool' as const, name: message.toolName,
          status: stopped ? 'stopped' as const : message.isError ? 'error' as const : 'done' as const,
          text: redactOutput(rawText, true),
          artifactId: artifactFrom(entry) ? entry.id : undefined,
        }
        const call = tools.get(message.toolCallId)
        if (call) {
          Object.assign(call, result)
          if (message.toolName === 'delegate_agent') {
            call.delegation = mergeToolDelegation(call.delegation, resultDetails, rawText)
          }
        } else {
          const delegation = message.toolName === 'delegate_agent'
            ? mergeToolDelegation(undefined, resultDetails, rawText)
            : undefined
          messages.push({
            id, ...result, callId: message.toolCallId, resultOnly: true,
            summary: toolSummary(message.toolName, {}),
            ...(delegation ? { delegation } : {}),
          })
        }
      }
    }
  }
  if (pendingCommand) {
    const { id, command } = pendingCommand
    messages.push({ id, kind: 'user', text: `/${command.name}${command.args ? ' ' + command.args : ''}`, command })
  }
  return messages
}

export function projectInbox(inbox: Readonly<InboxState> | undefined): QueuedInput[] {
  return (inbox?.items ?? []).flatMap(item => item.mode === 'write' ? [] : [{
    id: item.id,
    mode: item.mode,
    text: userTextOf(item.content, item.entry?.kind === ChatUploadEntry.kind),
    attachments: item.entry?.kind === ChatUploadEntry.kind
      ? (item.entry.data as { files?: { name: string }[] } | undefined)?.files?.map(({ name }) => ({ name })) ?? []
      : typeof item.content === 'string' ? [] : item.content.flatMap(block =>
      block.type === 'image' ? [{ mime: block.mimeType }] : []),
  }])
}

export function projectView(
  view: ConversationView,
  privateCode: boolean,
  maxRetries = DEFAULT_RETRY_POLICY.maxRetries,
  contextUsage?: ContextUsage,
  stats?: SessionStats,
  stageRouting?: SessionStageRouting,
  userQuestions?: ReadonlyMap<string, Readonly<UserQuestionRecord>>,
  teamProgress?: TeamProgress,
  usageOverride?: ReplyUsage,
  toolApprovals?: ReadonlyMap<string, Readonly<ToolApprovalRecord>>,
  delegationProgress?: DelegationProgress,
): Snapshot {
  const live = view.docs['pi.live'] as LiveState | undefined
  const retry = live?.generation?.retry
  const team = view.entries.findLast(TeamRunEntry.is)?.data?.status
  const usage = usageOverride ?? projectSessionUsage(view.entries, view.docs['pi.usage'])
  const messages = projectEntries(view.entries, live, privateCode, userQuestions, toolApprovals)
  const pendingApprovals = messages.filter(
    (item): item is ToolApprovalMessage => item.kind === 'tool-approval' && item.status === 'pending',
  )
  return {
    messages,
    ...(pendingApprovals.length ? { pendingApprovals } : {}),
    ...(usage ? { usage } : {}),
    ...(contextUsage ? { contextUsage } : {}),
    ...(stats ? { stats } : {}),
    ...(stageRouting ? { stageRouting } : {}),
    ...(teamProgress ? { teamProgress } : {}),
    ...(delegationProgress ? { delegationProgress } : {}),
    queue: projectInbox(view.docs['pi.inbox'] as InboxState | undefined),
    before: view.before,
    busy: Boolean(live?.run) || team === 'working',
    partial: live?.generation?.message ? textOf(live.generation.message.content) : '',
    retry: retry && live?.generation ? {
      attempt: live.generation.attempt,
      maxRetries,
      at: retry.at,
      error: retry.error ? redactTextFields(retry.error).replace(/\s+/g, ' ').trim().slice(0, 240) : undefined,
    } : undefined,
    failure: live?.runFailure ? { reason: live.runFailure.reason, detail: live.runFailure.detail }
      : team === 'failed' ? { reason: 'team_leader_failed' } : team === 'aborted' ? { reason: 'aborted' } : undefined,
  }
}
