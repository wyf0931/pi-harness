import type { AssistantMessage, AssistantMessageEvent, AssistantMessageEventStream, Models } from '@earendil-works/pi-ai'

type TimedAssistantMessage = AssistantMessage & { firstTokenMs?: number }

const firstTokenField = 'firstTokenMs'

function isContentEvent(event: AssistantMessageEvent) {
  return event.type !== 'start' && event.type !== 'done' && event.type !== 'error'
}

function recordFirstToken(message: AssistantMessage, elapsedMs: number) {
  const measured = Math.max(0, Math.round(elapsedMs))
  ;(message as TimedAssistantMessage)[firstTokenField] = measured
}

function measureStream(stream: AssistantMessageEventStream, startedAt: number): AssistantMessageEventStream {
  const push = stream.push.bind(stream)
  let firstTokenAt: number | undefined
  stream.push = event => {
    if (firstTokenAt === undefined && isContentEvent(event)) firstTokenAt = performance.now()
    if (firstTokenAt !== undefined && (event.type === 'done' || event.type === 'error')) {
      recordFirstToken(event.type === 'done' ? event.message : event.error, firstTokenAt - startedAt)
    }
    push(event)
  }
  return stream
}

/** Read the persisted first-token latency attached by this Host. */
export function firstTokenMsOf(message: AssistantMessage): number | undefined {
  const value = (message as TimedAssistantMessage)[firstTokenField]
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/**
 * Observe every provider stream the Harness starts and persist the time from
 * request start until the first content event on the terminal assistant
 * message (`firstTokenMs`). Pi AI already records total `durationMs`; the
 * first-token measurement is additive and only present when a real streaming
 * event arrived, so non-streaming, deferred, legacy, or error-without-token
 * responses stay unmeasured.
 */
export function trackModelTiming(models: Models): Models {
  return new Proxy(models, {
    get(target, prop, receiver) {
      if (prop === 'streamSimple') {
        const call: Models['streamSimple'] = (model, context, options) => {
          const startedAt = performance.now()
          return measureStream(target.streamSimple(model, context, options), startedAt)
        }
        return call
      }
      const value = Reflect.get(target, prop, receiver)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}
