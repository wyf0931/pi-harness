import { BusyInputEntry, CommandEntry } from './runs.ts'
import type { ConversationView, EntryRecord, InboxState, LiveState } from '@earendil-works/pi-durable'
import { TeamArtifactEntry, TeamRunEntry } from './team.ts'
import type { Message, QueuedInput, ReplyUsage, Snapshot, ToolMessage } from '../protocol/index.ts'
import { modelUsage } from './trace.ts'

function textOf(content: string | readonly { type: string; text?: string }[]) {
  return typeof content === 'string'
    ? content
    : content.flatMap(block => block.type === 'text' ? [block.text ?? ''] : []).join('\n')
}

export function projectEntries(entries: readonly EntryRecord[], live?: LiveState): Message[] {
  const messages: Message[] = []
  const tools = new Map<string, ToolMessage>()
  let turnUsage: ReplyUsage | undefined
  for (const entry of entries) {
    if (CommandEntry.is(entry) && entry.data) messages.push({ id: String(entry.id), kind: 'command', ...entry.data })
    if (TeamArtifactEntry.is(entry) && entry.data) {
      messages.push({ id: String(entry.id), kind: 'team-artifact', ...entry.data })
    }
    for (const [index, message] of (entry.model ?? []).entries()) {
      const id = `${entry.id}:${index}`
      if (message.role === 'user') {
        turnUsage = undefined
        const text = textOf(message.content)
        if (text) messages.push({ id, kind: 'user', text, delivery: BusyInputEntry.is(entry) ? entry.data?.mode : undefined })
      }
      if (message.role === 'assistant') {
        const usage = modelUsage(message)
        if (turnUsage) {
          usage.totalTokens += turnUsage.totalTokens
          usage.input += turnUsage.input
          usage.output += turnUsage.output
        }
        turnUsage = usage
        const text = textOf(message.content)
        if (text) messages.push({ id, kind: 'assistant', text, createdAt: message.timestamp,
          interrupted: message.stopReason === 'aborted' || message.stopReason === 'error' ? true : undefined,
          usage: usage.totalTokens > 0 ? usage : undefined })
        for (const call of message.content) {
          if (call.type !== 'toolCall') continue
          const progress = live?.tools?.find(slot => slot.callId === call.id)
          const tool: ToolMessage = {
            id: `${id}:${call.id}`, kind: 'tool', name: call.name,
            input: JSON.stringify(call.arguments, null, 2),
            text: progress?.output ?? '',
            status: live?.run ? 'running' : 'error',
          }
          messages.push(tool)
          tools.set(call.id, tool)
        }
      }
      if (message.role === 'toolResult') {
        const result = {
          kind: 'tool' as const, name: message.toolName,
          status: message.isError ? 'error' as const : 'done' as const,
          text: textOf(message.content),
        }
        const call = tools.get(message.toolCallId)
        if (call) Object.assign(call, result)
        else messages.push({ id, ...result })
      }
    }
  }
  return messages
}

export function projectInbox(inbox: Readonly<InboxState> | undefined): QueuedInput[] {
  return (inbox?.items ?? []).flatMap(item => item.mode === 'write' ? [] : [{
    id: item.id,
    mode: item.mode,
    text: textOf(item.content),
    attachments: typeof item.content === 'string' ? [] : item.content.flatMap(block =>
      block.type === 'image' ? [{ mime: block.mimeType }] : []),
  }])
}

export function projectView(view: ConversationView): Snapshot {
  const live = view.docs['pi.live'] as LiveState | undefined
  const team = view.entries.findLast(TeamRunEntry.is)?.data?.status
  return {
    messages: projectEntries(view.entries, live),
    queue: projectInbox(view.docs['pi.inbox'] as InboxState | undefined),
    before: view.before,
    busy: Boolean(live?.run) || team === 'working',
    partial: live?.generation?.message ? textOf(live.generation.message.content) : '',
    failure: live?.runFailure ? { reason: live.runFailure.reason, detail: live.runFailure.detail }
      : team === 'failed' ? { reason: 'team_leader_failed' } : team === 'aborted' ? { reason: 'aborted' } : undefined,
  }
}
