import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { DEFAULT_PROFILE_ID, PROFILE_TOOLS } from '../../packages/protocol/index.ts'
import type { AgentProfile, DefaultProfileInput, ProfileInput } from '../../packages/protocol/index.ts'
import type { PreferenceStore } from '../../packages/pi-adapter/preferences.ts'

export const profileToolsInput = z.array(z.enum(PROFILE_TOOLS)).max(PROFILE_TOOLS.length)
  .transform(values => [...new Set(values)])

export const profileInput = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(280),
  instructions: z.string().trim().min(1).max(20_000),
  workspace: z.string().min(1).max(64).optional(),
  skillIds: z.array(z.string().regex(/^[0-9a-f]{24}$/)).max(50),
  tools: profileToolsInput.optional(),
  mcpServers: z.array(z.string().trim().min(1).max(64)).max(50),
})

export const defaultProfileInput = profileInput.omit({ name: true, workspace: true }).extend({
  inheritSkills: z.boolean(),
  inheritMcp: z.boolean(),
})

const defaultProfile: AgentProfile = {
  id: DEFAULT_PROFILE_ID,
  name: 'Default',
  description: 'General coding assistant with workspace skills and connected integrations.',
  instructions: 'You are a coding assistant. Use the active workspace to ground your answers and explain your changes.',
  skillIds: [],
  mcpServers: [],
  inheritSkills: true,
  inheritMcp: true,
}

function customProfile(input: ProfileInput, id: string): AgentProfile {
  return { ...input, id, skillIds: [...new Set(input.skillIds)], mcpServers: [...new Set(input.mcpServers)] }
}

export function manageProfiles(store: PreferenceStore) {
  const list = () => [{ ...defaultProfile, ...store.read().defaultProfile }, ...(store.read().profiles ?? [])]
  return {
    list,
    find: (id: string) => list().find(profile => profile.id === id),
    saveDefault: (input: DefaultProfileInput) => store.update(draft => {
      draft.defaultProfile = {
        ...input,
        skillIds: input.inheritSkills ? [] : [...new Set(input.skillIds)],
        mcpServers: input.inheritMcp ? [] : [...new Set(input.mcpServers)],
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
      if (current.workspace !== input.workspace) {
        const teamScopes = (draft.teams ?? []).flatMap(team => {
          const ids = [team.leaderProfileId, ...team.members.map(member => member.profileId)]
          if (!ids.includes(id)) return []
          const scopes = ids.map(profileId => profileId === id ? input.workspace : profiles.find(item => item.id === profileId)?.workspace)
          return [{ team, scopes: [...new Set(scopes.filter(Boolean))] }]
        })
        const conflict = teamScopes.find(({ scopes }) => scopes.length > 1)
        if (conflict) return { status: 'team-conflict' as const, team: conflict.team.name }
        for (const { team, scopes } of teamScopes) team.workspace = scopes[0]
      }
      const profile = customProfile({ ...input, tools: input.tools ?? current.tools }, id)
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
