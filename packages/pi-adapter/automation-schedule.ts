import type { AutomationInput, AutomationSchedule } from '../protocol/index.ts'

const TIME_OF_DAY_RE = /^([01]\d|2[0-3]):([0-5]\d)$/
const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

type WallClockParts = {
  year: number
  month: number // 1-12
  day: number // 1-31
  hour: number // 0-23
  minute: number // 0-59
  second: number // 0-59
  dayOfWeek: number // 0 (Sun) - 6 (Sat)
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
}

export function isValidTimeOfDay(value: string): boolean {
  return TIME_OF_DAY_RE.test(value.trim())
}

export function parseTimeOfDay(value: string): { hour: number; minute: number } | undefined {
  const match = TIME_OF_DAY_RE.exec(value.trim())
  if (!match) return undefined
  return { hour: Number(match[1]), minute: Number(match[2]) }
}

export function isValidTimeZone(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed })
    return true
  } catch {
    return false
  }
}

export function systemTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

function getFormatter(timeZone?: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone || undefined,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hour12: false,
  })
}

function readWallClock(timestampMs: number, formatter: Intl.DateTimeFormat): WallClockParts {
  const parts = formatter.formatToParts(new Date(timestampMs))
  const map: Record<string, string> = {}
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = part.value
  }
  const rawHour = Number(map.hour)
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number(map.minute),
    second: Number(map.second),
    dayOfWeek: WEEKDAY_MAP[map.weekday] ?? 0,
  }
}

/**
 * Convert a desired wall-clock date/time in `timeZone` (or system local timezone)
 * to a UTC epoch timestamp in ms. Handles DST transitions deterministically.
 */
function wallClockToTimestamp(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  formatter: Intl.DateTimeFormat,
): number {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0, 0)
  // Two refinement passes resolve DST offset changes around spring-forward/fall-back.
  let candidate = utcGuess
  for (let i = 0; i < 2; i++) {
    const actual = readWallClock(candidate, formatter)
    const actualAsUtc = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second, 0)
    const diff = utcGuess - actualAsUtc
    if (diff === 0) break
    candidate += diff
  }
  return candidate
}

type CronField = { values: Set<number>; wildcard: boolean }

export type ParsedCron = {
  minute: CronField
  hour: CronField
  dayOfMonth: CronField
  month: CronField
  dayOfWeek: CronField
}

function parseCronField(
  token: string,
  min: number,
  max: number,
  normalize?: (value: number) => number,
): CronField | undefined {
  const trimmed = token.trim()
  if (!trimmed) return undefined
  const values = new Set<number>()
  const wildcard = trimmed === '*'
  for (const part of trimmed.split(',')) {
    const segment = part.trim()
    if (!segment) return undefined
    const [rangePart, stepPart, extra] = segment.split('/')
    if (extra !== undefined) return undefined
    let step = 1
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart)) return undefined
      step = Number(stepPart)
      if (step < 1 || step > max - min + 1) return undefined
    }
    let start: number
    let end: number
    if (rangePart === '*') {
      start = min
      end = max
    } else if (rangePart.includes('-')) {
      const bounds = rangePart.split('-')
      if (bounds.length !== 2 || !/^\d+$/.test(bounds[0]) || !/^\d+$/.test(bounds[1])) return undefined
      start = Number(bounds[0])
      end = Number(bounds[1])
      if (start < min || end > max || start > end) return undefined
    } else {
      if (!/^\d+$/.test(rangePart)) return undefined
      const single = Number(rangePart)
      if (single < min || single > max) return undefined
      start = single
      end = stepPart !== undefined ? max : single
    }
    for (let v = start; v <= end; v += step) {
      values.add(normalize ? normalize(v) : v)
    }
  }
  if (values.size === 0) return undefined
  return { values, wildcard }
}

export function parseCronExpression(expression: string): ParsedCron | undefined {
  const parts = expression.trim().split(/\s+/)
  if (parts.length !== 5) return undefined
  const minute = parseCronField(parts[0], 0, 59)
  const hour = parseCronField(parts[1], 0, 23)
  const dayOfMonth = parseCronField(parts[2], 1, 31)
  const month = parseCronField(parts[3], 1, 12)
  const dayOfWeek = parseCronField(parts[4], 0, 7, v => (v === 7 ? 0 : v))
  if (!minute || !hour || !dayOfMonth || !month || !dayOfWeek) return undefined
  return { minute, hour, dayOfMonth, month, dayOfWeek }
}

function matchesCronDay(cron: ParsedCron, day: number, dayOfWeek: number): boolean {
  const domMatch = cron.dayOfMonth.values.has(day)
  const dowMatch = cron.dayOfWeek.values.has(dayOfWeek)
  // Standard Vixie cron semantics: when both dom and dow are restricted, either matches.
  if (!cron.dayOfMonth.wildcard && !cron.dayOfWeek.wildcard) return domMatch || dowMatch
  return domMatch && dowMatch
}

export function validateAutomationSchedule(schedule: AutomationSchedule): string | undefined {
  if (schedule.kind === 'interval') {
    if (!Number.isInteger(schedule.intervalMinutes) || schedule.intervalMinutes < 1 || schedule.intervalMinutes > 43_200) {
      return 'intervalMinutes must be an integer between 1 and 43200.'
    }
    return undefined
  }
  if (schedule.kind === 'daily') {
    if (!isValidTimeOfDay(schedule.time)) {
      return `Invalid daily time "${schedule.time}". Expected 24-hour HH:mm format (e.g. "08:00").`
    }
    if (schedule.timezone !== undefined && schedule.timezone.trim() !== '' && !isValidTimeZone(schedule.timezone)) {
      return `Invalid IANA timezone "${schedule.timezone}".`
    }
    return undefined
  }
  if (schedule.kind === 'cron') {
    if (!parseCronExpression(schedule.expression)) {
      return `Invalid 5-field cron expression "${schedule.expression}". Expected "min hour dom month dow".`
    }
    if (schedule.timezone !== undefined && schedule.timezone.trim() !== '' && !isValidTimeZone(schedule.timezone)) {
      return `Invalid IANA timezone "${schedule.timezone}".`
    }
    return undefined
  }
  return 'Unsupported automation schedule kind.'
}

export function normalizeAutomationSchedule(schedule: AutomationSchedule): AutomationSchedule {
  if (schedule.kind === 'interval') {
    return { kind: 'interval', intervalMinutes: Math.max(1, Math.min(43_200, Math.trunc(schedule.intervalMinutes))) }
  }
  const timezone = schedule.timezone?.trim() || undefined
  if (schedule.kind === 'daily') {
    return timezone ? { kind: 'daily', time: schedule.time.trim(), timezone } : { kind: 'daily', time: schedule.time.trim() }
  }
  const expression = schedule.expression.trim().replace(/\s+/g, ' ')
  return timezone ? { kind: 'cron', expression, timezone } : { kind: 'cron', expression }
}

export function effectiveAutomationSchedule(item: Pick<AutomationInput, 'intervalMinutes' | 'schedule'>): AutomationSchedule {
  if (item.schedule) return item.schedule
  return { kind: 'interval', intervalMinutes: item.intervalMinutes }
}

export function automationSchedulesEqual(a: AutomationSchedule, b: AutomationSchedule): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'interval' && b.kind === 'interval') {
    return a.intervalMinutes === b.intervalMinutes
  }
  if (a.kind === 'daily' && b.kind === 'daily') {
    return a.time.trim() === b.time.trim() && (a.timezone?.trim() || undefined) === (b.timezone?.trim() || undefined)
  }
  if (a.kind === 'cron' && b.kind === 'cron') {
    return a.expression.trim().replace(/\s+/g, ' ') === b.expression.trim().replace(/\s+/g, ' ')
      && (a.timezone?.trim() || undefined) === (b.timezone?.trim() || undefined)
  }
  return false
}

export function fallbackIntervalMinutes(schedule: AutomationSchedule, existing = 1440): number {
  if (schedule.kind === 'interval') return schedule.intervalMinutes
  if (schedule.kind === 'daily') return 1440
  return Math.max(1, Math.min(43_200, Math.trunc(existing) || 1440))
}

export function computeNextAutomationRun(schedule: AutomationSchedule, fromMs = Date.now()): number {
  if (schedule.kind === 'interval') {
    return fromMs + schedule.intervalMinutes * MINUTE_MS
  }

  const tz = schedule.timezone?.trim() || undefined
  const formatter = getFormatter(tz)

  if (schedule.kind === 'daily') {
    const parsed = parseTimeOfDay(schedule.time)
    if (!parsed) throw new Error(`Invalid daily time: "${schedule.time}"`)
    const now = readWallClock(fromMs, formatter)
    // Check today, tomorrow, and day+2 (covers extreme DST/offset edges).
    for (let dayOffset = 0; dayOffset <= 2; dayOffset++) {
      const ref = new Date(Date.UTC(now.year, now.month - 1, now.day + dayOffset, 12, 0, 0))
      const candidate = wallClockToTimestamp(
        ref.getUTCFullYear(),
        ref.getUTCMonth() + 1,
        ref.getUTCDate(),
        parsed.hour,
        parsed.minute,
        formatter,
      )
      if (candidate > fromMs) return candidate
    }
    return fromMs + DAY_MS
  }

  const cron = parseCronExpression(schedule.expression)
  if (!cron) throw new Error(`Invalid cron expression: "${schedule.expression}"`)
  // Start strictly at the next whole minute after fromMs.
  let cursor = Math.floor(fromMs / MINUTE_MS) * MINUTE_MS + MINUTE_MS
  const maxCursor = fromMs + 4 * 366 * DAY_MS
  let safety = 0
  while (cursor <= maxCursor && safety < 2_500_000) {
    safety++
    const parts = readWallClock(cursor, formatter)
    if (!cron.month.values.has(parts.month)) {
      // Jump to 1st of next month at 00:00 in target TZ.
      const nextMonth = parts.month === 12 ? 1 : parts.month + 1
      const nextYear = parts.month === 12 ? parts.year + 1 : parts.year
      cursor = Math.max(cursor + MINUTE_MS, wallClockToTimestamp(nextYear, nextMonth, 1, 0, 0, formatter))
      continue
    }
    if (!matchesCronDay(cron, parts.day, parts.dayOfWeek)) {
      const ref = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1, 12, 0, 0))
      cursor = Math.max(cursor + MINUTE_MS, wallClockToTimestamp(ref.getUTCFullYear(), ref.getUTCMonth() + 1, ref.getUTCDate(), 0, 0, formatter))
      continue
    }
    if (!cron.hour.values.has(parts.hour)) {
      // Jump to start of next hour.
      const minsLeft = 60 - parts.minute
      cursor += Math.max(1, minsLeft) * MINUTE_MS
      continue
    }
    if (!cron.minute.values.has(parts.minute)) {
      cursor += MINUTE_MS
      continue
    }
    return cursor
  }
  throw new Error(`Could not find next occurrence for cron expression "${schedule.expression}".`)
}

export function describeAutomationSchedule(schedule: AutomationSchedule): string {
  if (schedule.kind === 'interval') return `Every ${schedule.intervalMinutes} min`
  const tzSuffix = schedule.timezone ? ` (${schedule.timezone})` : ''
  if (schedule.kind === 'daily') return `Daily at ${schedule.time}${tzSuffix}`
  return `Cron ${schedule.expression}${tzSuffix}`
}
