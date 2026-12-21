import type { Message } from '@earendil-works/pi-ai'
import { estimateMessageTokens, estimateTextTokens } from '@earendil-works/pi-ai/utils/estimate'
import { getCurrentSystemPrompt, getCurrentTools } from '@earendil-works/pi-ai/utils/transcript'
import type { ContextUsage } from '../protocol/index.ts'

function safeJsonStringify(value: unknown) {
  try {
    return JSON.stringify(value) ?? 'undefined'
  } catch {
    return '[unserializable]'
  }
}

function positiveWindow(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined
}

/**
 * Estimate one conversation's current context from Pi Durable's active model
 * context. The system prompt and tools are replayed from system messages;
 * every other message is estimated with Pi AI's message estimator. The total
 * is the exact sum of the three groups so callers can show a consistent
 * breakdown.
 */
export function estimateContextUsage(messages: readonly Message[], contextWindow?: number, model?: { provider: string; modelId: string }): ContextUsage {
  const transcript = messages as readonly { role: string }[]
  const systemPrompt = estimateTextTokens(getCurrentSystemPrompt(transcript))
  const tools = getCurrentTools(transcript)
  const toolTokens = tools.length > 0 ? estimateTextTokens(safeJsonStringify(tools)) : 0
  let conversationTokens = 0
  for (const message of messages) {
    if (message.role === 'system') continue
    conversationTokens += estimateMessageTokens(message)
  }
  const window = positiveWindow(contextWindow)
  return {
    totalTokens: systemPrompt + toolTokens + conversationTokens,
    ...(window !== undefined ? { contextWindow: window } : {}),
    ...(model ? { model: { provider: model.provider, modelId: model.modelId } } : {}),
    systemPrompt,
    tools: toolTokens,
    messages: conversationTokens,
  }
}
