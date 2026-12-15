import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { DEFAULT_PROFILE_ID, DEFAULT_PROFILE_MEMORY, MEMORY_DISCOVERY_MODES, PROFILE_TOOLS } from '../../packages/protocol/index.ts'
import type { AgentProfile, DefaultProfileInput, ProfileInput, ProfileMemoryConfig } from '../../packages/protocol/index.ts'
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

export const profileInput = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(280),
  instructions: z.string().trim().min(1).max(20_000),
  skillIds: z.array(z.string().regex(/^[0-9a-f]{24}$/)).max(50),
  extensionIds: z.array(z.string().regex(/^[0-9a-f]{24}$/)).max(50).optional(),
  tools: profileToolsInput.optional(),
  mcpServers: z.array(z.string().trim().min(1).max(64)).max(50),
  memory: profileMemoryInput.optional(),
})

export const defaultProfileInput = profileInput.omit({ name: true }).extend({
  inheritSkills: z.boolean(),
  inheritExtensions: z.boolean().optional(),
  inheritMcp: z.boolean(),
})

const defaultProfile: AgentProfile = {
  id: DEFAULT_PROFILE_ID,
  name: 'Default',
  description: 'General coding assistant with workspace skills and connected integrations.',
  instructions: 'You are a coding assistant. Use the active workspace to ground your answers and explain your changes.',
  skillIds: [],
  extensionIds: [],
  mcpServers: [],
  inheritSkills: true,
  inheritExtensions: true,
  inheritMcp: true,
  memory: { ...DEFAULT_PROFILE_MEMORY },
}

function normalizeMemory(memory?: ProfileMemoryConfig): ProfileMemoryConfig {
  return {
    enabled: Boolean(memory?.enabled),
    mode: memory?.mode === 'direct' ? 'direct' : 'deferred',
  }
}

function customProfile(input: ProfileInput, id: string): AgentProfile {
  return {
    ...input,
    id,
    skillIds: [...new Set(input.skillIds)],
    extensionIds: [...new Set(input.extensionIds ?? [])],
    mcpServers: [...new Set(input.mcpServers)],
    memory: normalizeMemory(input.memory),
  }
}

export function manageProfiles(store: PreferenceStore) {
  const list = () => [
    { ...defaultProfile, ...store.read().defaultProfile, memory: normalizeMemory(store.read().defaultProfile?.memory) },
    ...(store.read().profiles ?? []).map(profile => ({
      ...profile,
      extensionIds: profile.extensionIds ?? [],
      memory: normalizeMemory(profile.memory),
    })),
  ]
  return {
    list,
    find: (id: string) => list().find(profile => profile.id === id),
    saveDefault: (input: DefaultProfileInput) => store.update(draft => {
      const inheritExtensions = input.inheritExtensions ?? true
      draft.defaultProfile = {
        ...input,
        inheritExtensions,
        skillIds: input.inheritSkills ? [] : [...new Set(input.skillIds)],
        extensionIds: inheritExtensions ? [] : [...new Set(input.extensionIds ?? [])],
        mcpServers: input.inheritMcp ? [] : [...new Set(input.mcpServers)],
        memory: normalizeMemory(input.memory ?? draft.defaultProfile?.memory),
      }
      return { ...defaultProfile, ...draft.defaultProfile }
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
      const profile = customProfile({ ...input, tools: input.tools ?? current.tools, memory: input.memory ?? current.memory }, id)
      draft.profiles = profiles.map(item => item.id === id ? profile : item)
      return { profile }
    }),
    add: (input: ProfileInput) => store.update(draft => {
      if ([defaultProfile, ...(draft.profiles ?? [])].some(profile => profile.name.toLowerCase() === input.name.toLowerCase())) return
      const profile = customProfile(input, randomUUID())
      draft.profiles = [...(draft.profiles ?? []), profile]
      return profile
    }),
  }
}
