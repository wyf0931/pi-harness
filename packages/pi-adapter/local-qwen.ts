import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { envApiKeyAuth } from '@earendil-works/pi-ai'
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { createProvider } from '@earendil-works/pi-ai/models'
import { THINKING_LEVELS } from '../protocol/index.ts'
import type { Model } from '@earendil-works/pi-ai'

export const qwenLocalId = 'cc-switch-qianwenai-token-plan'
export const qwenDefault = 'qwen3.8-flash'
const profile = z.object({
  baseUrl: z.url({ protocol: /^https$/ }),
  api: z.enum(['anthropic-messages', 'openai-completions']),
  apiKey: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  models: z.array(z.object({
    id: z.string().min(1), name: z.string().min(1), reasoning: z.boolean().default(false),
    thinkingLevelMap: z.partialRecord(z.enum(THINKING_LEVELS), z.string().nullable()).optional(),
    input: z.array(z.enum(['text', 'image'])).default(['text']),
    contextWindow: z.number().positive(), maxTokens: z.number().positive(),
    cost: z.object({ input: z.number(), output: z.number(), cacheRead: z.number(), cacheWrite: z.number() }).optional(),
  })),
})

export async function loadLocalQwen() {
  const path = join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.pi', 'agent'), 'models.json')
  const file = await readFile(path, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return undefined
    throw error
  })
  if (!file) return undefined
  const parsed = profile.safeParse(JSON.parse(file).providers?.[qwenLocalId])
  if (!parsed.success) return undefined
  const config = parsed.data
  const url = new URL(config.baseUrl)
  if (url.username || url.password || url.search || url.hash) return undefined
  const api = config.api
  const auth = envApiKeyAuth('Qwen API key', [
    'QWEN_TOKEN_PLAN_TEAM_CN_API_KEY', 'QWEN_TOKEN_PLAN_CN_API_KEY', 'QWEN_API_KEY',
  ])
  const key = config.apiKey
  const localKey = key && !key.startsWith('!') ? (process.env[key] ?? (/^[A-Z][A-Z0-9_]+$/.test(key) ? undefined : key)) : undefined
  return createProvider({
    id: qwenLocalId, name: 'Qwen Token Plan · Local Pi', baseUrl: config.baseUrl,
    auth: {
      apiKey: {
        ...auth,
        resolve: input => auth.resolve({ ...input, credential: input.credential?.key ? input.credential :
          localKey ? { type: 'api_key', key: localKey } : input.credential }),
      },
    },
    models: config.models.map((model): Model<typeof api> => ({
      ...model, provider: qwenLocalId, baseUrl: config.baseUrl, api, headers: config.headers,
      cost: model.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    })),
    api: api === 'anthropic-messages' ? anthropicMessagesApi() : openAICompletionsApi(),
  })
}
