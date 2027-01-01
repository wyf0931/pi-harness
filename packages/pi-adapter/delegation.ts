import type { Context } from '@earendil-works/chord/context'
import { AgentDoc, defineExtension, defineTool } from '@earendil-works/pi-durable'
import type { ConversationId, EntryRecord, ModelRef, Tx } from '@earendil-works/pi-durable'
import { obj, opt, str } from '@earendil-works/pi-schema'
import { DEFAULT_PROFILE_TOOLS, DEFAULT_TEAM_BUDGET, parseExternalEngineId } from '../protocol/index.ts'
import type { AgentProfile, ExternalEngineId, StageModelChoice } from '../protocol/index.ts'
import { appendRuntimeContext, buildRuntimeContextBlock } from './runtime-context.ts'
import type { RuntimeClock } from './runtime-context.ts'

export type DelegationMode = 'team' | 'subagent'

/** Default maximum recursion depth for non-Team `delegate_agent` calls (0 = root, 1 = child, 2 = leaf grandchild). */
export const DEFAULT_MAX_DELEGATION_DEPTH = 2
/** Default maximum total delegated conversations per root turn/run for non-Team `delegate_agent` calls. */
export const DEFAULT_MAX_SUBAGENT_DELEGATIONS = DEFAULT_TEAM_BUDGET.maxDelegations ?? 12
/** Default max LLM turns per delegated subagent when no lower global/team limit is configured. */
export const DEFAULT_SUBAGENT_MAX_TURNS = DEFAULT_TEAM_BUDGET.maxChildTurns ?? 40

export type ChildConversationOptions = {
  /** Allow `ask_user` in an authorized Team orchestrator leader (forwarded to parent chat). */
  allowAskUser?: boolean
  /** Allow `list_agents` and `delegate_agent` in an authorized Team orchestrator leader or non-Team subagent below max depth. */
  allowSubagents?: boolean
  /** Never enabled for child/team/subagent sessions (defense in depth against privilege escalation). */
  allowAgentAdmin?: boolean
  /** Mark child as the orchestrator Team leader so `ask_user` forwards to parent conversation. */
  teamLeader?: boolean
  /** Optional profile ID allowlist scoping `list_agents` / `delegate_agent` to the team roster. */
  allowedProfiles?: string[]
  /** Optional per-worker max LLM turns cap inherited from team budget. */
  maxChildTurns?: number
  /** Optional max recursion depth cap for non-Team `delegate_agent` children. */
  maxDelegationDepth?: number
  /**
   * Optional pre-validated `profile.defaultModel` override resolved before entering `tx`.
   * - `StageModelChoice`: use this model & optional thinkingLevel for the child conversation.
   * - `null`: `profile.defaultModel` was checked and is unavailable; fall back to the parent model.
   * - `undefined`: caller did not pre-resolve (configureChild checks catalog availability).
   */
  resolvedModel?: StageModelChoice | null
}

export type ChildConversationSetup = (
  tx: Tx,
  parent: ConversationId,
  child: ConversationId,
  profile: AgentProfile,
  model: ModelRef | undefined,
  role: string,
  mode: DelegationMode,
  options?: ChildConversationOptions,
) => Promise<void>

export type DelegationDetails = {
  conversationId: number
  profileId: string
  profileName: string
  role: string
  external?: true
  engineId?: ExternalEngineId
  externalSessionId?: string
}

export type ExternalDelegationTarget = {
  engineId: ExternalEngineId
  profileId: string
  name: string
  description: string
  permissionMode: string
  model?: string
}

export type ExternalDelegationRunParams = {
  parentConversationId: ConversationId
  childConversationId: ConversationId
  engineId: ExternalEngineId
  role: string
  prompt: string
  taskSummary?: string
  resumeSessionId?: string
  context: Context
}

export type ExternalDelegationRunResult = {
  ok: boolean
  status: string
  text: string
  error?: string
  externalSessionId?: string
}

export type ExternalDelegationBridge = {
  listEnabled: () => ExternalDelegationTarget[]
  resolve: (query: string) => (ExternalDelegationTarget & { enabled: boolean }) | undefined
  configureExternalChild: (
    tx: Tx,
    parent: ConversationId,
    child: ConversationId,
    engineId: ExternalEngineId,
    engineName: string,
    role: string,
  ) => Promise<void>
  runExternal: (params: ExternalDelegationRunParams) => Promise<ExternalDelegationRunResult>
}

type AssistantModelMessage = Extract<NonNullable<EntryRecord['model']>[number], { role: 'assistant' }>

type ChildConversationRunner = {
  conversation: (id: ConversationId, context: Context) => Promise<{
    submit: (
      request: { type: 'input'; content: string; requestId: string },
      context: Context,
    ) => Promise<{ wait: (context: Context) => Promise<{ status: string; type?: string; answer?: EntryRecord['id'] } | undefined> }>
  } | undefined>
  readAnswer: (childId: ConversationId, answerId: EntryRecord['id'], context: Context) => Promise<AssistantModelMessage | undefined>
  signal?: AbortSignal
}

export type ChildConversationResult = {
  ok: boolean
  status: string
  answer?: AssistantModelMessage
  text: string
}

/**
 * Unified child-conversation execution primitive shared by both static Team workflows
 * and dynamic Agent-as-Tool (`delegate_agent`) subagent delegations.
 */
export async function runChildConversation(
  runtime: ChildConversationRunner,
  childId: ConversationId,
  requestId: string,
  content: string,
  context: Context,
  clock?: RuntimeClock,
): Promise<ChildConversationResult> {
  try {
    const child = await runtime.conversation(childId, context)
    if (!child) return { ok: false, status: 'missing', text: '' }
    const modelContent = appendRuntimeContext(content, buildRuntimeContextBlock(clock))
    const submitted = await child.submit({ type: 'input', content: modelContent, requestId }, context)
    const settled = await submitted.wait(context)
    if (settled?.status !== 'done' || settled.type !== 'input' || settled.answer === undefined) {
      return { ok: false, status: settled?.status ?? 'failed', text: '' }
    }
    const answer = await runtime.readAnswer(childId, settled.answer, context)
    if (!answer) return { ok: false, status: 'no-answer', text: '' }
    const text = answer.content
      .flatMap(part => part.type === 'text' && part.text ? [part.text] : [])
      .join('')
      .trim()
    return { ok: Boolean(text), status: text ? 'done' : 'empty', answer, text }
  } catch (error) {
    if (runtime.signal?.aborted) throw error
    return { ok: false, status: 'failed', text: '' }
  }
}

export function delegationDetailsOf(value: unknown): DelegationDetails | undefined {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  if (
    typeof record.conversationId !== 'number' ||
    !Number.isInteger(record.conversationId) ||
    typeof record.profileId !== 'string' ||
    typeof record.profileName !== 'string' ||
    typeof record.role !== 'string'
  ) {
    return undefined
  }
  const engineId = typeof record.engineId === 'string' ? parseExternalEngineId(record.engineId) : undefined
  return {
    conversationId: record.conversationId,
    profileId: record.profileId,
    profileName: record.profileName,
    role: record.role,
    ...(record.external === true ? { external: true as const } : {}),
    ...(engineId ? { engineId } : {}),
    ...(typeof record.externalSessionId === 'string' && record.externalSessionId ? { externalSessionId: record.externalSessionId } : {}),
  }
}

export function delegationDetailsFrom(entry: EntryRecord): DelegationDetails[] {
  const found: DelegationDetails[] = []
  for (const message of entry.model ?? []) {
    if (message.role !== 'toolResult') continue
    const details = delegationDetailsOf((message as { details?: unknown }).details)
    if (details) found.push(details)
  }
  return found
}

function summarizeProfile(profile: AgentProfile): string {
  const tools = (profile.tools ?? DEFAULT_PROFILE_TOOLS).filter(tool => tool !== 'delegate_agent' && tool !== 'list_agents')
  const parts = [
    profile.description.trim() || 'No description provided.',
    `tools: ${tools.length ? tools.join(', ') : 'none'}`,
  ]
  if (profile.skillIds.length) parts.push(`skills: ${profile.skillIds.length}`)
  if (profile.mcpServers.length) parts.push(`mcp: ${profile.mcpServers.join(', ')}`)
  return `- ${profile.name} (id: ${profile.id}) — ${parts.join(' | ')}`
}

function resolveProfile(profiles: AgentProfile[], query: string): AgentProfile | undefined {
  const trimmed = query.trim()
  if (!trimmed) return undefined
  const exactId = profiles.find(profile => profile.id === trimmed)
  if (exactId) return exactId
  const lower = trimmed.toLowerCase()
  return profiles.find(profile => profile.name.trim().toLowerCase() === lower)
}

function summarizeExternalTarget(target: ExternalDelegationTarget): string {
  const meta = [`External CLI`, `engine: ${target.engineId}`, `permission: ${target.permissionMode}`]
  if (target.model) meta.push(`model: ${target.model}`)
  return `- ${target.name} (id: ${target.profileId}) — [${meta.join(' | ')}] ${target.description}`
}

const maxDelegatedOutput = 16_000

export function delegationExtension(
  listProfiles: () => AgentProfile[],
  configureChild: ChildConversationSetup,
  prepareProfile?: (profile: AgentProfile) => Promise<void>,
  clock?: RuntimeClock,
  resolveRoster?: (conversationId: ConversationId, context: Context) => Promise<readonly string[] | undefined>,
  resolveProfileModel?: (profile: AgentProfile) => Promise<StageModelChoice | null>,
  checkBudget?: (conversationId: ConversationId, taskId: number, context: Context) => Promise<string | undefined>,
  resolveCaller?: (conversationId: ConversationId, context: Context) => Promise<{
    profileId?: string
    teamLeader?: boolean
    delegationDepth?: number
    inTeam?: boolean
  } | undefined>,
  externalBridge?: ExternalDelegationBridge,
  options?: { maxDelegationDepth?: number },
) {
  const maxDelegationDepth = options?.maxDelegationDepth ?? DEFAULT_MAX_DELEGATION_DEPTH
  async function scopedProfiles(conversationId: ConversationId, context: Context): Promise<AgentProfile[]> {
    const all = listProfiles()
    if (!resolveRoster) return all
    const roster = await resolveRoster(conversationId, context)
    if (!roster) return all
    const allowed = new Set(roster)
    return all.filter(profile => allowed.has(profile.id))
  }
  async function scopedExternalTargets(conversationId: ConversationId, context: Context): Promise<ExternalDelegationTarget[]> {
    if (!externalBridge) return []
    const enabled = externalBridge.listEnabled()
    if (!resolveRoster) return enabled
    const roster = await resolveRoster(conversationId, context)
    if (!roster) return enabled
    const allowed = new Set(roster)
    return enabled.filter(target => allowed.has(target.profileId) || allowed.has(target.engineId))
  }
  return defineExtension({
    name: 'profile-delegation',
    tools: [
      defineTool({
        name: 'list_agents',
        description: 'List available agent profiles and enabled local external CLI agents that can be delegated self-contained subtasks via delegate_agent.',
        parameters: obj({}),
        execute: async (_args, api, context) => {
          const [profiles, externals] = await Promise.all([
            scopedProfiles(api.conversationId, context),
            scopedExternalTargets(api.conversationId, context),
          ])
          const lines = [
            ...profiles.map(summarizeProfile),
            ...externals.map(summarizeExternalTarget),
          ]
          const text = lines.join('\n')
          return { output: [{ type: 'text', text: text.slice(0, maxDelegatedOutput) || 'No agent profiles available.' }] }
        },
      }),
      defineTool({
        name: 'delegate_agent',
        description: 'Delegate a self-contained subtask to a specialized agent profile, another isolated instance of the same agent profile (self-delegation for genuinely independent parallel branches or isolated context — never for trivial single-step tasks), or an enabled local external CLI agent (e.g. Antigravity, Codex, Claude Code, Pi). Issue multiple delegate_agent calls in one turn to collaborate in parallel. Recursion is bounded by depth and per-run delegation limits. Pass concise context packs and workspace file pointers instead of pasting full upstream documents.',
        parameters: obj({
          agent: str({ description: 'Target agent profile name/ID or enabled local CLI agent (e.g. "codex", "claude-code", "antigravity", "pi", or "external:codex"). Call list_agents first if unsure.' }),
          task: str({ description: 'Clear, self-contained task instructions, acceptance criteria, and expected deliverable for the subagent.' }),
          context: opt(str({ description: 'Concise background context, constraints, and relevant workspace file paths (pointers over full dumps).' })),
          role: opt(str({ description: 'Optional role label for this delegation (defaults to the target agent name).' })),
          resume_session_id: opt(str({ description: 'Optional external agent session/thread ID from a previous external delegation to continue that session.' })),
        }),
        replay: 'safe',
        execute: async (args, api, context) => {
          const caller = await resolveCaller?.(api.conversationId, context)
          const callerDepth = caller?.delegationDepth ?? 0
          if (!caller?.teamLeader && callerDepth >= maxDelegationDepth) {
            return {
              isError: true,
              output: [{
                type: 'text',
                text: `Delegation depth limit reached (${callerDepth}/${maxDelegationDepth}). Complete this task directly without further delegation.`,
              }],
            }
          }
          const budgetNotice = await checkBudget?.(api.conversationId, api.taskId, context)
          if (budgetNotice) {
            return {
              isError: true,
              output: [{ type: 'text', text: budgetNotice }],
            }
          }
          const [profiles, externals] = await Promise.all([
            scopedProfiles(api.conversationId, context),
            scopedExternalTargets(api.conversationId, context),
          ])
          const explicitExternal = args.agent.trim().startsWith('external:')
          const profile = explicitExternal ? undefined : resolveProfile(profiles, args.agent)
          if (!profile && externalBridge) {
            const matchedExternal = externals.find(item => {
              const q = args.agent.trim().toLowerCase()
              return item.profileId.toLowerCase() === q
                || item.engineId.toLowerCase() === q
                || item.name.toLowerCase() === q
            })
            const resolvedRaw = matchedExternal ?? (() => {
              const candidate = externalBridge.resolve(args.agent)
              if (!candidate) return undefined
              if (!candidate.enabled) return candidate
              return externals.find(item => item.engineId === candidate.engineId)
            })()
            if (resolvedRaw && 'enabled' in resolvedRaw && !resolvedRaw.enabled) {
              return {
                isError: true,
                output: [{
                  type: 'text',
                  text: `External CLI "${resolvedRaw.name}" is disabled. Enable it in Agents → Local CLIs before delegating.`,
                }],
              }
            }
            if (resolvedRaw) {
              const role = args.role?.trim() || resolvedRaw.name
              const child = await api.commit(async tx => {
                const existing = (await tx.scanConversations({ ownerTaskId: api.taskId }, 1)).items[0]
                if (existing !== undefined) return existing.id
                const created = await tx.createConversation({ ownership: { kind: 'task', taskId: api.taskId } })
                await externalBridge.configureExternalChild(
                  tx,
                  api.conversationId,
                  created.id,
                  resolvedRaw.engineId,
                  resolvedRaw.name,
                  role,
                )
                return created.id
              }, context)

              const initialDetails: DelegationDetails = {
                conversationId: child,
                profileId: resolvedRaw.profileId,
                profileName: resolvedRaw.name,
                role,
                external: true,
                engineId: resolvedRaw.engineId,
              }
              await api.details(initialDetails, context)

              const prompt = appendRuntimeContext(
                [
                  args.context?.trim() && `Context from parent conversation:\n${args.context.trim()}`,
                  `Assigned task:\n${args.task.trim()}`,
                  'Return your result directly and concisely, including modified file paths and verification results.',
                ].filter(Boolean).join('\n\n'),
                buildRuntimeContextBlock(clock),
              )

              const taskSummary = args.task.trim().split(/\r?\n/)[0]?.slice(0, 140)
              const result = await externalBridge.runExternal({
                parentConversationId: api.conversationId,
                childConversationId: child,
                engineId: resolvedRaw.engineId,
                role,
                prompt,
                taskSummary,
                resumeSessionId: args.resume_session_id?.trim() || undefined,
                context,
              })

              const finalDetails: DelegationDetails = {
                ...initialDetails,
                ...(result.externalSessionId ? { externalSessionId: result.externalSessionId } : {}),
              }
              if (result.externalSessionId) {
                await api.details(finalDetails, context)
              }

              if (!result.ok || !result.text) {
                return {
                  isError: true,
                  details: finalDetails,
                  output: [{
                    type: 'text',
                    text: `External CLI "${resolvedRaw.name}" failed (${result.status})${result.error ? `: ${result.error}` : '.'}`,
                  }],
                }
              }
              const sessionFooter = result.externalSessionId
                ? `\n\n[External CLI: ${resolvedRaw.name} · session_id: ${result.externalSessionId}]`
                : ''
              const bodyLimit = Math.max(1000, maxDelegatedOutput - sessionFooter.length)
              const body = result.text.length > bodyLimit
                ? result.text.slice(0, bodyLimit) + '\n[Output truncated.]'
                : result.text
              return { details: finalDetails, output: [{ type: 'text', text: body + sessionFooter }] }
            }
          }
          if (!profile) {
            const available = [
              ...profiles.map(item => item.name),
              ...externals.map(item => `${item.name} (${item.profileId})`),
            ].join(', ')
            return {
              isError: true,
              output: [{ type: 'text', text: `Unknown agent profile "${args.agent}". Available agents: ${available || 'none'}.` }],
            }
          }
          const role = args.role?.trim() || profile.name
          const canChildDelegate = !caller?.teamLeader && !caller?.inTeam && callerDepth + 1 < maxDelegationDepth
          await prepareProfile?.(profile)
          const resolvedModel = resolveProfileModel ? await resolveProfileModel(profile) : undefined
          const child = await api.commit(async tx => {
            const existing = (await tx.scanConversations({ ownerTaskId: api.taskId }, 1)).items[0]
            if (existing !== undefined) return existing.id
            const parentAgent = await tx.doc(AgentDoc, api.conversationId)
            const created = await tx.createConversation({ ownership: { kind: 'task', taskId: api.taskId } })
            await configureChild(tx, api.conversationId, created.id, profile, parentAgent.model, role, 'subagent', {
              resolvedModel,
              allowSubagents: canChildDelegate,
              maxDelegationDepth,
            })
            return created.id
          }, context)

          const details: DelegationDetails = {
            conversationId: child,
            profileId: profile.id,
            profileName: profile.name,
            role,
          }
          await api.details(details, context)

          const prompt = [
            args.context?.trim() && `Context from parent conversation:\n${args.context.trim()}`,
            `Assigned task:\n${args.task.trim()}`,
            'Return your result directly and concisely.',
          ].filter(Boolean).join('\n\n')

          const result = await runChildConversation(
            {
              conversation: (id, ctx) => api.conversation(id, ctx),
              readAnswer: async (_childId, answerId, ctx) => {
                const entry = await api.commit(tx => tx.entry(answerId), ctx)
                return entry?.model?.findLast((message): message is AssistantModelMessage => message.role === 'assistant')
              },
            },
            child,
            `subagent:${api.taskId}`,
            prompt,
            context,
            clock,
          )
          if (!result.ok || !result.text) {
            return {
              isError: true,
              details,
              output: [{ type: 'text', text: `Delegated agent "${profile.name}" did not return an answer (${result.status}).` }],
            }
          }
          const text = result.text.length > maxDelegatedOutput
            ? result.text.slice(0, maxDelegatedOutput) + '\n[Output truncated.]'
            : result.text
          return { details, output: [{ type: 'text', text }] }
        },
      }),
    ],
  })
}
