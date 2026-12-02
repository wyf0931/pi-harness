import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { AgentProfile, AgentTeam, TeamInput } from '../../packages/protocol/index.ts'
import type { PreferenceStore } from '../../packages/pi-adapter/preferences.ts'

export const teamInput = z.object({
  name: z.string().trim().min(1).max(80),
  workflow: z.string().trim().max(8_000),
  mode: z.enum(['sequential', 'parallel']),
  leaderProfileId: z.string().min(1).max(64),
  members: z.array(z.object({
    profileId: z.string().min(1).max(64),
    role: z.string().trim().min(1).max(80),
    artifact: z.string().trim().min(1).max(100),
    handoff: z.string().trim().max(2_000),
  })).min(1).max(4),
})

export function manageTeams(store: PreferenceStore, findProfile: (id: string) => AgentProfile | undefined) {
  const list = () => store.read().teams ?? []
  function resolve(team: TeamInput) {
    const leader = findProfile(team.leaderProfileId)
    const members = team.members.map(member => {
      const profile = findProfile(member.profileId)
      return profile ? { ...member, profile } : undefined
    })
    if (!leader || members.some(member => !member)) return
    const selected = members.filter(member => member !== undefined)
    const scopes = new Set([leader, ...selected.map(member => member.profile)].flatMap(profile => profile.workspace ? [profile.workspace] : []))
    if (scopes.size > 1) return
    return { leader, members: selected, workspace: [...scopes][0] }
  }

  return {
    list,
    resolve,
    find: (id: string) => list().find(team => team.id === id),
    async add(input: TeamInput) {
      if (new Set(input.members.map(member => member.role.toLowerCase())).size !== input.members.length) return { error: 'Each member needs a distinct role.' }
      return store.update(draft => {
        const resolved = resolve(input)
        if (!resolved) return { error: 'Choose available profiles from the same workspace.' }
        if (draft.teams?.some(team => team.name.toLowerCase() === input.name.toLowerCase())) return { error: 'A team with this name already exists.' }
        const team: AgentTeam = { ...input, id: randomUUID(), workspace: resolved.workspace }
        draft.teams = [...(draft.teams ?? []), team]
        return { team }
      })
    },
  }
}
