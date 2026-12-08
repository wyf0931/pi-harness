import type { Context } from '@earendil-works/chord/context'
import type { Usage } from '@earendil-works/pi-ai'
import { defineExtension, defineTool } from '@earendil-works/pi-durable'
import type { AgentState, ToolExecutionApi, ToolExecutionResult } from '@earendil-works/pi-durable'
import { obj, str, unknown } from '@earendil-works/pi-schema'
import { z } from 'zod'
import type { AuxiliaryModelKind, ModelChoice } from '../protocol/index.ts'
import { imageExtensions, imageMime } from './chat-uploads.ts'
import type { ModelManager } from './models.ts'
import { AuxiliaryModelEntry, GeneratedImageEntry } from './runs.ts'

export const auxiliaryTools = { image: 'generate_image', classifier: 'classify_text' } as const
const extensions = { image: 'profile-image-generation', classifier: 'profile-decision-model' } as const

export function hasAuxiliaryModels(agent: AgentState | undefined) {
  const selection = agent?.extensions
  const names = Array.isArray(selection) ? selection : selection?.add
  return names?.some(name => name === extensions.image || name === extensions.classifier) ?? false
}

const capability = { image: 'Image generation', classifier: 'Decision model' }
const requestTimeoutMs = 60_000
const maxImageBytes = 12 * 1024 * 1024
const instructions = z.string().trim().min(1).max(2000)
const questions = z.record(z.string().min(1).max(80), z.discriminatedUnion('type', [
  z.object({ type: z.literal('choice'), instructions, criteria: z.record(z.string().min(1).max(80), instructions)
    .refine(value => Object.keys(value).length >= 2 && Object.keys(value).length <= 20) }),
  z.object({ type: z.literal('score'), instructions, criteria: z.array(instructions).min(2).max(20) }),
  z.object({ type: z.literal('bool'), instructions, criteria: z.object({ true: instructions, false: instructions }) }),
])).refine(value => Object.keys(value).length >= 1 && Object.keys(value).length <= 12)
const classifierInput = z.object({ state: z.record(z.string(), z.json()), questions })

const failure = (text: string): ToolExecutionResult => ({
  isError: true, output: [{ type: 'text', text }], diagnostics: [{ severity: 'error', code: 'auxiliary_model', message: text }],
})

function providerFailure(message: string | undefined) {
  if (/\b40[13]\b|unauthorized|invalid api key|forbidden/i.test(message ?? '')) return 'Provider rejected the credentials or account permissions.'
  if (/\b404\b|model not found|unknown model/i.test(message ?? '')) return 'The selected model is unavailable at the provider.'
  if (/\b429\b|rate.limit/i.test(message ?? '')) return 'Provider rate limit or quota exceeded.'
  return 'The provider request failed.'
}

export function createAuxiliaryModelExtensions(manager: ModelManager) {
  async function run(kind: AuxiliaryModelKind, api: ToolExecutionApi, context: Context,
    request: (signal: AbortSignal, choice: ModelChoice) => Promise<{
      result: ToolExecutionResult; status: 'succeeded' | 'failed' | 'stopped'; usage?: Usage
    }>): Promise<ToolExecutionResult> {
    const config = manager.auxiliary(kind)
    if (!config?.enabled) return failure(capability[kind] + ' is disabled in Settings → Models.')
    if (!config.choice) return failure('Choose a model in Settings → Models.')
    const { provider, modelId } = config.choice
    if (!manager.auxiliaryChoice(kind, config.choice)) return failure('The selected model is unavailable in the provider catalog.')
    const timeout = AbortSignal.timeout(requestTimeoutMs)
    const signal = context.abortSignal ? AbortSignal.any([context.abortSignal, timeout]) : timeout
    const at = api.now()
    const authorized = await api.models.checkAuth(provider, { signal }).catch(() => undefined)
    if (signal.aborted) return failure(timeout.aborted ? 'The provider request timed out.' : 'The request was cancelled.')
    if (!authorized) return failure('Configure the provider credentials in Settings → Models.')
    if (manager.auxiliary(kind) !== config) {
      const current = manager.auxiliary(kind)
      if (!current?.enabled || current.choice?.provider !== provider || current.choice.modelId !== modelId) {
        return failure('The model configuration changed. Try again.')
      }
    }
    let outcome: Awaited<ReturnType<typeof request>>
    try {
      outcome = await request(signal, config.choice)
    } catch {
      outcome = { status: 'failed', result: failure('The model request could not be completed.') }
    }
    if (signal.aborted) {
      outcome = { ...outcome, status: timeout.aborted ? 'failed' : 'stopped',
        result: failure(timeout.aborted ? 'The provider request timed out.' : 'The request was cancelled.') }
    }
    if (!context.abortSignal?.aborted) await api.commit(tx => tx.appendEntry(AuxiliaryModelEntry, api.conversationId, {
      data: { kind, provider, model: modelId, at, durationMs: api.now() - at, status: outcome.status,
        totalTokens: outcome.usage?.totalTokens, cost: outcome.usage?.cost.total,
        billed: outcome.usage?.cost.totalFromProvider },
    }), context)
    return { ...outcome.result, ...(outcome.usage ? { usage: outcome.usage } : {}) }
  }

  const image = defineTool({
    name: auxiliaryTools.image,
    description: 'Generate a chat image from a text prompt using the model selected in Settings. Sends the prompt to that provider and saves the result to Chat files and Library. Use on request.',
    parameters: obj({ prompt: str({ minLength: 1, maxLength: 8000 }) }),
    structuredOutputSchema: unknown(),
    callers: ['tools'],
    replay: 'unsafe',
    execute: ({ prompt }, api, context) => run('image', api, context, async (signal, choice) => {
      const model = api.models.getModelOfType('image', choice.provider, choice.modelId)!
      const { output, stopReason, errorMessage, usage } = await api.models.generateImages(model, {
        input: [{ type: 'text', text: prompt }],
      }, { signal, maxRetries: 0 })
      if (stopReason !== 'stop' || signal.aborted) return { status: 'failed', usage, result: failure(providerFailure(errorMessage)) }
      const images = output.filter(block => block.type === 'image')
      if (!images.length || images.length > 4 || images.reduce((size, block) => size + block.data.length, 0) > maxImageBytes * 4 / 3 + 8) {
        return { status: 'failed', usage, result: failure('The provider returned no supported images or exceeded the image size limit.') }
      }
      const attachments = images.map(block => {
        const bytes = Buffer.from(block.data, 'base64')
        const mime = imageMime(bytes)
        const extension = mime && imageExtensions.get(mime)
        return extension && mime ? {
          title: 'Generated image.' + extension, mime, data: bytes.toString('base64'), size: bytes.length, at: api.now(),
        } : undefined
      })
      const files = attachments.filter(file => file !== undefined)
      if (files.length !== images.length) {
        return { status: 'failed', usage, result: failure('The provider returned an unsupported image format.') }
      }
      const saved = await api.commit(async tx => {
        const artifacts = []
        for (const file of files) {
          const entry = await tx.appendEntry(GeneratedImageEntry, api.conversationId, { data: file })
          artifacts.push({ id: entry.id, title: file.title })
        }
        return artifacts
      }, context)
      return { status: 'succeeded', usage, result: {
        output: [{ type: 'text', text: 'Generated images saved to the chat.' }],
        structuredOutput: { ...choice, artifacts: saved },
      } }
    }),
  })
  const classifier = defineTool({
    name: auxiliaryTools.classifier,
    description: 'Use the configured decision model for text classification when requested. Pass a state object and questions keyed by ID. Each question takes instructions and type: choice with a label-to-meaning criteria object, score with an ordered criteria array, or bool with true and false meanings. Returns estimates, not facts. Sends state and questions to the provider.',
    parameters: obj({ state: unknown(), questions: unknown() }),
    structuredOutputSchema: unknown(),
    callers: ['tools'],
    replay: 'unsafe',
    execute: async (input, api, context) => {
      const checked = classifierInput.safeParse(input)
      if (!checked.success || JSON.stringify(checked.data).length > 32_000) return failure('Provide a JSON state object and valid choice, score, or bool questions.')
      return run('classifier', api, context, async (signal, choice) => {
        const model = api.models.getModelOfType('classifier', choice.provider, choice.modelId)!
        const { answers, stopReason, errorMessage, usage } = await api.models.classify(model, checked.data, { signal, maxRetries: 0 })
        if (stopReason !== 'stop' || signal.aborted) return { status: 'failed', usage, result: failure(providerFailure(errorMessage)) }
        return { status: 'succeeded', usage, result: {
          output: [{ type: 'text', text: 'Decision model returned estimated answers.' }],
          structuredOutput: { ...choice, answers: JSON.parse(JSON.stringify(answers)),
            ...(usage ? { totalTokens: usage.totalTokens, cost: usage.cost.total,
              providerReportedCost: usage.cost.totalFromProvider === true } : {}) },
        } }
      })
    },
  })
  return {
    image: defineExtension({ name: extensions.image, tools: [image] }),
    classifier: defineExtension({ name: extensions.classifier, tools: [classifier] }),
  }
}
