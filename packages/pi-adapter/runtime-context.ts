/**
 * Minimal-privilege, per-turn runtime temporal context builder and lossless projection helpers.
 *
 * Injected strictly at the tail of each user input / child task turn so system prompts and
 * tool declarations remain byte-identical across turns and across midnight (preserving
 * provider prompt/KV caching). Never reads environment variables, host paths, or processes.
 */

export type RuntimeClock = {
  now?: () => Date
  timeZone?: () => string | undefined
}

const TRAILING_RUNTIME_CONTEXT_RE = /\n\n<runtime_context>\nCurrent local time: [^\n]+\n<\/runtime_context>$/
const STANDALONE_RUNTIME_CONTEXT_RE = /^<runtime_context>\nCurrent local time: [^\n]+\n<\/runtime_context>$/

function isValidTimeZone(candidate: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate })
    return true
  } catch {
    return false
  }
}

/** Resolve the host IANA time zone via Intl, falling back to UTC if unavailable or invalid. */
export function resolveHostTimeZone(clock?: RuntimeClock): string {
  const override = clock?.timeZone?.()?.trim()
  if (override && isValidTimeZone(override)) return override
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone?.trim()
    if (resolved && isValidTimeZone(resolved)) return resolved
  } catch {
    // Fall through to UTC when host Intl time zone resolution is unavailable.
  }
  return 'UTC'
}

/** Format a Date in the given IANA time zone as ISO-8601 local timestamp with numeric UTC offset. */
export function formatLocalIsoTimestamp(date: Date, timeZone: string): {
  iso: string
  weekday: string
  timeZone: string
} {
  const safeZone = isValidTimeZone(timeZone) ? timeZone : 'UTC'
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: safeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    weekday: 'long',
  })
  const parts = new Map<string, string>()
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') parts.set(part.type, part.value)
  }
  const year = parts.get('year') ?? '1970'
  const month = parts.get('month') ?? '01'
  const day = parts.get('day') ?? '01'
  const rawHour = parts.get('hour') ?? '00'
  const hour = rawHour === '24' ? '00' : rawHour
  const minute = parts.get('minute') ?? '00'
  const second = parts.get('second') ?? '00'
  const weekday = parts.get('weekday') ?? 'Thursday'

  const localAsUtcMs = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  )
  const utcSecMs = Math.floor(date.getTime() / 1000) * 1000
  const offsetMinutes = Math.round((localAsUtcMs - utcSecMs) / 60_000)
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const absMinutes = Math.abs(offsetMinutes)
  const offsetHours = String(Math.floor(absMinutes / 60)).padStart(2, '0')
  const offsetMins = String(absMinutes % 60).padStart(2, '0')

  return {
    iso: `${year}-${month}-${day}T${hour}:${minute}:${second}${sign}${offsetHours}:${offsetMins}`,
    weekday,
    timeZone: safeZone,
  }
}

/** Build the immutable `<runtime_context>` block for a single turn using the host clock/time zone. */
export function buildRuntimeContextBlock(clock?: RuntimeClock): string {
  const now = clock?.now ? clock.now() : new Date()
  const timeZone = resolveHostTimeZone(clock)
  const formatted = formatLocalIsoTimestamp(now, timeZone)
  return `<runtime_context>\nCurrent local time: ${formatted.iso} (${formatted.weekday}, ${formatted.timeZone})\n</runtime_context>`
}

/** Append a `<runtime_context>` block at the tail of a plain-text user prompt. */
export function appendRuntimeContext(text: string, block: string): string {
  return `${text}\n\n${block}`
}

/** Strip only the platform-appended trailing `<runtime_context>` block for lossless UI/queue projection. */
export function stripRuntimeContext(text: string): string {
  return text.replace(TRAILING_RUNTIME_CONTEXT_RE, '')
}

/** Identify a standalone `<runtime_context>` block inside a multi-part user message. */
export function isRuntimeContextBlock(text: string): boolean {
  return STANDALONE_RUNTIME_CONTEXT_RE.test(text)
}

/** Replace the user-authored portion of a queued text message while preserving any trailing `<runtime_context>`. */
export function replaceQueuedUserText(current: string, nextText: string): string {
  const match = TRAILING_RUNTIME_CONTEXT_RE.exec(current)
  return match ? `${nextText}${match[0]}` : nextText
}
