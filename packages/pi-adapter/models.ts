import type { CredentialStore } from '@earendil-works/pi-ai'
import { builtinModels } from '@earendil-works/pi-ai/providers/all'
import type { ModelChoice, ModelSettings, ProviderField } from '../protocol/index.ts'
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
  const preferred = process.env.PI_PROVIDER || (localQwen ? qwenLocalId : 'qwen-token-plan-cn')
  const defaults = new Map([['deepseek', 'deepseek-flash'], ['openai', 'gpt-5.4-mini']])
  const initial = {
    provider: preferred,
    modelId: process.env.PI_MODEL ?? defaults.get(preferred) ??
      ((preferred === qwenLocalId || preferred.startsWith('qwen-')) ? qwenDefault : models.getModels(preferred)[0]?.id ?? ''),
  }

  const managedProviders = () => store.read().managedProviders ?? ['deepseek']
  const enabled = (id: string) => id === preferred || managedProviders().includes(id) ||
    store.read().defaultModel?.provider === id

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
  return {
    models, current, available,
    label(choice: ModelChoice) {
      return models.getModel(choice.provider, choice.modelId)?.name ?? choice.modelId
    },
    async settings(): Promise<ModelSettings> {
      const providers = await Promise.all(models.getProviders().map(async provider => ({
        id: provider.id,
        name: provider.name ?? provider.id,
        configured: await configured(provider.id),
        enabled: enabled(provider.id),
        stored: Object.hasOwn(store.read().credentials, provider.id),
        fields: keyFields(provider.id),
        models: models.getModels(provider.id).map(model => ({ id: model.id, name: model.name })),
      })))
      return { selected: await current(), managedProviders: managedProviders(), providers: providers.sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred) || a.name.localeCompare(b.name)) }
    },
    async configure(id: string, fields: Record<string, string>, add = false) {
      const allowed = keyFields(id)
      if (!models.getProvider(id) || Object.keys(fields).some(name => !allowed.some(field => field.id === name))) return false
      await store.update(draft => {
        if (Object.keys(fields).length) {
          const current = Object.hasOwn(draft.credentials, id) ? draft.credentials[id] : undefined
          const previous = current?.type === 'api_key' ? current : undefined
          const { key, ...env } = fields
          draft.credentials[id] = { type: 'api_key', key: key || previous?.key, env: { ...previous?.env, ...env } }
        }
        if (add || Object.keys(fields).length) draft.managedProviders = [...new Set([...(draft.managedProviders ?? ['deepseek']), id])]
      })
      return true
    },
    remove: credentials.delete,
    async unlist(id: string) {
      if (id === 'deepseek') return
      await store.update(draft => {
        draft.managedProviders = (draft.managedProviders ?? ['deepseek']).filter(item => item !== id)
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
      await store.update(draft => { draft.defaultModel = choice })
      return true
    },
  }
}
export type ModelManager = Awaited<ReturnType<typeof configureModels>>
