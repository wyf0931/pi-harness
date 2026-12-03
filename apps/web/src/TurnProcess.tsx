import { Fragment, useLayoutEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { Message, ToolMessage } from '../../../packages/protocol/index.ts'

export const toolStatus: Record<ToolMessage['status'], string> = {
  queued: 'Waiting to start',
  running: 'Running',
  waiting: 'Waiting',
  done: 'Completed',
  error: 'Failed',
  stopped: 'Stopped',
  unknown: 'Outcome unavailable',
}

export const isProcess = (message: Message) => message.kind === 'tool' || message.kind === 'thinking'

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

export function TurnProcess({ messages, busy, thinking, failed, pauseFollow, renderMessage, reveal }: {
  messages: Message[]
  busy: boolean
  thinking: boolean
  failed: boolean
  pauseFollow: () => void
  renderMessage: (message: Exclude<Message, { kind: 'thinking' }>) => ReactNode
  reveal?: string
}) {
  const [expanded, setExpanded] = useState<boolean>()
  const process = messages.filter(isProcess)
  const tools = process.filter(message => message.kind === 'tool')
  const revealProcess = Boolean(reveal) && tools.some(tool => fileSource(tool) === reveal)
  useLayoutEffect(() => { if (revealProcess) setExpanded(true) }, [revealProcess])
  const issues = ['error', 'stopped', 'unknown'] as const
  const attention = issues.flatMap(status => {
    const count = tools.filter(tool => tool.status === status).length
    return count ? [count + ' ' + toolStatus[status].toLowerCase()] : []
  })
  const hasReply = hasFinalReply(messages)
  const open = revealProcess || (expanded ?? (!busy && (failed || !hasReply)))
  const activeTool = tools.findLast(tool => ['running', 'waiting', 'queued'].includes(tool.status))
  const latest = activeTool ?? tools.at(-1)
  const count = tools.length === 1 ? '1 tool call' : tools.length + ' tool calls'
  const detail = thinking ? 'Thinking…' : busy
    ? [activeTool ? undefined : 'Working…', latest && (latest.summary ?? latest.name) + ' · ' + toolStatus[latest.status]]
      .filter(Boolean).join(' · ')
    : tools.length ? count : 'Thinking'
  const issue = [...attention, ...(!busy && !failed && !hasReply ? ['No final reply'] : [])].join(' · ')
  const first = process[0]
  const chevron = open ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />
  const toggle = <button type="button" className="btn btn-ghost btn-sm turn-process-toggle"
    aria-expanded={open} onClick={() => {
      pauseFollow()
      setExpanded(!open)
    }}>
    {chevron}
    <span className="turn-process-label">Process <span className="turn-process-detail">· {detail}</span></span>
    {issue && <span className="turn-process-issue">{issue}</span>}
  </button>

  const rows = messages.map(message => <Fragment key={message.id}>
    {message.kind === 'tool' || message.kind === 'thinking'
      ? <div hidden={!open} className="turn-process-step" onFocus={() => {
        pauseFollow()
        setExpanded(true)
      }}>
        {message.kind === 'tool' ? <div className="chat-file-source" tabIndex={-1} data-file-source={fileSource(message)}>
          {renderMessage(message)}
        </div> : <details className="tool-card">
          <summary>Thinking</summary>
          <div className="tool-detail"><pre>{message.text}</pre></div>
        </details>}
      </div>
      : message.kind === 'user' || message.kind === 'team-artifact'
        ? <div className="chat-file-source" tabIndex={-1} data-file-source={fileSource(message)}>{renderMessage(message)}</div>
        : renderMessage(message)}
  </Fragment>)
  if (first || thinking) rows.splice(first ? messages.indexOf(first) : rows.length, 0,
    <Fragment key="process-toggle">{toggle}</Fragment>)
  return <>{rows}
    {open && thinking && <p className="run-state">Thinking…</p>}
    {!first && !busy && !failed && !hasReply && messages.some(message => message.kind === 'user') &&
      <p className="run-state">No final reply</p>}
  </>
}
