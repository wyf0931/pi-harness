import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { DEFAULT_AGENT_PROFILE, DEFAULT_PROFILE_MEMORY, MEMORY_DISCOVERY_MODES, PROFILE_TOOLS, PROFILE_WORKTREE_DEFAULTS, THINKING_LEVELS } from '../../packages/protocol/index.ts'
import type { AgentProfile, DefaultProfileInput, ProfileInput, ProfileMemoryConfig, ProfileStageRouting, StageModelChoice, ThinkingLevel } from '../../packages/protocol/index.ts'
import type { PreferenceStore } from '../../packages/pi-adapter/preferences.ts'

export const profileToolsInput = z.array(z.enum(PROFILE_TOOLS)).max(PROFILE_TOOLS.length)
  .transform(values => [...new Set(values)])

export const profileMemoryInput = z.object({
  enabled: z.boolean(),
  mode: z.enum(MEMORY_DISCOVERY_MODES).optional(),
}).transform((memory): ProfileMemoryConfig => ({
  enabled: memory.enabled,
  mode: memory.mode ?? DEFAULT_PROFILE_MEMORY.mode,
}))

const stageModelChoice = z.object({
  provider: z.string().trim().min(1).max(64),
  modelId: z.string().trim().min(1).max(240),
  thinkingLevel: z.enum(THINKING_LEVELS).optional(),
})
export const profileStageRoutingInput = z.object({
  enabled: z.boolean(),
  plan: stageModelChoice.optional(),
  execute: stageModelChoice.optional(),
  verify: stageModelChoice.nullable().optional(),
  maxReplans: z.number().int().min(0).max(10).optional(),
}) satisfies z.ZodType<ProfileStageRouting>

export const profileInput = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(280),
  instructions: z.string().trim().min(1).max(20_000),
  skillIds: z.array(z.string().regex(/^[0-9a-f]{24}$/)).max(50),
  extensionIds: z.array(z.string().regex(/^[0-9a-f]{24}$/)).max(50).optional(),
  tools: profileToolsInput.optional(),
  mcpServers: z.array(z.string().trim().min(1).max(64)).max(50),
  memory: profileMemoryInput.optional(),
  worktreeDefault: z.enum(PROFILE_WORKTREE_DEFAULTS).optional(),
  defaultModel: stageModelChoice.optional(),
  stageRouting: profileStageRoutingInput.optional(),
})

export const defaultProfileInput = profileInput.omit({ name: true }).extend({
  inheritSkills: z.boolean(),
  inheritExtensions: z.boolean().optional(),
  inheritMcp: z.boolean().optional(),
})

const defaultProfile: AgentProfile = DEFAULT_AGENT_PROFILE

function normalizeMemory(memory?: ProfileMemoryConfig): ProfileMemoryConfig {
  return {
    enabled: Boolean(memory?.enabled),
    mode: memory?.mode === 'direct' ? 'direct' : 'deferred',
  }
}

function normalizeStageChoice(value: unknown): StageModelChoice | undefined {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  if (typeof record.provider !== 'string' || !record.provider.trim() || typeof record.modelId !== 'string' || !record.modelId.trim()) return undefined
  const thinkingLevel = typeof record.thinkingLevel === 'string' && THINKING_LEVELS.includes(record.thinkingLevel as ThinkingLevel)
    ? record.thinkingLevel as ThinkingLevel : undefined
  return { provider: record.provider.trim(), modelId: record.modelId.trim(), ...(thinkingLevel ? { thinkingLevel } : {}) }
}

function normalizeStageRouting(stageRouting?: unknown): ProfileStageRouting | undefined {
  if (!stageRouting || typeof stageRouting !== 'object') return undefined
  const raw = stageRouting as Record<string, unknown>
  if (raw.mode === 'inherit' || raw.mode === 'off') return { enabled: false }
  const enabled = raw.mode === 'custom' ? true : Boolean(raw.enabled)
  const plan = normalizeStageChoice(raw.plan)
  const execute = normalizeStageChoice(raw.execute)
  const verify = raw.verify === null ? null : normalizeStageChoice(raw.verify)
  const maxReplans = typeof raw.maxReplans === 'number' && Number.isInteger(raw.maxReplans) && raw.maxReplans >= 0 && raw.maxReplans <= 10
    ? raw.maxReplans : undefined
  const normalized: ProfileStageRouting = { enabled }
  if (plan) normalized.plan = plan
  if (execute) normalized.execute = execute
  if (verify === null) normalized.verify = null
  else if (verify) normalized.verify = verify
  if (maxReplans !== undefined) normalized.maxReplans = maxReplans
  return normalized
}

function normalizeProfileModel(profile: AgentProfile): AgentProfile {
  const { defaultModel: rawDefaultModel, ...rest } = profile
  const defaultModel = normalizeStageChoice(rawDefaultModel)
  const stageRouting = normalizeStageRouting(profile.stageRouting) ?? { enabled: false }
  return {
    ...rest,
    extensionIds: profile.extensionIds ?? [],
    memory: normalizeMemory(profile.memory),
    ...(defaultModel ? { defaultModel } : {}),
    stageRouting,
  }
}

function customProfile(input: ProfileInput, id: string): AgentProfile {
  const { defaultModel: rawDefaultModel, ...rest } = input
  const defaultModel = normalizeStageChoice(rawDefaultModel)
  const stageRouting = normalizeStageRouting(input.stageRouting) ?? { enabled: false }
  return {
    ...rest,
    id,
    skillIds: [...new Set(input.skillIds)],
    extensionIds: [...new Set(input.extensionIds ?? [])],
    mcpServers: [...new Set(input.mcpServers)],
    memory: normalizeMemory(input.memory),
    worktreeDefault: input.worktreeDefault === 'new' ? 'new' : 'off',
    ...(defaultModel ? { defaultModel } : {}),
    stageRouting,
  }
}

export function manageProfiles(store: PreferenceStore) {
  const list = () => [
    normalizeProfileModel({
      ...defaultProfile, ...store.read().defaultProfile,
      id: defaultProfile.id, name: defaultProfile.name, inheritMcp: false,
      memory: normalizeMemory(store.read().defaultProfile?.memory),
    }),
    ...(store.read().profiles ?? []).map(profile => normalizeProfileModel(profile)),
  ]
  return {
    list,
    find: (id: string) => list().find(profile => profile.id === id),
    saveDefault: (input: DefaultProfileInput) => store.update(draft => {
      const inheritExtensions = input.inheritExtensions ?? true
      draft.defaultProfile = {
        ...input,
        inheritExtensions,
        inheritMcp: false,
        skillIds: input.inheritSkills ? [] : [...new Set(input.skillIds)],
        extensionIds: inheritExtensions ? [] : [...new Set(input.extensionIds ?? [])],
        mcpServers: [...new Set(input.mcpServers)],
        memory: normalizeMemory(input.memory ?? draft.defaultProfile?.memory),
        worktreeDefault: input.worktreeDefault ?? draft.defaultProfile?.worktreeDefault,
        ...(normalizeStageChoice(input.defaultModel ?? draft.defaultProfile?.defaultModel)
          ? { defaultModel: normalizeStageChoice(input.defaultModel ?? draft.defaultProfile?.defaultModel) } : {}),
        stageRouting: normalizeStageRouting(input.stageRouting ?? draft.defaultProfile?.stageRouting) ?? { enabled: false },
      }
      return normalizeProfileModel({ ...defaultProfile, ...draft.defaultProfile, id: defaultProfile.id, name: defaultProfile.name })
    }),
    setTools: (id: string, tools: NonNullable<ProfileInput['tools']>) => store.update(draft => {
      const profile = draft.profiles?.find(item => item.id === id)
      if (!profile) return undefined
      profile.tools = tools
      return profile
    }),
    save: (id: string, input: ProfileInput) => store.update(draft => {
      const profiles = draft.profiles ?? []
      const current = profiles.find(item => item.id === id)
      if (!current) return { status: 'missing' as const }
      if ([defaultProfile, ...profiles].some(item => item.id !== id && item.name.toLowerCase() === input.name.toLowerCase())) {
        return { status: 'duplicate' as const }
      }
      const profile = customProfile({
        ...input,
        tools: input.tools ?? current.tools,
        memory: input.memory ?? current.memory,
        worktreeDefault: input.worktreeDefault ?? current.worktreeDefault,
        defaultModel: input.defaultModel,
        stageRouting: input.stageRouting ?? current.stageRouting,
      }, id)
      draft.profiles = profiles.map(item => item.id === id ? profile : item)
      return { profile }
    }),
    add: (input: ProfileInput) => store.update(draft => {
      if ([defaultProfile, ...(draft.profiles ?? [])].some(profile => profile.name.toLowerCase() === input.name.toLowerCase())) return
      const profile = customProfile(input, randomUUID())
      draft.profiles = [...(draft.profiles ?? []), profile]
      return profile
    }),
    remove: (id: string) => store.update(draft => {
      if (id === defaultProfile.id) return 'default' as const
      const current = draft.profiles ?? []
      const next = current.filter(profile => profile.id !== id)
      if (next.length === current.length) return 'missing' as const
      draft.profiles = next
      return 'removed' as const
    }),
  }
}
