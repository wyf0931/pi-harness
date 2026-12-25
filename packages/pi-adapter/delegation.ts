import type { Context } from '@earendil-works/chord/context'
import { AgentDoc, defineExtension, defineTool } from '@earendil-works/pi-durable'
import type { ConversationId, EntryRecord, ModelRef, Tx } from '@earendil-works/pi-durable'
import { obj, opt, str } from '@earendil-works/pi-schema'
import { DEFAULT_PROFILE_TOOLS } from '../protocol/index.ts'
import type { AgentProfile, StageModelChoice } from '../protocol/index.ts'
import { appendRuntimeContext, buildRuntimeContextBlock } from './runtime-context.ts'
import type { RuntimeClock } from './runtime-context.ts'

export type DelegationMode = 'team' | 'subagent'

export type ChildConversationOptions = {
  /** Allow `ask_user` in an authorized Team orchestrator leader (forwarded to parent chat). */
  allowAskUser?: boolean
  /** Allow `list_agents` and `delegate_agent` in an authorized Team orchestrator leader. */
  allowSubagents?: boolean
  /** Never enabled for child/team/subagent sessions (defense in depth against privilege escalation). */
  allowAgentAdmin?: boolean
  /** Mark child as the orchestrator Team leader so `ask_user` forwards to parent conversation. */
  teamLeader?: boolean
  /** Optional profile ID allowlist scoping `list_agents` / `delegate_agent` to the team roster. */
  allowedProfiles?: string[]
  /** Optional per-worker max LLM turns cap inherited from team budget. */
  maxChildTurns?: number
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
  return {
    conversationId: record.conversationId,
    profileId: record.profileId,
    profileName: record.profileName,
    role: record.role,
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

const maxDelegatedOutput = 16_000

export function delegationExtension(
  listProfiles: () => AgentProfile[],
  configureChild: ChildConversationSetup,
  prepareProfile?: (profile: AgentProfile) => Promise<void>,
  clock?: RuntimeClock,
  resolveRoster?: (conversationId: ConversationId, context: Context) => Promise<readonly string[] | undefined>,
  resolveProfileModel?: (profile: AgentProfile) => Promise<StageModelChoice | null>,
  checkBudget?: (conversationId: ConversationId, taskId: number, context: Context) => Promise<string | undefined>,
  resolveCaller?: (conversationId: ConversationId, context: Context) => Promise<{ profileId?: string; teamLeader?: boolean } | undefined>,
) {
  async function scopedProfiles(conversationId: ConversationId, context: Context): Promise<AgentProfile[]> {
    const all = listProfiles()
    if (!resolveRoster) return all
    const roster = await resolveRoster(conversationId, context)
    if (!roster) return all
    const allowed = new Set(roster)
    return all.filter(profile => allowed.has(profile.id))
  }
  return defineExtension({
    name: 'profile-delegation',
    tools: [
      defineTool({
        name: 'list_agents',
        description: 'List available agent profiles that can be delegated self-contained subtasks via delegate_agent.',
        parameters: obj({}),
        execute: async (_args, api, context) => {
          const profiles = await scopedProfiles(api.conversationId, context)
          const text = profiles.map(summarizeProfile).join('\n')
          return { output: [{ type: 'text', text: text.slice(0, maxDelegatedOutput) || 'No agent profiles available.' }] }
        },
      }),
      defineTool({
        name: 'delegate_agent',
        description: 'Delegate a self-contained subtask to a specialized agent profile in an isolated child conversation. Issue multiple delegate_agent calls in one turn to collaborate in parallel. Pass concise context packs and workspace file pointers instead of pasting full upstream documents.',
        parameters: obj({
          agent: str({ description: 'Target agent profile name or ID (call list_agents first if unsure).' }),
          task: str({ description: 'Clear, self-contained task instructions, acceptance criteria, and expected deliverable for the subagent.' }),
          context: opt(str({ description: 'Concise background context, constraints, and relevant workspace file paths (pointers over full dumps).' })),
          role: opt(str({ description: 'Optional role label for this delegation (defaults to the target profile name).' })),
        }),
        replay: 'safe',
        execute: async (args, api, context) => {
          const budgetNotice = await checkBudget?.(api.conversationId, api.taskId, context)
          if (budgetNotice) {
            return {
              isError: true,
              output: [{ type: 'text', text: budgetNotice }],
            }
          }
          const profiles = await scopedProfiles(api.conversationId, context)
          const profile = resolveProfile(profiles, args.agent)
          if (!profile) {
            const available = profiles.map(item => item.name).join(', ')
            return {
              isError: true,
              output: [{ type: 'text', text: `Unknown agent profile "${args.agent}". Available profiles: ${available || 'none'}.` }],
            }
          }
          const caller = await resolveCaller?.(api.conversationId, context)
          if (caller?.profileId && caller.profileId === profile.id && !caller.teamLeader) {
            return {
              isError: true,
              output: [{
                type: 'text',
                text: `Self-delegation blocked: agent "${profile.name}" cannot delegate to itself. Complete the task directly or delegate to a different specialized agent profile.`,
              }],
            }
          }
          const role = args.role?.trim() || profile.name
          await prepareProfile?.(profile)
          const resolvedModel = resolveProfileModel ? await resolveProfileModel(profile) : undefined
          const child = await api.commit(async tx => {
            const existing = (await tx.scanConversations({ ownerTaskId: api.taskId }, 1)).items[0]
            if (existing !== undefined) return existing.id
            const parentAgent = await tx.doc(AgentDoc, api.conversationId)
            const created = await tx.createConversation({ ownership: { kind: 'task', taskId: api.taskId } })
            await configureChild(tx, api.conversationId, created.id, profile, parentAgent.model, role, 'subagent', { resolvedModel })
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
