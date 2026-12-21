import { randomUUID } from 'node:crypto'
import { envApiKeyAuth } from '@earendil-works/pi-ai'
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { openAIResponsesApi } from '@earendil-works/pi-ai/api/openai-responses.lazy'
import { openrouterChatImagesApi } from '@earendil-works/pi-ai/api/openrouter-chat-images.lazy'
import { typesafeSystemOneApi } from '@earendil-works/pi-ai/api/typesafe-system-one.lazy'
import { createProvider, getSupportedThinkingLevels } from '@earendil-works/pi-ai/models'
import type { CredentialStore } from '@earendil-works/pi-ai'
import { builtinModels } from '@earendil-works/pi-ai/providers/all'
import { DEFAULT_STAGE_ROUTING, THINKING_LEVELS, nearestThinkingLevel } from '../protocol/index.ts'
import type {
  AuxiliaryModelKind, AuxiliaryModelInput, AuxiliaryModelSettings, CustomProviderApi, CustomProviderInput,
  FetchCustomModelsInput, FetchCustomModelsResult, FetchedCustomModel, ModelChoice, ModelInputModality,
  ModelSettings, ProfileStageRouting, ProviderField, StageRoutingConfig, StageRoutingOption, StageRoutingSettings,
  StageModelChoice, ThinkingLevel,
} from '../protocol/index.ts'
import type { Preferences, PreferenceStore } from './preferences.ts'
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

export type CustomModelFetchErrorCode =
  | 'invalid_path'
  | 'auth_failed'
  | 'timeout'
  | 'network_error'
  | 'http_error'
  | 'invalid_format'

export class CustomModelFetchError extends Error {
  readonly code: CustomModelFetchErrorCode
  readonly status?: number
  constructor(code: CustomModelFetchErrorCode, message: string, status?: number) {
    super(message)
    this.name = 'CustomModelFetchError'
    this.code = code
    this.status = status
  }
}

export function normalizeModelInput(input?: readonly ModelInputModality[]): ModelInputModality[] {
  return input?.includes('image') ? ['text', 'image'] : ['text']
}

function normalizeCustomBaseUrl(rawBaseUrl: string, api: CustomProviderApi) {
  const url = new URL(rawBaseUrl)
  const { suffix } = customAdapters[api]
  const path = url.pathname.replace(/\/+$/, '')
  return url.origin + (path.endsWith(suffix) ? path.slice(0, -suffix.length) : path)
}

export function resolveCustomModelsUrl(rawBaseUrl: string, api: CustomProviderApi, modelsPath?: string): URL {
  const normalized = normalizeCustomBaseUrl(rawBaseUrl, api)
  const base = new URL(normalized)
  const trimmedPath = modelsPath?.trim()
  if (trimmedPath) {
    if (trimmedPath.includes('://') || trimmedPath.startsWith('//') || /[\r\n\0?#]/.test(trimmedPath)) {
      throw new CustomModelFetchError('invalid_path', 'Models list path must be a relative path without query parameters or credentials.')
    }
    const resolved = trimmedPath.startsWith('/')
      ? new URL(trimmedPath, base.origin + '/')
      : new URL(trimmedPath, normalized.replace(/\/?$/, '/'))
    if (resolved.origin !== base.origin) {
      throw new CustomModelFetchError('invalid_path', 'Models list path must stay on the same origin as the endpoint URL.')
    }
    return resolved
  }
  if (api === 'anthropic-messages') {
    const cleanPath = base.pathname.replace(/\/+$/, '')
    return new URL(cleanPath.endsWith('/v1') ? `${normalized}/models` : `${normalized}/v1/models`)
  }
  return new URL(`${normalized}/models`)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined
}

function parseModalityArray(value: unknown): ModelInputModality[] | undefined {
  if (!Array.isArray(value)) return undefined
  const lower = value
    .filter((entry): entry is string => typeof entry === 'string')
    .map(entry => entry.trim().toLowerCase())
  if (!lower.length) return undefined
  if (lower.includes('image')) return ['text', 'image']
  if (lower.includes('text')) return ['text']
  return undefined
}

function parseCapabilityFlag(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value
  if (isRecord(value) && typeof value.supported === 'boolean') return value.supported
  return undefined
}

const visionIdPatterns = [
  /(?:^|[-_/:.\s])(?:vision|vl)(?:[-_/:.\s\d]|$)/i,
  /(?:^|[-_/:.\s])(?:gpt-4o|gpt-4\.1|gpt-4\.5|gpt-4-turbo|gpt-5|o1(?!-mini)|o3|o4-mini)(?:[-_/:.\s]|$)/i,
  /(?:^|[-_/:.\s])claude-(?:3|3\.5|3\.7|4|sonnet-4|opus-4|haiku-4)(?:[-_/:.\s]|$)/i,
  /(?:^|[-_/:.\s])gemini-(?:1\.5|2|2\.5|3)(?:[-_/:.\s]|$)/i,
  /(?:^|[-_/:.\s])(?:pixtral|llava|internvl|minicpm-v|glm-4v|glm-4\.5v|qwen\d*(?:\.\d+)?-vl|qwen-vl)(?:[-_/:.\s]|$)/i,
]

function inferModelInput(item: Record<string, unknown>, id: string, displayName?: string): {
  inferredInput?: ModelInputModality[]
  inferredInputSource?: 'metadata' | 'heuristic'
} {
  const architecture = isRecord(item.architecture) ? item.architecture : undefined
  for (const candidate of [
    architecture?.input_modalities,
    item.input_modalities,
    item.modalities,
    item.input,
  ]) {
    const parsed = parseModalityArray(candidate)
    if (parsed) return { inferredInput: parsed, inferredInputSource: 'metadata' }
  }
  const modalityText = nonEmptyString(architecture?.modality)?.toLowerCase()
  if (modalityText) {
    const inputSide = modalityText.split('->')[0] ?? modalityText
    if (inputSide.includes('image')) return { inferredInput: ['text', 'image'], inferredInputSource: 'metadata' }
    if (inputSide.includes('text')) return { inferredInput: ['text'], inferredInputSource: 'metadata' }
  }
  const capabilities = isRecord(item.capabilities) ? item.capabilities : undefined
  for (const flag of [
    parseCapabilityFlag(capabilities?.image_input),
    parseCapabilityFlag(capabilities?.vision),
    parseCapabilityFlag(item.supports_vision),
    parseCapabilityFlag(item.vision),
  ]) {
    if (flag === true) return { inferredInput: ['text', 'image'], inferredInputSource: 'metadata' }
    if (flag === false) return { inferredInput: ['text'], inferredInputSource: 'metadata' }
  }
  const haystack = `${id} ${displayName ?? ''}`
  if (visionIdPatterns.some(pattern => pattern.test(haystack))) {
    return { inferredInput: ['text', 'image'], inferredInputSource: 'heuristic' }
  }
  return {}
}

function parseFetchedModelEntry(raw: unknown): FetchedCustomModel | undefined {
  if (!isRecord(raw)) return undefined
  const id = nonEmptyString(raw.id)
  if (!id || id.length > 240) return undefined
  const rawName = nonEmptyString(raw.display_name) ?? nonEmptyString(raw.name)
  const name = rawName ? rawName.slice(0, 96) : undefined
  const topProvider = isRecord(raw.top_provider) ? raw.top_provider : undefined
  const contextWindow = positiveInt(raw.context_window)
    ?? positiveInt(raw.context_length)
    ?? positiveInt(raw.max_input_tokens)
    ?? positiveInt(raw.max_model_len)
    ?? positiveInt(topProvider?.context_length)
  const candidateMaxTokens = positiveInt(raw.max_output_tokens)
    ?? positiveInt(raw.max_completion_tokens)
    ?? positiveInt(raw.max_tokens)
    ?? positiveInt(topProvider?.max_completion_tokens)
  const maxTokens = candidateMaxTokens !== undefined && (contextWindow === undefined || candidateMaxTokens <= contextWindow)
    ? candidateMaxTokens : undefined
  const inferred = inferModelInput(raw, id, name)
  return {
    id,
    ...(name ? { name } : {}),
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    ...inferred,
  }
}

function parseModelsPayload(payload: unknown): { items: FetchedCustomModel[]; nextCursor?: string } {
  if (!isRecord(payload)) {
    throw new CustomModelFetchError('invalid_format', 'Unrecognized models list format. Expected a JSON object with a "data" or "models" array.')
  }
  const rawList = Array.isArray(payload.data) ? payload.data
    : Array.isArray(payload.models) ? payload.models
    : undefined
  if (!rawList) {
    throw new CustomModelFetchError('invalid_format', 'Unrecognized models list format. Expected a JSON object with a "data" or "models" array.')
  }
  const items: FetchedCustomModel[] = []
  for (const raw of rawList) {
    const parsed = parseFetchedModelEntry(raw)
    if (!parsed) {
      throw new CustomModelFetchError('invalid_format', 'Unrecognized models list items: each model entry must include a string "id".')
    }
    items.push(parsed)
  }
  const nextCursor = payload.has_more === true ? nonEmptyString(payload.last_id) : undefined
  return { items, nextCursor }
}

function reconcileStageRouting(draft: Preferences, id: string, models: CustomProviderInput['models']) {
  const chats = new Set(models.filter(model => (model.type ?? 'chat') === 'chat').map(model => model.id))
  const cleanRoles = (config: Partial<Record<'plan' | 'execute' | 'verify', ModelChoice | null>>) => {
    for (const role of ['plan', 'execute', 'verify'] as const) {
      const choice = config[role]
      if (choice && choice.provider === id && !chats.has(choice.modelId)) delete config[role]
    }
  }
  if (draft.stageRouting) cleanRoles(draft.stageRouting)
  if (draft.defaultProfile?.stageRouting) cleanRoles(draft.defaultProfile.stageRouting)
  for (const profile of draft.profiles ?? []) if (profile.stageRouting) cleanRoles(profile.stageRouting)
}

function clearStageRoutingProvider(draft: Preferences, id: string) {
  const cleanRoles = (config: Partial<Record<'plan' | 'execute' | 'verify', ModelChoice | null>>) => {
    for (const role of ['plan', 'execute', 'verify'] as const) {
      if (config[role]?.provider === id) delete config[role]
    }
  }
  if (draft.stageRouting) cleanRoles(draft.stageRouting)
  if (draft.defaultProfile?.stageRouting) cleanRoles(draft.defaultProfile.stageRouting)
  for (const profile of draft.profiles ?? []) if (profile.stageRouting) cleanRoles(profile.stageRouting)
}

function reconcileSelections(draft: Preferences, id: string, models: CustomProviderInput['models']) {
  if (draft.defaultModel?.provider === id) {
    const chats = models.filter(model => (model.type ?? 'chat') === 'chat')
    if (!chats.length) delete draft.defaultModel
    else if (!chats.some(model => model.id === draft.defaultModel?.modelId)) draft.defaultModel = { provider: id, modelId: chats[0].id }
  }
  for (const kind of ['image', 'classifier'] as const) {
    const choice = draft.auxiliaryModels?.[kind]?.choice
    if (choice?.provider === id && !models.some(model => model.type === kind && model.id === choice.modelId)) {
      delete draft.auxiliaryModels?.[kind]
    }
  }
  reconcileStageRouting(draft, id, models)
}

function customProvider(id: string, config: Omit<CustomProviderInput, 'key'>) {
  const { api, headers, name } = config
  const adapter = customAdapters[api]
  const baseUrl = normalizeCustomBaseUrl(config.baseUrl, api)
  const keyAuth = envApiKeyAuth('API key', [])
  const streams = adapter.api()
  const genericModels = new Set(config.models.filter(model =>
    (model.type ?? 'chat') === 'chat' && model.thinkingLevelMap === undefined).map(model => model.id))
  return createProvider({
    id, name, baseUrl,
    api: {
      ...streams,
      streamSimple(model, context, options) {
        // Generic models opt into reasoning for the selected session. Preserve
        // the original request format when the user leaves effort off.
        const requestModel = genericModels.has(model.id) && !options?.reasoning
          ? { ...model, reasoning: false, thinkingLevelMap: undefined }
          : model
        return streams.streamSimple(requestModel, context, options)
      },
    },
    images: { 'openrouter-chat-images': openrouterChatImagesApi() },
    classifiers: { 'typesafe-system-one': typesafeSystemOneApi() },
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
      id: model.id,
      name: model.name,
      contextWindow: model.contextWindow,
      maxTokens: model.maxTokens,
      provider: id,
      baseUrl,
      ...(model.type === 'image'
        ? { type: 'image' as const, api: 'openrouter-chat-images', output: ['image' as const] }
        : model.type === 'classifier'
          ? { type: 'classifier' as const, api: 'typesafe-system-one' }
          : {
            api,
            reasoning: model.thinkingLevelMap === undefined || Object.values(model.thinkingLevelMap).some(mapped => mapped != null),
            // Pi accepts the standard levels implicitly and extended levels
            // when the model declares them. Generic BYOK models pass them through.
            thinkingLevelMap: model.thinkingLevelMap ?? { xhigh: 'xhigh', max: 'max' },
          }),
      input: normalizeModelInput(model.input),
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
  const defaults = new Map([['openai', 'gpt-5.4-mini']])
  const initial = {
    provider: preferred,
    modelId: process.env.PI_MODEL ?? defaults.get(preferred) ??
      ((preferred === qwenLocalId || preferred.startsWith('qwen-')) ? qwenDefault : models.getModels(preferred)[0]?.id ?? ''),
  }

  const managedProviders = (preferences = store.read()) => preferences.managedProviders ?? []
  const isCustom = (id: string, preferences = store.read()) => Object.hasOwn(preferences.customProviders ?? {}, id)
  function publicCustomConfig(id: string) {
    if (!isCustom(id)) return undefined
    const { api, baseUrl, modelsPath, models } = store.read().customProviders![id]
    return {
      api,
      baseUrl,
      ...(modelsPath ? { modelsPath } : {}),
      models: models.map(model => ({ ...model, input: normalizeModelInput(model.input) })),
    }
  }
  const removed = (id: string, preferences = store.read()) => preferences.removedProviders?.includes(id) ?? false
  const enabled = (id: string, preferences = store.read()) => !removed(id, preferences) &&
    (id === preferred || managedProviders(preferences).includes(id) || preferences.defaultModel?.provider === id)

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
    return !removed(choice.provider) && Boolean(models.getModel(choice.provider, choice.modelId)) && await configured(choice.provider)
  }
  async function current(): Promise<ModelChoice> {
    const choice = store.read().defaultModel ?? initial
    return removed(choice.provider) ? { provider: '', modelId: '' } : choice
  }
  function thinkingLevels(choice: ModelChoice): ThinkingLevel[] {
    const model = models.getModel(choice.provider, choice.modelId)
    if (!model?.reasoning) return ['off']
    const custom = store.read().customProviders?.[choice.provider]?.models.find(item => item.id === choice.modelId)
    if (!model.thinkingLevelMap || (custom && !custom.thinkingLevelMap)) return getSupportedThinkingLevels(model)
    const declared = THINKING_LEVELS.filter(level => typeof model.thinkingLevelMap?.[level] === 'string')
    return declared.length ? declared : ['off']
  }
  function thinkingLevel(choice: ModelChoice, requested?: ThinkingLevel) {
    return nearestThinkingLevel(thinkingLevels(choice), requested)
  }
  function auxiliaryCatalog(kind: AuxiliaryModelKind) {
    return models.getModelsOfType(kind).filter(model =>
      model.input.includes('text') && !removed(model.provider) && !/^openrouter\/auto(?:-|$)/.test(model.id))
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
  function stageCatalog() {
    const visible = (provider: string) => !removed(provider) &&
      (managedProviders().includes(provider) || store.read().defaultModel?.provider === provider)
    return models.getModels().filter(model =>
      visible(model.provider) && model.input.includes('text') && !/^openrouter\/auto(?:-|$)/.test(model.id))
  }
  function stageChoice(choice?: ModelChoice) {
    return stageCatalog().find(model => model.provider === choice?.provider && model.id === choice.modelId)
  }
  function normalizedStageChoice(choice: StageModelChoice | undefined): StageModelChoice | undefined {
    if (!choice) return undefined
    if (!stageChoice(choice)) return undefined
    return { provider: choice.provider, modelId: choice.modelId, thinkingLevel: thinkingLevel(choice, choice.thinkingLevel) }
  }
  function normalizedStageRouting(input: StageRoutingConfig): StageRoutingConfig {
    const maxReplans = Number.isInteger(input.maxReplans) ? Math.max(0, Math.min(10, input.maxReplans)) : DEFAULT_STAGE_ROUTING.maxReplans
    return {
      enabled: Boolean(input.enabled),
      maxReplans,
      ...(input.plan ? { plan: input.plan } : {}),
      ...(input.execute ? { execute: input.execute } : {}),
      ...(input.verify ? { verify: input.verify } : {}),
    }
  }
  function storedStageRouting(): StageRoutingConfig {
    return normalizedStageRouting(store.read().stageRouting ?? DEFAULT_STAGE_ROUTING)
  }
  function stageRoutingOptions(): StageRoutingOption[] {
    return stageCatalog().map(model => ({
      provider: model.provider, providerName: models.getProvider(model.provider)?.name ?? model.provider,
      modelId: model.id, name: model.name,
      thinkingLevels: thinkingLevels({ provider: model.provider, modelId: model.id }),
    }))
  }
  function stageRoutingSettings(auth: (id: string) => boolean): StageRoutingSettings {
    const config = storedStageRouting()
    const roles = [config.plan, config.execute, config.verify].filter((choice): choice is StageModelChoice => choice !== undefined)
    const invalid = roles.some(choice => !stageChoice(choice))
    const unauthenticated = roles.some(choice => !auth(choice.provider))
    let status: StageRoutingSettings['status'] = 'ready'
    if (!config.enabled) status = 'disabled'
    else if (!config.plan || !config.execute) status = 'unconfigured'
    else if (invalid) status = 'unavailable'
    else if (unauthenticated) status = 'needs-credentials'
    return { ...config, status, options: stageRoutingOptions() }
  }
  function mergeStageRouting(global: StageRoutingConfig, override?: ProfileStageRouting) {
    if (override?.mode === 'off') return { config: global, enabled: false }
    if (override?.mode !== 'custom') return { config: global, enabled: global.enabled }
    const verify = override.verify === null ? undefined : override.verify ?? global.verify
    const config: StageRoutingConfig = {
      enabled: true,
      plan: override.plan ?? global.plan,
      execute: override.execute ?? global.execute,
      ...(verify ? { verify } : {}),
      maxReplans: override.maxReplans ?? global.maxReplans,
    }
    return { config, enabled: true }
  }
  async function resolveStageRouting(profile?: { stageRouting?: ProfileStageRouting }) {
    const merged = mergeStageRouting(storedStageRouting(), profile?.stageRouting)
    if (!merged.enabled) return { enabled: false as const, status: 'disabled' as const }
    const config = normalizedStageRouting(merged.config)
    if (!config.plan || !config.execute) return { enabled: false as const, status: 'unconfigured' as const }
    const plan = normalizedStageChoice(config.plan)
    const execute = normalizedStageChoice(config.execute)
    const verify = config.verify ? normalizedStageChoice(config.verify) : undefined
    if (!plan || !execute || (config.verify && !verify)) return { enabled: false as const, status: 'unavailable' as const }
    if (!await available(plan) || !await available(execute) || (verify && !await available(verify))) {
      return { enabled: false as const, status: 'needs-credentials' as const }
    }
    return {
      enabled: true as const, status: 'ready' as const,
      config: { plan, execute, ...(verify ? { verify } : {}), maxReplans: config.maxReplans },
    }
  }
  return {
    models, current, available, thinkingLevel,
    stageRouting: storedStageRouting,
    stageChoice,
    async stageRoutingSettings(): Promise<StageRoutingSettings> {
      const providerIds = new Set(stageCatalog().map(model => model.provider))
      const configuredIds = new Set<string>()
      for (const id of providerIds) if (await configured(id)) configuredIds.add(id)
      return stageRoutingSettings(id => configuredIds.has(id))
    },
    resolveStageRouting,
    async saveStageRouting(input: StageRoutingConfig) {
      if (input.plan && !stageChoice(input.plan)) return false
      if (input.execute && !stageChoice(input.execute)) return false
      if (input.verify && !stageChoice(input.verify)) return false
      if (input.enabled && (!input.plan || !input.execute)) return false
      if (!Number.isInteger(input.maxReplans) || input.maxReplans < 0 || input.maxReplans > 10) return false
      const plan = normalizedStageChoice(input.plan)
      const execute = normalizedStageChoice(input.execute)
      const verify = normalizedStageChoice(input.verify)
      const next: StageRoutingConfig = {
        enabled: input.enabled, maxReplans: input.maxReplans,
        ...(plan ? { plan } : {}), ...(execute ? { execute } : {}), ...(verify ? { verify } : {}),
      }
      await store.update(draft => { draft.stageRouting = next })
      return true
    },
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
        models: models.getModels(provider.id).map(model => ({
          id: model.id,
          name: model.name,
          ...(model.contextWindow > 0 ? { contextWindow: model.contextWindow } : {}),
          input: normalizeModelInput(model.input),
          thinkingLevels: thinkingLevels({ provider: provider.id, modelId: model.id }),
        })),
      })))
      const configuredProviders = new Set(providers.filter(provider => provider.configured).map(provider => provider.id))
      const hasAuth = (id: string) => configuredProviders.has(id)
      return { selected: await current(), managedProviders: managedProviders(),
        auxiliary: { image: auxiliarySettings('image', hasAuth), classifier: auxiliarySettings('classifier', hasAuth) },
        stageRouting: stageRoutingSettings(hasAuth),
        providers: providers.sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred) || a.name.localeCompare(b.name)) }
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
        if (add || Object.keys(fields).length) {
          draft.managedProviders = [...new Set([...managedProviders(draft), id])]
          if (draft.removedProviders) draft.removedProviders = draft.removedProviders.filter(provider => provider !== id)
        }
        return true
      })
    },
    remove: credentials.delete,
    async addCustom({ key, ...config }: CustomProviderInput) {
      const id = `custom-${randomUUID()}`
      const normalizedConfig: Omit<CustomProviderInput, 'key'> = {
        ...config,
        ...(config.modelsPath?.trim() ? { modelsPath: config.modelsPath.trim() } : { modelsPath: undefined }),
        models: config.models.map(model => ({ ...model, input: normalizeModelInput(model.input) })),
      }
      if (!normalizedConfig.modelsPath) delete normalizedConfig.modelsPath
      const provider = customProvider(id, normalizedConfig)
      const added = await store.update(draft => {
        const duplicate = Object.values(draft.customProviders ?? {}).some(existing =>
          existing.name === config.name && normalizeCustomBaseUrl(existing.baseUrl, existing.api) === provider.baseUrl)
        if (duplicate) return false
        draft.customProviders ??= {}
        draft.customProviders[id] = normalizedConfig
        draft.managedProviders = [...managedProviders(draft), id]
        if (key) draft.credentials[id] = { type: 'api_key', key }
        return true
      })
      if (added) models.setProvider(provider)
      return added
    },
    async updateCustom(id: string, { key, headers, ...config }: CustomProviderInput) {
      const provider = await store.update(draft => {
        if (!isCustom(id, draft)) return undefined
        const configs = draft.customProviders!
        const next: Omit<CustomProviderInput, 'key'> = {
          ...config,
          headers: headers ?? configs[id].headers,
          models: config.models.map(model => ({ ...model, input: normalizeModelInput(model.input) })),
        }
        if (next.modelsPath?.trim()) next.modelsPath = next.modelsPath.trim()
        else delete next.modelsPath
        const registered = customProvider(id, next)
        configs[id] = next
        if (key) draft.credentials[id] = { type: 'api_key', key }
        reconcileSelections(draft, id, next.models)
        return registered
      })
      if (!provider) return false
      models.setProvider(provider)
      return true
    },
    async fetchCustomModels(input: FetchCustomModelsInput): Promise<FetchCustomModelsResult> {
      const targetUrl = resolveCustomModelsUrl(input.baseUrl, input.api, input.modelsPath)
      const endpoint = targetUrl.origin + targetUrl.pathname
      const preferences = store.read()
      const savedProvider = input.providerId && isCustom(input.providerId, preferences)
        ? preferences.customProviders![input.providerId] : undefined
      const savedCred = input.providerId && Object.hasOwn(preferences.credentials, input.providerId)
        ? preferences.credentials[input.providerId] : undefined
      const effectiveKey = input.key?.trim() || (savedCred?.type === 'api_key' ? savedCred.key : undefined)
      const effectiveHeaders = input.headers !== undefined ? input.headers : savedProvider?.headers
      const requestHeaders: Record<string, string> = { accept: 'application/json' }
      const lowerCustomKeys = new Set(Object.keys(effectiveHeaders ?? {}).map(k => k.toLowerCase()))
      if (input.api === 'anthropic-messages') {
        if (!lowerCustomKeys.has('anthropic-version')) requestHeaders['anthropic-version'] = '2023-06-01'
        if (effectiveKey && !lowerCustomKeys.has('x-api-key')) requestHeaders['x-api-key'] = effectiveKey
      } else if (effectiveKey && !lowerCustomKeys.has('authorization')) {
        requestHeaders.authorization = `Bearer ${effectiveKey}`
      }
      if (effectiveHeaders) {
        for (const [k, v] of Object.entries(effectiveHeaders)) requestHeaders[k] = v
      }

      const collected: FetchedCustomModel[] = []
      const seenIds = new Set<string>()
      const seenCursors = new Set<string>()
      let cursor: string | undefined
      const maxPages = 5
      for (let page = 0; page < maxPages; page++) {
        const pageUrl = new URL(targetUrl.toString())
        if (cursor) pageUrl.searchParams.set('after_id', cursor)
        let response: Response
        try {
          response = await fetch(pageUrl, {
            method: 'GET',
            headers: requestHeaders,
            signal: AbortSignal.timeout(15_000),
          })
        } catch (cause) {
          if (cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError')) {
            throw new CustomModelFetchError('timeout', 'Timed out while fetching models from the provider.')
          }
          throw new CustomModelFetchError('network_error', 'Could not reach the provider models endpoint. Check the endpoint URL and network connectivity.')
        }
        if (response.status === 401 || response.status === 403) {
          throw new CustomModelFetchError('auth_failed', `Authentication failed (HTTP ${response.status}). Check your API key or request headers.`, response.status)
        }
        if (!response.ok) {
          throw new CustomModelFetchError('http_error', `Provider returned HTTP ${response.status} from ${targetUrl.pathname}. Check the endpoint URL or models list path.`, response.status)
        }
        let payload: unknown
        try {
          payload = await response.json()
        } catch {
          throw new CustomModelFetchError('invalid_format', 'Provider returned a non-JSON response. Check the endpoint URL or models list path.')
        }
        const parsed = parseModelsPayload(payload)
        for (const item of parsed.items) {
          if (seenIds.has(item.id)) continue
          seenIds.add(item.id)
          collected.push(item)
        }
        if (!parsed.nextCursor || seenCursors.has(parsed.nextCursor) || collected.length >= 500) break
        seenCursors.add(parsed.nextCursor)
        cursor = parsed.nextCursor
      }
      return { endpoint, models: collected }
    },
    async unlist(id: string) {
      if (isCustom(id)) return
      await store.update(draft => {
        draft.managedProviders = managedProviders(draft).filter(provider => provider !== id)
        if (draft.defaultModel?.provider === id) delete draft.defaultModel
      })
    },
    async removeProvider(id: string, customOnly = false) {
      if (!models.getProvider(id)) return false
      const result = await store.update(draft => {
        const custom = isCustom(id, draft)
        if (customOnly && !custom) return undefined
        reconcileSelections(draft, id, [])
        clearStageRoutingProvider(draft, id)
        delete draft.customProviders?.[id]
        delete draft.credentials[id]
        draft.managedProviders = managedProviders(draft).filter(provider => provider !== id)
        if (!custom && !removed(id, draft)) (draft.removedProviders ??= []).push(id)
        return { custom }
      })
      if (!result) return false
      if (result.custom) models.deleteProvider(id)
      return true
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
