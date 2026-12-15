import { randomBytes } from 'node:crypto'
import type {
  AttributeValue, SpanAttributes, SpanLink, SpanOptions, SpanStatus,
  TelemetryCarrier, TelemetryContext, TelemetryPropagation, TelemetrySpan,
} from '@earendil-works/pi-telemetry'
import { DEFAULT_TELEMETRY_SETTINGS } from '../protocol/index.ts'
import type { TelemetrySettings } from '../protocol/index.ts'
import type { StoredTelemetrySettings } from './preferences.ts'
import { redactTextFields, sensitiveField } from './redaction.ts'

export type ResolvedTelemetryConfig = {
  enabled: boolean
  endpoint: string
  serviceName: string
  headers: Record<string, string>
}

function parseOtlpHeaders(raw: string | undefined): Record<string, string> {
  if (!raw?.trim()) return {}
  const headers: Record<string, string> = {}
  for (const pair of raw.split(',')) {
    const eq = pair.indexOf('=')
    if (eq <= 0) continue
    const key = pair.slice(0, eq).trim()
    const value = pair.slice(eq + 1).trim()
    if (key && value) headers[key] = decodeURIComponent(value)
  }
  return headers
}

export function resolveTelemetryConfig(stored?: StoredTelemetrySettings): ResolvedTelemetryConfig {
  const envEndpoint = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?.trim()
    || process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim()
    || ''
  const envService = process.env.OTEL_SERVICE_NAME?.trim() || DEFAULT_TELEMETRY_SETTINGS.serviceName
  const envHeaders = parseOtlpHeaders(process.env.OTEL_EXPORTER_OTLP_HEADERS)

  if (stored) {
    const endpoint = stored.otlpEndpoint.trim() || envEndpoint
    return {
      enabled: Boolean(stored.otlpEnabled && endpoint),
      endpoint,
      serviceName: stored.serviceName.trim() || envService,
      headers: { ...envHeaders, ...stored.headers },
    }
  }

  return {
    enabled: Boolean(envEndpoint),
    endpoint: envEndpoint,
    serviceName: envService,
    headers: envHeaders,
  }
}

export function publicTelemetrySettings(stored?: StoredTelemetrySettings): TelemetrySettings {
  const envEndpoint = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?.trim()
    || process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim()
    || ''
  const envHeaders = parseOtlpHeaders(process.env.OTEL_EXPORTER_OTLP_HEADERS)
  if (stored) {
    return {
      otlpEnabled: Boolean(stored.otlpEnabled),
      otlpEndpoint: stored.otlpEndpoint,
      serviceName: stored.serviceName || DEFAULT_TELEMETRY_SETTINGS.serviceName,
      hasHeaders: Object.keys(stored.headers ?? {}).length > 0 || Object.keys(envHeaders).length > 0,
    }
  }
  return {
    otlpEnabled: Boolean(envEndpoint),
    otlpEndpoint: envEndpoint,
    serviceName: process.env.OTEL_SERVICE_NAME?.trim() || DEFAULT_TELEMETRY_SETTINGS.serviceName,
    hasHeaders: Object.keys(envHeaders).length > 0,
  }
}

type OtlpAnyValue =
  | { stringValue: string }
  | { intValue: string }
  | { doubleValue: number }
  | { boolValue: boolean }
  | { arrayValue: { values: OtlpAnyValue[] } }

type OtlpKeyValue = { key: string; value: OtlpAnyValue }

type OtlpSpanRecord = {
  traceId: string
  spanId: string
  parentSpanId?: string
  name: string
  kind: number
  startTimeUnixNano: string
  endTimeUnixNano: string
  attributes: OtlpKeyValue[]
  events: { name: string; timeUnixNano: string; attributes: OtlpKeyValue[] }[]
  status: { code: number; message?: string }
}

function toOtlpValue(key: string, value: AttributeValue): OtlpAnyValue {
  if (typeof value === 'string') {
    const safe = sensitiveField.test(key) ? '***' : redactTextFields(value)
    return { stringValue: safe }
  }
  if (typeof value === 'boolean') return { boolValue: value }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value }
  }
  return {
    arrayValue: {
      values: value.map(item => toOtlpValue(key, item)),
    },
  }
}

function toOtlpAttributes(attrs: SpanAttributes | undefined): OtlpKeyValue[] {
  if (!attrs) return []
  const result: OtlpKeyValue[] = []
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined) continue
    result.push({ key, value: toOtlpValue(key, value) })
  }
  return result
}

function msToUnixNano(ms: number): string {
  return String(BigInt(Math.round(ms)) * 1_000_000n)
}

function normalizeTracesUrl(endpoint: string): string {
  const trimmed = endpoint.trim().replace(/\/+$/, '')
  return trimmed.endsWith('/v1/traces') ? trimmed : `${trimmed}/v1/traces`
}

function randomHex(bytes: number): string {
  return randomBytes(bytes).toString('hex')
}

const TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/

export function createOtlpTelemetry(readStored: () => StoredTelemetrySettings | undefined) {
  let queue: OtlpSpanRecord[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let flushing: Promise<void> = Promise.resolve()
  const contextIds = new WeakMap<TelemetryContext, { traceId: string; spanId: string }>()

  async function flushNow(): Promise<void> {
    if (timer) {
      clearTimeout(timer)
      timer = undefined
    }
    if (!queue.length) return
    const batch = queue
    queue = []
    const config = resolveTelemetryConfig(readStored())
    if (!config.enabled || !config.endpoint) return

    const payload = {
      resourceSpans: [{
        resource: {
          attributes: [
            { key: 'service.name', value: { stringValue: config.serviceName } },
          ],
        },
        scopeSpans: [{
          scope: { name: 'ohmyagent', version: '0.2.0' },
          spans: batch,
        }],
      }],
    }

    try {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 5_000)
      try {
        await fetch(normalizeTracesUrl(config.endpoint), {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...config.headers,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        })
      } finally {
        clearTimeout(timeout)
      }
    } catch {
      // OTLP export failures are strictly non-blocking so chat runs are never affected.
    }
  }

  function enqueue(span: OtlpSpanRecord) {
    queue.push(span)
    if (queue.length >= 32) {
      flushing = flushing.then(() => flushNow())
      return
    }
    if (!timer) {
      timer = setTimeout(() => {
        flushing = flushing.then(() => flushNow())
      }, 150)
      timer.unref?.()
    }
  }

  const propagation: TelemetryPropagation = {
    inject(ctx: TelemetryContext): TelemetryCarrier | undefined {
      const ids = contextIds.get(ctx)
      if (!ids) return undefined
      return { traceparent: `00-${ids.traceId}-${ids.spanId}-01` }
    },
    extract(carrier: TelemetryCarrier | undefined): TelemetryContext {
      const raw = carrier?.traceparent
      const match = typeof raw === 'string' ? TRACEPARENT_RE.exec(raw.trim()) : null
      if (!match) return rootContext
      return makeContext(match[1], match[2])
    },
  }

  function makeContext(parentTraceId?: string, parentSpanId?: string): TelemetryContext {
    const ctxObj: TelemetryContext = {
      propagation,
      async startSpan<T>(options: SpanOptions, callback: (span: TelemetrySpan) => T | Promise<T>): Promise<T> {
        const config = resolveTelemetryConfig(readStored())
        if (!config.enabled) {
          const noopSpan: TelemetrySpan = {
            propagation,
            startSpan: (childOpts, childCb) => ctxObj.startSpan(childOpts, childCb),
            addLink: () => {},
            addEvent: () => {},
            setAttributes: () => {},
            setStatus: () => {},
          }
          return await callback(noopSpan)
        }

        const traceId = parentTraceId ?? randomHex(16)
        const spanId = randomHex(8)
        const startedMs = Date.now()
        const attributes: SpanAttributes = { ...options.attributes }
        const events: { name: string; timeUnixNano: string; attributes: OtlpKeyValue[] }[] = []
        let status: SpanStatus = { status: 'ok' }

        const childContext = makeContext(traceId, spanId)
        const spanObj: TelemetrySpan = {
          propagation,
          startSpan: (childOpts, childCb) => childContext.startSpan(childOpts, childCb),
          addLink: (_link: SpanLink) => {},
          addEvent: (name: string, eventAttrs?: SpanAttributes) => {
            events.push({
              name,
              timeUnixNano: msToUnixNano(Date.now()),
              attributes: toOtlpAttributes(eventAttrs),
            })
          },
          setAttributes: (next: SpanAttributes) => {
            Object.assign(attributes, next)
          },
          setStatus: (next: SpanStatus) => {
            status = next
          },
        }
        contextIds.set(spanObj, { traceId, spanId })

        try {
          return await callback(spanObj)
        } catch (error) {
          status = {
            status: 'error',
            error: {
              name: error instanceof Error ? error.name : 'Error',
              message: error instanceof Error ? error.message : String(error),
            },
          }
          throw error
        } finally {
          const endedMs = Math.max(startedMs, Date.now())
          enqueue({
            traceId,
            spanId,
            ...(parentSpanId ? { parentSpanId } : {}),
            name: options.name,
            kind: 1,
            startTimeUnixNano: msToUnixNano(startedMs),
            endTimeUnixNano: msToUnixNano(endedMs),
            attributes: toOtlpAttributes(attributes),
            events,
            status: status.status === 'error'
              ? { code: 2, message: status.error?.message ? redactTextFields(status.error.message) : 'error' }
              : { code: 1 },
          })
        }
      },
    }
    if (parentTraceId && parentSpanId) {
      contextIds.set(ctxObj, { traceId: parentTraceId, spanId: parentSpanId })
    }
    return ctxObj
  }

  const rootContext = makeContext()

  return {
    context: rootContext,
    flush: async () => {
      flushing = flushing.then(() => flushNow())
      await flushing
    },
    close: async () => {
      flushing = flushing.then(() => flushNow())
      await flushing
    },
  }
}
