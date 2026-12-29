import { Fragment, useLayoutEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import type { Message, ToolMessage } from '../../../packages/protocol/index.ts'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'

export const toolStatusKeys: Record<ToolMessage['status'], MessageKey> = {
  queued: 'chat.toolQueued',
  running: 'chat.toolRunning',
  waiting: 'chat.toolWaiting',
  done: 'chat.toolDone',
  error: 'chat.toolError',
  stopped: 'chat.toolStopped',
  unknown: 'chat.toolUnknown',
}

const toolActionKeys: Record<string, MessageKey> = {
  read: 'chat.toolAction.read',
  write: 'chat.toolAction.write',
  edit: 'chat.toolAction.edit',
  grep: 'chat.toolAction.grep',
  find: 'chat.toolAction.find',
  ls: 'chat.toolAction.ls',
  search_tools: 'chat.toolAction.searchTools',
  list_mcp_servers: 'chat.toolAction.listMcpServers',
  bash: 'chat.toolAction.bash',
  load_skill: 'chat.toolAction.loadSkill',
  list_workspace_files: 'chat.toolAction.listWorkspaceFiles',
  list_skills: 'chat.toolAction.listSkills',
  get_project_cost_report: 'chat.toolAction.getProjectCostReport',
  inspect_session_trace: 'chat.toolAction.inspectSessionTrace',
  list_anomaly_sessions: 'chat.toolAction.listAnomalySessions',
  search_memory: 'chat.toolAction.searchMemory',
  read_memory: 'chat.toolAction.readMemory',
  save_memory: 'chat.toolAction.saveMemory',
  delete_memory: 'chat.toolAction.deleteMemory',
  list_agents: 'chat.toolAction.listAgents',
  delegate_agent: 'chat.toolAction.delegateAgent',
  ask_user: 'chat.toolAction.askUser',
}

export function formatToolSummary(tool: ToolMessage, t: (key: MessageKey) => string) {
  const key = Object.hasOwn(toolActionKeys, tool.name) ? toolActionKeys[tool.name] : undefined
  if (!tool.summary) return key ? t(key) : tool.name
  const fallbackKey: MessageKey = tool.name.startsWith('mcp__') ? 'chat.toolAction.mcp' : 'chat.toolAction.tool'
  const label = t(key ?? fallbackKey)
  const separator = tool.summary.indexOf(' · ')
  return separator >= 0 ? label + tool.summary.slice(separator) : label
}

const isHiddenMessage = (message: Message) =>
  message.kind === 'thinking' || (message.kind === 'tool' && message.name === 'bash')

const isVisibleMessage = (message: Message): message is Exclude<Message, { kind: 'thinking' }> =>
  !isHiddenMessage(message)

export const isProcess = (message: Message): message is ToolMessage =>
  message.kind === 'tool' && !isHiddenMessage(message)

function hasFinalReply(messages: Message[]) {
  const last = messages.findLast(message => message.kind === 'assistant' || message.kind === 'tool' || message.kind === 'user')
  return last?.kind === 'assistant' && !last.interrupted && last.final !== false
}

export function transcriptTurns(messages: Message[]) {
  const turns: Message[][] = []
  let current: Message[] = []
  const results = new Map(messages.flatMap(message =>
    message.kind === 'tool' && message.resultOnly && message.callId ? [[message.callId, message] as const] : []))
  const merged = new Set<ToolMessage>()
  for (const message of messages) {
    if (message.kind === 'tool' && merged.has(message)) continue
    if (message.kind === 'user' && current.length &&
      (message.delivery !== 'steer' || hasFinalReply(current))) {
      turns.push(current)
      current = []
    }
    // A history page can contain the call while the newer window contains only its result.
    const result = message.kind === 'tool' && !message.resultOnly && message.status === 'unknown' && message.callId
      ? results.get(message.callId) : undefined
    if (message.kind === 'tool' && result) {
      merged.add(result)
      current.push({ ...message, id: result.id, status: result.status, text: result.text, artifactId: result.artifactId })
    } else current.push(message)
  }
  if (current.length) turns.push(current)
  return turns
}

export function fileSource(message: Message) {
  return message.kind === 'tool' && message.artifactId ? 'output-' + message.artifactId : message.id
}

function elapsedTime(milliseconds: number) {
  const seconds = Math.floor(milliseconds / 1000)
  if (seconds < 1) return '<1s'
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  return [hours && hours + 'h', minutes && minutes + 'm', seconds % 60 + 's'].filter(Boolean).join(' ')
}

export function TurnProcess({ messages, busy, thinking, failure, pauseFollow, renderMessage, reveal }: {
  messages: Message[]
  busy: boolean
  thinking?: string
  failure?: string
  pauseFollow: () => void
  renderMessage: (message: Exclude<Message, { kind: 'thinking' }>) => ReactNode
  reveal?: string
}) {
  const { locale, t } = useI18n()
  const [open, setOpen] = useState(false)
  const process = messages.filter(isProcess)
  const tools = process.filter(message => message.kind === 'tool')
  const revealProcess = Boolean(reveal) && tools.some(tool => fileSource(tool) === reveal)
  useLayoutEffect(() => { if (revealProcess) setOpen(true) }, [revealProcess])
  const issues = ['error', 'stopped', 'unknown'] as const
  const attention = issues.flatMap(status => {
    const count = tools.filter(tool => tool.status === status).length
    const label = t(toolStatusKeys[status])
    return count ? [`${count} ${locale === 'en' ? label.toLowerCase() : label}`] : []
  })
  const hasReply = hasFinalReply(messages)
  const activeTool = tools.findLast(tool => ['running', 'waiting', 'queued'].includes(tool.status))
  const latest = activeTool ?? tools.at(-1)
  const activity = latest ? formatToolSummary(latest, t) : undefined
  const startedAt = messages.find(message => message.kind === 'user')?.createdAt
  const endedAt = messages.findLast(message => message.kind === 'assistant')?.endedAt
  const duration = hasReply && startedAt !== undefined && endedAt !== undefined && endedAt >= startedAt
    ? elapsedTime(endedAt - startedAt) : undefined
  const status = failure === 'aborted' ? t('common.stopped') : failure === 'turn_limit' ? t('chat.turnLimitReached')
    : failure ? t('chat.runEndedShort') : hasReply ? t('common.completed') : t('chat.noFinalReply')
  const working = activeTool ? t(toolStatusKeys[activeTool.status]) : t('chat.working')
  const detail = busy ? thinking ? t('chat.thinkingEllipsis') : [working, activity].filter(Boolean).join(' · ') : status
  const issue = attention.join(' · ')
  const first = process[0]
  const chevron = open ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />
  const toggle = <button type="button" className="btn btn-ghost btn-sm turn-process-toggle"
    aria-expanded={open} onClick={() => {
      pauseFollow()
      setOpen(!open)
    }}>
    <span className="turn-process-label">{detail}{!busy && !failure && duration && ' · ' + duration}</span>
    {issue && <span className="turn-process-issue">{issue}</span>}
    {chevron}
  </button>

  const visibleMessages = messages.filter(isVisibleMessage)
  const rows = visibleMessages.map(message => <Fragment key={message.id}>
    {message.kind === 'tool'
      ? <div hidden={!open} className="turn-process-step" onFocus={() => {
        pauseFollow()
        setOpen(true)
      }}>
        <div className="chat-file-source" tabIndex={-1} data-file-source={fileSource(message)}>
          {renderMessage(message)}
        </div>
      </div>
      : message.kind === 'user' || message.kind === 'team-artifact' || message.kind === 'generated-image'
        ? <div className={message.kind === 'user' ? 'chat-file-source user-message-row' : 'chat-file-source'}
          tabIndex={-1} data-file-source={fileSource(message)}>{renderMessage(message)}</div>
        : renderMessage(message)}
  </Fragment>)
  if (first || thinking) rows.splice(first ? visibleMessages.indexOf(first) : rows.length, 0,
    <Fragment key="process-toggle">{toggle}</Fragment>)
  return <>{rows}
    {!first && !busy && !failure && !hasReply && messages.some(message => message.kind === 'user') &&
      <p className="run-state">{t('chat.noFinalReply')}</p>}
  </>
}
