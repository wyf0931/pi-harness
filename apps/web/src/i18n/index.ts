import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { en } from './en.ts'
import { zhCN } from './zh-CN.ts'
import type { ThinkingLevel } from '../../../../packages/protocol/index.ts'

export type Locale = 'en' | 'zh-CN'
export type MessageKey = keyof typeof en
export type MessageParams = Record<string, string | number>

export const THINKING_LEVEL_LABELS: Record<ThinkingLevel, MessageKey> = {
  off: 'chat.thinkingOff', minimal: 'chat.thinkingMinimal', low: 'chat.thinkingLow',
  medium: 'chat.thinkingMedium', high: 'chat.thinkingHigh', xhigh: 'chat.thinkingXhigh', max: 'chat.thinkingMax',
}

export const DEFAULT_LOCALE: Locale = 'en'
export const LOCALE_STORAGE_KEY = 'ohmyagent.locale'

export const LOCALES: readonly { id: Locale; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'zh-CN', label: '简体中文' },
] as const

const catalogs: Record<Locale, Partial<Record<MessageKey, string>>> = {
  en,
  'zh-CN': zhCN,
}

const listeners = new Set<() => void>()
let cachedLocale: Locale | undefined

export function resolveLocale(value: unknown): Locale {
  return value === 'zh-CN' ? 'zh-CN' : DEFAULT_LOCALE
}

function readStoredLocale(): Locale {
  try {
    return resolveLocale(localStorage.getItem(LOCALE_STORAGE_KEY))
  } catch {
    return DEFAULT_LOCALE
  }
}

export function getLocale(): Locale {
  if (cachedLocale === undefined) cachedLocale = readStoredLocale()
  return cachedLocale
}

export function applyLocale(locale: Locale = getLocale()) {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale
  }
}

export function setLocale(next: Locale) {
  const resolved = resolveLocale(next)
  cachedLocale = resolved
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, resolved)
  } catch {
    // Ignore storage write errors in restricted browsing modes.
  }
  applyLocale(resolved)
  for (const listener of listeners) listener()
}

function subscribeLocale(listener: () => void) {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== LOCALE_STORAGE_KEY) return
    const next = readStoredLocale()
    if (next !== cachedLocale) {
      cachedLocale = next
      applyLocale(next)
      listener()
    }
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage)
  }
  return () => {
    listeners.delete(listener)
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage)
    }
  }
}

export function useLocale(): readonly [Locale, (next: Locale) => void] {
  const locale = useSyncExternalStore(subscribeLocale, getLocale, () => DEFAULT_LOCALE)
  return [locale, setLocale] as const
}

const pluralPattern = /\{(\w+),\s*plural,\s*one\s*\{([^}]*)\}\s*other\s*\{([^}]*)\}\}/g

function formatTemplate(template: string, locale: Locale, params?: MessageParams): string {
  if (!params) return template
  const withPlurals = template.replace(pluralPattern, (_, key: string, one: string, other: string) => {
    const raw = params[key]
    const count = typeof raw === 'number' ? raw : Number(raw)
    const formatted = Number.isFinite(count) ? new Intl.NumberFormat(locale).format(count) : String(raw ?? '')
    const branch = count === 1 ? one : other
    return branch.replaceAll('#', formatted)
  })
  return withPlurals.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = params[key]
    if (value === undefined) return match
    return typeof value === 'number' ? new Intl.NumberFormat(locale).format(value) : String(value)
  })
}

export function translate(locale: Locale, key: MessageKey, params?: MessageParams): string {
  const localized = catalogs[locale]?.[key]
  const fallback = en[key]
  const template = localized && localized.length > 0 ? localized : fallback
  return formatTemplate(template, locale, params)
}

export function formatDateTimeForLocale(
  locale: Locale,
  value: Date | number | string,
  options?: Intl.DateTimeFormatOptions,
): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(locale, options).format(date)
}

export function isSameLocalDay(left: Date, right: Date): boolean {
  return left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate()
}

export function formatReplyTimestampForLocale(
  locale: Locale,
  value: Date | number | string,
  now: Date | number | string = Date.now(),
): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const current = now instanceof Date ? now : new Date(now)
  if (Number.isNaN(current.getTime())) return ''
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  if (isSameLocalDay(date, current)) return time
  const day = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(date)
  return `${day} ${time}`
}

export function formatNumberForLocale(
  locale: Locale,
  value: number,
  options?: Intl.NumberFormatOptions,
): string {
  if (!Number.isFinite(value)) return ''
  return new Intl.NumberFormat(locale, options).format(value)
}

export function formatCurrencyForLocale(
  locale: Locale,
  value: number,
  currency = 'USD',
  options?: Intl.NumberFormatOptions,
): string {
  if (!Number.isFinite(value)) return ''
  return new Intl.NumberFormat(locale, { style: 'currency', currency, ...options }).format(value)
}

export function useI18n() {
  const [locale, updateLocale] = useLocale()

  const t = useCallback((key: MessageKey, params?: MessageParams) => translate(locale, key, params), [locale])

  const formatNumber = useCallback(
    (value: number, options?: Intl.NumberFormatOptions) => formatNumberForLocale(locale, value, options),
    [locale],
  )

  const formatCurrency = useCallback(
    (value: number, currency = 'USD', options?: Intl.NumberFormatOptions) =>
      formatCurrencyForLocale(locale, value, currency, options),
    [locale],
  )

  const formatDateTime = useCallback(
    (value: Date | number | string, options?: Intl.DateTimeFormatOptions) =>
      formatDateTimeForLocale(locale, value, options),
    [locale],
  )

  const formatDate = useCallback(
    (value: Date | number | string, options?: Intl.DateTimeFormatOptions) =>
      formatDateTimeForLocale(locale, value, options ?? { dateStyle: 'medium' }),
    [locale],
  )

  const formatTime = useCallback(
    (value: Date | number | string, options?: Intl.DateTimeFormatOptions) =>
      formatDateTimeForLocale(locale, value, options ?? { timeStyle: 'short' }),
    [locale],
  )

  const formatReplyTimestamp = useCallback(
    (value: Date | number | string, now: Date | number | string = new Date()) =>
      formatReplyTimestampForLocale(locale, value, now),
    [locale],
  )

  return useMemo(() => ({
    locale,
    setLocale: updateLocale,
    t,
    formatNumber,
    formatCurrency,
    formatDateTime,
    formatDate,
    formatTime,
    formatReplyTimestamp,
  }), [locale, updateLocale, t, formatNumber, formatCurrency, formatDateTime, formatDate, formatTime, formatReplyTimestamp])
}
