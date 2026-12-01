import { createModels } from '@earendil-works/pi-ai/models'
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek'
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai'
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'

export function configureModels() {
  const models = createModels()
  const demo = fauxProvider({ tokensPerSecond: 28 })
  const respond: FauxResponseFactory = ({ messages }) => {
    demo.appendResponses([respond])
    return messages.at(-1)?.role === 'toolResult'
      ? fauxAssistantMessage('The workspace inspection is complete. Open the tool result above to see the files it found. This demo exercises streaming and saved history locally. With a model API key configured, new sessions can answer your own coding questions.')
      : fauxAssistantMessage(fauxToolCall('workspace_files', {}), { stopReason: 'toolUse' })
  }
  demo.setResponses([respond])
  models.setProvider(demo.provider)
  models.setProvider(deepseekProvider())
  models.setProvider(openaiProvider())

  const provider = process.env.PI_PROVIDER ?? (
    process.env.DEEPSEEK_API_KEY ? 'deepseek' : process.env.OPENAI_API_KEY ? 'openai' : 'faux'
  )
  const defaults: Record<string, string> = { deepseek: 'deepseek-flash', openai: 'gpt-5.4-mini', faux: 'faux-1' }
  const modelId = process.env.PI_MODEL ?? defaults[provider]
  const model = modelId && models.getModel(provider, modelId)
  if (!model || !modelId) throw new Error(`Unknown model: ${provider}/${modelId ?? ''}`)
  if ((provider === 'deepseek' && !process.env.DEEPSEEK_API_KEY) ||
      (provider === 'openai' && !process.env.OPENAI_API_KEY)) {
    throw new Error(`Missing API key for ${provider}`)
  }
  return { models, ref: { provider, modelId }, demo: provider === 'faux', label: model.name }
}
