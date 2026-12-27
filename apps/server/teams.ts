import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { MAX_TEAM_MEMBERS, TEAM_MODES } from '../../packages/protocol/index.ts'
import type { AgentProfile, AgentTeam, TeamInput } from '../../packages/protocol/index.ts'
import type { PreferenceStore } from '../../packages/pi-adapter/preferences.ts'

export const teamBudgetInput = z.object({
  maxTotalTokens: z.number().int().positive().max(100_000_000).optional(),
  maxDurationMs: z.number().int().positive().max(86_400_000).optional(),
  maxDelegations: z.number().int().min(1).max(100).optional(),
  maxChildTurns: z.number().int().min(1).max(200).optional(),
})

export const teamInput = z.object({
  name: z.string().trim().min(1).max(80),
  workflow: z.string().trim().max(8_000),
  mode: z.enum(TEAM_MODES),
  leaderProfileId: z.string().min(1).max(64),
  members: z.array(z.object({
    profileId: z.string().min(1).max(64),
    role: z.string().trim().min(1).max(80),
    artifact: z.string().trim().min(1).max(100),
    handoff: z.string().trim().max(2_000),
  })).min(1).max(MAX_TEAM_MEMBERS),
  budget: teamBudgetInput.optional(),
})

function normalizeInputBudget(input: TeamInput): TeamInput {
  const maxTotalTokens = input.budget?.maxTotalTokens
  const maxDurationMs = input.budget?.maxDurationMs
  const maxDelegations = input.budget?.maxDelegations
  const maxChildTurns = input.budget?.maxChildTurns
  if (maxTotalTokens === undefined && maxDurationMs === undefined && maxDelegations === undefined && maxChildTurns === undefined) {
    const { budget: _unused, ...rest } = input
    return rest
  }
  return {
    ...input,
    budget: {
      ...(maxTotalTokens !== undefined ? { maxTotalTokens } : {}),
      ...(maxDurationMs !== undefined ? { maxDurationMs } : {}),
      ...(maxDelegations !== undefined ? { maxDelegations } : {}),
      ...(maxChildTurns !== undefined ? { maxChildTurns } : {}),
    },
  }
}

export function manageTeams(
  store: PreferenceStore,
  findProfile: (id: string) => AgentProfile | undefined,
  findExternalMember?: (id: string) => AgentProfile | undefined,
) {
  const list = () => store.read().teams ?? []
  function resolve(team: TeamInput) {
    const leader = findProfile(team.leaderProfileId)
    const members = team.members.map(member => {
      const profile = findProfile(member.profileId) ?? findExternalMember?.(member.profileId)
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
        const team: AgentTeam = { ...normalizeInputBudget(input), id: randomUUID() }
        draft.teams = [...(draft.teams ?? []), team]
        return { team }
      })
    },
    async save(id: string, input: TeamInput) {
      if (new Set(input.members.map(member => member.role.toLowerCase())).size !== input.members.length) return { error: 'Each member needs a unique name.' }
      return store.update(draft => {
        const index = (draft.teams ?? []).findIndex(team => team.id === id)
        if (index < 0) return { error: 'Team not found.' }
        const resolved = resolve(input)
        if (!resolved) return { error: 'Choose available profiles.' }
        if (draft.teams?.some(team => team.id !== id && team.name.toLowerCase() === input.name.toLowerCase())) {
          return { error: 'A team with this name already exists.' }
        }
        const team: AgentTeam = { ...normalizeInputBudget(input), id }
        draft.teams = [...(draft.teams ?? [])]
        draft.teams[index] = team
        return { team }
      })
    },
    async remove(id: string) {
      return store.update(draft => {
        const before = (draft.teams ?? []).length
        draft.teams = (draft.teams ?? []).filter(team => team.id !== id)
        return draft.teams.length < before ? 'removed' as const : 'missing' as const
      })
    },
  }
}
