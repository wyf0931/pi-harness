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
  ProfileMemoryConfig,
  ProfileTool,
  ProfileWorktreeDefault,
  Skill,
} from '../protocol/index.ts'
import type { PreferenceStore } from './preferences.ts'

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
  listProfiles: () => AgentProfile[]
  listSkills: (workspacePath?: string) => Promise<Skill[]>
  listExtensions: (workspacePath?: string) => Promise<{ id: string; name: string }[]>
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
): { ids: string[]; warnings: string[] } {
  const ids: string[] = []
  const warnings: string[] = []
  const seen = new Set<string>()
  for (const raw of requested) {
    const token = raw.trim()
    if (!token) continue
    const match = HEX_ID_RE.test(token)
      ? available.find(item => item.id === token)
      : available.find(item => item.name.trim().toLowerCase() === token.toLowerCase())
    if (!match) {
      warnings.push(`${label} "${token}" was not found and was skipped.`)
      continue
    }
    if (!seen.has(match.id)) {
      seen.add(match.id)
      ids.push(match.id)
    }
  }
  return { ids, warnings }
}

function resolveMcpNames(
  requested: readonly string[],
  configuredNames: readonly string[],
): { names: string[]; warnings: string[] } {
  const names: string[] = []
  const warnings: string[] = []
  const seen = new Set<string>()
  const lookup = new Map(configuredNames.map(name => [name.toLowerCase(), name]))
  for (const raw of requested) {
    const token = raw.trim()
    if (!token) continue
    const canonical = lookup.get(token.toLowerCase())
    if (!canonical) {
      warnings.push(`MCP server "${token}" is not configured locally and was skipped.`)
      continue
    }
    if (!seen.has(canonical)) {
      seen.add(canonical)
      names.push(canonical)
    }
  }
  return { names, warnings }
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
      tools: opt(arr(str(), { description: 'Explicit allowed PROFILE_TOOLS subset. Defaults to least-privilege read/skill discovery if omitted.' })),
      skills: opt(arr(str(), { description: 'Optional skill names or 24-hex IDs to attach.' })),
      mcpServers: opt(arr(str(), { description: 'Optional configured MCP server names to attach.' })),
      extensions: opt(arr(str(), { description: 'Optional Pi extension names or 24-hex IDs to attach.' })),
      memory: opt(MemoryParam),
      worktreeDefault: opt(oneOf(PROFILE_WORKTREE_DEFAULTS, { description: 'Default worktree policy (off or new).' })),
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

      const requestedTools = args.tools ?? ['read', 'grep', 'find', 'ls', 'list_workspace_files', 'list_skills', 'load_skill']
      const toolCheck = validateRequestedTools(requestedTools, callerTools, { targetIsCaller: false })
      if (!toolCheck.ok) return { isError: true, output: [{ type: 'text', text: toolCheck.error }] }

      const [skills, extensions] = await Promise.all([
        deps.listSkills(meta?.workspacePath),
        deps.listExtensions(meta?.workspacePath),
      ])
      const skillRes = resolveNamedIds(args.skills ?? [], skills, 'Skill')
      const extRes = resolveNamedIds(args.extensions ?? [], extensions, 'Extension')
      const mcpRes = resolveMcpNames(args.mcpServers ?? [], Object.keys(deps.store.read().mcp ?? {}))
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

      const [skills, extensions] = await Promise.all([
        deps.listSkills(meta?.workspacePath),
        deps.listExtensions(meta?.workspacePath),
      ])
      const warnings: string[] = []
      const changedFields: string[] = []
      const nextSkillIds = args.skills !== undefined
        ? (() => {
            const res = resolveNamedIds(args.skills, skills, 'Skill')
            warnings.push(...res.warnings)
            return res.ids
          })()
        : undefined
      const nextExtIds = args.extensions !== undefined
        ? (() => {
            const res = resolveNamedIds(args.extensions, extensions, 'Extension')
            warnings.push(...res.warnings)
            return res.ids
          })()
        : undefined
      const nextMcp = args.mcpServers !== undefined
        ? (() => {
            const res = resolveMcpNames(args.mcpServers, Object.keys(deps.store.read().mcp ?? {}))
            warnings.push(...res.warnings)
            return res.names
          })()
        : undefined

      const now = Date.now()
      const nextRevision = currentRevision + 1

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

  return {
    getAgentExt: defineExtension({ name: 'profile-tool-get_agent', tools: [getAgentTool] }),
    createAgentExt: defineExtension({ name: 'profile-tool-create_agent', tools: [createAgentTool] }),
    updateAgentExt: defineExtension({ name: 'profile-tool-update_agent', tools: [updateAgentTool] }),
  }
}
