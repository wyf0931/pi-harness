import { randomUUID } from 'node:crypto'
import { DEFAULT_NOTIFICATION_SETTINGS } from '../protocol/index.ts'
import type {
  DesktopNotificationEvent,
  DesktopNotificationEventKind,
  NotificationCategory,
  NotificationSettings,
} from '../protocol/index.ts'
import { redactOutput, redactTextFields } from './redaction.ts'

const MAX_DEDUPE_ENTRIES = 1_000
const DEFAULT_DEDUPE_TTL_MS = 24 * 60 * 60 * 1_000

const ABSOLUTE_PATH_PATTERN = /(^|[\s"'`(=,[{])((?:\/(?:Users|home|private|var|tmp|etc|opt|Volumes)\/[^\s"'`,;)}\]]+)|(?:[A-Za-z]:\\(?:Users|Windows|Program Files)[^\s"'`,;)}\]]*))/g
const URL_QUERY_SECRET_PATTERN = /(https?:\/\/[^\s?#]+)\?[^\s#]+/gi

export function normalizeNotificationSettings(input?: Partial<NotificationSettings> | null): NotificationSettings {
  return {
    enabled: typeof input?.enabled === 'boolean' ? input.enabled : DEFAULT_NOTIFICATION_SETTINGS.enabled,
    taskCompletion: typeof input?.taskCompletion === 'boolean' ? input.taskCompletion : DEFAULT_NOTIFICATION_SETTINGS.taskCompletion,
    needsAttention: typeof input?.needsAttention === 'boolean' ? input.needsAttention : DEFAULT_NOTIFICATION_SETTINGS.needsAttention,
    automation: typeof input?.automation === 'boolean' ? input.automation : DEFAULT_NOTIFICATION_SETTINGS.automation,
    notifyWhenForeground: typeof input?.notifyWhenForeground === 'boolean' ? input.notifyWhenForeground : DEFAULT_NOTIFICATION_SETTINGS.notifyWhenForeground,
    sound: typeof input?.sound === 'boolean' ? input.sound : DEFAULT_NOTIFICATION_SETTINGS.sound,
  }
}

export function notificationCategoryForKind(kind: DesktopNotificationEventKind): NotificationCategory {
  if (kind === 'approval_pending' || kind === 'question_pending') return 'needsAttention'
  if (kind.startsWith('automation_')) return 'automation'
  return 'taskCompletion'
}

/**
 * Scrubs credentials, secrets, URL query parameters, control characters, and
 * absolute local filesystem paths from user-facing notification text.
 */
export function sanitizeNotificationText(raw: string | undefined, maxLength = 220): string | undefined {
  if (typeof raw !== 'string') return undefined
  let text = raw.replace(/\r\n?/g, '\n')
  // oxlint-disable-next-line no-control-regex
  text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
  // Scrub JSON payloads or structured secrets first.
  text = redactOutput(text)
  text = redactTextFields(text)
  // Strip URL query strings that might carry tokens.
  text = text.replace(URL_QUERY_SECRET_PATTERN, '$1')
  // Strip absolute filesystem paths to avoid leaking usernames or directory trees.
  text = text.replace(ABSOLUTE_PATH_PATTERN, '$1[path]')
  // Collapse whitespace into a single clean line.
  text = text.replace(/\s+/g, ' ').trim()
  if (!text) return undefined
  if (text.length > maxLength) {
    return text.slice(0, Math.max(0, maxLength - 1)).trimEnd() + '…'
  }
  return text
}

export function buildNotificationEvent(input: {
  dedupeKey: string
  kind: DesktopNotificationEventKind
  title?: string
  summary?: string
  sessionId?: number
  automationId?: string
  automationRunId?: string
  traceRunId?: string
  targetPage?: 'automations'
  durationMs?: number
  isTeam?: boolean
  reason?: string
  createdAt?: number
}): DesktopNotificationEvent {
  const category = notificationCategoryForKind(input.kind)
  const title = sanitizeNotificationText(input.title, 80)
  const summary = sanitizeNotificationText(input.summary, 220)
  const reason = sanitizeNotificationText(input.reason, 120)
  const durationMs = typeof input.durationMs === 'number' && Number.isFinite(input.durationMs) && input.durationMs >= 0
    ? Math.round(input.durationMs)
    : undefined
  return {
    id: randomUUID(),
    dedupeKey: sanitizeNotificationText(input.dedupeKey, 180) ?? randomUUID(),
    kind: input.kind,
    category,
    createdAt: input.createdAt ?? Date.now(),
    ...(title ? { title } : {}),
    ...(summary ? { summary } : {}),
    ...(typeof input.sessionId === 'number' && Number.isFinite(input.sessionId) ? { sessionId: input.sessionId } : {}),
    ...(input.automationId ? { automationId: input.automationId } : {}),
    ...(input.automationRunId ? { automationRunId: input.automationRunId } : {}),
    ...(input.traceRunId ? { traceRunId: input.traceRunId } : {}),
    ...(input.targetPage ? { targetPage: input.targetPage } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(input.isTeam ? { isTeam: true } : {}),
    ...(reason ? { reason } : {}),
  }
}

export type NotificationListener = (event: DesktopNotificationEvent) => void

export function createNotificationBroker(options: {
  ttlMs?: number
  maxEntries?: number
  now?: () => number
} = {}) {
  const ttlMs = options.ttlMs ?? DEFAULT_DEDUPE_TTL_MS
  const maxEntries = options.maxEntries ?? MAX_DEDUPE_ENTRIES
  const now = options.now ?? (() => Date.now())
  const seen = new Map<string, number>()
  const listeners = new Set<NotificationListener>()

  function prune(timestamp: number) {
    for (const [key, seenAt] of seen) {
      if (timestamp - seenAt >= ttlMs) {
        seen.delete(key)
      }
    }
    while (seen.size > maxEntries) {
      const oldest = seen.keys().next().value
      if (oldest === undefined) break
      seen.delete(oldest)
    }
  }

  return {
    publish(event: DesktopNotificationEvent): boolean {
      const timestamp = now()
      prune(timestamp)
      const sanitized = buildNotificationEvent({
        ...event,
        createdAt: event.createdAt ?? timestamp,
      })
      const existing = seen.get(sanitized.dedupeKey)
      if (existing !== undefined && timestamp - existing < ttlMs) {
        return false
      }
      // Re-insert so Map iteration order tracks recency.
      seen.delete(sanitized.dedupeKey)
      seen.set(sanitized.dedupeKey, timestamp)
      prune(timestamp)
      for (const listener of listeners) {
        try {
          listener(sanitized)
        } catch {
          // Listener failures must not break other subscribers.
        }
      }
      return true
    },
    subscribe(listener: NotificationListener): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    seenCount: () => seen.size,
    subscriberCount: () => listeners.size,
    clear() {
      seen.clear()
    },
  }
}

export type NotificationBroker = ReturnType<typeof createNotificationBroker>
