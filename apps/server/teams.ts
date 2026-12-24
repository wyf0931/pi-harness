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
    return { leader, members: selected }
  }

  return {
    list,
    resolve,
    find: (id: string) => list().find(team => team.id === id),
    async add(input: TeamInput) {
      if (new Set(input.members.map(member => member.role.toLowerCase())).size !== input.members.length) return { error: 'Each member needs a unique name.' }
      return store.update(draft => {
        const resolved = resolve(input)
        if (!resolved) return { error: 'Choose available profiles.' }
        if (draft.teams?.some(team => team.name.toLowerCase() === input.name.toLowerCase())) return { error: 'A team with this name already exists.' }
        const team: AgentTeam = { ...input, id: randomUUID() }
        draft.teams = [...(draft.teams ?? []), team]
        return { team }
      })
    },
    async save(id: string, input: TeamInput) {
      if (new Set(input.members.map(member => member.role.toLowerCase())).size !== input.members.length) {
        return { status: 'invalid' as const, error: 'Each member needs a unique name.' }
      }
      return store.update(draft => {
        const current = draft.teams ?? []
        if (!current.some(team => team.id === id)) return { status: 'missing' as const, error: 'Team not found.' }
        const resolved = resolve(input)
        if (!resolved) return { status: 'invalid' as const, error: 'Choose available profiles.' }
        if (current.some(team => team.id !== id && team.name.toLowerCase() === input.name.toLowerCase())) {
          return { status: 'duplicate' as const, error: 'A team with this name already exists.' }
        }
        const team: AgentTeam = { ...input, id }
        draft.teams = current.map(item => item.id === id ? team : item)
        return { status: 'ok' as const, team }
      })
    },
    async remove(id: string) {
      return store.update(draft => {
        const current = draft.teams ?? []
        if (!current.some(team => team.id === id)) return 'missing' as const
        draft.teams = current.filter(team => team.id !== id)
        return 'removed' as const
      })
    },
  }
}
