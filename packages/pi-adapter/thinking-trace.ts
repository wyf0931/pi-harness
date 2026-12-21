import { defineExtension, GenerationTask, hook } from '@earendil-works/pi-durable'
import type { TaskId } from '@earendil-works/pi-durable'

function field(value: unknown, key: string): unknown {
  return value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined
}

// Pi records the requested level. Capture only the explicit provider effort in
// the actual outbound request for APIs that do not attach it to their reply.
export function thinkingTraceExtension() {
  const efforts = new Map<TaskId, { value: string; cleanup: () => void }>()
  function clear(task: TaskId) {
    efforts.get(task)?.cleanup()
    efforts.delete(task)
  }
  return defineExtension({
    name: 'thinking-trace',
    hooks: [hook(GenerationTask, {
      beforeProviderRequest({ payload }, api, context) {
        clear(api.taskId)
        const config = field(payload, 'config') ?? field(payload, 'generationConfig')
        const value = field(payload, 'reasoning_effort')
          ?? field(field(payload, 'reasoning'), 'effort')
          ?? field(field(payload, 'output_config'), 'effort')
          ?? field(field(config, 'thinkingConfig'), 'thinkingLevel')
          ?? field(payload, 'thinking')
        if (typeof value === 'string' && value.length <= 64) {
          const abort = () => clear(api.taskId)
          context.abortSignal?.addEventListener('abort', abort, { once: true })
          efforts.set(api.taskId, { value, cleanup: () => context.abortSignal?.removeEventListener('abort', abort) })
        }
      },
      afterResponse(message, api) {
        const effort = efforts.get(api.taskId)
        if (effort && message.providerThinkingLevel === undefined) message.providerThinkingLevel = effort.value
        clear(api.taskId)
      },
    })],
  })
}
