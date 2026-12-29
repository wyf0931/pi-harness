import { isAbsolute, relative, resolve } from 'node:path'
import type { Context } from '@earendil-works/chord/context'
import {
  defineDoc,
  defineEntry,
  defineExtension,
  defineSignal,
  hook,
  ToolTask,
} from '@earendil-works/pi-durable'
import type { ConversationId, Harness, TaskId, Tx } from '@earendil-works/pi-durable'
import { num, obj, oneOf, opt, str } from '@earendil-works/pi-schema'
import { DEFAULT_TOOL_APPROVAL_MODE } from '../protocol/index.ts'
import type {
  ToolApprovalDecisionInput,
  ToolApprovalDecisionResult,
  ToolApprovalMessage,
  ToolApprovalMode,
  ToolApprovalStatus,
} from '../protocol/index.ts'
import { redactStructured, redactTextFields, redactToolInput } from './redaction.ts'

export const TOOL_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000
const MAX_ARGS_PREVIEW_LENGTH = 4_000
const MAX_TARGET_LENGTH = 280
const MAX_NOTE_LENGTH = 1_000

export const ToolApprovalSignal = defineSignal({
  name: 'app.tool-approval',
  version: 1,
  schema: obj({
    action: oneOf(['approve', 'deny']),
    note: opt(str()),
    at: num(),
  }),
})

export type ToolApprovalRecord = {
  approvalId: string
  callId: string
  taskId: number
  signalKey: string
  toolName: string
  action: string
  workspace: string
  target?: string
  summary: string
  argsPreview: string
  status: ToolApprovalStatus
  createdAt: number
  expiresAt: number
  decidedAt?: number
  decisionNote?: string
}

export type ToolApprovalState = {
  items: Record<string, ToolApprovalRecord>
}

export const ToolApprovalStateDoc = defineDoc<ToolApprovalState>({
  kind: 'app.tool-approvals',
  scope: 'conversation',
  version: 1,
  history: 'latest',
  fork: 'initial',
  checkpointWhen: () => true,
  initial: () => ({ items: {} }),
})

export type ToolApprovalEntryData = {
  approvalId: string
  callId: string
  toolName: string
  action: string
  workspace: string
  target?: string
  summary: string
  argsPreview: string
  createdAt: number
  expiresAt: number
}

export const ToolApprovalEntry = defineEntry<ToolApprovalEntryData>('app.tool-approval')

export const ToolApprovalEventEntry = defineEntry<{
  approvalId: string
  callId: string
  toolName: string
  event: 'requested' | 'approved' | 'denied' | 'expired' | 'cancelled'
  at: number
  durationMs?: number
  decisionNote?: string
}>('app.tool-approval-event')

export class ToolApprovalError extends Error {
  readonly status: number
  constructor(message: string, status = 400) {
    super(message)
    this.name = 'ToolApprovalError'
    this.status = status
  }
}

export type ApprovalSessionMeta = {
  internal?: boolean
  automation?: boolean
  evalRunId?: string
  parentConversationId?: ConversationId
  workspaceLabel?: string
  workspacePath?: string
  privateCode?: boolean
}

const SIDE_EFFECT_TOOLS = new Set([
  'bash',
  'write',
  'edit',
  'codemode',
  'delete_memory',
  'save_memory',
  'create_agent',
  'update_agent',
  'update_team',
  'create_automation',
  'update_automation',
  'delete_automation',
  'run_automation',
  'generate_image',
])

const DESTRUCTIVE_ADMIN_TOOLS = new Set([
  'delete_memory',
  'create_agent',
  'update_agent',
  'update_team',
  'delete_automation',
])

const DESTRUCTIVE_SHELL_PATTERNS: readonly RegExp[] = [
  /(?:^|[;&|]\s*)rm\s+[^\n;&|]*(?:-[a-zA-Z]*[rf]|--recursive|--force)\b/i,
  /(?:^|[;&|]\s*)rm\s+[^\n;&|]*[*?]/i,
  /\bgit\s+(?:push|reset\s+--hard|clean\s+-[a-zA-Z]*f|branch\s+-D|rebase|checkout\s+--)\b/i,
  /(?:^|[;&|]\s*)(?:sudo|su|chmod|chown|kill|pkill|killall|dd|mkfs(?:\.[a-z0-9]+)?|fdisk|diskutil)\b/i,
  /\b(?:curl|wget)\b[^\n|]*\|\s*(?:ba|z|da)?sh\b/i,
  /\b(?:npm\s+publish|docker\s+(?:rm|rmi|system\s+prune)|kubectl\s+delete)\b/i,
  /\b(?:drop\s+table|delete\s+from|truncate\s+table)\b/i,
]

const TOOL_ACTION_LABELS: Record<string, string> = {
  bash: 'Run command',
  write: 'Write file',
  edit: 'Edit file',
  codemode: 'Run script',
  delete_memory: 'Delete memory',
  save_memory: 'Save memory',
  create_agent: 'Create agent',
  update_agent: 'Update agent',
  update_team: 'Update team',
  create_automation: 'Create automation',
  update_automation: 'Update automation',
  delete_automation: 'Delete automation',
  run_automation: 'Run automation',
  generate_image: 'Generate image',
}

function normalizeApprovalId(callId: string): string {
  const cleaned = callId.trim().replace(/[^a-zA-Z0-9._:-]+/g, '_').slice(0, 160)
  return cleaned || 'approval'
}

function commandOf(args: Record<string, unknown>): string | undefined {
  for (const key of ['command', 'cmd']) {
    if (typeof args[key] === 'string' && args[key].trim()) return args[key].trim()
  }
  return undefined
}

function pathOf(args: Record<string, unknown>): string | undefined {
  for (const key of ['path', 'file_path', 'filePath']) {
    if (typeof args[key] === 'string' && args[key].trim()) return args[key].trim()
  }
  return undefined
}

function isOutsideWorkspace(targetPath: string, workspacePath?: string): boolean {
  if (!workspacePath) return isAbsolute(targetPath) || targetPath.startsWith('~') || /(?:^|\/)\.\.(?:\/|$)/.test(targetPath)
  if (targetPath === '~' || targetPath.startsWith('~/')) return true
  const resolvedRoot = resolve(workspacePath)
  const resolvedTarget = resolve(resolvedRoot, targetPath)
  const rel = relative(resolvedRoot, resolvedTarget)
  return rel.startsWith('..') || isAbsolute(rel)
}

export function shouldRequireToolApproval(
  mode: ToolApprovalMode | undefined,
  toolName: string,
  args: Record<string, unknown>,
  workspacePath?: string,
): boolean {
  const effective = mode ?? DEFAULT_TOOL_APPROVAL_MODE
  if (effective === 'off') return false
  if (effective === 'side-effects') {
    return SIDE_EFFECT_TOOLS.has(toolName) || toolName.startsWith('mcp__')
  }
  // mode === 'destructive'
  if (DESTRUCTIVE_ADMIN_TOOLS.has(toolName)) return true
  if (toolName === 'bash') {
    const cmd = commandOf(args)
    if (!cmd) return false
    return DESTRUCTIVE_SHELL_PATTERNS.some(pattern => pattern.test(cmd))
  }
  if (toolName === 'write' || toolName === 'edit') {
    const targetPath = pathOf(args)
    return Boolean(targetPath && isOutsideWorkspace(targetPath, workspacePath))
  }
  return false
}

function cleanTarget(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const singleLine = redactTextFields(raw).replace(/\s+/g, ' ').trim()
  if (!singleLine) return undefined
  return singleLine.length > MAX_TARGET_LENGTH ? `${singleLine.slice(0, MAX_TARGET_LENGTH - 1)}…` : singleLine
}

export function describeToolApproval(
  toolName: string,
  args: Record<string, unknown>,
  workspaceLabel: string,
  privateCode = false,
): { action: string; target?: string; summary: string; argsPreview: string } {
  const isMcp = toolName.startsWith('mcp__')
  const action = TOOL_ACTION_LABELS[toolName]
    ?? (isMcp ? 'MCP tool' : toolName.replace(/\p{Cc}/gu, '').replaceAll('_', ' ').trim() || 'Tool')

  let rawTarget: string | undefined
  if (toolName === 'bash') {
    rawTarget = commandOf(args)
  } else if (toolName === 'write' || toolName === 'edit') {
    rawTarget = pathOf(args)
  } else if (toolName === 'delete_memory') {
    rawTarget = typeof args.id === 'string' ? args.id : undefined
  } else if (toolName === 'save_memory') {
    rawTarget = typeof args.title === 'string' ? args.title : undefined
  } else if (toolName === 'create_agent' || toolName === 'update_agent' || toolName === 'update_team') {
    rawTarget = typeof args.name === 'string'
      ? args.name
      : typeof args.id === 'string'
        ? args.id
        : undefined
  } else if (isMcp) {
    const parts = toolName.split('__').filter(Boolean)
    rawTarget = parts.length >= 3 ? `${parts[1]} / ${parts.slice(2).join('__')}` : toolName
  } else if (toolName === 'codemode') {
    rawTarget = privateCode ? undefined : (typeof args.code === 'string' ? args.code.split('\n')[0] : undefined)
  }

  const target = cleanTarget(rawTarget)
  const shortTarget = target && target.length > 84 ? `${target.slice(0, 83)}…` : target
  const summary = shortTarget ? `${action} · ${shortTarget}` : `${action} · ${workspaceLabel}`

  let rawPreview = redactToolInput(toolName, args, privateCode)
  if (!rawPreview) rawPreview = redactStructured(args)
  const argsPreview = rawPreview.length > MAX_ARGS_PREVIEW_LENGTH
    ? `${rawPreview.slice(0, MAX_ARGS_PREVIEW_LENGTH)}\n… (truncated)`
    : rawPreview

  return { action, ...(target ? { target } : {}), summary, argsPreview }
}

type CommitFn = <T>(fn: (tx: Tx) => Promise<T>, context: Context) => Promise<T>

export function createToolApprovalExtension(options: {
  readMode: () => ToolApprovalMode
  readTtlMs?: () => number
  getSessionMeta: (conversationId: ConversationId, context: Context) => Promise<ApprovalSessionMeta | undefined>
  commit: CommitFn
}) {
  const readTtlMs = options.readTtlMs ?? (() => TOOL_APPROVAL_TTL_MS)

  return defineExtension({
    name: 'app-tool-approval',
    hooks: [
      hook(ToolTask, {
        beforeTool: async (call, api, context) => {
          const meta = await options.getSessionMeta(api.conversationId, context)
          if (meta?.automation || meta?.evalRunId) return undefined
          if (meta?.internal && meta.parentConversationId === undefined) return undefined
          const targetConversationId = (meta?.internal && meta.parentConversationId !== undefined
            ? meta.parentConversationId
            : api.conversationId) as ConversationId

          const approvalId = normalizeApprovalId(call.id)
          const signalKey = `approval:${approvalId}`
          const now = api.now()
          const args = (call.arguments ?? {}) as Record<string, unknown>

          const [signalState, stateSnap] = await Promise.all([
            api.readSignal(ToolApprovalSignal, signalKey, context),
            api.snapshot(ToolApprovalStateDoc, targetConversationId, context),
          ])
          const existing = stateSnap?.items[approvalId]

          if (signalState?.kind === 'value') {
            const value = signalState.value
            const decidedAt = value.at ?? now
            const decisionNote = value.note?.trim().slice(0, MAX_NOTE_LENGTH) || undefined
            const nextStatus: ToolApprovalStatus = value.action === 'approve' ? 'approved' : 'denied'
            if (!existing || existing.status === 'pending') {
              await options.commit(async tx => {
                const doc = await tx.doc(ToolApprovalStateDoc, targetConversationId)
                const current = doc.items[approvalId]
                const wasPending = !current || current.status === 'pending'
                if (current && !wasPending) return
                const fallbackDesc = current
                  ? undefined
                  : describeToolApproval(call.name, args, meta?.workspaceLabel ?? 'Workspace', meta?.privateCode)
                const createdAt = current?.createdAt ?? decidedAt
                const durationMs = Math.max(0, decidedAt - createdAt)
                doc.items[approvalId] = {
                  ...(current ?? {
                    approvalId,
                    callId: call.id,
                    taskId: api.taskId,
                    signalKey,
                    toolName: call.name,
                    action: fallbackDesc!.action,
                    workspace: meta?.workspaceLabel ?? 'Workspace',
                    ...(fallbackDesc!.target ? { target: fallbackDesc!.target } : {}),
                    summary: fallbackDesc!.summary,
                    argsPreview: fallbackDesc!.argsPreview,
                    createdAt,
                    expiresAt: createdAt + Math.max(100, readTtlMs()),
                  }),
                  status: nextStatus,
                  decidedAt,
                  ...(decisionNote ? { decisionNote } : {}),
                }
                await tx.appendEntry(ToolApprovalEventEntry, targetConversationId, {
                  data: {
                    approvalId,
                    callId: call.id,
                    toolName: call.name,
                    event: nextStatus,
                    at: decidedAt,
                    durationMs,
                    ...(decisionNote ? { decisionNote } : {}),
                  },
                })
              }, context)
            }
            if (value.action === 'approve') return undefined
            return {
              block: decisionNote
                ? `Approval denied by user: ${decisionNote}`
                : 'Approval denied by user.',
            }
          }

          if (signalState?.kind === 'expired' || (existing?.status === 'pending' && now >= existing.expiresAt)) {
            if (!existing || existing.status === 'pending') {
              await options.commit(async tx => {
                const doc = await tx.doc(ToolApprovalStateDoc, targetConversationId)
                const current = doc.items[approvalId]
                if (!current || current.status !== 'pending') return
                current.status = 'expired'
                current.decidedAt = now
                await tx.appendEntry(ToolApprovalEventEntry, targetConversationId, {
                  data: {
                    approvalId,
                    callId: call.id,
                    toolName: call.name,
                    event: 'expired',
                    at: now,
                    durationMs: Math.max(0, now - current.createdAt),
                  },
                })
              }, context)
            }
            return { block: 'Approval request expired before a decision was made.' }
          }

          if (existing && existing.status !== 'pending') {
            if (existing.status === 'approved') return undefined
            if (existing.status === 'denied') {
              return {
                block: existing.decisionNote
                  ? `Approval denied by user: ${existing.decisionNote}`
                  : 'Approval denied by user.',
              }
            }
            if (existing.status === 'expired') {
              return { block: 'Approval request expired before a decision was made.' }
            }
            return { block: 'Approval request was cancelled.' }
          }

          if (!existing) {
            const mode = options.readMode()
            if (!shouldRequireToolApproval(mode, call.name, args, meta?.workspacePath)) {
              return undefined
            }
          }

          const workspaceLabel = meta?.workspaceLabel ?? 'Workspace'
          const described = existing
            ? undefined
            : describeToolApproval(call.name, args, workspaceLabel, meta?.privateCode)
          const ttlMs = Math.max(100, readTtlMs())

          const committed = await options.commit(async tx => {
            const doc = await tx.doc(ToolApprovalStateDoc, targetConversationId)
            let record = doc.items[approvalId]
            if (!record) {
              const expiresAt = now + ttlMs
              record = {
                approvalId,
                callId: call.id,
                taskId: api.taskId,
                signalKey,
                toolName: call.name,
                action: described!.action,
                workspace: workspaceLabel,
                ...(described!.target ? { target: described!.target } : {}),
                summary: described!.summary,
                argsPreview: described!.argsPreview,
                status: 'pending',
                createdAt: now,
                expiresAt,
              }
              doc.items[approvalId] = record
              await tx.appendEntry(ToolApprovalEntry, targetConversationId, {
                data: {
                  approvalId: record.approvalId,
                  callId: record.callId,
                  toolName: record.toolName,
                  action: record.action,
                  workspace: record.workspace,
                  ...(record.target ? { target: record.target } : {}),
                  summary: record.summary,
                  argsPreview: record.argsPreview,
                  createdAt: record.createdAt,
                  expiresAt: record.expiresAt,
                },
              })
              await tx.appendEntry(ToolApprovalEventEntry, targetConversationId, {
                data: {
                  approvalId: record.approvalId,
                  callId: record.callId,
                  toolName: record.toolName,
                  event: 'requested',
                  at: record.createdAt,
                },
              })
            } else if (record.status === 'pending') {
              if (now >= record.expiresAt) {
                record.status = 'expired'
                record.decidedAt = now
                await tx.appendEntry(ToolApprovalEventEntry, targetConversationId, {
                  data: {
                    approvalId: record.approvalId,
                    callId: record.callId,
                    toolName: record.toolName,
                    event: 'expired',
                    at: now,
                    durationMs: Math.max(0, now - record.createdAt),
                  },
                })
              } else if (record.taskId !== api.taskId) {
                record.taskId = api.taskId
              }
            }
            return {
              status: record.status,
              signalKey: record.signalKey,
              expiresAt: record.expiresAt,
              decisionNote: record.decisionNote,
            }
          }, context)

          if (committed.status === 'approved') return undefined
          if (committed.status === 'denied') {
            return {
              block: committed.decisionNote
                ? `Approval denied by user: ${committed.decisionNote}`
                : 'Approval denied by user.',
            }
          }
          if (committed.status === 'expired' || api.now() >= committed.expiresAt) {
            return { block: 'Approval request expired before a decision was made.' }
          }
          if (committed.status === 'cancelled') {
            return { block: 'Approval request was cancelled.' }
          }

          return {
            sleep: {
              signals: [ToolApprovalSignal.key(committed.signalKey)],
              until: committed.expiresAt,
            },
          }
        },

        afterTool: async (call, result, api, context) => {
          const aborted = result.diagnostics?.some(
            item => item.code === 'aborted' || item.code === 'abandoned',
          )
          if (!aborted) return undefined
          const meta = await options.getSessionMeta(api.conversationId, context)
          const targetConversationId = (meta?.internal && meta.parentConversationId !== undefined
            ? meta.parentConversationId
            : api.conversationId) as ConversationId
          const approvalId = normalizeApprovalId(call.id)
          const stateSnap = await api.snapshot(ToolApprovalStateDoc, targetConversationId, context)
          const existing = stateSnap?.items[approvalId]
          if (!existing || existing.status !== 'pending') return undefined
          const now = api.now()
          await options.commit(async tx => {
            const doc = await tx.doc(ToolApprovalStateDoc, targetConversationId)
            const record = doc.items[approvalId]
            if (!record || record.status !== 'pending') return
            record.status = 'cancelled'
            record.decidedAt = now
            await tx.appendEntry(ToolApprovalEventEntry, targetConversationId, {
              data: {
                approvalId: record.approvalId,
                callId: record.callId,
                toolName: record.toolName,
                event: 'cancelled',
                at: now,
                durationMs: Math.max(0, now - record.createdAt),
              },
            })
          }, context)
          return undefined
        },
      }),
    ],
  })
}

export async function decideToolApproval(
  harness: Harness,
  conversationId: ConversationId,
  approvalId: string,
  input: ToolApprovalDecisionInput,
  context: Context,
  now = Date.now(),
): Promise<ToolApprovalDecisionResult> {
  const note = input.note?.trim().slice(0, MAX_NOTE_LENGTH) || undefined
  const outcome = await harness.commit(async tx => {
    const doc = await tx.doc(ToolApprovalStateDoc, conversationId)
    const record = doc.items[approvalId]
    if (!record) return { kind: 'not_found' as const }
    if (record.status !== 'pending') {
      return { kind: 'conflict' as const, status: record.status }
    }
    if (now >= record.expiresAt) {
      record.status = 'expired'
      record.decidedAt = now
      await tx.appendEntry(ToolApprovalEventEntry, conversationId, {
        data: {
          approvalId: record.approvalId,
          callId: record.callId,
          toolName: record.toolName,
          event: 'expired',
          at: now,
          durationMs: Math.max(0, now - record.createdAt),
        },
      })
      return { kind: 'expired' as const }
    }

    const signalResult = await tx.signal(
      record.taskId as TaskId,
      ToolApprovalSignal,
      record.signalKey,
      { action: input.action, ...(note ? { note } : {}), at: now },
    )
    if (signalResult === 'delivered') {
      const nextStatus: 'approved' | 'denied' = input.action === 'approve' ? 'approved' : 'denied'
      record.status = nextStatus
      record.decidedAt = now
      if (note) record.decisionNote = note
      await tx.appendEntry(ToolApprovalEventEntry, conversationId, {
        data: {
          approvalId: record.approvalId,
          callId: record.callId,
          toolName: record.toolName,
          event: nextStatus,
          at: now,
          durationMs: Math.max(0, now - record.createdAt),
          ...(note ? { decisionNote: note } : {}),
        },
      })
      return { kind: 'decided' as const, status: nextStatus }
    }
    if (signalResult === 'duplicate') {
      return { kind: 'conflict' as const, status: record.status }
    }
    if (signalResult === 'invalid') {
      return { kind: 'invalid' as const }
    }
    // 'closed' | 'not_found': the waiting task already expired, stopped, or ended.
    const terminalStatus: 'expired' | 'cancelled' = now >= record.expiresAt ? 'expired' : 'cancelled'
    record.status = terminalStatus
    record.decidedAt = now
    await tx.appendEntry(ToolApprovalEventEntry, conversationId, {
      data: {
        approvalId: record.approvalId,
        callId: record.callId,
        toolName: record.toolName,
        event: terminalStatus,
        at: now,
        durationMs: Math.max(0, now - record.createdAt),
      },
    })
    return { kind: terminalStatus === 'expired' ? ('expired' as const) : ('closed' as const) }
  }, context)

  if (outcome.kind === 'decided') {
    harness.resume()
    return { ok: true, status: outcome.status, approvalId }
  }
  if (outcome.kind === 'not_found') {
    throw new ToolApprovalError('Approval request not found.', 404)
  }
  if (outcome.kind === 'invalid') {
    throw new ToolApprovalError('Invalid approval decision payload.', 400)
  }
  if (outcome.kind === 'expired') {
    throw new ToolApprovalError('This approval request has expired.', 409)
  }
  if (outcome.kind === 'closed') {
    throw new ToolApprovalError('This approval request is no longer pending.', 409)
  }
  throw new ToolApprovalError('This approval request has already been resolved.', 409)
}

export async function listPendingApprovalConversationIds(
  tx: Tx,
  conversationIds: readonly ConversationId[],
  now = Date.now(),
): Promise<Map<ConversationId, number>> {
  const counts = new Map<ConversationId, number>()
  for (const id of conversationIds) {
    const state = await tx.doc(ToolApprovalStateDoc, id)
    let pending = 0
    for (const item of Object.values(state.items)) {
      if (item.status === 'pending' && now < item.expiresAt) pending += 1
    }
    if (pending > 0) counts.set(id, pending)
  }
  return counts
}

export function projectToolApprovalMessage(
  entryId: number,
  data: ToolApprovalEntryData,
  doc?: Readonly<ToolApprovalRecord>,
): ToolApprovalMessage {
  return {
    id: `ta-${entryId}`,
    kind: 'tool-approval',
    approvalId: data.approvalId,
    callId: data.callId,
    toolName: doc?.toolName ?? data.toolName,
    action: doc?.action ?? data.action,
    workspace: doc?.workspace ?? data.workspace,
    ...(doc?.target ?? data.target ? { target: doc?.target ?? data.target } : {}),
    summary: doc?.summary ?? data.summary,
    argsPreview: doc?.argsPreview ?? data.argsPreview,
    status: doc?.status ?? 'pending',
    createdAt: doc?.createdAt ?? data.createdAt,
    expiresAt: doc?.expiresAt ?? data.expiresAt,
    ...(doc?.decidedAt !== undefined ? { decidedAt: doc.decidedAt } : {}),
    ...(doc?.decisionNote ? { decisionNote: doc.decisionNote } : {}),
  }
}
