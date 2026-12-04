import { randomUUID } from 'node:crypto'
import { envApiKeyAuth } from '@earendil-works/pi-ai'
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { openAIResponsesApi } from '@earendil-works/pi-ai/api/openai-responses.lazy'
import { createProvider } from '@earendil-works/pi-ai/models'
import type { CredentialStore } from '@earendil-works/pi-ai'
import { builtinModels } from '@earendil-works/pi-ai/providers/all'
import type { AuxiliaryModelKind, AuxiliaryModelInput, AuxiliaryModelSettings, CustomProviderInput, ModelChoice, ModelSettings, ProviderField } from '../protocol/index.ts'
import type { PreferenceStore } from './preferences.ts'
import { loadLocalQwen, qwenDefault, qwenLocalId } from './local-qwen.ts'

const secondaryFields: Record<string, ProviderField[]> = {
  'cloudflare-workers-ai': [{ id: 'CLOUDFLARE_ACCOUNT_ID', label: 'Account ID' }],
  'cloudflare-ai-gateway': [{ id: 'CLOUDFLARE_ACCOUNT_ID', label: 'Account ID' }, { id: 'CLOUDFLARE_GATEWAY_ID', label: 'Gateway ID' }],
  'amazon-bedrock': [{ id: 'AWS_PROFILE', label: 'AWS profile' }],
  'google-vertex': [
    { id: 'GOOGLE_CLOUD_PROJECT', label: 'Google Cloud project' },
    { id: 'GOOGLE_CLOUD_LOCATION', label: 'Location' },
    { id: 'GOOGLE_APPLICATION_CREDENTIALS', label: 'Credentials file path' },
  ],
}

const customAdapters = {
  'openai-completions': { api: openAICompletionsApi, suffix: '/chat/completions' },
  'openai-responses': { api: openAIResponsesApi, suffix: '/responses' },
  'anthropic-messages': { api: anthropicMessagesApi, suffix: '/v1/messages' },
}

function customProvider(id: string, config: Omit<CustomProviderInput, 'key'>) {
  const { api, headers, name } = config
  const url = new URL(config.baseUrl)
  const adapter = customAdapters[api]
  const { suffix } = adapter
  const path = url.pathname.replace(/\/+$/, '')
  const baseUrl = url.origin + (path.endsWith(suffix) ? path.slice(0, -suffix.length) : path)
  const keyAuth = envApiKeyAuth('API key', [])
  return createProvider({
    id, name, baseUrl,
    api: adapter.api(),
    auth: {
      apiKey: {
        ...keyAuth,
        async resolve(input) {
          input.signal.throwIfAborted()
          const key = input.credential?.key
          const authHeader = api === 'anthropic-messages' ? 'x-api-key' : 'authorization'
          // Satisfy the SDK's auth check and suppress its default auth header for keyless endpoints.
          return {
            auth: { apiKey: key || 'unused', headers: key ? headers : { [authHeader]: null, ...headers } },
            source: 'custom provider',
          }
        },
      },
    },
    models: config.models.map(model => ({
      ...model, provider: id, baseUrl, api, reasoning: false, input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    })),
  })
}

export async function configureModels(store: PreferenceStore) {
  const credentials: CredentialStore = {
    async read(id, options) {
      options?.signal?.throwIfAborted()
      return Object.hasOwn(store.read().credentials, id) ? store.read().credentials[id] : undefined
    },
    async list(options) {
      options?.signal?.throwIfAborted()
      return Object.entries(store.read().credentials).map(([providerId, c]) => ({ providerId, type: c.type }))
    },
    async modify(id, change, options) {
      return store.update(async draft => {
        options?.signal?.throwIfAborted()
        const current = Object.hasOwn(draft.credentials, id) ? draft.credentials[id] : undefined
        const next = await change(current)
        options?.signal?.throwIfAborted()
        if (next) draft.credentials[id] = next
        return next ?? current
      })
    },
    async delete(id, options) {
      await store.update(draft => { options?.signal?.throwIfAborted(); delete draft.credentials[id] })
    },
  }

  const models = builtinModels({ credentials })
  const localQwen = await loadLocalQwen()
  if (localQwen) models.setProvider(localQwen)
  for (const [id, config] of Object.entries(store.read().customProviders ?? {})) models.setProvider(customProvider(id, config))
  const preferred = process.env.PI_PROVIDER || (localQwen ? qwenLocalId : 'qwen-token-plan-cn')
  const defaults = new Map([['deepseek', 'deepseek-flash'], ['openai', 'gpt-5.4-mini']])
  const initial = {
    provider: preferred,
    modelId: process.env.PI_MODEL ?? defaults.get(preferred) ??
      ((preferred === qwenLocalId || preferred.startsWith('qwen-')) ? qwenDefault : models.getModels(preferred)[0]?.id ?? ''),
  }

  const managedProviders = (preferences = store.read()) => preferences.managedProviders ?? ['deepseek']
  const isCustom = (id: string, preferences = store.read()) => Object.hasOwn(preferences.customProviders ?? {}, id)
  function publicCustomConfig(id: string) {
    if (!isCustom(id)) return undefined
    const { api, baseUrl, models } = store.read().customProviders![id]
    return { api, baseUrl, models }
  }
  const enabled = (id: string, preferences = store.read()) => id === preferred || managedProviders(preferences).includes(id) ||
    preferences.defaultModel?.provider === id

  const keyFields = (id: string): ProviderField[] => {
    const auth = models.getProvider(id)?.auth.apiKey
    return !auth?.login ? [] : [
      { id: 'key', label: auth.name, secret: true }, ...(secondaryFields[id] ?? []),
    ]
  }
  async function configured(id: string) {
    return Boolean(await models.checkAuth(id).catch(() => undefined))
  }
  async function available(choice: ModelChoice) {
    return Boolean(models.getModel(choice.provider, choice.modelId)) && await configured(choice.provider)
  }
  async function current(): Promise<ModelChoice> {
    return store.read().defaultModel ?? initial
  }
  function auxiliaryCatalog(kind: AuxiliaryModelKind) {
    return models.getModelsOfType(kind).filter(model =>
      model.input.includes('text') && !isCustom(model.provider) && !/^openrouter\/auto(?:-|$)/.test(model.id))
  }
  function auxiliaryChoice(kind: AuxiliaryModelKind, choice?: ModelChoice) {
    return auxiliaryCatalog(kind).find(model => model.provider === choice?.provider && model.id === choice.modelId)
  }
  function auxiliarySettings(kind: AuxiliaryModelKind, auth: (id: string) => boolean): AuxiliaryModelSettings {
    const input = store.read().auxiliaryModels?.[kind] ?? { enabled: false }
    const status = !input.enabled ? 'disabled' : !input.choice ? 'unconfigured'
      : !auxiliaryChoice(kind, input.choice) ? 'unavailable' : !auth(input.choice.provider) ? 'needs-credentials' : 'ready'
    return { ...input, status, options: auxiliaryCatalog(kind).map(({ provider, id, name }) => ({ provider, modelId: id, name })) }
  }
  return {
    models, current, available,
    auxiliary: (kind: AuxiliaryModelKind) => store.read().auxiliaryModels?.[kind],
    auxiliaryChoice,
    async saveAuxiliary(kind: AuxiliaryModelKind, input: AuxiliaryModelInput) {
      if (input.choice && !auxiliaryChoice(kind, input.choice)) return false
      await store.update(draft => { (draft.auxiliaryModels ??= {})[kind] = input })
      return true
    },
    label(choice: ModelChoice) {
      return models.getModel(choice.provider, choice.modelId)?.name ?? choice.modelId
    },
    async settings(): Promise<ModelSettings> {
      const providers = await Promise.all(models.getProviders().map(async provider => ({
        id: provider.id,
        name: provider.name ?? provider.id,
        configured: await configured(provider.id),
        enabled: enabled(provider.id),
        custom: publicCustomConfig(provider.id),
        stored: Object.hasOwn(store.read().credentials, provider.id),
        fields: keyFields(provider.id),
        models: models.getModels(provider.id).map(model => ({ id: model.id, name: model.name })),
      })))
      const configuredProviders = new Set(providers.filter(provider => provider.configured).map(provider => provider.id))
      const hasAuth = (id: string) => configuredProviders.has(id)
      return { selected: await current(), managedProviders: managedProviders(),
        auxiliary: { image: auxiliarySettings('image', hasAuth), classifier: auxiliarySettings('classifier', hasAuth) }, providers: providers.sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred) || a.name.localeCompare(b.name)) }
    },
    async configure(id: string, fields: Record<string, string>, add = false) {
      const allowed = keyFields(id)
      const custom = isCustom(id)
      if (!models.getProvider(id) || Object.keys(fields).some(name => !allowed.some(field => field.id === name))) return false
      return store.update(draft => {
        if (custom && !isCustom(id, draft)) return false
        if (Object.keys(fields).length) {
          const current = Object.hasOwn(draft.credentials, id) ? draft.credentials[id] : undefined
          const previous = current?.type === 'api_key' ? current : undefined
          const { key, ...env } = fields
          draft.credentials[id] = { type: 'api_key', key: key || previous?.key, env: { ...previous?.env, ...env } }
        }
        if (add || Object.keys(fields).length) draft.managedProviders = [...new Set([...managedProviders(draft), id])]
        return true
      })
    },
    remove: credentials.delete,
    async addCustom({ key, ...config }: CustomProviderInput) {
      const id = `custom-${randomUUID()}`
      const provider = customProvider(id, config)
      await store.update(draft => {
        (draft.customProviders ??= {})[id] = config
        draft.managedProviders = [...managedProviders(draft), id]
        if (key) draft.credentials[id] = { type: 'api_key', key }
      })
      models.setProvider(provider)
    },
    async updateCustom(id: string, { key, headers, ...config }: CustomProviderInput) {
      const provider = await store.update(draft => {
        if (!isCustom(id, draft)) return undefined
        const configs = draft.customProviders!
        const next = { ...config, headers: headers ?? configs[id].headers }
        const registered = customProvider(id, next)
        configs[id] = next
        if (key) draft.credentials[id] = { type: 'api_key', key }
        if (draft.defaultModel?.provider === id && !next.models.some(model => model.id === draft.defaultModel?.modelId)) {
          draft.defaultModel = { provider: id, modelId: next.models[0].id }
        }
        return registered
      })
      if (!provider) return false
      models.setProvider(provider)
      return true
    },
    async deleteCustom(id: string) {
      if (!isCustom(id)) return false
      await store.update(draft => {
        delete draft.customProviders?.[id]
        delete draft.credentials[id]
        draft.managedProviders = managedProviders(draft).filter(item => item !== id)
        if (draft.defaultModel?.provider === id) delete draft.defaultModel
      })
      models.deleteProvider(id)
      return true
    },
    async unlist(id: string) {
      if (id === 'deepseek' || isCustom(id)) return
      await store.update(draft => {
        draft.managedProviders = managedProviders(draft).filter(item => item !== id)
        if (draft.defaultModel?.provider === id && id !== preferred) delete draft.defaultModel
      })
    },
    async refresh(id: string) {
      if (!models.getProvider(id) || !await configured(id)) return false
      const result = await models.refresh({ providers: [id], allowNetwork: true, force: true, signal: AbortSignal.timeout(12_000) })
      return !result.aborted && result.errors.size === 0
    },
    async select(choice: ModelChoice) {
      if (!enabled(choice.provider) || !await available(choice)) return false
      return store.update(draft => {
        if (!enabled(choice.provider, draft)) return false
        draft.defaultModel = choice
        return true
      })
    },
  }
}
export type ModelManager = Awaited<ReturnType<typeof configureModels>>
