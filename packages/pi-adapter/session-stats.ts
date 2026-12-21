import type { EntryRecord } from '@earendil-works/pi-durable'
import type { SessionStats } from '../protocol/index.ts'
import { firstTokenMsOf } from './model-timing.ts'
import { AuxiliaryModelEntry } from './runs.ts'


function metric(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}

function measured(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/**
 * Aggregate cumulative conversation statistics from persisted entries. Only
 * main-conversation model responses, auxiliary model entries, and tool results
 * are counted: `turns` is user messages, `steps` is assistant model responses
 * (plus auxiliary model entries) and tool calls (including nested calls and
 * result-only tool results, matching Trace's model/tool steps),
 * `modelDurationMs` sums recorded model durations, and `toolDurationMs` sums
 * recorded tool and nested-call durations. TTFT averages responses with a
 * measured first-token time. TPS divides recorded output tokens by recorded
 * model duration for responses that have both. Unmeasured values are omitted
 * rather than zeroed.
 */
export function projectSessionStats(entries: readonly EntryRecord[]): SessionStats | undefined {
  let turns = 0
  let steps = 0
  let modelSteps = 0
  let modelDurations = 0
  let modelTimed = false
  let toolSteps = 0
  let toolDurations = 0
  let toolTimed = false
  let ttftTotal = 0
  let ttftCount = 0
  let tpsOutput = 0
  let tpsDuration = 0
  const knownToolCalls = new Set<string>()
  for (const entry of entries) {
    if (AuxiliaryModelEntry.is(entry) && entry.data) {
      steps += 1
      modelSteps += 1
      const duration = measured(entry.data.durationMs)
      if (duration !== undefined) {
        modelDurations += duration
        modelTimed = true
      }
      continue
    }
    for (const message of entry.model ?? []) {
      if (message.role === 'user') {
        turns += 1
        continue
      }
      if (message.role === 'assistant') {
        steps += 1
        modelSteps += 1
        for (const part of message.content) {
          if (part.type !== 'toolCall') continue
          knownToolCalls.add(part.id)
          steps += 1
          toolSteps += 1
        }
        const duration = measured(message.durationMs)
        if (duration !== undefined) {
          modelDurations += duration
          modelTimed = true
        }
        const output = metric(message.usage?.output)
        if (duration !== undefined && duration > 0 && output > 0) {
          tpsOutput += output
          tpsDuration += duration
        }
        const ttft = firstTokenMsOf(message)
        if (ttft !== undefined) {
          ttftTotal += ttft
          ttftCount += 1
        }
        continue
      }
      if (message.role === 'toolResult') {
        if (!knownToolCalls.has(message.toolCallId)) {
          steps += 1
          toolSteps += 1
        }
        const duration = measured(message.durationMs)
        if (duration !== undefined) {
          toolDurations += duration
          toolTimed = true
        }
        for (const nested of message.nestedCalls?.calls ?? []) {
          steps += 1
          toolSteps += 1
          const nestedDuration = measured(nested.durationMs)
          if (nestedDuration !== undefined) {
            toolDurations += nestedDuration
            toolTimed = true
          }
        }
      }
    }
  }
  if (turns === 0 && steps === 0) return undefined
  return {
    turns,
    steps,
    ...(modelSteps === 0 ? { modelDurationMs: 0 } : modelTimed ? { modelDurationMs: modelDurations } : {}),
    ...(toolSteps === 0 ? { toolDurationMs: 0 } : toolTimed ? { toolDurationMs: toolDurations } : {}),
    ...(ttftCount > 0 ? { ttftMs: ttftTotal / ttftCount } : {}),
    ...(tpsDuration > 0 ? { tps: tpsOutput / (tpsDuration / 1000) } : {}),
  }
}
