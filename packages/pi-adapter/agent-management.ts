import { randomUUID } from 'node:crypto'
import type { Context } from '@earendil-works/chord/context'
import { defineExtension, defineTool } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { arr, bool, int, obj, oneOf, opt, str } from '@earendil-works/pi-schema'
import {
  AGENT_ADMIN_TOOLS,
  DEFAULT_AGENT_PROFILE,
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_MEMORY,
  DEFAULT_PROFILE_TOOLS,
  MEMORY_DISCOVERY_MODES,
  PROFILE_TOOLS,
  PROFILE_WORKTREE_DEFAULTS,
} from '../protocol/index.ts'
import type {
  AgentAuditRecord,
  AgentProfile,
  AgentTeam,
  ProfileMemoryConfig,
  ProfileTool,
  ProfileWorktreeDefault,
  Skill,
  TeamBudget,
} from '../protocol/index.ts'
import type { PreferenceStore } from './preferences.ts'
import { snapshotProfile, snapshotTeam } from './governance-log.ts'
import type { GovernanceLog } from './governance-log.ts'

const RESERVED_PROFILE_NAMES = new Set([DEFAULT_AGENT_PROFILE.name.toLowerCase(), 'default'])
const HEX_ID_RE = /^[0-9a-f]{24}$/
const ADMIN_TOOL_SET = new Set<string>(AGENT_ADMIN_TOOLS)
const VALID_PROFILE_TOOL_SET = new Set<string>(PROFILE_TOOLS)
const MAX_AUDIT_ENTRIES = 200

export type AgentManagementSessionMeta = {
  internal?: boolean
  automation?: boolean
  evalRunId?: string
  profileId?: string
  profileName?: string
  workspacePath?: string
}

export type AgentManagementDeps = {
  store: PreferenceStore
  governanceLog?: GovernanceLog
  listProfiles: () => AgentProfile[]
  listTeams?: () => AgentTeam[]
  listSkills: (workspacePath?: string) => Promise<Skill[]>
  listExtensions: (workspacePath?: string) => Promise<{ id: string; name: string }[]>
  listMcpServers?: () => Promise<{ name: string }[]>
  getSessionMeta: (conversationId: ConversationId, context: Context) => Promise<AgentManagementSessionMeta | undefined>
}

function findProfile(profiles: readonly AgentProfile[], query: string): AgentProfile | undefined {
  const trimmed = query.trim()
  if (!trimmed) return undefined
  const byId = profiles.find(profile => profile.id === trimmed)
  if (byId) return byId
  const lower = trimmed.toLowerCase()
  return profiles.find(profile => profile.name.trim().toLowerCase() === lower)
}

function isNonInteractive(meta: AgentManagementSessionMeta | undefined): string | undefined {
  if (!meta) return undefined
  if (meta.internal) return 'Agent management tools are unavailable inside delegated subagent or team conversations.'
  if (meta.automation) return 'Agent management tools are unavailable during automated runs.'
  if (meta.evalRunId) return 'Agent management tools are unavailable during evaluation runs.'
  return undefined
}

function resolveNamedIds(
  requested: readonly string[],
  available: readonly { id: string; name: string }[],
  label: string,
): { ids: string[]; unresolved: string[]; warnings: string[] } {
  const ids: string[] = []
  const unresolved: string[] = []
  const warnings: string[] = []
  const seen = new Set<string>()
  const seenUnresolved = new Set<string>()
  for (const raw of requested) {
    const token = raw.trim()
    if (!token) continue
    const match = HEX_ID_RE.test(token)
      ? available.find(item => item.id === token)
      : available.find(item => item.name.trim().toLowerCase() === token.toLowerCase())
    if (!match) {
      if (!seenUnresolved.has(token.toLowerCase())) {
        seenUnresolved.add(token.toLowerCase())
        unresolved.push(token)
        warnings.push(`${label} "${token}" was not found and was skipped.`)
      }
      continue
    }
    if (!seen.has(match.id)) {
      seen.add(match.id)
      ids.push(match.id)
    }
  }
  return { ids, unresolved, warnings }
}

function resolveMcpNames(
  requested: readonly string[],
  configuredNames: readonly string[],
): { names: string[]; unresolved: string[]; warnings: string[] } {
  const names: string[] = []
  const unresolved: string[] = []
  const warnings: string[] = []
  const seen = new Set<string>()
  const seenUnresolved = new Set<string>()
  const lookup = new Map(configuredNames.map(name => [name.toLowerCase(), name]))
  for (const raw of requested) {
    const token = raw.trim()
    if (!token) continue
    const canonical = lookup.get(token.toLowerCase())
    if (!canonical) {
      if (!seenUnresolved.has(token.toLowerCase())) {
        seenUnresolved.add(token.toLowerCase())
        unresolved.push(token)
        warnings.push(`MCP server "${token}" is not configured locally and was skipped.`)
      }
      continue
    }
    if (!seen.has(canonical)) {
      seen.add(canonical)
      names.push(canonical)
    }
  }
  return { names, unresolved, warnings }
}

async function configuredMcpServerNames(deps: AgentManagementDeps): Promise<string[]> {
  if (deps.listMcpServers) {
    return (await deps.listMcpServers()).map(server => server.name)
  }
  return Object.keys(deps.store.read().mcp ?? {})
}

function formatUnresolvedResourcesError(
  action: 'create_agent' | 'update_agent',
  unresolved: { skills: readonly string[]; extensions: readonly string[]; mcpServers: readonly string[] },
  options: { targetName?: string; configuredMcp?: readonly string[] } = {},
): string | undefined {
  const parts: string[] = []
  if (unresolved.skills.length) parts.push(`Skill(s): ${unresolved.skills.join(', ')}`)
  if (unresolved.extensions.length) parts.push(`Extension(s): ${unresolved.extensions.join(', ')}`)
  if (unresolved.mcpServers.length) parts.push(`MCP server(s): ${unresolved.mcpServers.join(', ')}`)
  if (!parts.length) return undefined
  const details: string[] = [`Aborted ${action}: unresolved ${parts.join('; ')}.`]
  if (action === 'update_agent' && options.targetName) {
    details.push(`Existing resource bindings on "${options.targetName}" were preserved.`)
  }
  if (unresolved.mcpServers.length && options.configuredMcp !== undefined) {
    details.push(`Configured MCP servers: ${options.configuredMcp.length ? options.configuredMcp.join(', ') : 'none'}.`)
  }
  details.push('Fix the names or pass force: true to explicitly skip unresolved entries.')
  return details.join(' ')
}

function validateRequestedTools(
  requested: readonly string[],
  callerTools: ReadonlySet<string>,
  options: { targetIsCaller: boolean },
): { ok: true; tools: ProfileTool[] } | { ok: false; error: string } {
  const normalized: ProfileTool[] = []
  const seen = new Set<string>()
  for (const raw of requested) {
    const name = raw.trim()
    if (!VALID_PROFILE_TOOL_SET.has(name)) {
      return { ok: false, error: `Unknown tool "${name}". Allowed tools: ${PROFILE_TOOLS.join(', ')}.` }
    }
    if (ADMIN_TOOL_SET.has(name) && !options.targetIsCaller) {
      return {
        ok: false,
        error: `Security boundary: high-privilege agent management tool "${name}" cannot be granted by a model tool call. Ask the user to grant it explicitly in Agents → Tools.`,
      }
    }
    if (!callerTools.has(name) && !options.targetIsCaller) {
      return {
        ok: false,
        error: `Privilege escalation blocked: caller does not hold tool "${name}" and cannot grant it to another agent.`,
      }
    }
    if (!seen.has(name)) {
      seen.add(name)
      normalized.push(name as ProfileTool)
    }
  }
  return { ok: true, tools: normalized }
}

function registryInfoFor(store: PreferenceStore, profile: AgentProfile) {
  const installs = store.read().registryInstalls ?? {}
  const match = Object.values(installs).find(record =>
    record.kind === 'agent' && (
      record.targetId === profile.id
      || record.name.trim().toLowerCase() === profile.name.trim().toLowerCase()
    ),
  )
  if (!match) return undefined
  return {
    sourceName: match.sourceName,
    sourceKind: match.sourceKind,
    installRef: match.installRef,
    version: match.version,
    installedAt: match.installedAt,
    updatedAt: match.updatedAt,
  }
}

function formatProfileDetail(
  store: PreferenceStore,
  profile: AgentProfile,
  skills: readonly Skill[],
  extensions: readonly { id: string; name: string }[],
) {
  const skillById = new Map(skills.map(skill => [skill.id, skill.name]))
  const extById = new Map(extensions.map(ext => [ext.id, ext.name]))
  const recentAudit = (store.read().agentAuditLog ?? [])
    .filter(entry => entry.targetProfileId === profile.id)
    .slice(-10)
  return {
    id: profile.id,
    name: profile.name,
    isDefault: profile.id === DEFAULT_PROFILE_ID,
    description: profile.description,
    instructions: profile.instructions,
    tools: profile.tools ?? [...DEFAULT_PROFILE_TOOLS],
    usesDefaultTools: profile.tools === undefined,
    skills: profile.skillIds.map(id => ({ id, name: skillById.get(id) ?? null })),
    mcpServers: profile.mcpServers,
    extensions: (profile.extensionIds ?? []).map(id => ({ id, name: extById.get(id) ?? null })),
    memory: profile.memory ?? { ...DEFAULT_PROFILE_MEMORY },
    worktreeDefault: profile.worktreeDefault ?? 'off',
    defaultModel: profile.defaultModel ?? null,
    stageRouting: profile.stageRouting ?? { enabled: false },
    revision: profile.revision ?? 1,
    updatedAt: profile.updatedAt ?? null,
    registry: registryInfoFor(store, profile) ?? null,
    recentAudit,
  }
}

function pushAudit(
  draft: { agentAuditLog?: AgentAuditRecord[] },
  record: Omit<AgentAuditRecord, 'id'>,
) {
  const next = [...(draft.agentAuditLog ?? []), { id: randomUUID(), ...record }]
  draft.agentAuditLog = next.slice(-MAX_AUDIT_ENTRIES)
}

function normalizeMemory(input: { enabled: boolean; mode?: string }): ProfileMemoryConfig {
  return {
    enabled: Boolean(input.enabled),
    mode: input.mode === 'direct' ? 'direct' : 'deferred',
  }
}

const CREATE_AGENT_FALLBACK_TOOLS: readonly ProfileTool[] = [
  'read', 'grep', 'find', 'ls', 'list_workspace_files',
  'list_skills', 'load_skill',
  'codemode', 'search_tools', 'list_mcp_servers',
]

const MemoryParam = obj({
  enabled: bool({ description: 'Enable persistent isolated local memory for this agent.' }),
  mode: opt(oneOf(MEMORY_DISCOVERY_MODES, { description: 'Memory tool loading mode (deferred or direct).' })),
})

export function agentManagementExtension(deps: AgentManagementDeps) {
  const getAgentTool = defineTool({
    name: 'get_agent',
    description: 'Inspect full configuration of an agent profile by name or ID, including mapped skill/extension names, tools, memory, registry metadata, revision, and recent audit entries (never returns credentials).',
    parameters: obj({
      agent: str({ description: 'Agent profile name or ID.' }),
    }),
    replay: 'safe',
    execute: async (args, api, context) => {
      const meta = await deps.getSessionMeta(api.conversationId, context)
      const blocked = isNonInteractive(meta)
      if (blocked) return { isError: true, output: [{ type: 'text', text: blocked }] }
      const profile = findProfile(deps.listProfiles(), args.agent)
      if (!profile) {
        const available = deps.listProfiles().map(item => item.name).join(', ')
        return {
          isError: true,
          output: [{ type: 'text', text: `Unknown agent profile "${args.agent}". Available profiles: ${available || 'none'}.` }],
        }
      }
      const [skills, extensions] = await Promise.all([
        deps.listSkills(meta?.workspacePath),
        deps.listExtensions(meta?.workspacePath),
      ])
      const detail = formatProfileDetail(deps.store, profile, skills, extensions)
      return { output: [{ type: 'text', text: JSON.stringify(detail, null, 2) }] }
    },
  })

  const createAgentTool = defineTool({
    name: 'create_agent',
    description: 'Create a new specialized agent profile in preferences. Validates unique name, least-privilege tool bounds (cannot grant agent-admin tools or tools the caller lacks), and resolves skill/extension/MCP names with warnings for missing dependencies.',
    parameters: obj({
      name: str({ description: 'Unique agent name (cannot conflict with Chat/Default or existing profiles).' }),
      description: str({ description: 'Short role summary (max 280 chars).' }),
      instructions: str({ description: 'System instructions defining role boundaries, workflow, and output discipline.' }),
      tools: opt(arr(str(), { description: 'Explicit allowed PROFILE_TOOLS subset. Defaults to read, skill discovery, CodeMode, and MCP discovery/status tools held by the caller if omitted.' })),
      skills: opt(arr(str(), { description: 'Optional skill names or 24-hex IDs to attach.' })),
      mcpServers: opt(arr(str(), { description: 'Optional configured MCP server names to attach.' })),
      extensions: opt(arr(str(), { description: 'Optional Pi extension names or 24-hex IDs to attach.' })),
      memory: opt(MemoryParam),
      worktreeDefault: opt(oneOf(PROFILE_WORKTREE_DEFAULTS, { description: 'Default worktree policy (off or new).' })),
      force: opt(bool({ description: 'When true, allow skipping unresolved skills, extensions, or mcpServers entries instead of aborting.' })),
    }),
    execute: async (args, api, context) => {
      const meta = await deps.getSessionMeta(api.conversationId, context)
      const blocked = isNonInteractive(meta)
      if (blocked) return { isError: true, output: [{ type: 'text', text: blocked }] }

      const name = args.name.trim()
      const description = args.description.trim()
      const instructions = args.instructions.trim()
      if (!name || name.length > 80) return { isError: true, output: [{ type: 'text', text: 'Agent name must be 1–80 characters.' }] }
      if (description.length > 280) return { isError: true, output: [{ type: 'text', text: 'Description must be at most 280 characters.' }] }
      if (!instructions || instructions.length > 20_000) return { isError: true, output: [{ type: 'text', text: 'Instructions must be 1–20,000 characters.' }] }
      if (RESERVED_PROFILE_NAMES.has(name.toLowerCase())) {
        return { isError: true, output: [{ type: 'text', text: `Name "${name}" is reserved for the default Chat agent.` }] }
      }

      const existingProfiles = deps.listProfiles()
      if (existingProfiles.some(profile => profile.name.trim().toLowerCase() === name.toLowerCase())) {
        return { isError: true, output: [{ type: 'text', text: `An agent named "${name}" already exists.` }] }
      }
      const caller = existingProfiles.find(profile => profile.id === meta?.profileId)
      const callerTools = new Set<string>(caller?.tools ?? DEFAULT_PROFILE_TOOLS)

      const requestedTools = args.tools ?? CREATE_AGENT_FALLBACK_TOOLS.filter(tool => callerTools.has(tool))
      const toolCheck = validateRequestedTools(requestedTools, callerTools, { targetIsCaller: false })
      if (!toolCheck.ok) return { isError: true, output: [{ type: 'text', text: toolCheck.error }] }

      const [skills, extensions, configuredMcp] = await Promise.all([
        deps.listSkills(meta?.workspacePath),
        deps.listExtensions(meta?.workspacePath),
        configuredMcpServerNames(deps),
      ])
      const skillRes = resolveNamedIds(args.skills ?? [], skills, 'Skill')
      const extRes = resolveNamedIds(args.extensions ?? [], extensions, 'Extension')
      const mcpRes = resolveMcpNames(args.mcpServers ?? [], configuredMcp)
      const unresolvedError = !args.force
        ? formatUnresolvedResourcesError(
            'create_agent',
            { skills: skillRes.unresolved, extensions: extRes.unresolved, mcpServers: mcpRes.unresolved },
            { configuredMcp },
          )
        : undefined
      if (unresolvedError) {
        return { isError: true, output: [{ type: 'text', text: unresolvedError }] }
      }
      const warnings = [...skillRes.warnings, ...extRes.warnings, ...mcpRes.warnings]

      const now = Date.now()
      const created: AgentProfile = {
        id: randomUUID(),
        name,
        description,
        instructions,
        skillIds: skillRes.ids,
        extensionIds: extRes.ids,
        mcpServers: mcpRes.names,
        tools: toolCheck.tools,
        memory: args.memory ? normalizeMemory(args.memory) : { ...DEFAULT_PROFILE_MEMORY },
        worktreeDefault: (args.worktreeDefault === 'new' ? 'new' : 'off') as ProfileWorktreeDefault,
        stageRouting: { enabled: false },
        revision: 1,
        updatedAt: now,
      }

      await deps.store.update(draft => {
        draft.profiles = [...(draft.profiles ?? []), created]
        pushAudit(draft, {
          at: now,
          action: 'create',
          actorSessionId: api.conversationId,
          actorProfileId: caller?.id ?? meta?.profileId ?? DEFAULT_PROFILE_ID,
          actorProfileName: caller?.name ?? meta?.profileName ?? 'Unknown',
          targetProfileId: created.id,
          targetProfileName: created.name,
          changedFields: ['name', 'description', 'instructions', 'tools', 'skillIds', 'extensionIds', 'mcpServers', 'memory', 'worktreeDefault'],
          revision: 1,
          ...(warnings.length ? { warnings } : {}),
        })
      })

      await deps.governanceLog?.append({
        kind: 'version_applied',
        actor: {
          kind: 'agent',
          name: caller?.name ?? meta?.profileName ?? 'Agent',
          sessionId: api.conversationId,
        },
        target: { kind: 'profile', id: created.id, name: created.name, fromVersion: 0, toVersion: 1 },
        title: `Created agent "${created.name}"`,
        change: `Created specialized agent with ${created.tools?.length ?? 0} tool(s) and ${created.skillIds.length} skill(s).`,
        verification: { tier: 'tier0_none', status: 'pending', summary: 'Newly created via create_agent; run smoke test if needed.' },
        sourceSessionIds: [api.conversationId],
        afterSnapshot: snapshotProfile(created),
      }).catch(() => {})

      return {
        output: [{
          type: 'text',
          text: JSON.stringify({
            status: 'created',
            profile: formatProfileDetail(deps.store, created, skills, extensions),
            warnings,
          }, null, 2),
        }],
      }
    },
  })

  const updateAgentTool = defineTool({
    name: 'update_agent',
    description: 'Partially update an existing agent profile by name or ID. Preserves omitted fields, enforces optimistic concurrency (expectedRevision), prevents privilege escalation and self-lockout, protects the default Chat agent unless confirmProtected is true, and records an audit entry.',
    parameters: obj({
      agent: str({ description: 'Target agent profile name or ID.' }),
      description: opt(str({ description: 'New role summary (max 280 chars).' })),
      instructions: opt(str({ description: 'New system instructions (1–20,000 chars).' })),
      tools: opt(arr(str(), { description: 'Replacement allowed PROFILE_TOOLS subset.' })),
      skills: opt(arr(str(), { description: 'Replacement skill names or 24-hex IDs.' })),
      mcpServers: opt(arr(str(), { description: 'Replacement configured MCP server names.' })),
      extensions: opt(arr(str(), { description: 'Replacement Pi extension names or 24-hex IDs.' })),
      memory: opt(MemoryParam),
      worktreeDefault: opt(oneOf(PROFILE_WORKTREE_DEFAULTS, { description: 'Default worktree policy (off or new).' })),
      expectedRevision: opt(int({ description: 'Optimistic concurrency guard: revision returned by get_agent.' })),
      confirmProtected: opt(bool({ description: 'Required to update tools or instructions on the reserved default Chat agent (after user confirmation).' })),
      force: opt(bool({ description: 'When true, allow dropping unresolved skills, extensions, or mcpServers entries instead of aborting.' })),
    }),
    execute: async (args, api, context) => {
      const meta = await deps.getSessionMeta(api.conversationId, context)
      const blocked = isNonInteractive(meta)
      if (blocked) return { isError: true, output: [{ type: 'text', text: blocked }] }

      const profiles = deps.listProfiles()
      const target = findProfile(profiles, args.agent)
      if (!target) {
        const available = profiles.map(item => item.name).join(', ')
        return {
          isError: true,
          output: [{ type: 'text', text: `Unknown agent profile "${args.agent}". Available profiles: ${available || 'none'}.` }],
        }
      }
      const caller = profiles.find(profile => profile.id === meta?.profileId)
      const callerTools = new Set<string>(caller?.tools ?? DEFAULT_PROFILE_TOOLS)
      const targetIsCaller = target.id === caller?.id
      const isDefault = target.id === DEFAULT_PROFILE_ID

      if (targetIsCaller) {
        return {
          isError: true,
          output: [{ type: 'text', text: 'Self-modification blocked: an agent cannot modify its own active profile. Ask the user to update it in Agents.' }],
        }
      }
      if (isDefault && (args.tools !== undefined || args.instructions !== undefined) && !args.confirmProtected) {
        return {
          isError: true,
          output: [{ type: 'text', text: 'Default Chat agent protection: changing tools or instructions on the default Chat agent requires user confirmation and confirmProtected: true.' }],
        }
      }
      const currentRevision = target.revision ?? 1
      if (args.expectedRevision !== undefined && args.expectedRevision !== currentRevision) {
        return {
          isError: true,
          output: [{ type: 'text', text: `Conflict: "${target.name}" is now at revision ${currentRevision}, expected ${args.expectedRevision}. Call get_agent to refresh before updating.` }],
        }
      }

      if (args.description !== undefined && args.description.trim().length > 280) {
        return { isError: true, output: [{ type: 'text', text: 'Description must be at most 280 characters.' }] }
      }
      if (args.instructions !== undefined && (!args.instructions.trim() || args.instructions.trim().length > 20_000)) {
        return { isError: true, output: [{ type: 'text', text: 'Instructions must be 1–20,000 characters.' }] }
      }

      let validatedTools: ProfileTool[] | undefined
      if (args.tools !== undefined) {
        const toolCheck = validateRequestedTools(args.tools, callerTools, { targetIsCaller: false })
        if (!toolCheck.ok) return { isError: true, output: [{ type: 'text', text: toolCheck.error }] }
        validatedTools = toolCheck.tools
      }

      const [skills, extensions, configuredMcp] = await Promise.all([
        deps.listSkills(meta?.workspacePath),
        deps.listExtensions(meta?.workspacePath),
        args.mcpServers !== undefined ? configuredMcpServerNames(deps) : Promise.resolve<string[]>([]),
      ])
      const warnings: string[] = []
      const changedFields: string[] = []
      const skillRes = args.skills !== undefined ? resolveNamedIds(args.skills, skills, 'Skill') : undefined
      const extRes = args.extensions !== undefined ? resolveNamedIds(args.extensions, extensions, 'Extension') : undefined
      const mcpRes = args.mcpServers !== undefined ? resolveMcpNames(args.mcpServers, configuredMcp) : undefined
      const unresolvedError = !args.force
        ? formatUnresolvedResourcesError(
            'update_agent',
            {
              skills: skillRes?.unresolved ?? [],
              extensions: extRes?.unresolved ?? [],
              mcpServers: mcpRes?.unresolved ?? [],
            },
            { targetName: target.name, configuredMcp },
          )
        : undefined
      if (unresolvedError) {
        return { isError: true, output: [{ type: 'text', text: unresolvedError }] }
      }
      if (skillRes) warnings.push(...skillRes.warnings)
      if (extRes) warnings.push(...extRes.warnings)
      if (mcpRes) warnings.push(...mcpRes.warnings)
      const nextSkillIds = skillRes?.ids
      const nextExtIds = extRes?.ids
      const nextMcp = mcpRes?.names

      const now = Date.now()
      const nextRevision = currentRevision + 1
      const beforeProfileSnapshot = snapshotProfile(target)

      const result = await deps.store.update(draft => {
        const record = isDefault
          ? { ...DEFAULT_AGENT_PROFILE, ...draft.defaultProfile, id: DEFAULT_PROFILE_ID, name: DEFAULT_AGENT_PROFILE.name }
          : (draft.profiles ?? []).find(item => item.id === target.id)
        if (!record) return { error: `Agent profile "${target.name}" no longer exists.` }
        const liveRevision = record.revision ?? 1
        if (args.expectedRevision !== undefined && args.expectedRevision !== liveRevision) {
          return { error: `Conflict: "${target.name}" changed concurrently to revision ${liveRevision}.` }
        }
        const before = {
          description: record.description,
          instructionsLength: record.instructions.length,
          tools: record.tools ?? [...DEFAULT_PROFILE_TOOLS],
          skillCount: record.skillIds.length,
          mcpServers: record.mcpServers,
          extensionCount: (record.extensionIds ?? []).length,
          memory: record.memory ?? { ...DEFAULT_PROFILE_MEMORY },
          worktreeDefault: record.worktreeDefault ?? 'off',
        }
        if (args.description !== undefined && args.description.trim() !== record.description) {
          record.description = args.description.trim()
          changedFields.push('description')
        }
        if (args.instructions !== undefined && args.instructions.trim() !== record.instructions) {
          record.instructions = args.instructions.trim()
          changedFields.push('instructions')
        }
        if (validatedTools !== undefined) {
          record.tools = validatedTools
          changedFields.push('tools')
        }
        if (nextSkillIds !== undefined) {
          record.skillIds = nextSkillIds
          changedFields.push('skillIds')
        }
        if (nextExtIds !== undefined) {
          record.extensionIds = nextExtIds
          changedFields.push('extensionIds')
        }
        if (nextMcp !== undefined) {
          record.mcpServers = nextMcp
          changedFields.push('mcpServers')
        }
        if (args.memory !== undefined) {
          record.memory = normalizeMemory(args.memory)
          changedFields.push('memory')
        }
        if (args.worktreeDefault !== undefined) {
          record.worktreeDefault = args.worktreeDefault === 'new' ? 'new' : 'off'
          changedFields.push('worktreeDefault')
        }
        record.revision = nextRevision
        record.updatedAt = now
        if (isDefault) {
          const { id: _id, name: _name, ...rest } = record
          draft.defaultProfile = {
            ...rest,
            inheritSkills: draft.defaultProfile?.inheritSkills ?? (nextSkillIds === undefined),
            inheritExtensions: draft.defaultProfile?.inheritExtensions ?? (nextExtIds === undefined),
            inheritMcp: draft.defaultProfile?.inheritMcp ?? false,
          }
        }
        pushAudit(draft, {
          at: now,
          action: 'update',
          actorSessionId: api.conversationId,
          actorProfileId: caller?.id ?? meta?.profileId ?? DEFAULT_PROFILE_ID,
          actorProfileName: caller?.name ?? meta?.profileName ?? 'Unknown',
          targetProfileId: target.id,
          targetProfileName: target.name,
          changedFields,
          revision: nextRevision,
          ...(warnings.length ? { warnings } : {}),
        })
        const after = {
          description: record.description,
          instructionsLength: record.instructions.length,
          tools: record.tools ?? [...DEFAULT_PROFILE_TOOLS],
          skillCount: record.skillIds.length,
          mcpServers: record.mcpServers,
          extensionCount: (record.extensionIds ?? []).length,
          memory: record.memory ?? { ...DEFAULT_PROFILE_MEMORY },
          worktreeDefault: record.worktreeDefault ?? 'off',
        }
        return { record, before, after }
      })

      if ('error' in result && result.error) {
        return { isError: true, output: [{ type: 'text', text: result.error }] }
      }
      await deps.governanceLog?.append({
        kind: 'version_applied',
        actor: {
          kind: 'agent',
          name: caller?.name ?? meta?.profileName ?? 'Agent',
          sessionId: api.conversationId,
        },
        target: { kind: 'profile', id: target.id, name: target.name, fromVersion: currentRevision, toVersion: nextRevision },
        title: `Updated agent "${target.name}" (${changedFields.join(', ') || 'revision bump'})`,
        change: changedFields.length ? `Modified fields: ${changedFields.join(', ')}.` : 'Configuration saved.',
        verification: { tier: 'tier0_none', status: 'pending', summary: 'Applied via update_agent; publish a briefing or run eval verification to record outcome.' },
        sourceSessionIds: [api.conversationId],
        beforeSnapshot: beforeProfileSnapshot,
        ...(result.record ? { afterSnapshot: snapshotProfile(result.record) } : {}),
      }).catch(() => {})
      return {
        output: [{
          type: 'text',
          text: JSON.stringify({
            status: 'updated',
            target: { id: target.id, name: target.name, isDefault },
            revision: nextRevision,
            updatedAt: now,
            changedFields,
            diff: { before: result.before, after: result.after },
            note: 'Persisted immediately. New chats and subsequent delegate_agent calls use the updated configuration; active runs keep their loaded configuration.',
            warnings,
          }, null, 2),
        }],
      }
    },
  })

  const updateTeamTool = defineTool({
    name: 'update_team',
    description: 'Update an existing Team workflow, budget guardrails (maxDurationMs, maxTotalTokens, maxDelegations, maxChildTurns), or member handoff prompts by team name or ID. Blocked in subagent, team, automation, and evaluation runs.',
    parameters: obj({
      team: str({ description: 'Target team name or ID.' }),
      workflow: opt(str({ description: 'Replacement team workflow guidance (max 8,000 chars).' })),
      budget: opt(obj({
        maxTotalTokens: opt(int({ description: 'Max total tokens across a team run (1–100,000,000).' })),
        maxDurationMs: opt(int({ description: 'Max wall-clock duration in milliseconds (1–86,400,000).' })),
        maxDelegations: opt(int({ description: 'Max leader delegations per run (1–100).' })),
        maxChildTurns: opt(int({ description: 'Max turns per delegated member (1–200).' })),
      })),
      memberHandoffs: opt(arr(obj({
        role: str({ description: 'Existing member role name.' }),
        handoff: str({ description: 'Updated handoff instructions for this role (max 2,000 chars).' }),
      }), { description: 'Partial updates to member handoff instructions matched by role.' })),
    }),
    execute: async (args, api, context) => {
      const meta = await deps.getSessionMeta(api.conversationId, context)
      const blocked = isNonInteractive(meta)
      if (blocked) return { isError: true, output: [{ type: 'text', text: blocked }] }

      const allTeams = deps.listTeams ? deps.listTeams() : (deps.store.read().teams ?? [])
      const trimmed = args.team.trim()
      const target = allTeams.find(item => item.id === trimmed)
        ?? allTeams.find(item => item.name.trim().toLowerCase() === trimmed.toLowerCase())
      if (!target) {
        const available = allTeams.map(item => item.name).join(', ')
        return {
          isError: true,
          output: [{ type: 'text', text: `Unknown team "${args.team}". Available teams: ${available || 'none'}.` }],
        }
      }
      if (args.workflow !== undefined && args.workflow.trim().length > 8_000) {
        return { isError: true, output: [{ type: 'text', text: 'Team workflow must be at most 8,000 characters.' }] }
      }
      if (args.budget) {
        const b = args.budget
        if (b.maxTotalTokens !== undefined && (b.maxTotalTokens < 1 || b.maxTotalTokens > 100_000_000)) {
          return { isError: true, output: [{ type: 'text', text: 'budget.maxTotalTokens must be between 1 and 100,000,000.' }] }
        }
        if (b.maxDurationMs !== undefined && (b.maxDurationMs < 1 || b.maxDurationMs > 86_400_000)) {
          return { isError: true, output: [{ type: 'text', text: 'budget.maxDurationMs must be between 1 and 86,400,000.' }] }
        }
        if (b.maxDelegations !== undefined && (b.maxDelegations < 1 || b.maxDelegations > 100)) {
          return { isError: true, output: [{ type: 'text', text: 'budget.maxDelegations must be between 1 and 100.' }] }
        }
        if (b.maxChildTurns !== undefined && (b.maxChildTurns < 1 || b.maxChildTurns > 200)) {
          return { isError: true, output: [{ type: 'text', text: 'budget.maxChildTurns must be between 1 and 200.' }] }
        }
      }
      for (const item of args.memberHandoffs ?? []) {
        if (item.handoff.trim().length > 2_000) {
          return { isError: true, output: [{ type: 'text', text: `Handoff for role "${item.role}" exceeds 2,000 characters.` }] }
        }
      }

      const profiles = deps.listProfiles()
      const caller = profiles.find(profile => profile.id === meta?.profileId)
      const now = Date.now()
      const warnings: string[] = []
      const changedFields: string[] = []
      const beforeTeamSnapshot = snapshotTeam(target)

      const result = await deps.store.update(draft => {
        const list = [...(draft.teams ?? [])]
        const index = list.findIndex(item => item.id === target.id)
        if (index < 0) return { error: `Team "${target.name}" no longer exists.` }
        const current = structuredClone(list[index])
        const before = {
          workflowLength: current.workflow.length,
          budget: current.budget ? { ...current.budget } : undefined,
        }
        if (args.workflow !== undefined && args.workflow.trim() !== current.workflow) {
          current.workflow = args.workflow.trim()
          changedFields.push('workflow')
        }
        if (args.budget) {
          const nextBudget: TeamBudget = { ...current.budget }
          if (args.budget.maxTotalTokens !== undefined) nextBudget.maxTotalTokens = args.budget.maxTotalTokens
          if (args.budget.maxDurationMs !== undefined) nextBudget.maxDurationMs = args.budget.maxDurationMs
          if (args.budget.maxDelegations !== undefined) nextBudget.maxDelegations = args.budget.maxDelegations
          if (args.budget.maxChildTurns !== undefined) nextBudget.maxChildTurns = args.budget.maxChildTurns
          current.budget = nextBudget
          changedFields.push('budget')
        }
        if (args.memberHandoffs?.length) {
          for (const patch of args.memberHandoffs) {
            const member = current.members.find(m => m.role.trim().toLowerCase() === patch.role.trim().toLowerCase())
            if (!member) {
              warnings.push(`Member role "${patch.role}" not found in team "${current.name}".`)
              continue
            }
            if (member.handoff !== patch.handoff.trim()) {
              member.handoff = patch.handoff.trim()
              if (!changedFields.includes('members')) changedFields.push('members')
            }
          }
        }
        list[index] = current
        draft.teams = list
        pushAudit(draft, {
          at: now,
          action: 'update',
          actorSessionId: api.conversationId,
          actorProfileId: caller?.id ?? meta?.profileId ?? DEFAULT_PROFILE_ID,
          actorProfileName: caller?.name ?? meta?.profileName ?? 'Unknown',
          targetProfileId: `team:${current.id}`,
          targetProfileName: current.name,
          changedFields,
          revision: 1,
          ...(warnings.length ? { warnings } : {}),
        })
        const after = {
          workflowLength: current.workflow.length,
          budget: current.budget ? { ...current.budget } : undefined,
        }
        return { team: current, before, after }
      })

      if ('error' in result && result.error) {
        return { isError: true, output: [{ type: 'text', text: result.error }] }
      }
      await deps.governanceLog?.append({
        kind: 'version_applied',
        actor: {
          kind: 'agent',
          name: caller?.name ?? meta?.profileName ?? 'Agent',
          sessionId: api.conversationId,
        },
        target: { kind: 'team', id: target.id, name: target.name },
        title: `Updated team "${target.name}" (${changedFields.join(', ') || 'config'})`,
        change: changedFields.length ? `Modified team fields: ${changedFields.join(', ')}.` : 'Team configuration saved.',
        verification: { tier: 'tier0_none', status: 'pending', summary: 'Applied via update_team.' },
        sourceSessionIds: [api.conversationId],
        beforeSnapshot: beforeTeamSnapshot,
        ...(result.team ? { afterSnapshot: snapshotTeam(result.team) } : {}),
      }).catch(() => {})
      return {
        output: [{
          type: 'text',
          text: JSON.stringify({
            status: 'updated',
            target: { kind: 'team', id: target.id, name: target.name },
            updatedAt: now,
            changedFields,
            diff: { before: result.before, after: result.after },
            note: 'Persisted immediately. New Team runs use the updated workflow, handoffs, and budget guardrails.',
            warnings,
          }, null, 2),
        }],
      }
    },
  })

  return {
    getAgentExt: defineExtension({ name: 'profile-tool-get_agent', tools: [getAgentTool] }),
    createAgentExt: defineExtension({ name: 'profile-tool-create_agent', tools: [createAgentTool] }),
    updateAgentExt: defineExtension({ name: 'profile-tool-update_agent', tools: [updateAgentTool] }),
    updateTeamExt: defineExtension({ name: 'profile-tool-update_team', tools: [updateTeamTool] }),
  }
}
