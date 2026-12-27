import type { BusyInputMode, CommandRun } from '../protocol/index.ts'
import { CodemodeSandbox } from '@earendil-works/pi-codemode'
import type { CodemodeWasmModule } from '@earendil-works/pi-codemode'
import { readdir, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context'
import {
  AgentDoc, configure, InboxDoc, LiveDoc, createRegistry, defineDoc, defineDocFamily, defineExtension, defineTool, GenerationTask, Harness, hook,
} from '@earendil-works/pi-durable'
import type { ConversationId, Cursor, EntryId, EntryRecord, SubmissionId, TaskGraph, TaskId, UserInput } from '@earendil-works/pi-durable'
import { openSqliteStorage } from './sqlite.ts'
import { createCodemodeExtension } from '@earendil-works/pi-durable/codemode'
import { createToolSearchTool, TOOL_SEARCH_TOOL_NAME } from '@earendil-works/pi-durable/tool-search'
import { CodingTools } from '@earendil-works/pi-durable/tools'
import { arr, bool, int, obj, oneOf, opt, str } from '@earendil-works/pi-schema'
import { AUXILIARY_MODEL_KINDS, DEFAULT_AGENT_PROFILE, DEFAULT_GUARDRAIL_POLICY, DEFAULT_PROFILE_ID, DEFAULT_PROFILE_TOOLS, DEFAULT_RETRY_POLICY, THINKING_LEVELS } from '../protocol/index.ts'
import type { AgentProfile, AnomalySessionSummary, ContextUsage, ExternalEngineId, ProjectCostReport, ReplyUsage, SessionDiagnosticReport, StageModelChoice, ArtifactPreview, ArtifactSummary, ChatFile, ChatFilePreview, ChatUpload, CreateSessionWorktreeInput, DesktopActivityItem, EvalFeedbackCandidate, EvalHarnessSnapshot, QueueAction, ReplyFeedback, ReplyVote, RetryPolicy, Session, SessionActivity, SessionModelChoice, SessionGitPushResult, SessionGitStatus, SessionStats, Skill, Snapshot, TeamProgress, TeamProgressArtifact, TeamProgressNode, TeamProgressStep, UserQuestionReplyInput, WorkspaceDetails, WorkspaceGitInfo, WorktreeRemovalResult } from '../protocol/index.ts'
import { redactTextFields } from './redaction.ts'
import { createEvalManager } from './evals.ts'
import type { EvalManager, EvalRuntimeBridge } from './evals.ts'
import { auxiliaryTools, createAuxiliaryModelExtensions, hasAuxiliaryModels } from './auxiliary-models.ts'
import { fileTools } from './file-tools.ts'
import { manageMcp } from './mcp.ts'
import { manageMemory } from './memory.ts'
import { managePiExtensions } from './pi-extension-bridge.ts'
import type { ModelManager } from './models.ts'
import type { PreferenceStore } from './preferences.ts'
import { artifactExtension, artifactFormat, artifactFrom, locateArtifactFile, maxArtifactPreview, openArtifactFile, redactArtifact } from './artifacts.ts'
import { agentManagementExtension } from './agent-management.ts'
import { delegationDetailsFrom, delegationDetailsOf, delegationExtension } from './delegation.ts'
import type { ChildConversationSetup, ExternalDelegationBridge } from './delegation.ts'
import { ExternalAgentRunEntry, ExternalAgentStepEntry, ExternalAgentsManager } from './external-agents/index.ts'
import type { ExternalAgentDriver, LiveExternalChildState } from './external-agents/index.ts'
import { TeamArtifactEntry, TeamRunEntry, TeamState, evaluateTeamBudget, extractTeamTaskSummary, normalizeTeamBudget, teamBudgetSoftLandingMessage, teamState, teamWorkflow } from './team.ts'
import type { TeamConfiguration } from './team.ts'
import {
  ORCHESTRATOR_EXTENSION, StageEntry, StageRoutingDoc, applyStageAgent, createOrchestratorExtension,
  ensureOrchestratorExtension, sessionStageRouting,
} from './orchestrator.ts'
import { projectEntries, projectInbox, projectSessionUsage, projectView } from './project.ts'
import { buildProjectCostReport, formatProjectCostReportMarkdown, persistProjectCostLedger } from './project-cost.ts'
import type { ConversationCostInput } from './project-cost.ts'
import { analyzeSessionDiagnostics, formatSessionDiagnosticMarkdown, summarizeAnomalySession } from './session-diagnostics.ts'
import type { DiagnosticConversationInput } from './session-diagnostics.ts'
import { estimateContextUsage } from './context-usage.ts'
import { trackModelTiming } from './model-timing.ts'
import { projectSessionStats } from './session-stats.ts'
import { BusyInputEntry, ChatUploadEntry, CommandEntry, CommandReceipt, AutomationSession, submissionOutcome, TraceAdmission } from './runs.ts'
import { thinkingTraceExtension } from './thinking-trace.ts'
import { createGuardrailsExtension } from './guardrails.ts'
import { createGovernanceLog } from './governance-log.ts'
import {
  USER_QUESTION_TOOL_NAME,
  UserQuestionStateDoc,
  createUserQuestionsExtension,
  listPendingQuestionConversationIds,
  replyToUserQuestion,
} from './user-questions.ts'
import type { UserQuestionRecord } from './user-questions.ts'
export { UserQuestionError } from './user-questions.ts'
import { normalizeSandboxPolicy, SandboxManager } from './sandbox.ts'
import {
  attachExistingWorktree,
  createManagedWorktree,
  GitWorktreeError,
  inspectSessionGit,
  inspectWorkspaceGit,
  pushSessionBranch,
  removeManagedWorktree,
  validateSessionWorktree,
} from './git-worktree.ts'
import { createOtlpTelemetry } from './telemetry.ts'
import { conversationTrace, exportTrace, teamTrace } from './trace.ts'
import { describeUpload, materializeUploads, uploadBlocks, uploadContext, uploadedFiles, uploadKey } from './chat-uploads.ts'
import { appendRuntimeContext, buildRuntimeContextBlock, isRuntimeContextBlock, replaceQueuedUserText } from './runtime-context.ts'
import type { RuntimeClock } from './runtime-context.ts'

export type HostWorkspace = WorkspaceDetails

export type PiRuntimeOptions = {
  codemode?: {
    wasm?: Promise<CodemodeWasmModule>
    workerUrl?: URL | string
  }
  clock?: RuntimeClock
  externalAgentDrivers?: readonly ExternalAgentDriver[]
  externalAgentsEnv?: NodeJS.ProcessEnv
  externalAgentsHomeDir?: string
}

const ProfileScope = defineDoc<{ skillIds?: string[]; profileId?: string; memoryEnabled?: boolean }>({
  kind: 'app.profile', scope: 'conversation', version: 1, history: 'latest',
  fork: 'current', checkpointWhen: () => false, initial: () => ({}),
})

export class SessionForkError extends Error {
  readonly statusCode: number
  constructor(message: string, statusCode: number) {
    super(message)
    this.name = 'SessionForkError'
    this.statusCode = statusCode
  }
}

const MAX_SESSION_TITLE_LENGTH = 120

export function nextForkTitle(sourceTitle: string, existingTitles: Iterable<string>): string {
  const trimmed = sourceTitle.trim() || 'New session'
  const match = /^(.*?)\s*(?:\((\d+)\)|（(\d+)）)$/.exec(trimmed)
  const base = match?.[1]?.trim() || trimmed
  const used = new Set(existingTitles)
  let index = match ? Number(match[2] ?? match[3]) + 1 : 1
  if (!Number.isSafeInteger(index) || index < 1) index = 1
  for (;;) {
    const suffix = ` (${index})`
    const maxBase = Math.max(1, MAX_SESSION_TITLE_LENGTH - suffix.length)
    const candidate = `${base.slice(0, maxBase).trimEnd()}${suffix}`
    const fullWidthCandidate = `${base.slice(0, maxBase).trimEnd()}（${index}）`
    if (!used.has(candidate) && !used.has(fullWidthCandidate)) return candidate
    index += 1
  }
}

const SessionInfo = defineDoc<Omit<Session, 'id' | 'originalWorkspace'> & {
  deleted?: boolean
  internal?: boolean
  automation?: boolean
  parent?: ConversationId
  evalRunId?: string
  teamLeader?: boolean
  teamRoster?: string[]
  teamMaxChildTurns?: number
  maxChildTurns?: number
  externalEngineId?: ExternalEngineId
}>({
  kind: 'app.session', scope: 'conversation', version: 1, history: 'latest',
  fork: 'initial', checkpointWhen: () => false, initial: () => ({ workspace: '', title: 'New session' }),
})

const MessageFeedback = defineDocFamily<{ record?: ReplyFeedback }, null>({
  kind: 'app.message-feedback', scope: 'conversation', family: true, version: 1, history: 'latest',
  fork: 'initial', checkpointWhen: () => false, initial: () => ({}),
})

export async function openPi(file: string, workspaces: () => HostWorkspace[], coding: boolean, modelManager: ModelManager, store: PreferenceStore,
  readSkills: (workspace?: string) => Promise<(Skill & { content: string })[]>, defaultWorkspace?: () => string, runtime?: PiRuntimeOptions) {
  const { models } = modelManager
  const registry = createRegistry()
  // Removed folders still belong to the chats that were created in them.
  const sessionWorkspaces = () => [...workspaces(), ...(store.read().removedWorkspaces ?? [])]
  function groupedSession(session: Session): Session {
    const original = store.read().removedWorkspaces?.find(item => item.id === session.workspace)
    if (!original || !defaultWorkspace) return session
    return { ...session, workspace: defaultWorkspace(), originalWorkspace: { id: original.id, label: original.label } }
  }
  const evalAllowedCwds = new Set<string>()
  const inspect = defineExtension({
    name: 'workspace',
    tools: [defineTool({
      name: 'list_workspace_files',
      description: 'List visible files and folders at the active workspace root.',
      parameters: obj({}),
      execute: async (_input, api) => {
        const [agent, info] = await Promise.all([
          api.agent(ctx),
          harness.snapshot(SessionInfo, api.conversationId, ctx),
        ])
        let directory: string | undefined
        if (info?.worktree) {
          const validity = await validateSessionWorktree(info.worktree)
          if (!validity.ok) throw new Error(validity.detail ?? 'Bound worktree is unavailable')
          directory = info.worktree.path
        } else {
          directory = sessionWorkspaces().find(workspace => workspace.path === agent.cwd)?.path
            ?? (agent.cwd && evalAllowedCwds.has(agent.cwd) ? agent.cwd : undefined)
        }
        if (!directory) throw new Error('Workspace is unavailable')
        const files = await readdir(directory, { withFileTypes: true })
        const output = files.filter(file => !file.name.startsWith('.')).map(file =>
          file.name + (file.isDirectory() ? '/' : '')).sort().slice(0, 100).join('\n')
        return { output: [{ type: 'text', text: output || 'Workspace is empty.' }] }
      },
    })],
  })
  registry.install(inspect)
  const toolExtensions = [...(CodingTools.tools ?? []), ...fileTools].map(tool =>
    defineExtension({ name: `profile-tool-${tool.name}`, tools: [tool] }))
  const sandbox = coding ? new CodemodeSandbox({ memoryLimitBytes: 64 * 1024 * 1024, ...runtime?.codemode }) : undefined
  const codemode = sandbox && createCodemodeExtension({ sandbox, models: false })
  const auxiliary = createAuxiliaryModelExtensions(modelManager)
  const baseToolSearch = createToolSearchTool()
  const toolSearch = defineExtension({
    name: 'tool-search',
    tools: [{
      ...baseToolSearch,
      name: 'search_tools',
      description: baseToolSearch.description
        .replaceAll(TOOL_SEARCH_TOOL_NAME, 'search_tools')
        .replace('such as tools of MCP servers', 'such as MCP server tools or persistent memory tools'),
    }],
  })
  registry.install(toolSearch)
  const memory = manageMemory(dirname(file), store, async (conversationId, context) => {
    const [scope, info] = await Promise.all([
      harness.snapshot(ProfileScope, conversationId, context),
      harness.snapshot(SessionInfo, conversationId, context),
    ])
    return {
      enabled: Boolean(scope?.memoryEnabled) && !info?.deleted,
      profileId: scope?.profileId ?? info?.profile?.id ?? DEFAULT_PROFILE_ID,
    }
  })
  registry.install(memory.directExtension)
  registry.install(memory.deferredExtension)
  const governanceLog = createGovernanceLog(dirname(file))
  if (coding) {
    registry.install(CodingTools)
    for (const extension of toolExtensions) registry.install(extension)
  }
  if (codemode) {
    registry.install(codemode)
    for (const extension of Object.values(auxiliary)) registry.install(extension)
  }
  const mcp = manageMcp(store, registry)
  const piExtensions = managePiExtensions(store, registry, sessionWorkspaces)
  const listSkillsExt = defineExtension({
    name: 'profile-tool-list_skills',
    tools: [
      defineTool({
        name: 'list_skills', description: 'List skills available to the active agent profile.', parameters: obj({}),
        execute: async (_input, api) => {
          const visible = await visibleSkills(api.conversationId)
          const text = visible.map(skill => `${skill.name} — ${skill.description.slice(0, 220)}`).join('\n')
          return { output: [{ type: 'text', text: text.slice(0, 16_000) || 'No skills available.' }] }
        },
      }),
    ],
  })
  const loadSkillExt = defineExtension({
    name: 'profile-tool-load_skill',
    tools: [
      defineTool({
        name: 'load_skill', description: 'Read the full instructions of an available skill by its name.',
        parameters: obj({ name: str() }),
        execute: async ({ name }, api) => {
          const skill = (await visibleSkills(api.conversationId)).find(item => item.name === name)
          return skill
            ? { output: [{ type: 'text', text: skill.content }] }
            : { isError: true, output: [{ type: 'text', text: 'This skill is unavailable for the active profile.' }] }
        },
      }),
    ],
  })
  registry.install(listSkillsExt)
  registry.install(loadSkillExt)

  const runLimits = defineExtension({
    name: 'app-run-limits',
    hooks: [hook(GenerationTask, {
      async beforeRequest(_request, api, context) {
        const live = await api.snapshot(LiveDoc, api.conversationId, context)
        if (live?.run?.taskId !== api.taskId || live.run.turns !== 0) return
        const id = api.conversationId
        const info = await api.snapshot(SessionInfo, id, context)
        const limits = store.read().turnLimits
        const globalCap = (info?.internal && info.parent ? limits?.team : limits?.chat) ?? null
        const childCap = info?.maxChildTurns
        const desired = childCap !== undefined && globalCap !== null
          ? Math.min(childCap, globalCap)
          : (childCap ?? globalCap)
        // The first request attempt chooses the limit for this run, including retries.
        const maxTurns = await api.memo('app.run-limit', desired, context)
        await harness.commit(async tx => {
          const { run } = await tx.doc(LiveDoc, id)
          if (run?.taskId !== api.taskId || run.turns !== 0) return
          if (((await tx.doc(AgentDoc, id)).maxTurns ?? null) !== maxTurns) await configure(tx, id, { maxTurns })
        }, context)
      },
    })],
  })
  registry.install(runLimits)

  const artifacts = artifactExtension(async id => {
    const info = await harness.snapshot(SessionInfo, id, ctx)
    if (info?.deleted) return undefined
    if (info?.worktree) return info.worktree.path
    return sessionWorkspaces().find(item => item.id === info?.workspace)?.path
  })
  const projectCostExt = defineExtension({
    name: 'profile-tool-get_project_cost_report',
    tools: [defineTool({
      name: 'get_project_cost_report',
      description: 'Aggregate real token usage (total, input, output, cacheRead, cacheWrite, cache hit rate), turns, steps, delegations, and model/tool durations across sessions in the current workspace, a single session, or an explicit list of project sessionIds, broken down by Agent role and Model. Persists a redacted workspace JSON ledger to .omatelier/project-usage.json when scope is workspace.',
      parameters: obj({
        scope: opt(oneOf(['workspace', 'session', 'sessions'] as const, { description: 'Aggregate across the whole workspace (default), only the current session, or a project whitelist via sessionIds.' })),
        sessionIds: opt(arr(int(), { description: 'Optional list of root session IDs for exact per-project accounting without mixing unrelated workspace sessions.' })),
        persist: opt(bool({ description: 'When true (default) and scope is workspace, write/update .omatelier/project-usage.json on disk.' })),
        limitSessions: opt(int({ description: 'Max recent sessions to include in the per-session table (default 20, max 100).' })),
      }),
      replay: 'safe',
      execute: async (args, api, context) => {
        const info = await harness.snapshot(SessionInfo, api.conversationId, context)
        if (!info?.workspace || info.deleted) {
          return { isError: true, output: [{ type: 'text', text: 'Current workspace is unavailable.' }] }
        }
        let rootId: ConversationId = api.conversationId
        let cursorInfo: typeof info | undefined = info
        for (let depth = 0; depth < 8 && cursorInfo?.internal && cursorInfo.parent !== undefined; depth += 1) {
          rootId = cursorInfo.parent
          cursorInfo = await harness.snapshot(SessionInfo, rootId, context)
        }
        const filteredIds = Array.isArray(args.sessionIds)
          ? [...new Set(args.sessionIds.filter(n => Number.isInteger(n) && n > 0))]
          : undefined
        const scope = filteredIds?.length
          ? 'sessions' as const
          : args.scope === 'session' ? 'session' as const : 'workspace' as const
        const report = await computeProjectCostReport(info.workspace, {
          scope,
          sessionId: scope === 'session' ? rootId : undefined,
          sessionIds: filteredIds?.length ? filteredIds : undefined,
          persist: args.persist !== false,
          limitSessions: args.limitSessions,
        })
        if (!report) {
          return { isError: true, output: [{ type: 'text', text: 'Workspace not found for cost aggregation.' }] }
        }
        const markdown = formatProjectCostReportMarkdown(report)
        return {
          output: [{ type: 'text', text: `${markdown}\n\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\`` }],
        }
      },
    })],
  })
  registry.install(projectCostExt)
  const inspectSessionTraceExt = defineExtension({
    name: 'profile-tool-inspect_session_trace',
    tools: [defineTool({
      name: 'inspect_session_trace',
      description: 'Inspect a session (including recursive Team Leader and delegated worker sub-conversations) and return a redacted diagnostic report: slowest steps, repetitive shell commands, tool error rate, delegations, guardrail events, budget/abort status, token/cache breakdown by Agent, and A/B anomaly triage hints.',
      parameters: obj({
        sessionId: opt(int({ description: 'Root session ID to diagnose (defaults to the current session).' })),
      }),
      replay: 'safe',
      execute: async (args, api, context) => {
        const info = await harness.snapshot(SessionInfo, api.conversationId, context)
        if (!info?.workspace || info.deleted) {
          return { isError: true, output: [{ type: 'text', text: 'Current workspace is unavailable.' }] }
        }
        let targetId = args.sessionId
        if (targetId === undefined) {
          let rootId: ConversationId = api.conversationId
          let cursorInfo: typeof info | undefined = info
          for (let depth = 0; depth < 8 && cursorInfo?.internal && cursorInfo.parent !== undefined; depth += 1) {
            rootId = cursorInfo.parent
            cursorInfo = await harness.snapshot(SessionInfo, rootId, context)
          }
          targetId = rootId
        }
        const report = await diagnoseSessionById(targetId)
        if (!report) {
          return { isError: true, output: [{ type: 'text', text: `Session #${targetId} was not found.` }] }
        }
        const markdown = formatSessionDiagnosticMarkdown(report)
        return {
          output: [{ type: 'text', text: `${markdown}\n\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\`` }],
        }
      },
    })],
  })
  const listAnomalySessionsExt = defineExtension({
    name: 'profile-tool-list_anomaly_sessions',
    tools: [defineTool({
      name: 'list_anomaly_sessions',
      description: 'Scan recent sessions (Failure Inbox) and return those exhibiting anomalies such as aborted runs, budget exhaustion, long-tail model hangs, repetitive shell commands, high tool error rates, guardrail events, over-delegation, or negative user feedback.',
      parameters: obj({
        workspaceOnly: opt(bool({ description: 'When true (default), only scan sessions in the current workspace; when false, scan all workspaces.' })),
        limit: opt(int({ description: 'Maximum anomalous sessions to return (default 20, max 50).' })),
      }),
      replay: 'safe',
      execute: async (args, api, context) => {
        const info = await harness.snapshot(SessionInfo, api.conversationId, context)
        const workspaceFilter = args.workspaceOnly === false ? undefined : info?.workspace
        const items = await listAnomalySessions(workspaceFilter, args.limit ?? 20)
        if (!items.length) {
          return { output: [{ type: 'text', text: 'No anomalous sessions detected in the scanned window.' }] }
        }
        const lines = [
          `# Anomaly Sessions Inbox (${items.length})`,
          '',
          '| Session | Severity | Type | Anomalies | Tokens | Steps | Headline |',
          '| --- | --- | --- | --- | ---: | ---: | --- |',
          ...items.map(item =>
            `| #${item.sessionId} ${item.title.replace(/\|/g, '/').slice(0, 36)} | ${item.severity.toUpperCase()} | ${item.kind} | ${item.anomalyCodes.join(', ')} | ${item.totalTokens.toLocaleString('en-US')} | ${item.steps} | ${item.headline.replace(/\|/g, '/').slice(0, 80)} |`,
          ),
        ]
        return {
          output: [{ type: 'text', text: `${lines.join('\n')}\n\n\`\`\`json\n${JSON.stringify(items, null, 2)}\n\`\`\`` }],
        }
      },
    })],
  })
  registry.install(inspectSessionTraceExt)
  registry.install(listAnomalySessionsExt)
  const listGovernanceEventsExt = defineExtension({
    name: 'profile-tool-list_governance_events',
    tools: [defineTool({
      name: 'list_governance_events',
      description: 'Read recent events from the public Governance Event Bus (versioned Agent/Team updates, eval proposals, A/B probe Pareto verdicts, rollbacks, issue escalations, and executive briefings).',
      parameters: obj({
        targetName: opt(str({ description: 'Optional Agent or Team name to filter by.' })),
        kind: opt(oneOf(['diagnosis', 'proposal_created', 'probe_completed', 'version_applied', 'version_rolled_back', 'issue_escalated', 'briefing'] as const, { description: 'Optional event kind filter.' })),
        limit: opt(int({ description: 'Maximum events to return (default 20, max 100).' })),
      }),
      replay: 'safe',
      execute: async args => {
        const events = await governanceLog.list({
          ...(args.targetName ? { targetName: args.targetName } : {}),
          ...(args.kind ? { kind: args.kind } : {}),
          limit: args.limit ?? 20,
        })
        if (!events.length) {
          return { output: [{ type: 'text', text: 'No governance events recorded yet.' }] }
        }
        const summary = events.map(ev => {
          const ver = ev.target.toVersion !== undefined ? ` v${ev.target.fromVersion ?? '?'}→v${ev.target.toVersion}` : ''
          const status = ev.verification?.status ? ` [${ev.verification.status}]` : ''
          return `- (${ev.kind}${ver}${status}) ${ev.target.name}: ${ev.title}${ev.change ? ` — ${ev.change.slice(0, 140)}` : ''}`
        }).join('\n')
        return {
          output: [{ type: 'text', text: `# Governance Log (${events.length})\n\n${summary}\n\n\`\`\`json\n${JSON.stringify(events.map(({ beforeSnapshot: _b, afterSnapshot: _a, ...rest }) => rest), null, 2)}\n\`\`\`` }],
        }
      },
    })],
  })
  const publishGovernanceBriefingExt = defineExtension({
    name: 'profile-tool-publish_governance_briefing',
    tools: [defineTool({
      name: 'publish_governance_briefing',
      description: 'Publish a structured executive governance briefing to the public Governance Feed (Evaluations → Governance Log) so humans can audit background, root cause, changes made, before/after verification results, risks, and next steps.',
      parameters: obj({
        kind: opt(oneOf(['briefing', 'diagnosis', 'issue_escalated'] as const, { description: 'Briefing category (default: briefing).' })),
        targetKind: oneOf(['profile', 'team', 'platform'] as const, { description: 'Whether this briefing concerns an Agent profile, Team, or the Platform.' }),
        targetName: str({ description: 'Name of the target Agent, Team, or Platform subsystem.' }),
        title: str({ description: 'Concise executive headline (max 200 chars).' }),
        background: opt(str({ description: 'Where and under what context the issue or opportunity was discovered.' })),
        problem: opt(str({ description: 'Root cause and before-state evidence.' })),
        change: opt(str({ description: 'What was modified or proposed.' })),
        expectedImpact: opt(str({ description: 'Expected outcome before testing/evaluation.' })),
        verificationTier: opt(oneOf(['tier0_none', 'tier1_smoke', 'tier2_eval_ab'] as const, { description: 'Verification tier used.' })),
        verificationStatus: opt(oneOf(['pending', 'met', 'partial', 'missed', 'regressed', 'skipped'] as const, { description: 'Whether actual results met expectations.' })),
        verificationSummary: opt(str({ description: 'Actual test/eval results and verdict.' })),
        beforeSummary: opt(str({ description: 'Measured baseline metrics before change.' })),
        afterSummary: opt(str({ description: 'Measured metrics after change.' })),
        risksAndSideEffects: opt(str({ description: 'Potential blast radius, tradeoffs, or unverified conditions.' })),
        nextSteps: opt(str({ description: 'Follow-up plan or watch items.' })),
        sourceSessionIds: opt(arr(int(), { description: 'Related root session IDs.' })),
        issueUrl: opt(str({ description: 'Optional GitHub Issue URL for Class B platform escalations.' })),
      }),
      execute: async (args, api, context) => {
        const info = await harness.snapshot(SessionInfo, api.conversationId, context)
        const targetId = args.targetKind === 'profile'
          ? (listProfiles().find(p => p.name.toLowerCase() === args.targetName.trim().toLowerCase())?.id ?? args.targetName.trim())
          : args.targetKind === 'team'
            ? ((store.read().teams ?? []).find(t => t.name.toLowerCase() === args.targetName.trim().toLowerCase())?.id ?? args.targetName.trim())
            : args.targetName.trim()
        const event = await governanceLog.append({
          kind: args.kind ?? 'briefing',
          actor: {
            kind: 'agent',
            name: info?.profile?.name ?? 'Agent',
            sessionId: api.conversationId,
          },
          target: {
            kind: args.targetKind,
            id: targetId,
            name: args.targetName.trim(),
          },
          title: args.title.trim(),
          background: args.background,
          problem: args.problem,
          change: args.change,
          expectedImpact: args.expectedImpact,
          verification: args.verificationStatus || args.verificationSummary || args.verificationTier ? {
            tier: args.verificationTier,
            status: args.verificationStatus ?? 'pending',
            summary: args.verificationSummary,
            beforeSummary: args.beforeSummary,
            afterSummary: args.afterSummary,
          } : undefined,
          risksAndSideEffects: args.risksAndSideEffects,
          nextSteps: args.nextSteps,
          sourceSessionIds: args.sourceSessionIds ?? [api.conversationId],
          issueUrl: args.issueUrl,
        })
        return {
          output: [{ type: 'text', text: JSON.stringify({ status: 'published', eventId: event.id, createdAt: event.createdAt }, null, 2) }],
        }
      },
    })],
  })
  registry.install(listGovernanceEventsExt)
  registry.install(publishGovernanceBriefingExt)
  const publishArtifactExt = defineExtension({
    name: 'profile-tool-publish_artifact',
    tools: artifacts.tools ?? [],
  })
  registry.install(publishArtifactExt)
  const thinkingTrace = thinkingTraceExtension()
  registry.install(thinkingTrace)
  const teamFiles = defineExtension({ name: 'team-file-artifacts', hooks: artifacts.hooks })
  registry.install(teamFiles)
  const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
  const stageChoiceFrom = (value: unknown): StageModelChoice | undefined => {
    if (!isRecord(value) || typeof value.provider !== 'string' || typeof value.modelId !== 'string') return undefined
    const thinkingLevel = THINKING_LEVELS.find(level => level === value.thinkingLevel)
    return { provider: value.provider, modelId: value.modelId, ...(thinkingLevel ? { thinkingLevel } : {}) }
  }
  const normalizeProfileStage = (profile: AgentProfile): AgentProfile => {
    const raw: unknown = profile.stageRouting
    if (!isRecord(raw)) return { ...profile, stageRouting: { enabled: false } }
    if (raw.mode === 'inherit' || raw.mode === 'off') return { ...profile, stageRouting: { enabled: false } }
    const enabled = raw.mode === 'custom' ? true : raw.enabled === true
    const plan = stageChoiceFrom(raw.plan)
    const execute = stageChoiceFrom(raw.execute)
    const verify = raw.verify === null ? null : stageChoiceFrom(raw.verify)
    const maxReplans = typeof raw.maxReplans === 'number' && Number.isInteger(raw.maxReplans) && raw.maxReplans >= 0 && raw.maxReplans <= 10
      ? raw.maxReplans : undefined
    return {
      ...profile,
      stageRouting: {
        enabled,
        ...(plan ? { plan } : {}),
        ...(execute ? { execute } : {}),
        ...(verify === null ? { verify: null } : verify ? { verify } : {}),
        ...(maxReplans !== undefined ? { maxReplans } : {}),
      },
    }
  }
  const listProfiles = (): AgentProfile[] => {
    const prefs = store.read()
    return [
      normalizeProfileStage({ ...DEFAULT_AGENT_PROFILE, ...prefs.defaultProfile, id: DEFAULT_PROFILE_ID, name: DEFAULT_AGENT_PROFILE.name }),
      ...(prefs.profiles ?? []).map(profile => normalizeProfileStage({ ...profile, extensionIds: profile.extensionIds ?? [] })),
    ]
  }
  const memoryHintFor = (profile: AgentProfile) => {
    if (!profile.memory?.enabled) return ''
    return profile.memory.mode === 'direct'
      ? 'Persistent memory is enabled and isolated to this agent profile. Use search_memory and read_memory to recall past context, and save_memory or delete_memory to maintain durable preferences, facts, or decisions across chats.'
      : 'Persistent memory is enabled and isolated to this agent profile. Use search_tools with query "memory" to load memory tools (search_memory, read_memory, save_memory, delete_memory) on demand when recalling past context or saving durable preferences, facts, or decisions across chats.'
  }
  const resolveProfileModel = async (profile: AgentProfile): Promise<StageModelChoice | null> => {
    const choice = profile.defaultModel
    if (!choice) return null
    return await modelManager.available(choice) ? choice : null
  }
  const configureChild: ChildConversationSetup = async (tx, parent, child, profile, model, role, mode, options) => {
    const parentInfo = await tx.doc(SessionInfo, parent)
    const childInfo = await tx.doc(SessionInfo, child)
    const parentAgent = await tx.doc(AgentDoc, parent)
    const selectedOverride = options?.resolvedModel === undefined
      ? (profile.defaultModel && models.getModel(profile.defaultModel.provider, profile.defaultModel.modelId) ? profile.defaultModel : undefined)
      : (options.resolvedModel ?? undefined)
    const effectiveModel = selectedOverride
      ? { provider: selectedOverride.provider, modelId: selectedOverride.modelId }
      : model
    const preferredThinking = selectedOverride?.thinkingLevel ?? parentInfo.thinkingLevel ?? parentAgent.thinkingLevel
    const thinkingLevel = effectiveModel ? modelManager.thinkingLevel(effectiveModel, preferredThinking) : 'off'
    const workspacePath = parentInfo.worktree?.path ?? sessionWorkspaces().find(item => item.id === parentInfo.workspace)?.path
    const isTeamLeader = Boolean(mode === 'team' && options?.teamLeader)
    const allowAskUser = Boolean(isTeamLeader && options?.allowAskUser)
    const allowSubagents = Boolean(isTeamLeader && options?.allowSubagents)
    const inheritedChildTurns = options?.maxChildTurns ?? (mode === 'subagent' ? parentInfo.teamMaxChildTurns : undefined)
    Object.assign(childInfo, {
      workspace: parentInfo.workspace,
      ...(parentInfo.worktree ? { worktree: { ...parentInfo.worktree } } : {}),
      internal: true,
      parent,
      profile: { id: profile.id, name: profile.name },
      ...(effectiveModel ? { model: modelManager.label(effectiveModel), modelChoice: effectiveModel, thinkingLevel } : {}),
      ...(isTeamLeader ? { teamLeader: true } : {}),
      ...(options?.allowedProfiles ? { teamRoster: [...options.allowedProfiles] } : {}),
      ...(isTeamLeader && options?.maxChildTurns !== undefined ? { teamMaxChildTurns: options.maxChildTurns } : {}),
      ...(!isTeamLeader && inheritedChildTurns !== undefined ? { maxChildTurns: inheritedChildTurns } : {}),
    })
    const scope = await tx.doc(ProfileScope, child)
    scope.profileId = profile.id
    scope.memoryEnabled = Boolean(profile.memory?.enabled)
    if (profile.id !== DEFAULT_PROFILE_ID || profile.inheritSkills === false) {
      scope.skillIds = [...profile.skillIds]
    }
    const roleGuidance = isTeamLeader
      ? `Team role: ${role} (orchestrator)\nCoordinate your authorized team roster using delegate_agent and list_agents. Use ask_user only for high-value unresolved business decisions. Never assume workers share hidden state; pass concise context packs and workspace file pointers.`
      : mode === 'team'
        ? `Team role: ${role}\nUse tools and skill discovery only when they are needed for this assigned deliverable. For a self-contained handoff, answer directly.`
        : `Delegated role: ${role}\nYou are running as a focused subagent delegated by a parent conversation. Complete the assigned task thoroughly and return a concise, self-contained result.`
    await configure(tx, child, {
      model: effectiveModel, thinkingLevel,
      extensions: extensionsFor(profile, workspacePath, {
        allowAskUser,
        allowSubagents,
        // Never grant agent-admin mutation tools to any child, team, or subagent conversation.
        allowAgentAdmin: false,
      }),
      instructions: [profile.instructions, roleGuidance, memoryHintFor(profile)].filter(Boolean).join('\n\n'),
    })
  }
  const externalAgents = new ExternalAgentsManager(store, {
    drivers: runtime?.externalAgentDrivers,
    env: runtime?.externalAgentsEnv,
    homeDir: runtime?.externalAgentsHomeDir,
  })
  const externalBridge: ExternalDelegationBridge = {
    listEnabled: () => externalAgents.listEnabledEngines().map(({ driver, config, profileId }) => ({
      engineId: driver.id,
      profileId,
      name: driver.displayName,
      description: driver.description,
      permissionMode: config.permissionMode,
      model: config.model,
    })),
    resolve: (query: string) => {
      const target = externalAgents.resolveTarget(query)
      if (!target) return undefined
      return {
        engineId: target.driver.id,
        profileId: target.profileId,
        name: target.driver.displayName,
        description: target.driver.description,
        permissionMode: target.config.permissionMode,
        model: target.config.model,
        enabled: target.config.enabled,
      }
    },
    configureExternalChild: async (tx, parent, child, engineId, engineName, role) => {
      const parentInfo = await tx.doc(SessionInfo, parent)
      const childInfo = await tx.doc(SessionInfo, child)
      Object.assign(childInfo, {
        workspace: parentInfo.workspace,
        ...(parentInfo.worktree ? { worktree: { ...parentInfo.worktree } } : {}),
        internal: true,
        parent,
        profile: { id: `external:${engineId}`, name: engineName },
        title: `${engineName} · ${role}`.slice(0, 120),
        externalEngineId: engineId,
      })
    },
    runExternal: async ({ parentConversationId, childConversationId, engineId, role, prompt, taskSummary, resumeSessionId, context }) => {
      const parentInfo = await harness.snapshot(SessionInfo, parentConversationId, context)
      let effectiveCwd: string | undefined
      if (parentInfo?.worktree) {
        const validity = await validateSessionWorktree(parentInfo.worktree)
        if (!validity.ok) {
          return { ok: false, status: 'failed', text: '', error: validity.detail ?? 'Bound worktree is unavailable.' }
        }
        effectiveCwd = parentInfo.worktree.path
      } else {
        const workspaceRecord = sessionWorkspaces().find(item => item.id === parentInfo?.workspace)
        effectiveCwd = workspaceRecord?.path
      }
      if (!effectiveCwd) {
        return { ok: false, status: 'failed', text: '', error: 'Workspace is unavailable for external CLI delegation.' }
      }

      const driver = externalAgents.getDriver(engineId)
      if (!driver) {
        return { ok: false, status: 'failed', text: '', error: `Unknown external agent "${engineId}".` }
      }
      const resolvedCfg = externalAgents.resolveEngineConfig(engineId)
      const commandPreview = driver.formatCommandPreview(resolvedCfg)
      const startedAt = Date.now()
      const liveState: LiveExternalChildState = {
        conversationId: childConversationId,
        engineId,
        engineName: driver.displayName,
        role,
        status: 'running',
        taskSummary,
        steps: 0,
        startedAt,
        lastActivityAt: startedAt,
        recentSteps: [],
      }
      externalAgents.liveTracker.set(childConversationId, liveState)

      await harness.commit(async tx => {
        await tx.appendEntry(ExternalAgentRunEntry, childConversationId, {
          data: {
            phase: 'started',
            engineId,
            engineName: driver.displayName,
            role,
            permissionMode: resolvedCfg.permissionMode,
            commandPreview,
            ...(taskSummary ? { taskSummary } : {}),
            status: 'running',
            startedAt,
          },
        })
      }, context)

      let pendingCommitChain: Promise<void> = Promise.resolve()
      const enqueueStepCommit = (record: {
        kind: 'tool' | 'thinking' | 'file'
        callId: string
        name: string
        status: 'running' | 'done' | 'error'
        summary?: string
        input?: string
        output?: string
        at: number
        durationMs?: number
      }) => {
        pendingCommitChain = pendingCommitChain.then(async () => {
          await harness.commit(async tx => {
            await tx.appendEntry(ExternalAgentStepEntry, childConversationId, { data: record })
          }, ctx)
        }).catch(() => {})
      }

      const result = await externalAgents.execute(engineId, {
        runId: `ext-${childConversationId}-${startedAt}`,
        cwd: effectiveCwd,
        prompt,
        role,
        resumeSessionId,
        signal: context.abortSignal,
        onEvent: event => {
          const now = event.at || Date.now()
          liveState.lastActivityAt = now
          if (event.type === 'tool_start') {
            liveState.steps += 1
            liveState.currentTool = event.toolName
            liveState.currentActivity = event.summary ? `${event.toolName} · ${event.summary}` : event.toolName
            liveState.recentSteps = [
              ...liveState.recentSteps.slice(-5),
              {
                id: event.callId,
                kind: 'tool',
                label: event.toolName,
                ...(event.summary ? { preview: event.summary } : {}),
                status: 'running',
                at: now,
              },
            ]
            enqueueStepCommit({
              kind: 'tool',
              callId: event.callId,
              name: event.toolName,
              status: 'running',
              ...(event.summary ? { summary: event.summary } : {}),
              ...(event.input ? { input: event.input } : {}),
              at: now,
            })
          } else if (event.type === 'tool_end') {
            const matched = liveState.recentSteps.find(item => item.id === event.callId)
            if (matched) {
              matched.status = event.status === 'error' ? 'failed' : 'done'
              if (event.durationMs !== undefined) matched.durationMs = event.durationMs
            }
            if (liveState.currentTool === event.toolName) {
              liveState.currentTool = undefined
            }
            enqueueStepCommit({
              kind: 'tool',
              callId: event.callId,
              name: event.toolName ?? 'tool',
              status: event.status,
              ...(event.output ? { output: event.output } : {}),
              ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
              at: now,
            })
          } else if (event.type === 'thinking') {
            const preview = redactTextFields(event.text).replace(/\s+/g, ' ').trim().slice(0, 100)
            if (preview) liveState.currentActivity = preview
          } else if (event.type === 'usage') {
            liveState.usage = event.usage
          }
        },
      })

      await pendingCommitChain

      const endedAt = Date.now()
      liveState.status = result.ok ? 'done' : 'failed'
      liveState.finishedAt = endedAt
      liveState.lastActivityAt = endedAt
      liveState.currentTool = undefined
      if (result.usage) liveState.usage = result.usage

      await harness.commit(async tx => {
        await tx.appendEntry(ExternalAgentRunEntry, childConversationId, {
          data: {
            phase: 'completed',
            engineId,
            engineName: driver.displayName,
            role,
            permissionMode: resolvedCfg.permissionMode,
            commandPreview: result.commandPreview,
            ...(taskSummary ? { taskSummary } : {}),
            status: result.status,
            startedAt,
            endedAt,
            durationMs: result.durationMs,
            exitCode: result.exitCode,
            ...(result.externalSessionId ? { externalSessionId: result.externalSessionId } : {}),
            ...(result.model ? { model: result.model } : {}),
            ...(result.usage ? { usage: result.usage } : {}),
            ...(result.text ? { outputPreview: result.text.slice(0, 8000) } : {}),
            ...(result.error ? { error: result.error } : {}),
          },
        })
      }, ctx)

      return {
        ok: result.ok,
        status: result.status,
        text: result.text,
        error: result.error,
        externalSessionId: result.externalSessionId,
      }
    },
  }
  const guardrails = createGuardrailsExtension(
    () => ({ ...DEFAULT_GUARDRAIL_POLICY, ...store.read().guardrailPolicy }),
    (fn, context) => harness.commit(fn, context),
  )
  registry.install(guardrails)
  const delegation = delegationExtension(
    listProfiles,
    configureChild,
    async profile => {
      await mcp.ensureForServers(profile.mcpServers)
    },
    runtime?.clock,
    async (conversationId, context) => (await harness.snapshot(SessionInfo, conversationId, context))?.teamRoster,
    resolveProfileModel,
    async (conversationId, taskId, context) => {
      const info = await harness.snapshot(SessionInfo, conversationId, context)
      if (!info?.teamLeader || info.parent === undefined) return undefined
      const state = await harness.snapshot(TeamState, info.parent, context)
      const budget = normalizeTeamBudget(state?.team?.budget)
      if (!budget || !state?.active) return undefined
      if (state.active.delegationTaskIds?.includes(taskId)) return undefined
      if (state.active.budgetExceededReason) {
        return teamBudgetSoftLandingMessage(state.active.budgetExceededReason)
      }
      const elapsedMs = state.active.startedAt !== undefined ? Math.max(0, Date.now() - state.active.startedAt) : 0
      let totalTokens = 0
      let completedDelegations = 0
      if (budget.maxTotalTokens !== undefined || budget.maxDelegations !== undefined) {
        const leaderConv = await harness.conversation(conversationId, context)
        if (leaderConv) {
          const leaderEntries = await collectConversationEntriesAscending(leaderConv)
          if (budget.maxTotalTokens !== undefined) {
            totalTokens += projectSessionUsage(leaderEntries, undefined)?.totalTokens ?? 0
          }
          const seen = new Set<number>([conversationId])
          for (const entry of leaderEntries) {
            for (const details of delegationDetailsFrom(entry)) {
              if (seen.has(details.conversationId)) continue
              seen.add(details.conversationId)
              completedDelegations += 1
              if (budget.maxTotalTokens !== undefined) {
                const childConv = await harness.conversation(details.conversationId as ConversationId, context)
                if (!childConv) continue
                const childEntries = await collectConversationEntriesAscending(childConv)
                totalTokens += projectSessionUsage(childEntries, undefined)?.totalTokens ?? 0
              }
            }
          }
        }
      }
      const notice = await harness.commit(async tx => {
        const doc = await tx.doc(TeamState, info.parent!)
        if (!doc.active || doc.active.requestId !== state.active?.requestId) return undefined
        const tracked = doc.active.delegationTaskIds ?? []
        if (tracked.includes(taskId)) return undefined
        if (doc.active.budgetExceededReason) return teamBudgetSoftLandingMessage(doc.active.budgetExceededReason)
        const delegations = Math.max(completedDelegations, tracked.length)
        const reason = evaluateTeamBudget(budget, elapsedMs, totalTokens, delegations)
        if (reason) {
          doc.active.budgetExceededReason = reason
          return teamBudgetSoftLandingMessage(reason)
        }
        doc.active.delegationTaskIds = [...tracked, taskId]
        return undefined
      }, context)
      return notice
    },
    async (conversationId, context) => {
      const info = await harness.snapshot(SessionInfo, conversationId, context)
      return info ? { profileId: info.profile?.id, teamLeader: info.teamLeader } : undefined
    },
    externalBridge,
  )
  const listAgentsExt = defineExtension({
    name: 'profile-tool-list_agents',
    tools: delegation.tools?.filter(tool => tool.name === 'list_agents') ?? [],
  })
  const delegateAgentExt = defineExtension({
    name: 'profile-tool-delegate_agent',
    tools: delegation.tools?.filter(tool => tool.name === 'delegate_agent') ?? [],
  })
  registry.install(listAgentsExt)
  registry.install(delegateAgentExt)
  const orchestrator = createOrchestratorExtension(runtime?.clock)
  registry.install(orchestrator)
  const userQuestionsExt = createUserQuestionsExtension(async (target, context) => {
    const info = await harness.snapshot(SessionInfo, target.conversationId, context)
    if (!info) return undefined
    return {
      internal: info.internal,
      automation: info.automation,
      evalRunId: info.evalRunId,
      allowTeamAskUser: Boolean(info.teamLeader && info.parent !== undefined),
      parentConversationId: info.parent,
    }
  })
  const agentAdmin = agentManagementExtension({
    store,
    governanceLog,
    listProfiles,
    listTeams: () => store.read().teams ?? [],
    listSkills: async workspacePath => readSkills(workspacePath),
    listExtensions: async workspacePath => (await piExtensions.list(workspacePath)).map(item => ({ id: item.id, name: item.name })),
    getSessionMeta: async (conversationId, context) => {
      const info = await harness.snapshot(SessionInfo, conversationId, context)
      if (!info) return undefined
      const workspacePath = info.worktree?.path ?? sessionWorkspaces().find(item => item.id === info.workspace)?.path
      return {
        internal: info.internal,
        automation: info.automation,
        evalRunId: info.evalRunId,
        profileId: info.profile?.id ?? DEFAULT_PROFILE_ID,
        profileName: info.profile?.name ?? DEFAULT_AGENT_PROFILE.name,
        workspacePath,
      }
    },
  })
  registry.install(agentAdmin.getAgentExt)
  registry.install(agentAdmin.createAgentExt)
  registry.install(agentAdmin.updateAgentExt)
  registry.install(agentAdmin.updateTeamExt)
  registry.install(userQuestionsExt)
  const extensionsFor = (
    profile: AgentProfile,
    workspacePath?: string,
    options?: { allowAskUser?: boolean; allowSubagents?: boolean; allowAgentAdmin?: boolean },
  ) => {
    const selection = new Set<string>(profile.tools ?? DEFAULT_PROFILE_TOOLS)
    const allowAskUser = options?.allowAskUser !== false
    const allowSubagents = options?.allowSubagents !== false
    const allowAgentAdmin = options?.allowAgentAdmin !== false
    const deferred = selection.has('search_tools')
    const memoryEnabled = Boolean(profile.memory?.enabled)
    const memoryDeferred = memoryEnabled && profile.memory?.mode !== 'direct'
    const needsToolSearch = deferred || memoryDeferred
    return [teamFiles, runLimits, guardrails,
      ...(selection.has('list_workspace_files') ? [inspect] : []),
      ...(selection.has('list_skills') ? [listSkillsExt] : []),
      ...(selection.has('load_skill') ? [loadSkillExt] : []),
      ...(selection.has('get_project_cost_report') ? [projectCostExt] : []),
      ...(selection.has('inspect_session_trace') ? [inspectSessionTraceExt] : []),
      ...(selection.has('list_anomaly_sessions') ? [listAnomalySessionsExt] : []),
      ...(selection.has('list_governance_events') ? [listGovernanceEventsExt] : []),
      ...(selection.has('publish_governance_briefing') ? [publishGovernanceBriefingExt] : []),
      ...(selection.has('publish_artifact') ? [publishArtifactExt] : []),
      ...(allowAskUser && selection.has(USER_QUESTION_TOOL_NAME) ? [userQuestionsExt] : []),
      ...(allowSubagents && selection.has('list_agents') ? [listAgentsExt] : []),
      ...(allowSubagents && selection.has('delegate_agent') ? [delegateAgentExt] : []),
      ...(allowAgentAdmin && selection.has('get_agent') ? [agentAdmin.getAgentExt] : []),
      ...(allowAgentAdmin && selection.has('create_agent') ? [agentAdmin.createAgentExt] : []),
      ...(allowAgentAdmin && selection.has('update_agent') ? [agentAdmin.updateAgentExt] : []),
      ...(allowAgentAdmin && selection.has('update_team') ? [agentAdmin.updateTeamExt] : []),
      ...(coding ? toolExtensions.filter(item => item.tools?.some(tool => selection.has(tool.name))) : []),
      ...(codemode && selection.has('codemode') ? [codemode, ...AUXILIARY_MODEL_KINDS
        .filter(kind => selection.has(auxiliaryTools[kind])).map(kind => auxiliary[kind])] : []),
      ...(needsToolSearch ? [toolSearch] : []),
      ...(memoryEnabled ? [memoryDeferred ? memory.deferredExtension : memory.directExtension] : []),
      ...mcp.forServers(profile.mcpServers, deferred),
      ...piExtensions.forProfile(profile, workspacePath), thinkingTrace]
  }
  const instructionsFor = (profile: AgentProfile) => {
    const selection = new Set<string>(profile.tools ?? DEFAULT_PROFILE_TOOLS)
    const hasListSkills = selection.has('list_skills')
    const hasLoadSkill = selection.has('load_skill')
    const skillsGuidance = hasListSkills && hasLoadSkill
      ? 'Use list_skills to discover applicable skills and load_skill to read one when needed.'
      : hasListSkills
        ? 'Use list_skills to discover applicable skills.'
        : hasLoadSkill
          ? 'Use load_skill to read an applicable skill when needed.'
          : ''
    const hasListAgents = selection.has('list_agents')
    const hasDelegateAgent = selection.has('delegate_agent')
    const delegationGuidance = hasListAgents && hasDelegateAgent
      ? 'When a request benefits from specialized agent profiles or parallel subtasks, use list_agents to inspect available profiles and delegate_agent to delegate self-contained subtasks.'
      : hasDelegateAgent
        ? 'When a request benefits from specialized agent profiles or parallel subtasks, use delegate_agent to delegate self-contained subtasks.'
        : hasListAgents
          ? 'Use list_agents to inspect available agent profiles.'
          : ''
    const askUserGuidance = selection.has(USER_QUESTION_TOOL_NAME)
      ? 'When requirements are ambiguous, multiple valid approaches exist, or you need explicit user confirmation before proceeding, use ask_user to present concise structured choices instead of guessing. Do not overuse it for trivial facts you can inspect directly or information the user already gave.'
      : ''
    const hasAgentAdmin = selection.has('get_agent') || selection.has('create_agent') || selection.has('update_agent') || selection.has('update_team')
    const agentAdminGuidance = hasAgentAdmin
      ? 'You have explicit agent/team management permissions (get_agent / create_agent / update_agent / update_team). Inspect with get_agent before proposing changes, enforce least privilege, never silently overwrite concurrent edits (pass expectedRevision), confirm with the user via ask_user before high-impact updates, and verify new/updated agents via delegate_agent when appropriate.'
      : ''
    return [
      profile.instructions,
      skillsGuidance,
      delegationGuidance,
      askUserGuidance,
      agentAdminGuidance,
      memoryHintFor(profile),
    ].filter(Boolean).join('\n\n')
  }
  const teamRunner = teamWorkflow(
    configureChild,
    runtime?.clock,
    resolveProfileModel,
    conversationId => {
      void (async () => {
        const info = await harness.snapshot(SessionInfo, conversationId, ctx)
        if (!info?.workspace || info.deleted || info.evalRunId) return
        await computeProjectCostReport(info.workspace, { scope: 'workspace', persist: true })
      })().catch(() => {})
    },
    externalBridge,
  )
  registry.install(teamRunner.extension)

  const retryPolicy = (): RetryPolicy => ({ ...DEFAULT_RETRY_POLICY, ...store.read().retryPolicy })
  const telemetry = createOtlpTelemetry(() => store.read().telemetry)
  const uploadsRoot = join(dirname(file), 'uploads')
  const conversationUploadDir = (conversationId: ConversationId) => join(uploadsRoot, String(conversationId))
  const osSandbox = new SandboxManager(dirname(file))
  const storage = await openSqliteStorage(file)
  const harness = await Harness.open(storage, {
    models: trackModelTiming(models), registry, telemetry: telemetry.context,
    settings: () => {
      const retry = retryPolicy()
      return {
        retry: {
          enabled: retry.enabled,
          maxRetries: retry.maxRetries,
          baseDelayMs: retry.baseDelayMs,
          maxAgentDelayMs: retry.maxDelayMs,
        },
        ...(retry.requestTimeoutMs ? { stream: { timeoutMs: retry.requestTimeoutMs } } : {}),
      }
    },
    env: async (target, context) => {
      const allowed = sessionWorkspaces()
      const [info, scope] = await Promise.all([
        target.read.snapshot(SessionInfo, target.conversationId, context),
        target.read.snapshot(ProfileScope, target.conversationId, context),
      ])
      if (info?.worktree) {
        const validity = await validateSessionWorktree(info.worktree)
        if (!validity.ok) {
          throw new GitWorktreeError('invalid_worktree', validity.detail ?? 'Bound worktree is unavailable.', 409)
        }
        if (target.cwd !== info.worktree.path) {
          throw new GitWorktreeError('invalid_worktree', 'Session working directory does not match bound worktree.', 409)
        }
      } else if (!target.cwd || (!allowed.some(workspace => workspace.path === target.cwd) && !evalAllowedCwds.has(target.cwd))) {
        throw new Error('Workspace is unavailable')
      }
      const workspaceId = info?.workspace || allowed.find(item => item.path === target.cwd)?.id
      const profileId = scope?.profileId ?? info?.profile?.id ?? DEFAULT_PROFILE_ID
      const policy = normalizeSandboxPolicy(store.read().sandboxPolicy)
      const otherWorkspaces = allowed
        .map(item => item.path)
        .filter(path => path !== target.cwd)
      return osSandbox.createExecutionEnv({
        cwd: target.cwd,
        policy,
        workspaceId,
        profileId,
        otherWorkspaces,
        uploadDir: conversationUploadDir(target.conversationId),
      })
    },
  }, ctx)
  async function visibleSkills(id: ConversationId) {
    const [info, scope] = await Promise.all([harness.snapshot(SessionInfo, id, ctx), harness.snapshot(ProfileScope, id, ctx)])
    const workspace = sessionWorkspaces().find(item => item.id === info?.workspace)
    if (!workspace || info?.deleted) return []
    const skillRoot = info?.worktree && (await validateSessionWorktree(info.worktree)).ok ? info.worktree.path : workspace.path
    const available = await readSkills(skillRoot)
    if (!scope?.skillIds && (!info?.profile || info.profile.id === DEFAULT_PROFILE_ID)) return available
    const selected = new Set(scope?.skillIds ?? [])
    return available.filter(item => item.source === 'Workspace' || selected.has(item.id))
  }
  await piExtensions.start().catch(() => {})
  harness.resume()
  void mcp.start().catch(() => {})
  async function find(id: number) {
    const conversationId = id as ConversationId
    const info = await harness.snapshot(SessionInfo, conversationId, ctx)
    return info?.workspace && !info.deleted && !info.internal ? harness.conversation(conversationId, ctx) : undefined
  }

  async function artifactSession(id: ConversationId) {
    const leaf = await harness.snapshot(SessionInfo, id, ctx)
    if (!leaf?.workspace || leaf.deleted) return undefined
    let currentId: ConversationId = id
    let current = leaf
    const visited = new Set<ConversationId>([id])
    for (let depth = 0; depth < 8 && current.internal; depth += 1) {
      if (current.parent === undefined || visited.has(current.parent)) return undefined
      visited.add(current.parent)
      const parent = await harness.snapshot(SessionInfo, current.parent, ctx)
      if (!parent?.workspace || parent.deleted) return undefined
      currentId = current.parent
      current = parent
    }
    if (current.internal || current.evalRunId) return undefined
    const workspace = sessionWorkspaces().find(item => item.id === leaf.workspace)
    return {
      sessionId: currentId,
      sessionTitle: current.title,
      workspace: leaf.workspace,
      workspaceLabel: workspace?.label,
      workspacePath: leaf.worktree?.path ?? current.worktree?.path ?? workspace?.path,
    }
  }

  function artifactFile(workspacePath: string | undefined, path: string | undefined) {
    return workspacePath && path ? openArtifactFile(workspacePath, path) : undefined
  }

  type ArtifactRecord = {
    id: EntryId
    session: NonNullable<Awaited<ReturnType<typeof artifactSession>>>
    content: NonNullable<ReturnType<typeof artifactFrom>>
  }

  async function artifactSummary({ id, session, content }: ArtifactRecord): Promise<ArtifactSummary> {
    const { workspacePath, ...source } = session
    const { text, image, ...record } = content
    if (image) return { id, ...source, ...record, size: image.size, kind: 'image', mime: image.mime }
    const file = content.source === 'file' ? await artifactFile(workspacePath, content.path) : undefined
    await file?.file.close()
    const size = content.source === 'file' ? file?.size : record.excerpt ? undefined : Buffer.byteLength(text)
    return { id, ...source, ...record, size, ...artifactFormat(record.path ?? record.title, text, record.source) }
  }

  async function readArtifact(id: number) {
    const entry = await harness.commit(tx => tx.entry(id as EntryId), ctx)
    const content = entry && artifactFrom(entry)
    if (!entry || !content) return
    const session = await artifactSession(entry.conversationId)
    return session ? { id: entry.id, content, session } : undefined
  }

  async function previewArtifact(record: ArtifactRecord): Promise<ArtifactPreview> {
    const summary = await artifactSummary(record)
    if (summary.kind === 'unsupported' || summary.kind === 'image') return summary
    const text = redactArtifact(summary.path ?? summary.title, summary.kind, record.content.text)
    return { ...summary, text: text.slice(0, maxArtifactPreview),
      excerpt: summary.excerpt || text.length > maxArtifactPreview || undefined }
  }

  async function downloadArtifact({ content, session }: ArtifactRecord) {
    if (content.image) return { name: content.title, body: Buffer.from(content.image.data, 'base64') }
    if (content.source === 'file') {
      const opened = await artifactFile(session.workspacePath, content.path)
      if (!opened) return
      return { name: content.title, body: opened.file.createReadStream() }
    }
    const format = artifactFormat(content.title, content.text, content.source)
    const fallbackExtension = format.kind === 'markdown' ? '.md' : format.kind === 'html' ? '.html' : '.txt'
    const name = /\.[a-z0-9]{1,12}$/i.test(content.title) ? content.title : content.title + fallbackExtension
    return { name, body: content.text }
  }

  function artifactKey({ id, session, content }: ArtifactRecord) {
    // The write hook stores paths relative to the canonical workspace after resolving symlinks.
    if (content.source === 'file' && content.path) return JSON.stringify(session.workspacePath
      ? ['file', resolve(session.workspacePath, content.path)]
      : ['unavailable-file', session.workspace, content.path])
    return content.source === 'text' ? JSON.stringify(['text', session.sessionId, content.title]) : 'entry:' + id
  }

  async function scanEntries(conversationId: ConversationId, visit: (entry: EntryRecord) => void) {
    let cursor: Cursor | undefined
    do {
      const page = await harness.commit(tx => tx.scanEntries({ conversationId, order: 'descending' }, 200, cursor), ctx)
      for (const entry of page.items) visit(entry)
      cursor = page.next
    } while (cursor)
  }

  function outputFile(summary: ArtifactSummary, messageId?: string): ChatFile {
    const { id, title, kind, size, path } = summary
    return { id: 'output-' + id, group: 'output', title, kind, size, path, messageId,
      available: summary.source !== 'file' || size !== undefined }
  }

  function inputFile(entry: EntryRecord, index: number, file: ChatUpload, kind: ChatFile['kind'], size: number): ChatFile {
    return { id: `input-${entry.id}-${index}`, group: 'input', title: file.name, kind, size,
      available: true, messageId: `${entry.id}:0` }
  }

  async function readChatUpload(conversationId: ConversationId, id: number, index: number) {
    const entry = await harness.commit(tx => tx.entry(id as EntryId), ctx)
    if (entry?.conversationId !== conversationId) return
    const file = uploadedFiles(entry)[index]
    if (file) return { entry, file, ...describeUpload(file) }
  }

  const runTaskKinds = new Set(['pi.generation', 'app.team-workflow'])

  async function runningSessions(graph: TaskGraph): Promise<number[]> {
    const candidates = [...new Set(
      Object.values(graph.tasks)
        .filter(task => runTaskKinds.has(task.kind))
        .map(task => task.conversationId),
    )].sort((a, b) => a - b)
    const visible = await Promise.all(candidates.map(async id => {
      const info = await harness.snapshot(SessionInfo, id, ctx)
      return info?.workspace && !info.deleted && !info.internal ? id : undefined
    }))
    return visible.filter((id): id is ConversationId => id !== undefined)
  }

  let evalManager: EvalManager | undefined

  async function sendOnConversation(
    conversation: NonNullable<Awaited<ReturnType<typeof harness.conversation>>>,
    content: string,
    requestId: string,
    source: 'chat' | 'automation' = 'chat',
    command?: CommandRun,
    whenBusy?: BusyInputMode,
    files: ChatUpload[] = [],
  ) {
    const existingInfo = await harness.snapshot(SessionInfo, conversation.id, ctx)
    if (existingInfo?.worktree) {
      const validity = await validateSessionWorktree(existingInfo.worktree)
      if (!validity.ok) {
        throw new GitWorktreeError('invalid_worktree', validity.detail ?? 'Bound worktree is unavailable.', 409)
      }
    }
    const agent = await conversation.agent(ctx)
    const fallbackModel = agent.model?.provider === 'faux' ? await modelManager.current() : undefined
    const savedUploads = files.length > 0 ? await materializeUploads(uploadsRoot, conversation.id, files) : undefined
    const activeTeam = existingInfo?.team ? await harness.snapshot(TeamState, conversation.id, ctx) : undefined
    const activeTeamLeader = activeTeam?.active?.leaderConversationId !== undefined
      ? await harness.conversation(activeTeam.active.leaderConversationId, ctx)
      : undefined
    return conversation.commit(async tx => {
      const info = await tx.doc(SessionInfo, conversation.id)
      if (info.deleted) return 'missing' as const
      const receipt = command && await tx.doc(CommandReceipt, conversation.id, requestId, null)
      if (receipt && receipt.accepted) return 'accepted' as const
      const record = async () => {
        if (!receipt || !command) return
        if (!files.length) await tx.appendEntry(CommandEntry, conversation.id, { data: command })
        receipt.accepted = true
      }
      // Existing sessions and catalog changes resolve to a legal level before admission.
      const agentConfig = await tx.doc(AgentDoc, conversation.id)
      const replacement = agentConfig.model?.provider === 'faux' ? fallbackModel : undefined
      const currentModel = replacement ?? agentConfig.model
      const live = await tx.doc(LiveDoc, conversation.id)
      const team = info.team ? await teamState(tx, conversation.id) : undefined
      const stageState = await tx.doc(StageRoutingDoc, conversation.id)
      const stageReset = !team && Boolean(stageState.enabled && stageState.plan && stageState.execute && !live.run)
      if (team ? team.requests.includes(requestId) : await tx.submissionByRequest(conversation.id, requestId)) return 'accepted' as const
      if (team?.active) {
        const prompt = [content, ...uploadContext(files, savedUploads)].join('\n\n')
        const steered = await teamRunner.steer(
          tx,
          conversation.id,
          team,
          requestId,
          prompt,
          content,
          files,
          command,
          async (innerTx, leaderId, steerContent) => {
            if (!activeTeamLeader || activeTeamLeader.id !== leaderId) return false
            const leaderLive = await innerTx.doc(LiveDoc, leaderId)
            if (!leaderLive.run) return false
            await activeTeamLeader.admit(innerTx, {
              type: 'input',
              whenBusy: 'steer',
              requestId: `team-steer:${requestId}`,
              content: steerContent,
            })
            return true
          },
        )
        if (steered === 'accepted') await record()
        return steered === 'accepted' ? 'accepted' as const : 'busy' as const
      }
      if (!live.run && currentModel && !stageReset) {
        const thinkingLevel = modelManager.thinkingLevel(currentModel, info.thinkingLevel ?? agentConfig.thinkingLevel)
        if (thinkingLevel !== agentConfig.thinkingLevel) await configure(tx, conversation.id, { thinkingLevel })
        info.thinkingLevel = thinkingLevel
      }
      if (team) {
        const state = team
        const recentEntries = await tx.scanEntries({ conversationId: conversation.id, order: 'descending' }, 30)
        const recent = projectEntries([...recentEntries.items].reverse()).flatMap(message =>
          message.kind === 'user' || message.kind === 'assistant' ? [`${message.kind}: ${message.text.slice(0, 2_000)}`] : []
        ).slice(-8).join('\n')
        if (info.title === 'New session') info.title = Array.from(content.replace(/\s+/g, ' ')).slice(0, 64).join('')
        await record()
        const prompt = [content, ...uploadContext(files, savedUploads)].join('\n\n')
        return teamRunner.submit(tx, conversation.id, state, { requestId, prompt, recent, model: agentConfig.model }, content, files, command)
      }
      let stageStarted: { provider: string; modelId: string } | undefined
      if (stageReset && stageState.plan && stageState.execute) {
        stageState.stage = 'plan'
        stageState.replans = 0
        delete stageState.currentPlan
        delete stageState.currentSummary
        delete stageState.approved
        applyStageAgent(agentConfig, 'plan', stageState.plan, Boolean(stageState.verify))
        ensureOrchestratorExtension(agentConfig, true)
        stageStarted = { provider: stageState.plan.provider, modelId: stageState.plan.modelId }
      }
      const mode = live.run ? whenBusy ?? 'followUp' : undefined
      const extensions = Array.isArray(agentConfig.extensions) ? agentConfig.extensions : agent.extensions.map(extension => extension.name)
      const required = [artifacts.name, runLimits.name, thinkingTrace.name,
        ...(stageState.enabled ? [ORCHESTRATOR_EXTENSION] : [])]
      if (required.some(name => !extensions.includes(name))) agentConfig.extensions = [...new Set([...extensions, ...required])]
      if (replacement) await configure(tx, conversation.id, { model: replacement })
      if (replacement) { info.model = modelManager.label(replacement); info.modelChoice = replacement; delete info.demo }
      const titleSource = command ? `/${command.name}${command.args ? ' ' + command.args : ''}` : content
      if (info.title === 'New session') info.title = Array.from(titleSource.replace(/\s+/g, ' ')).slice(0, 64).join('')
      await tx.doc(TraceAdmission, conversation.id, requestId, { acceptedAt: Date.now(), source })
      const runtimeBlock = buildRuntimeContextBlock(runtime?.clock)
      const modelInput: UserInput = files.length
        ? [{ type: 'text', text: content }, ...uploadBlocks(files, savedUploads), { type: 'text', text: runtimeBlock }]
        : appendRuntimeContext(content, runtimeBlock)
      await conversation.admit(tx, {
        type: 'input', content: modelInput, requestId, whenBusy,
        entry: files.length ? { kind: ChatUploadEntry.kind, data: { files, ...(command ? { command } : {}), ...(mode ? { mode } : {}) } }
          : mode ? { kind: BusyInputEntry.kind, data: { mode } } : undefined,
      })
      if (stageStarted) {
        await tx.appendEntry(StageEntry, conversation.id, {
          data: {
            stage: 'plan', action: 'enter', provider: stageStarted.provider, modelId: stageStarted.modelId,
            model: modelManager.label(stageStarted), summary: '', at: Date.now(),
          },
        })
      }
      await record()
      return 'accepted' as const
    }, ctx)
  }

  async function collectEntriesAscending(conversationId: ConversationId): Promise<EntryRecord[]> {
    const items: EntryRecord[] = []
    await scanEntries(conversationId, entry => { items.push(entry) })
    items.reverse()
    return items
  }

  async function computeProjectCostReport(
    workspaceId: string,
    options?: { scope?: 'workspace' | 'session' | 'sessions'; sessionId?: number; sessionIds?: number[]; persist?: boolean; limitSessions?: number },
  ): Promise<ProjectCostReport | undefined> {
    const workspace = sessionWorkspaces().find(item => item.id === workspaceId)
    if (!workspace) return undefined
    const sessionIds = options?.sessionIds?.length
      ? [...new Set(options.sessionIds.filter(n => Number.isInteger(n) && n > 0))]
      : undefined
    const sessionIdSet = sessionIds?.length ? new Set(sessionIds) : undefined
    const scope: 'workspace' | 'session' | 'sessions' = sessionIdSet
      ? 'sessions'
      : options?.scope === 'session' && options.sessionId !== undefined ? 'session' : 'workspace'
    const readInfo = (id: ConversationId) => harness.snapshot(SessionInfo, id, ctx)
    type RawMeta = {
      id: ConversationId
      info: NonNullable<Awaited<ReturnType<typeof readInfo>>>
    }
    const allMeta = new Map<number, RawMeta>()
    let cursor: Cursor | undefined
    do {
      const page = await harness.commit(tx => tx.scanConversations({ order: 'descending' }, 200, cursor), ctx)
      for (const record of page.items) {
        const info = await readInfo(record.id)
        if (!info || info.deleted || info.evalRunId || info.workspace !== workspaceId) continue
        allMeta.set(record.id, { id: record.id, info })
      }
      cursor = page.next
    } while (cursor)

    const resolveRoot = (id: number): number | undefined => {
      let current = id
      const visited = new Set<number>()
      while (!visited.has(current)) {
        visited.add(current)
        const meta = allMeta.get(current)
        if (!meta) return undefined
        if (!meta.info.internal) return meta.id
        if (meta.info.parent === undefined) return undefined
        current = meta.info.parent
      }
      return undefined
    }

    const inputs: ConversationCostInput[] = []
    for (const meta of allMeta.values()) {
      const rootSessionId = resolveRoot(meta.id)
      if (rootSessionId === undefined) continue
      if (scope === 'session' && rootSessionId !== options?.sessionId) continue
      if (scope === 'sessions' && sessionIdSet && !sessionIdSet.has(rootSessionId)) continue
      const conv = await harness.conversation(meta.id, ctx)
      if (!conv) continue
      const entries = await collectConversationEntriesAscending(conv)
      const rootMeta = allMeta.get(rootSessionId)
      inputs.push({
        conversationId: meta.id,
        rootSessionId,
        isRoot: !meta.info.internal,
        isTeamLeader: Boolean(meta.info.teamLeader),
        isTeam: Boolean(rootMeta?.info.team),
        title: rootMeta?.info.title ?? meta.info.title,
        teamName: rootMeta?.info.team?.name,
        profileName: meta.info.profile?.name,
        entries,
      })
    }

    const report = buildProjectCostReport({
      workspaceId: workspace.id,
      workspaceLabel: workspace.label,
      scope,
      sessionId: scope === 'session' ? options?.sessionId : undefined,
      sessionIds: scope === 'sessions' ? sessionIds : undefined,
      conversations: inputs,
      limitSessions: options?.limitSessions,
    })

    if (scope === 'workspace' && options?.persist !== false && workspace.path) {
      try {
        report.ledgerPath = await persistProjectCostLedger(workspace.path, report)
      } catch {
        // Non-fatal: return live report even if workspace path is temporarily read-only.
      }
    }
    return report
  }

  async function diagnoseSessionById(
    sessionId: number,
    options?: { allowInternal?: boolean },
  ): Promise<SessionDiagnosticReport | undefined> {
    const readInfo = (id: ConversationId) => harness.snapshot(SessionInfo, id, ctx)
    const rootInfo = await readInfo(sessionId as ConversationId)
    if (!rootInfo || rootInfo.deleted) return undefined
    if (!options?.allowInternal && (rootInfo.internal || rootInfo.evalRunId)) return undefined
    const workspace = sessionWorkspaces().find(item => item.id === rootInfo.workspace)
    const workspaceLabel = workspace?.label ?? rootInfo.workspace

    type RawMeta = { id: ConversationId; info: NonNullable<Awaited<ReturnType<typeof readInfo>>> }
    const allMeta = new Map<number, RawMeta>([[sessionId, { id: sessionId as ConversationId, info: rootInfo }]])
    let cursor: Cursor | undefined
    do {
      const page = await harness.commit(tx => tx.scanConversations({ order: 'descending' }, 200, cursor), ctx)
      for (const record of page.items) {
        if (record.id === sessionId) continue
        const info = await readInfo(record.id)
        if (!info || info.deleted || info.workspace !== rootInfo.workspace) continue
        if (!options?.allowInternal && info.evalRunId) continue
        if (info.internal) allMeta.set(record.id, { id: record.id, info })
      }
      cursor = page.next
    } while (cursor)

    const belongsToRoot = (id: number): boolean => {
      let current = id
      const visited = new Set<number>()
      while (!visited.has(current)) {
        if (current === sessionId) return true
        visited.add(current)
        const meta = allMeta.get(current)
        if (!meta?.info.internal || meta.info.parent === undefined) return false
        current = meta.info.parent
      }
      return false
    }

    const conversations: DiagnosticConversationInput[] = []
    let thumbsDownCount = 0
    for (const meta of allMeta.values()) {
      if (!belongsToRoot(meta.id)) continue
      const conv = await harness.conversation(meta.id, ctx)
      if (!conv) continue
      const entries = await collectConversationEntriesAscending(conv)
      if (meta.id === sessionId) {
        const messages = projectEntries(entries)
        for (const msg of messages) {
          if (msg.kind !== 'assistant') continue
          const fb = await harness.snapshot(MessageFeedback, meta.id, msg.id, ctx)
          if (fb?.record?.vote === 'down') thumbsDownCount += 1
        }
      }
      conversations.push({
        conversationId: meta.id,
        isRoot: meta.id === sessionId,
        isTeamLeader: Boolean(meta.info.teamLeader),
        isTeam: Boolean(rootInfo.team),
        profileName: meta.info.profile?.name,
        teamName: rootInfo.team?.name,
        entries,
      })
    }

    return analyzeSessionDiagnostics({
      sessionId,
      title: rootInfo.title,
      workspaceId: rootInfo.workspace,
      workspaceLabel,
      kind: rootInfo.team ? 'team' : 'chat',
      teamName: rootInfo.team?.name,
      profileName: rootInfo.profile?.name,
      thumbsDownCount,
      conversations,
    })
  }

  async function listAnomalySessions(workspaceId?: string, limit = 20): Promise<AnomalySessionSummary[]> {
    const safeLimit = Math.max(1, Math.min(50, limit))
    const readInfo = (id: ConversationId) => harness.snapshot(SessionInfo, id, ctx)
    const rootIds: number[] = []
    let cursor: Cursor | undefined
    do {
      const page = await harness.commit(tx => tx.scanConversations({ order: 'descending' }, 200, cursor), ctx)
      for (const record of page.items) {
        const info = await readInfo(record.id)
        if (!info || info.deleted || info.internal || info.evalRunId) continue
        if (workspaceId && info.workspace !== workspaceId) continue
        rootIds.push(record.id)
        if (rootIds.length >= 40) break
      }
      cursor = rootIds.length >= 40 ? undefined : page.next
    } while (cursor)

    const summaries: AnomalySessionSummary[] = []
    for (const id of rootIds) {
      const report = await diagnoseSessionById(id)
      if (!report) continue
      const summary = summarizeAnomalySession(report)
      if (summary) summaries.push(summary)
    }

    const severityRank = { high: 0, medium: 1, low: 2 } as const
    return summaries
      .sort((a, b) => severityRank[a.severity] - severityRank[b.severity] || b.updatedAt - a.updatedAt)
      .slice(0, safeLimit)
  }

  async function collectConversationEntriesAscending(conversation: NonNullable<Awaited<ReturnType<typeof harness.conversation>>>): Promise<EntryRecord[]> {
    const items: EntryRecord[] = []
    let cursor: Cursor | undefined
    do {
      const page = await conversation.entries({ order: 'ascending' }, 200, cursor, ctx)
      items.push(...page.items)
      cursor = page.next
    } while (cursor)
    return items
  }

  return {
    mcp,
    memory,
    governanceLog,
    osSandbox,
    externalAgents,
    extensions: piExtensions,
    initEvals(resolveTarget: EvalRuntimeBridge['resolveTarget']): EvalManager {
      if (evalManager) return evalManager
      const bridge: EvalRuntimeBridge = {
        async createInternalSession(workspace, profile, choice, evalRunId, team, options) {
          const model = modelManager.label(choice)
          const selectedProfile = { id: profile.id, name: profile.name }
          const isDefault = profile.id === DEFAULT_PROFILE_ID
          const cwd = options?.cwdOverride ?? workspace.path
          await piExtensions.ensureForProfile(profile, workspace.path)
          await mcp.ensureForServers([
            ...profile.mcpServers,
            ...(team ? [...team.leader.mcpServers, ...team.members.flatMap(member => member.profile.mcpServers)] : []),
          ])
          const extensions = extensionsFor(profile, workspace.path)
          const teamRef = team ? { id: team.id, name: team.name } : undefined
          if (team) extensions.push(teamRunner.extension)
          const effectiveProfile = options?.instructionsOverride !== undefined
            ? { ...profile, instructions: options.instructionsOverride }
            : profile
          const conversation = await harness.createConversation({
            ownership: { kind: 'ownerless' },
            agent: {
              model: choice, cwd,
              extensions,
              instructions: instructionsFor(effectiveProfile),
            },
            init: async (tx, id) => {
              Object.assign(await tx.doc(SessionInfo, id), {
                workspace: workspace.id, model, modelChoice: choice, profile: selectedProfile,
                internal: true, evalRunId, title: `Eval · ${evalRunId.slice(0, 8)}`,
              })
              if (team && teamRef) {
                (await tx.doc(SessionInfo, id)).team = teamRef
                const state = await teamState(tx, id)
                state.team = team
              }
              if (!isDefault || profile.inheritSkills === false) (await tx.doc(ProfileScope, id)).skillIds = [...profile.skillIds]
            },
          }, ctx)
          return { id: conversation.id, modelLabel: model }
        },
        async sendInternal(sessionId, prompt, requestId) {
          const conversation = await harness.conversation(sessionId as ConversationId, ctx)
          if (!conversation) return 'missing'
          return sendOnConversation(conversation, prompt, requestId, 'automation')
        },
        async stopInternal(sessionId) {
          const conversation = await harness.conversation(sessionId as ConversationId, ctx)
          if (conversation) await conversation.abort(ctx)
        },
        async readInternalTrace(sessionId, requestId) {
          const conversationId = sessionId as ConversationId
          const info = await harness.snapshot(SessionInfo, conversationId, ctx)
          if (!info?.workspace || !info.evalRunId) return undefined
          return info.team
            ? teamTrace(harness, conversationId, requestId)
            : conversationTrace(harness, storage, conversationId, requestId)
        },
        async readInternalOutput(sessionId) {
          const entries = await collectEntriesAscending(sessionId as ConversationId)
          const messages = projectEntries(entries)
          for (let i = messages.length - 1; i >= 0; i--) {
            const msg = messages[i]
            if (msg.kind === 'assistant' && msg.text.trim()) return msg.text
          }
          return ''
        },
        async diagnoseInternalSession(sessionId) {
          return diagnoseSessionById(sessionId, { allowInternal: true })
        },
        resolveWorkspace: id => sessionWorkspaces().find(item => item.id === id),
        resolveTarget: (snapshot: EvalHarnessSnapshot) => resolveTarget(snapshot),
        registerEvalCwd(cwd: string) {
          evalAllowedCwds.add(cwd)
          return () => { evalAllowedCwds.delete(cwd) }
        },
      }
      evalManager = createEvalManager(harness, storage, modelManager, store, bridge, governanceLog)
      return evalManager
    },
    async feedbackCandidates(): Promise<EvalFeedbackCandidate[]> {
      const candidates: EvalFeedbackCandidate[] = []
      let cursor: Cursor | undefined
      do {
        const page = await harness.commit(tx => tx.scanConversations({ order: 'descending' }, 200, cursor), ctx)
        for (const record of page.items) {
          const info = await harness.snapshot(SessionInfo, record.id, ctx)
          if (!info?.workspace || info.deleted || info.internal) continue
          const entries = await collectEntriesAscending(record.id)
          const messages = projectEntries(entries)
          let lastUser = ''
          for (const msg of messages) {
            if (msg.kind === 'user') {
              lastUser = msg.text
              continue
            }
            if (msg.kind !== 'assistant') continue
            const doc = await harness.snapshot(MessageFeedback, record.id, msg.id, ctx)
            if (!doc?.record || !lastUser.trim()) continue
            candidates.push({
              sessionId: record.id,
              sessionTitle: info.title,
              messageId: msg.id,
              vote: doc.record.vote,
              prompt: lastUser,
              replyPreview: msg.text.slice(0, 300),
              timestamp: doc.record.timestamp,
            })
          }
        }
        cursor = page.next
      } while (cursor)
      return candidates.sort((a, b) => b.timestamp - a.timestamp)
    },
    async extractCaseFromSession(sessionId: number, options?: { messageId?: string; runId?: string }) {
      const conversationId = sessionId as ConversationId
      const info = await harness.snapshot(SessionInfo, conversationId, ctx)
      if (!info?.workspace || info.deleted || info.internal) return undefined
      const entries = await collectEntriesAscending(conversationId)
      const messages = projectEntries(entries)
      let prompt = ''
      let output = ''
      let vote: ReplyVote | undefined
      let matchedMessageId = options?.messageId

      if (options?.messageId) {
        const idx = messages.findIndex(msg => msg.kind === 'assistant' && msg.id === options.messageId)
        if (idx === -1) return undefined
        const assistant = messages[idx]
        if (assistant.kind === 'assistant') output = assistant.text
        for (let i = idx - 1; i >= 0; i--) {
          if (messages[i].kind === 'user') {
            prompt = (messages[i] as Extract<typeof messages[number], { kind: 'user' }>).text
            break
          }
        }
        const doc = await harness.snapshot(MessageFeedback, conversationId, options.messageId, ctx)
        vote = doc?.record?.vote
      } else {
        // Pick the target run or the latest user/assistant pair
        for (let i = messages.length - 1; i >= 0; i--) {
          const msg = messages[i]
          if (!output && msg.kind === 'assistant') {
            output = msg.text
            matchedMessageId = msg.id
          } else if (msg.kind === 'user' && (output || !prompt)) {
            prompt = msg.text
            break
          }
        }
        if (matchedMessageId) {
          const doc = await harness.snapshot(MessageFeedback, conversationId, matchedMessageId, ctx)
          vote = doc?.record?.vote
        }
      }
      if (!prompt.trim()) return undefined

      const tracePage = info.team
        ? await teamTrace(harness, conversationId, options?.runId)
        : await conversationTrace(harness, storage, conversationId, options?.runId)
      const toolsUsed = [...new Set(
        (tracePage.selected?.steps ?? [])
          .filter(step => step.kind === 'tool')
          .map(step => step.name),
      )]
      return {
        sessionTitle: info.title,
        prompt,
        output,
        vote,
        messageId: matchedMessageId,
        runId: options?.runId ?? tracePage.selected?.run.id,
        toolsUsed,
      }
    },
    async settings() {
      const choice = await modelManager.current()
      return { configured: await modelManager.available(choice), modelChoice: choice, thinkingLevel: modelManager.thinkingLevel(choice), model: modelManager.label(choice), coding, workspaces: workspaces().map(({ id, label }) => ({ id, label })) }
    },
    projectCostReport: computeProjectCostReport,
    diagnoseSession: diagnoseSessionById,
    listAnomalySessions,
    async list() {
      const result: Session[] = []
      let cursor: Cursor | undefined
      do {
        const page = await harness.commit(tx => tx.scanConversations({ order: 'descending' }, 200, cursor), ctx)
        const items = await Promise.all(page.items.map(async record => {
          const info = await harness.snapshot(SessionInfo, record.id, ctx)
          if (!info?.workspace || info.deleted || info.internal) return
          const [agent, live, team, worktreeValidity, stage] = await Promise.all([
            info.modelChoice ? undefined : harness.snapshot(AgentDoc, record.id, ctx),
            harness.snapshot(LiveDoc, record.id, ctx),
            info.team ? harness.snapshot(TeamState, record.id, ctx) : undefined,
            info.worktree ? validateSessionWorktree(info.worktree) : undefined,
            harness.snapshot(StageRoutingDoc, record.id, ctx),
          ])
          const modelChoice = info.modelChoice ?? agent?.model
          const busy = Boolean(live?.run || team?.active)
          const stageRouting = sessionStageRouting(stage)
          return {
            id: record.id,
            ...info,
            modelChoice,
            thinkingLevel: info.thinkingLevel ?? (modelChoice ? modelManager.thinkingLevel(modelChoice, agent?.thinkingLevel) : 'off'),
            ...(stageRouting ? { stageRouting } : {}),
            ...(worktreeValidity ? { worktreeStatus: worktreeValidity.status } : {}),
            ...(busy ? { busy: true } : {}),
          }
        }))
        result.push(...items.filter(item => item !== undefined))
        cursor = page.next
      } while (cursor)
      return result.map(groupedSession)
    },
    async artifacts(): Promise<ArtifactSummary[]> {
      const latest = new Map<string, ArtifactRecord>()
      let cursor: Cursor | undefined
      do {
        const page = await harness.commit(tx => tx.scanConversations({ order: 'descending' }, 200, cursor), ctx)
        await Promise.all(page.items.map(async record => {
          const session = await artifactSession(record.id)
          if (!session) return
          await scanEntries(record.id, entry => {
            const content = artifactFrom(entry)
            if (!content) return
            const current = { id: entry.id, session, content }
            const key = artifactKey(current)
            const previous = latest.get(key)
            if (!previous || previous.id < entry.id) latest.set(key, current)
          })
        }))
        cursor = page.next
      } while (cursor)

      const result: ArtifactSummary[] = []
      for (const record of [...latest.values()].sort((a, b) => b.id - a.id)) {
        result.push(await artifactSummary(record))
      }
      return result
    },
    async artifact(id: number): Promise<ArtifactPreview | undefined> {
      const record = await readArtifact(id)
      if (record) return previewArtifact(record)
    },
    async artifactImage(id: number) {
      const record = await readArtifact(id)
      const image = record?.content.image
      if (image) return { mime: image.mime, bytes: Buffer.from(image.data, 'base64') }
    },
    async artifactDownload(id: number) {
      const record = await readArtifact(id)
      if (record) return downloadArtifact(record)
    },
    async artifactLocation(id: number) {
      const record = await readArtifact(id)
      if (!record?.session.workspacePath || record.content.source !== 'file' || !record.content.path) return
      return locateArtifactFile(record.session.workspacePath, record.content.path)
    },
    async chatFiles(conversationId: ConversationId): Promise<ChatFile[]> {
      const session = await artifactSession(conversationId)
      if (!session) return []
      const inputs = new Map<string, ChatFile>()
      const outputs = new Map<string, ArtifactRecord & { messageId?: string }>()
      const tasks = new Set<TaskId>()
      const delegatedChildren = new Set<ConversationId>()
      function collectOutput(entry: EntryRecord, owner: typeof session, fromParent: boolean) {
        const content = artifactFrom(entry)
        if (!content || !owner) return
        const message = entry.model?.[0]
        const messageId = fromParent ? (content.image || message?.role === 'toolResult' ? 'output-' + entry.id : String(entry.id)) : undefined
        const record = { id: entry.id, content, session: owner, messageId }
        const key = artifactKey(record)
        const previous = outputs.get(key)
        if (!previous || previous.id < entry.id) outputs.set(key, record)
      }
      const queue: ConversationId[] = []
      const enqueueChild = (childId: ConversationId) => {
        if (childId === conversationId || delegatedChildren.has(childId)) return
        delegatedChildren.add(childId)
        queue.push(childId)
      }
      await scanEntries(conversationId, entry => {
        collectOutput(entry, session, true)
        if (TeamRunEntry.is(entry) && entry.data?.taskId !== undefined) tasks.add(entry.data.taskId)
        for (const delegated of delegationDetailsFrom(entry)) {
          enqueueChild(delegated.conversationId as ConversationId)
        }
        for (const [index, file] of uploadedFiles(entry).entries()) {
          const key = uploadKey(file)
          if (inputs.has(key)) continue
          const { bytes, kind } = describeUpload(file)
          inputs.set(key, inputFile(entry, index, file, kind, bytes.length))
        }
      })
      for (const taskId of tasks) {
        // Each team run has at most one leader and the configured members.
        const children = await harness.commit(tx => tx.scanConversations({ ownerTaskId: taskId }, 20), ctx)
        for (const child of children.items) enqueueChild(child.id)
      }
      // Traverse delegated descendants recursively (depth-2+ orchestrator workers + live in-flight delegations) (#207).
      while (queue.length > 0) {
        const childId = queue.shift()!
        const owner = await artifactSession(childId)
        if (owner?.sessionId !== conversationId) continue
        await scanEntries(childId, entry => {
          collectOutput(entry, owner, false)
          for (const delegated of delegationDetailsFrom(entry)) {
            enqueueChild(delegated.conversationId as ConversationId)
          }
        })
        const childLive = await harness.snapshot(LiveDoc, childId, ctx)
        for (const slot of [...(childLive?.tools ?? []), ...(childLive?.nestedTools ?? [])]) {
          const delegated = delegationDetailsOf((slot as { details?: unknown }).details)
          if (delegated) enqueueChild(delegated.conversationId as ConversationId)
        }
      }
      const result = [...inputs.values()]
      for (const record of [...outputs.values()].sort((a, b) => b.id - a.id)) {
        result.push(outputFile(await artifactSummary(record), record.messageId))
      }
      return result
    },
    async chatFile(conversationId: ConversationId, id: number, index?: number): Promise<ChatFilePreview | undefined> {
      if (index === undefined) {
        const record = await readArtifact(id)
        if (record?.session.sessionId !== conversationId) return
        const preview = await previewArtifact(record)
        return { ...outputFile(preview), text: preview.text, excerpt: preview.excerpt,
          image: preview.kind === 'image' ? '/api/artifacts/' + id + '/image' : undefined }
      }
      const upload = await readChatUpload(conversationId, id, index)
      if (!upload) return
      const { entry, file, bytes, kind, mime, text } = upload
      return { ...inputFile(entry, index, file, kind, bytes.length), text: text?.slice(0, maxArtifactPreview),
        excerpt: text === undefined ? undefined : text.length > maxArtifactPreview,
        image: mime ? `data:${mime};base64,${bytes.toString('base64')}` : undefined }
    },
    async chatFileDownload(conversationId: ConversationId, id: number, index?: number) {
      if (index === undefined) {
        const record = await readArtifact(id)
        if (record?.session.sessionId === conversationId) return downloadArtifact(record)
      } else {
        const upload = await readChatUpload(conversationId, id, index)
        if (upload) return { name: upload.file.name, body: upload.bytes }
      }
    },
    async chatFileLocation(conversationId: ConversationId, id: number, index?: number) {
      if (index !== undefined) return
      const record = await readArtifact(id)
      if (record?.session.sessionId !== conversationId || !record.session.workspacePath ||
          record.content.source !== 'file' || !record.content.path) return
      return locateArtifactFile(record.session.workspacePath, record.content.path)
    },
    async automationEvidence(runId: string) {
      const binding = await harness.snapshot(AutomationSession, runId, ctx)
      if (!binding) return undefined
      const sessionId = binding.sessionId
      return harness.commit(async tx => {
        const submission = await tx.submissionByRequest(sessionId, runId)
        const outcome = submission?.type === 'input'
          ? await submissionOutcome(tx, submission, await tx.doc(LiveDoc, sessionId)) : undefined
        return { sessionId, outcome }
      }, ctx)
    },
    async workspaceGit(workspace: HostWorkspace): Promise<WorkspaceGitInfo> {
      const info = await inspectWorkspaceGit(workspace.path)
      if (!info.isGitRepo) return info
      const sessions = await this.list()
      const byPath = new Map<string, number[]>()
      for (const session of sessions) {
        if (!session.worktree?.path) continue
        const list = byPath.get(session.worktree.path) ?? []
        list.push(session.id)
        byPath.set(session.worktree.path, list)
      }
      return {
        ...info,
        worktrees: info.worktrees.map(entry => {
          const ids = byPath.get(entry.path)
          return ids?.length ? { ...entry, sessionIds: ids } : entry
        }),
      }
    },
    async sessionGit(conversation: NonNullable<Awaited<ReturnType<typeof find>>>): Promise<SessionGitStatus> {
      const info = await harness.snapshot(SessionInfo, conversation.id, ctx)
      if (!info || info.deleted) return { isGitRepo: false, mode: 'main', status: 'ok' }
      const workspace = sessionWorkspaces().find(item => item.id === info.workspace)
      return inspectSessionGit(workspace?.path, info.worktree)
    },
    async pushSessionGit(
      conversation: NonNullable<Awaited<ReturnType<typeof find>>>,
      options?: { allowMain?: boolean },
    ): Promise<SessionGitPushResult> {
      const info = await harness.snapshot(SessionInfo, conversation.id, ctx)
      if (!info || info.deleted) throw new GitWorktreeError('invalid_worktree', 'Session not found.', 404)
      if (info.worktree) {
        const validity = await validateSessionWorktree(info.worktree)
        if (!validity.ok) {
          throw new GitWorktreeError('invalid_worktree', validity.detail ?? 'Bound worktree is unavailable.', 409)
        }
        return pushSessionBranch(info.worktree.path, options)
      }
      const workspace = sessionWorkspaces().find(item => item.id === info.workspace)
      if (!workspace) throw new GitWorktreeError('invalid_worktree', 'Workspace is unavailable.', 404)
      return pushSessionBranch(workspace.path, options)
    },
    async removeSessionWorktree(
      conversation: NonNullable<Awaited<ReturnType<typeof find>>>,
      options?: { force?: boolean },
    ): Promise<WorktreeRemovalResult> {
      const info = await harness.snapshot(SessionInfo, conversation.id, ctx)
      if (!info || info.deleted || !info.worktree) {
        return { removed: false, message: 'This session is not bound to a Git worktree.' }
      }
      return removeManagedWorktree(info.worktree, options)
    },
    async create(
      workspace: HostWorkspace,
      profile: AgentProfile,
      choice?: SessionModelChoice,
      team?: TeamConfiguration,
      automationRunId?: string,
      worktreeInput?: CreateSessionWorktreeInput,
      stageRoutingInput?: { enabled?: boolean },
    ) {
      const profileDefault = profile.defaultModel && await modelManager.available(profile.defaultModel) ? profile.defaultModel : undefined
      const selected = choice ?? profileDefault ?? await modelManager.current()
      const ref = { provider: selected.provider, modelId: selected.modelId }
      const thinkingLevel = modelManager.thinkingLevel(ref, choice?.thinkingLevel ?? profileDefault?.thinkingLevel)
      const model = modelManager.label(ref)
      const selectedProfile = { id: profile.id, name: profile.name }
      const isDefault = profile.id === DEFAULT_PROFILE_ID
      const resolvedStage = team ? { enabled: false as const, status: 'disabled' as const } : await modelManager.resolveStageRouting(profile)
      const stageEnabled = !team && resolvedStage.enabled && (stageRoutingInput?.enabled ?? true)
      const stageConfig = stageEnabled && resolvedStage.enabled ? resolvedStage.config : undefined
      const stageModel = stageConfig?.plan ?? undefined
      const stageRef = stageModel ? { provider: stageModel.provider, modelId: stageModel.modelId } : ref
      const stageThinking = stageModel ? stageModel.thinkingLevel ?? 'off' : thinkingLevel
      let boundWorktree: Session['worktree']
      if (worktreeInput?.mode === 'new') {
        boundWorktree = await createManagedWorktree({
          workspacePath: workspace.path,
          baseDir: join(dirname(file), 'worktrees', workspace.id),
          branch: worktreeInput.branch,
          baseBranch: worktreeInput.baseBranch,
        })
      } else if (worktreeInput?.mode === 'existing') {
        boundWorktree = await attachExistingWorktree({
          workspacePath: workspace.path,
          worktreePath: worktreeInput.path,
        })
      }
      const effectiveCwd = boundWorktree?.path ?? workspace.path
      await piExtensions.ensureForProfile(profile, effectiveCwd)
      await mcp.ensureForServers([
        ...profile.mcpServers,
        ...(team ? [...team.leader.mcpServers, ...team.members.flatMap(member => member.profile.mcpServers)] : []),
      ])
      const extensions = extensionsFor(profile, effectiveCwd)
      const teamRef = team ? { id: team.id, name: team.name } : undefined
      if (team) extensions.push(teamRunner.extension)
      if (stageConfig) extensions.push(orchestrator)
      const conversation = await harness.createConversation({
        ownership: { kind: 'ownerless' },
        agent: {
          model: stageRef, thinkingLevel: stageThinking, cwd: effectiveCwd,
          extensions,
          instructions: instructionsFor(profile),
        },
        init: async (tx, id) => {
          if (automationRunId) {
            await tx.doc(AutomationSession, automationRunId, id)
            ;(await tx.doc(SessionInfo, id)).automation = true
          }
          Object.assign(await tx.doc(SessionInfo, id), {
            workspace: workspace.id,
            ...(boundWorktree ? { worktree: boundWorktree } : {}),
            model,
            modelChoice: ref,
            thinkingLevel,
            profile: selectedProfile,
          })
          if (stageConfig) {
            const stageState = await tx.doc(StageRoutingDoc, id)
            Object.assign(stageState, {
              enabled: true, stage: 'plan' as const, plan: stageConfig.plan, execute: stageConfig.execute,
              ...(stageConfig.verify ? { verify: stageConfig.verify } : {}),
              maxReplans: stageConfig.maxReplans, replans: 0,
            })
            const agent = await tx.doc(AgentDoc, id)
            applyStageAgent(agent, 'plan', stageConfig.plan, Boolean(stageConfig.verify))
            ensureOrchestratorExtension(agent, true)
          }
          if (team && teamRef) {
            (await tx.doc(SessionInfo, id)).team = teamRef
            const state = await teamState(tx, id)
            state.team = team
          }
          const scope = await tx.doc(ProfileScope, id)
          scope.profileId = profile.id
          scope.memoryEnabled = Boolean(profile.memory?.enabled)
          if (!isDefault || profile.inheritSkills === false) scope.skillIds = [...profile.skillIds]
        },
      }, ctx)
      const stageRouting = stageConfig
        ? sessionStageRouting({ enabled: true, stage: 'plan', plan: stageConfig.plan, execute: stageConfig.execute,
          ...(stageConfig.verify ? { verify: stageConfig.verify } : {}), maxReplans: stageConfig.maxReplans, replans: 0 })
        : undefined
      return {
        id: conversation.id,
        title: 'New session',
        workspace: workspace.id,
        ...(boundWorktree ? { worktree: boundWorktree, worktreeStatus: 'ok' as const } : {}),
        model,
        modelChoice: ref,
        thinkingLevel,
        ...(stageRouting ? { stageRouting } : {}),
        profile: selectedProfile,
        team: teamRef,
      }
    },
    async fork(
      conversation: NonNullable<Awaited<ReturnType<typeof find>>>,
      messageId: string,
    ): Promise<Session> {
      const parsed = /^([1-9]\d*):(0|[1-9]\d*)$/.exec(messageId)
      if (!parsed) throw new SessionForkError('Invalid fork message anchor.', 400)
      const atEntryId = Number(parsed[1])
      const index = Number(parsed[2])
      if (!Number.isSafeInteger(atEntryId) || !Number.isSafeInteger(index)) {
        throw new SessionForkError('Invalid fork message anchor.', 400)
      }
      const parentInfo = await harness.snapshot(SessionInfo, conversation.id, ctx)
      if (!parentInfo || parentInfo.deleted) throw new SessionForkError('Session not found.', 404)
      if (parentInfo.internal || !parentInfo.workspace || parentInfo.evalRunId) {
        throw new SessionForkError('This session cannot be forked.', 400)
      }
      if (parentInfo.team) throw new SessionForkError('Team sessions cannot be forked.', 400)
      if (parentInfo.automation) throw new SessionForkError('Automation sessions cannot be forked.', 400)

      const live = await harness.snapshot(LiveDoc, conversation.id, ctx)
      if (live?.run) throw new SessionForkError('Wait for the current response to finish before forking.', 409)

      const targetPage = await conversation.entries({ maxEntryId: atEntryId as EntryId }, 1, undefined, ctx)
      const anchorEntry = targetPage.items[0]
      if (!anchorEntry || anchorEntry.id !== atEntryId) {
        throw new SessionForkError('The selected message does not belong to this session.', 400)
      }
      const projected = projectEntries([anchorEntry])
      const anchorMessage = projected.find(item => item.id === messageId && item.kind === 'assistant')
      if (!anchorMessage || anchorMessage.kind !== 'assistant' || anchorMessage.interrupted || anchorMessage.final === false) {
        throw new SessionForkError('Only a completed assistant reply can be forked.', 400)
      }

      const workspaceRecord = sessionWorkspaces().find(item => item.id === parentInfo.workspace)
      const effectiveCwd = parentInfo.worktree?.path ?? workspaceRecord?.path
      const parentProfile = parentInfo.profile
        ? listProfiles().find(item => item.id === parentInfo.profile?.id)
        : undefined
      const parentAgent = await harness.snapshot(AgentDoc, conversation.id, ctx)
      const parentStage = await harness.snapshot(StageRoutingDoc, conversation.id, ctx)
      const parentScope = await harness.snapshot(ProfileScope, conversation.id, ctx)
      const existingSessions = await this.list()
      const existingTitles = existingSessions
        .filter(item => item.workspace === parentInfo.workspace)
        .map(item => item.title)
      const title = nextForkTitle(parentInfo.title, existingTitles)

      if (parentProfile && effectiveCwd) {
        await piExtensions.ensureForProfile(parentProfile, effectiveCwd)
        await mcp.ensureForServers(parentProfile.mcpServers)
      }

      const modelChoice = parentInfo.modelChoice ?? parentAgent?.model
      const model = parentInfo.model ?? (modelChoice ? modelManager.label(modelChoice) : undefined)
      const thinkingLevel = parentInfo.thinkingLevel ?? (modelChoice ? modelManager.thinkingLevel(modelChoice, parentAgent?.thinkingLevel) : undefined)
      const profileRef = parentInfo.profile ? { id: parentInfo.profile.id, name: parentInfo.profile.name } : undefined
      const worktree = parentInfo.worktree ? { ...parentInfo.worktree } : undefined
      const worktreeStatus = worktree ? (await validateSessionWorktree(worktree)).status : undefined
      const forkedFrom = {
        sessionId: conversation.id,
        title: parentInfo.title,
        atEntryId,
        messageId,
        forkedAt: Date.now(),
      }

      const hasStageConfig = Boolean(parentStage?.enabled && parentStage.plan && parentStage.execute)
      const extensions = parentProfile && effectiveCwd
        ? extensionsFor(parentProfile, effectiveCwd)
        : undefined
      if (hasStageConfig && extensions && !extensions.includes(orchestrator)) {
        extensions.push(orchestrator)
      }
      const agentOptions = {
        ...(modelChoice ? { model: { provider: modelChoice.provider, modelId: modelChoice.modelId } } : {}),
        ...(thinkingLevel ? { thinkingLevel } : {}),
        ...(effectiveCwd ? { cwd: effectiveCwd } : {}),
        ...(parentAgent?.instructions !== undefined ? { instructions: parentAgent.instructions } : {}),
        ...(extensions ? { extensions } : {}),
      }

      const child = await conversation.fork(atEntryId as EntryId, {
        ownership: { kind: 'ownerless' },
        agent: agentOptions,
        init: async (tx, id) => {
          Object.assign(await tx.doc(SessionInfo, id), {
            workspace: parentInfo.workspace,
            title,
            ...(worktree ? { worktree } : {}),
            ...(model ? { model } : {}),
            ...(modelChoice ? { modelChoice: { provider: modelChoice.provider, modelId: modelChoice.modelId } } : {}),
            ...(thinkingLevel ? { thinkingLevel } : {}),
            ...(profileRef ? { profile: profileRef } : {}),
            forkedFrom,
          })
          if (hasStageConfig && parentStage?.plan && parentStage.execute) {
            const stageState = await tx.doc(StageRoutingDoc, id)
            Object.assign(stageState, {
              enabled: true,
              stage: 'plan' as const,
              plan: { ...parentStage.plan },
              execute: { ...parentStage.execute },
              ...(parentStage.verify ? { verify: { ...parentStage.verify } } : {}),
              maxReplans: parentStage.maxReplans ?? 1,
              replans: 0,
            })
            const childAgent = await tx.doc(AgentDoc, id)
            applyStageAgent(childAgent, 'plan', parentStage.plan, Boolean(parentStage.verify))
            ensureOrchestratorExtension(childAgent, true)
          }
          if (parentScope) {
            const scope = await tx.doc(ProfileScope, id)
            if (parentScope.profileId !== undefined) scope.profileId = parentScope.profileId
            if (parentScope.memoryEnabled !== undefined) scope.memoryEnabled = parentScope.memoryEnabled
            if (parentScope.skillIds !== undefined) scope.skillIds = [...parentScope.skillIds]
            else delete scope.skillIds
          }
        },
      }, ctx)

      const stageRouting = hasStageConfig && parentStage?.plan && parentStage.execute
        ? sessionStageRouting({
          enabled: true,
          stage: 'plan',
          plan: parentStage.plan,
          execute: parentStage.execute,
          ...(parentStage.verify ? { verify: parentStage.verify } : {}),
          maxReplans: parentStage.maxReplans ?? 1,
          replans: 0,
        })
        : undefined
      return groupedSession({
        id: child.id,
        title,
        workspace: parentInfo.workspace,
        ...(worktree ? { worktree, worktreeStatus } : {}),
        ...(model ? { model } : {}),
        ...(modelChoice ? { modelChoice: { provider: modelChoice.provider, modelId: modelChoice.modelId } } : {}),
        ...(thinkingLevel ? { thinkingLevel } : {}),
        ...(stageRouting ? { stageRouting } : {}),
        ...(profileRef ? { profile: profileRef } : {}),
        forkedFrom,
      })
    },
    find,
    async trace(conversation: NonNullable<Awaited<ReturnType<typeof find>>>, run?: string, before?: string) {
      const info = await harness.snapshot(SessionInfo, conversation.id, ctx)
      if (!info?.workspace || info.deleted || info.internal) return
      return info.team ? teamTrace(harness, conversation.id, run, before)
        : conversationTrace(harness, storage, conversation.id, run, before)
    },
    async traceExport(conversation: NonNullable<Awaited<ReturnType<typeof find>>>, run?: string, format: 'json' | 'jsonl' = 'jsonl') {
      const info = await harness.snapshot(SessionInfo, conversation.id, ctx)
      if (!info?.workspace || info.deleted || info.internal) return
      const page = info.team ? await teamTrace(harness, conversation.id, run)
        : await conversationTrace(harness, storage, conversation.id, run)
      if (!page.selected) return
      const safeRun = page.selected.run.id.replace(/[^a-zA-Z0-9_-]/g, '_')
      return {
        name: `trace-session-${conversation.id}-${safeRun}.${format}`,
        mime: format === 'json' ? 'application/json; charset=utf-8' : 'application/x-ndjson; charset=utf-8',
        body: exportTrace(conversation.id, page.selected, format),
      }
    },
    async remove(
      conversation: NonNullable<Awaited<ReturnType<typeof find>>>,
      options?: { removeWorktree?: boolean; forceRemoveWorktree?: boolean },
    ) {
      const info = await harness.snapshot(SessionInfo, conversation.id, ctx)
      let worktreeResult: WorktreeRemovalResult | undefined
      if (options?.removeWorktree && info?.worktree?.mode === 'managed') {
        worktreeResult = await removeManagedWorktree(info.worktree, { force: options.forceRemoveWorktree })
      }
      await conversation.commit(async tx => {
        const current = await tx.doc(SessionInfo, conversation.id)
        current.deleted = true
      }, ctx)
      await rm(conversationUploadDir(conversation.id), { recursive: true, force: true }).catch(() => {})
      return { deleted: true as const, ...(worktreeResult ? { worktree: worktreeResult } : {}) }
    },
    async setPinned(conversation: NonNullable<Awaited<ReturnType<typeof find>>>, pinned: boolean) {
      return conversation.commit(async tx => {
        const info = await tx.doc(SessionInfo, conversation.id)
        if (info.deleted) return
        if (pinned) info.pinnedAt ??= Date.now()
        else delete info.pinnedAt
        return { pinnedAt: info.pinnedAt }
      }, ctx)
    },
    async renameSession(conversation: NonNullable<Awaited<ReturnType<typeof find>>>, title: string) {
      const next = title.trim()
      if (!next) return
      const session = await conversation.commit(async tx => {
        const info = await tx.doc(SessionInfo, conversation.id)
        if (info.deleted) return
        info.title = next
        const profile = info.profile ? { id: info.profile.id, name: info.profile.name } : undefined
        const modelChoice = info.modelChoice ? { provider: info.modelChoice.provider, modelId: info.modelChoice.modelId } : undefined
        const team = info.team ? { id: info.team.id, name: info.team.name } : undefined
        const worktree = info.worktree ? { ...info.worktree } : undefined
        const stageRouting = sessionStageRouting(await tx.doc(StageRoutingDoc, conversation.id))
        return {
          id: conversation.id, title: info.title, workspace: info.workspace, model: info.model,
          modelChoice, thinkingLevel: info.thinkingLevel, profile, pinnedAt: info.pinnedAt, team,
          ...(stageRouting ? { stageRouting } : {}), ...(worktree ? { worktree } : {}),
        }
      }, ctx)
      return session && groupedSession(session)
    },
    async feedback(conversation: NonNullable<Awaited<ReturnType<typeof find>>>, entryId: number, index: number, vote?: ReplyVote | null) {
      return conversation.commit(async tx => {
        const info = await tx.doc(SessionInfo, conversation.id)
        if (info.deleted) return
        const entry = await tx.entry(entryId as EntryId)
        if (entry?.conversationId !== conversation.id) return
        const messageId = `${entryId}:${index}`
        if (!projectEntries([entry]).some(message => message.id === messageId && message.kind === 'assistant')) return
        const doc = await tx.doc(MessageFeedback, conversation.id, messageId, null)
        if (vote === null) delete doc.record
        else if (vote !== undefined && doc.record?.vote !== vote) doc.record = { sessionId: conversation.id, messageId, vote, timestamp: Date.now() }
        return { feedback: doc.record ? { ...doc.record } : null }
      }, ctx)
    },
    async setModel(conversation: NonNullable<Awaited<ReturnType<typeof find>>>, choice: SessionModelChoice) {
      const session = await conversation.commit(async tx => {
        const info = await tx.doc(SessionInfo, conversation.id)
        if (info.deleted || (await tx.doc(LiveDoc, conversation.id)).run || (info.team && (await teamState(tx, conversation.id)).active)) return
        const previous = await tx.doc(AgentDoc, conversation.id)
        const stage = await tx.doc(StageRoutingDoc, conversation.id)
        if (stage.enabled || stage.plan) {
          stage.enabled = false
          stage.stage = 'plan'
          stage.replans = 0
          delete stage.currentPlan
          delete stage.currentSummary
          delete stage.approved
          delete previous.modelTools
          ensureOrchestratorExtension(previous, false)
        }
        const model = { provider: choice.provider, modelId: choice.modelId }
        const thinkingLevel = modelManager.thinkingLevel(model, choice.thinkingLevel ?? info.thinkingLevel ?? previous.thinkingLevel)
        await configure(tx, conversation.id, { model, thinkingLevel })
        info.model = modelManager.label(model)
        info.modelChoice = model
        info.thinkingLevel = thinkingLevel
        delete info.demo
        const profile = info.profile ? { id: info.profile.id, name: info.profile.name } : undefined
        const worktree = info.worktree ? { ...info.worktree } : undefined
        const stageRouting = sessionStageRouting(stage)
        return { id: conversation.id, title: info.title, workspace: info.workspace, model: info.model, modelChoice: model, thinkingLevel, profile, pinnedAt: info.pinnedAt, team: info.team ? { id: info.team.id, name: info.team.name } : undefined, ...(stageRouting ? { stageRouting } : {}), ...(worktree ? { worktree } : {}) }
      }, ctx)
      return session && groupedSession(session)
    },
    async setStageRouting(conversation: NonNullable<Awaited<ReturnType<typeof find>>>, enabled: boolean) {
      const result = await conversation.commit(async tx => {
        const info = await tx.doc(SessionInfo, conversation.id)
        if (info.deleted) return undefined
        if (info.team) return 'unsupported' as const
        const live = await tx.doc(LiveDoc, conversation.id)
        if (live.run) return 'busy' as const
        const stage = await tx.doc(StageRoutingDoc, conversation.id)
        const agentConfig = await tx.doc(AgentDoc, conversation.id)
        if (!enabled) {
          stage.enabled = false
          stage.stage = 'plan'
          stage.replans = 0
          delete stage.currentPlan
          delete stage.currentSummary
          delete stage.approved
          delete agentConfig.modelTools
          ensureOrchestratorExtension(agentConfig, false)
          if (info.modelChoice) {
            agentConfig.model = { provider: info.modelChoice.provider, modelId: info.modelChoice.modelId }
            agentConfig.thinkingLevel = info.thinkingLevel ?? 'off'
          }
        } else {
          let plan = stage.plan, execute = stage.execute, verify = stage.verify, maxReplans = stage.maxReplans
          if (!plan || !execute || !modelManager.stageChoice(plan) || !modelManager.stageChoice(execute) ||
              (plan && !await modelManager.available(plan)) || (execute && !await modelManager.available(execute))) {
            const profile = info.profile ? listProfiles().find(item => item.id === info.profile?.id) : undefined
            const resolved = await modelManager.resolveStageRouting(profile)
            if (!resolved.enabled) return 'not-ready' as const
            plan = resolved.config.plan
            execute = resolved.config.execute
            verify = resolved.config.verify
            maxReplans = resolved.config.maxReplans
          } else if (verify && !await modelManager.available(verify)) {
            verify = undefined
          }
          stage.enabled = true
          stage.stage = 'plan'
          stage.plan = { ...plan }
          stage.execute = { ...execute }
          if (verify) stage.verify = { ...verify }
          else delete stage.verify
          stage.maxReplans = maxReplans ?? 1
          stage.replans = 0
          delete stage.currentPlan
          delete stage.currentSummary
          delete stage.approved
          applyStageAgent(agentConfig, 'plan', plan, Boolean(stage.verify))
          ensureOrchestratorExtension(agentConfig, true)
        }
        const profile = info.profile ? { id: info.profile.id, name: info.profile.name } : undefined
        const worktree = info.worktree ? { ...info.worktree } : undefined
        const stageRouting = sessionStageRouting(stage)
        const modelChoice = info.modelChoice ? { provider: info.modelChoice.provider, modelId: info.modelChoice.modelId } : undefined
        const session = {
          id: conversation.id, title: info.title, workspace: info.workspace, model: info.model,
          modelChoice, thinkingLevel: info.thinkingLevel, profile, pinnedAt: info.pinnedAt,
          ...(stageRouting ? { stageRouting } : {}), ...(worktree ? { worktree } : {}),
        }
        return session
      }, ctx)
      if (!result) return undefined
      if (typeof result === 'string') return result
      return groupedSession(result)
    },
    async sessionWorkspace(conversation: NonNullable<Awaited<ReturnType<typeof find>>>) {
      const info = await harness.snapshot(SessionInfo, conversation.id, ctx)
      if (info?.deleted) return undefined
      const workspace = sessionWorkspaces().find(item => item.id === info?.workspace)
      if (!workspace) return undefined
      if (info?.worktree && (await validateSessionWorktree(info.worktree)).ok) {
        return { ...workspace, path: info.worktree.path }
      }
      return workspace
    },
    send(conversation: NonNullable<Awaited<ReturnType<typeof find>>>, content: string, requestId: string, source: 'chat' | 'automation' = 'chat', command?: CommandRun, whenBusy?: BusyInputMode, files: ChatUpload[] = []) {
      return sendOnConversation(conversation, content, requestId, source, command, whenBusy, files)
    },
    async queue(conversation: NonNullable<Awaited<ReturnType<typeof find>>>) {
      return projectInbox(await harness.snapshot(InboxDoc, conversation.id, ctx))
    },
    async changeQueuedInput(conversation: NonNullable<Awaited<ReturnType<typeof find>>>, id: number, update: QueueAction) {
      return conversation.commit(async tx => {
        const info = await tx.doc(SessionInfo, conversation.id)
        if (info.deleted || info.team) return false
        const inbox = await tx.doc(InboxDoc, conversation.id)
        const index = inbox.items.findIndex(item => item.id === id)
        const item = inbox.items[index]
        if (!item || item.mode === 'write') return false
        if (update.action === 'edit') {
          // Editing replaces the expanded prompt, so the original slash label no longer describes it.
          if (item.entry?.kind === ChatUploadEntry.kind && item.entry.data && typeof item.entry.data === 'object') {
            if ('command' in item.entry.data) delete item.entry.data.command
          }
          item.content = typeof item.content === 'string'
            ? replaceQueuedUserText(item.content, update.text)
            : [
                { type: 'text', text: update.text },
                ...(item.entry?.kind === ChatUploadEntry.kind
                  ? item.content.slice(1)
                  : item.content.filter(block => block.type !== 'text' || isRuntimeContextBlock(block.text))),
              ]
        } else if (update.action === 'remove') {
          tx.settleSubmission(id as SubmissionId, { status: 'unanswered', reason: 'aborted' })
          inbox.items.splice(index, 1)
        } else {
          item.mode = 'steer'
          item.entry = item.entry?.kind === ChatUploadEntry.kind && item.entry.data && typeof item.entry.data === 'object'
            ? { ...item.entry, data: { ...item.entry.data, mode: 'steer' } }
            : { kind: BusyInputEntry.kind, data: { mode: 'steer' } }
          const live = await tx.doc(LiveDoc, conversation.id)
          if (!live.run) {
            await configure(tx, conversation.id, { maxTurns: store.read().turnLimits?.chat ?? null })
            await conversation.admit(tx, { type: 'continue' })
          }
        }
        return true
      }, ctx)
    },
    async stop(conversation: NonNullable<Awaited<ReturnType<typeof find>>>): Promise<void> {
      await conversation.abort(ctx)
    },
    async answerUserQuestion(
      conversation: NonNullable<Awaited<ReturnType<typeof find>>>,
      questionId: string,
      input: UserQuestionReplyInput,
    ) {
      return replyToUserQuestion(harness, conversation.id, questionId, input, ctx)
    },
    async history(conversation: NonNullable<Awaited<ReturnType<typeof find>>>, before: number) {
      const page = await conversation.entries({ maxEntryId: before as EntryId }, 100, undefined, ctx)
      const entries = [...page.items].reverse()
      const previous = page.next && entries[0]
        ? (await conversation.entries({ maxEntryId: (entries[0].id - 1) as EntryId }, 1, undefined, ctx)).items[0]?.id
        : undefined
      const privateCode = hasAuxiliaryModels(await harness.snapshot(AgentDoc, conversation.id, ctx))
      const uqState = await harness.snapshot(UserQuestionStateDoc, conversation.id, ctx)
      const userQuestions = new Map<string, Readonly<UserQuestionRecord>>(Object.entries(uqState?.items ?? {}))
      return { messages: projectEntries(entries, undefined, privateCode, userQuestions), before: previous }
    },
    async watch(conversation: NonNullable<Awaited<ReturnType<typeof find>>>, publish: (snapshot: Snapshot) => void, end: () => void) {
      const privateCode = hasAuxiliaryModels(await harness.snapshot(AgentDoc, conversation.id, ctx))
      const watch = await conversation.watch(ctx, { min: 100, max: 200 })
      let revision = 0
      let statsCache: { tail: number | undefined; stats?: SessionStats } | undefined
      const projectTeamTelemetry = async (parentEntries: readonly EntryRecord[]) => {
        const state = await harness.snapshot(TeamState, conversation.id, ctx)
        const config = state?.team
        if (!config) return undefined
        const runEntries = parentEntries.filter(TeamRunEntry.is)
        const taskIds = [...new Set(runEntries.map(entry => entry.data?.taskId).filter((id): id is TaskId => id !== undefined))]
        const latestRunEntry = runEntries.at(-1)
        const latestStatus = latestRunEntry?.data?.status ?? (state.active ? 'working' : undefined)
        const latestStartEntry = runEntries.findLast(entry => entry.data?.status === 'working')
        const latestTaskId = latestStartEntry?.data?.taskId ?? latestRunEntry?.byTaskId

        const totalUsage: ReplyUsage = { provider: '', model: '', totalTokens: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
        const allEntries: EntryRecord[] = [...parentEntries]
        let latestChildren: ConversationId[] = []

        for (const taskId of taskIds) {
          const children = (await harness.commit(tx => tx.scanConversations({ ownerTaskId: taskId, order: 'ascending' }, 20), ctx)).items
          if (taskId === latestTaskId) latestChildren = children.map(item => item.id)
          for (const child of children) {
            const childConv = await harness.conversation(child.id, ctx)
            if (!childConv) continue
            const childEntries = await collectConversationEntriesAscending(childConv)
            allEntries.push(...childEntries)
            const childUsage = projectSessionUsage(childEntries, undefined)
            if (childUsage) {
              if (!totalUsage.provider && childUsage.provider) totalUsage.provider = childUsage.provider
              if (!totalUsage.model && childUsage.model) totalUsage.model = childUsage.model
              totalUsage.totalTokens += childUsage.totalTokens
              totalUsage.input += childUsage.input
              totalUsage.output += childUsage.output
              totalUsage.cacheRead += childUsage.cacheRead
              totalUsage.cacheWrite += childUsage.cacheWrite
            }
          }
        }

        let selectedContext: ContextUsage | undefined
        let teamProgress: TeamProgress | undefined

        if (latestStatus && latestStartEntry) {
          const runArtifacts = parentEntries.flatMap(entry =>
            entry.id > latestStartEntry.id && TeamArtifactEntry.is(entry) && entry.data
              ? [{ id: entry.id, data: entry.data }]
              : [])
          const inspectChild = async (
            childId: ConversationId | undefined,
            kind: 'member' | 'leader',
            id: string,
            role: string,
            profileName: string,
            deliverable?: string,
            inFlight?: boolean,
          ): Promise<TeamProgressNode> => {
            if (!childId) {
              return { id, kind, role, profileName, status: latestStatus === 'working' ? 'waiting' : 'failed', deliverable }
            }
            const childConv = await harness.conversation(childId, ctx)
            if (!childConv) {
              return { id, kind, role, profileName, status: latestStatus === 'working' ? 'waiting' : 'failed', deliverable }
            }
            const childEntries = await collectConversationEntriesAscending(childConv)
            const childInfo = await harness.snapshot(SessionInfo, childId, ctx)
            const liveExt = externalAgents.liveTracker.get(childId)
            const extRunDatas = childEntries.flatMap(entry => ExternalAgentRunEntry.is(entry) && entry.data ? [entry.data] : [])
            const extCompleted = extRunDatas.findLast(item => item.phase === 'completed')
            const extStarted = extRunDatas.find(item => item.phase === 'started')
            const extEngineId = childInfo?.externalEngineId ?? liveExt?.engineId ?? extCompleted?.engineId ?? extStarted?.engineId
            if (extEngineId || liveExt || extStarted || extCompleted) {
              const extStatus: TeamProgressNode['status'] = liveExt?.status === 'running' || inFlight
                ? 'running'
                : extCompleted
                  ? (extCompleted.status === 'done' ? 'done' : 'failed')
                  : latestStatus === 'working'
                    ? (extStarted ? 'running' : 'waiting')
                    : 'failed'
              const extStepRecords = childEntries.flatMap(entry =>
                ExternalAgentStepEntry.is(entry) && entry.data?.kind === 'tool' ? [entry.data] : [])
              const stepMap = new Map<string, TeamProgressStep>()
              for (const rec of extStepRecords) {
                const existing = stepMap.get(rec.callId)
                const mappedStatus: TeamProgressStep['status'] = rec.status === 'running' ? 'running' : rec.status === 'error' ? 'failed' : 'done'
                if (existing) {
                  existing.status = mappedStatus
                  if (rec.durationMs !== undefined) existing.durationMs = rec.durationMs
                } else {
                  stepMap.set(rec.callId, {
                    id: rec.callId,
                    kind: 'tool',
                    label: rec.name,
                    ...(rec.summary ? { preview: rec.summary } : {}),
                    status: mappedStatus,
                    at: rec.at,
                    ...(rec.durationMs !== undefined ? { durationMs: rec.durationMs } : {}),
                  })
                }
              }
              const recentSteps = liveExt?.recentSteps.length ? liveExt.recentSteps.slice(-6) : [...stepMap.values()].slice(-6)
              const extUsageRaw = liveExt?.usage ?? extCompleted?.usage
              const extUsage: ReplyUsage | undefined = extUsageRaw && (extUsageRaw.totalTokens || extUsageRaw.inputTokens || extUsageRaw.outputTokens)
                ? {
                    provider: `external:${extEngineId ?? 'cli'}`,
                    model: extCompleted?.model ?? liveExt?.engineName ?? profileName,
                    totalTokens: extUsageRaw.totalTokens ?? ((extUsageRaw.inputTokens ?? 0) + (extUsageRaw.outputTokens ?? 0)),
                    input: extUsageRaw.inputTokens ?? 0,
                    output: extUsageRaw.outputTokens ?? 0,
                    cacheRead: extUsageRaw.cacheReadTokens ?? 0,
                    cacheWrite: extUsageRaw.cacheWriteTokens ?? 0,
                  }
                : undefined
              const startedAt = liveExt?.startedAt ?? extStarted?.startedAt ?? extCompleted?.startedAt
              const finishedAt = extStatus === 'done' || extStatus === 'failed'
                ? (liveExt?.finishedAt ?? extCompleted?.endedAt)
                : undefined
              const lastActivityAt = liveExt?.lastActivityAt ?? finishedAt ?? startedAt
              const taskSummary = liveExt?.taskSummary ?? extStarted?.taskSummary ?? extCompleted?.taskSummary
              const stepCount = liveExt?.steps || stepMap.size || (extCompleted ? 1 : 0)
              return {
                id,
                kind,
                role,
                profileName,
                status: extStatus,
                external: true,
                ...(extEngineId ? { engineId: extEngineId } : {}),
                ...(deliverable ? { deliverable } : {}),
                ...(liveExt?.currentTool ? { currentTool: liveExt.currentTool } : {}),
                ...(liveExt?.currentActivity ? { currentActivity: liveExt.currentActivity } : {}),
                ...(taskSummary ? { taskSummary } : {}),
                ...(stepCount > 0 ? { steps: stepCount } : {}),
                ...(startedAt !== undefined ? { startedAt } : {}),
                ...(finishedAt !== undefined ? { finishedAt } : {}),
                ...(lastActivityAt !== undefined ? { lastActivityAt } : {}),
                ...(extUsage ? { usage: extUsage } : {}),
                ...(recentSteps.length > 0 ? { recentSteps } : {}),
              }
            }
            const childLive = await harness.snapshot(LiveDoc, childId, ctx)
            const childAgent = await harness.snapshot(AgentDoc, childId, ctx)
            const childUsage = projectSessionUsage(childEntries, undefined)
            const childModel = childAgent?.model ?? (await harness.snapshot(SessionInfo, conversation.id, ctx))?.modelChoice ?? await modelManager.current()
            let childContext: ContextUsage | undefined
            try {
              const childCtx = await childConv.context(ctx)
              childContext = estimateContextUsage(childCtx.messages, models.getModel(childModel.provider, childModel.modelId)?.contextWindow, childModel)
            } catch {
              childContext = undefined
            }
            const handoffEntry = kind === 'member'
              ? runArtifacts.find(entry => entry.data.role === role)
              : undefined
            const activeToolSlot = childLive?.tools ? Object.values(childLive.tools).find(item => item.status === 'running' || item.status === 'pending') : undefined
            const liveToolCall = childLive?.generation?.message?.content.findLast(part => part.type === 'toolCall')
            const activeTool = liveToolCall?.name ?? activeToolSlot?.name
            const toolArgPreview = (args: unknown): string | undefined => {
              if (!args || typeof args !== 'object') return undefined
              const record = args as Record<string, unknown>
              for (const key of ['command', 'cmd', 'path', 'file_path', 'filePath', 'agent', 'pattern', 'query', 'url', 'title']) {
                const value = record[key]
                if (typeof value === 'string' && value.trim()) {
                  return redactTextFields(value).replace(/\s+/g, ' ').trim().slice(0, 100)
                }
              }
              return undefined
            }
            const userTexts = childEntries
              .flatMap(entry => (entry.model ?? []).filter(msg => msg.role === 'user'))
              .map(msg => typeof msg.content === 'string'
                ? msg.content
                : Array.isArray(msg.content)
                  ? msg.content.flatMap(part => part.type === 'text' && part.text ? [part.text] : []).join('\n')
                  : '')
              .filter(Boolean)
            const taskLine = extractTeamTaskSummary(userTexts)
            const taskSummary = taskLine ? redactTextFields(taskLine).slice(0, 120) : undefined
            const timestamps = childEntries.flatMap(entry => (entry.model ?? []).map(msg => msg.timestamp).filter((t): t is number => typeof t === 'number' && Number.isFinite(t)))
            const startedAt = timestamps.length ? Math.min(...timestamps) : undefined
            const lastActivityAt = timestamps.length ? Math.max(...timestamps) : startedAt
            const assistantSteps = childEntries.filter(entry => entry.model?.some(msg => msg.role === 'assistant')).length
            const hasStarted = childEntries.some(entry => entry.model?.some(msg => msg.role === 'user'))
            const hasFinished = childEntries.some(entry => entry.model?.some(msg => msg.role === 'assistant' && msg.stopReason === 'stop'))
            let status: TeamProgressNode['status']
            if (kind === 'member') {
              if (inFlight) status = 'running'
              else if (handoffEntry) status = handoffEntry.data.failed ? 'failed' : 'done'
              else if (childLive?.run || (hasStarted && !hasFinished && latestStatus === 'working')) status = 'running'
              else if (hasFinished) status = 'done'
              else if (latestStatus === 'working') status = 'waiting'
              else status = 'failed'
            } else {
              if (latestStatus === 'finished') status = 'done'
              else if (latestStatus === 'failed' || latestStatus === 'aborted') status = hasStarted ? 'failed' : 'waiting'
              else if (childLive?.run || hasStarted) status = 'running'
              else status = 'waiting'
            }
            const finishedAt = status === 'done' || status === 'failed' ? lastActivityAt : undefined
            const recentSteps: TeamProgressStep[] = []
            const stepByCallId = new Map<string, TeamProgressStep>()
            for (const entry of childEntries) {
              for (const msg of entry.model ?? []) {
                if (msg.role === 'assistant') {
                  const calls = msg.content.filter((part): part is Extract<typeof part, { type: 'toolCall' }> => part.type === 'toolCall')
                  if (calls.length > 0) {
                    for (const part of calls) {
                      const step: TeamProgressStep = {
                        id: `${entry.id}-${part.id}`,
                        kind: 'tool',
                        label: part.name.replace(/^mcp__.+?__(?=.+)/, ''),
                        preview: toolArgPreview(part.arguments),
                        status: status === 'running' ? 'running' : 'done',
                        at: msg.timestamp,
                      }
                      stepByCallId.set(part.id, step)
                      recentSteps.push(step)
                    }
                  } else {
                    const txt = msg.content.flatMap(part => part.type === 'text' && part.text ? [part.text] : []).join(' ').replace(/\s+/g, ' ').trim()
                    if (txt) {
                      recentSteps.push({
                        id: `${entry.id}-msg`,
                        kind: 'model',
                        label: msg.model || 'Response',
                        preview: redactTextFields(txt).slice(0, 100),
                        status: msg.stopReason === 'error' ? 'failed' : 'done',
                        at: msg.timestamp,
                        durationMs: msg.durationMs,
                      })
                    }
                  }
                } else if (msg.role === 'toolResult') {
                  const matched = stepByCallId.get(msg.toolCallId)
                  if (matched) {
                    matched.status = msg.isError ? 'failed' : 'done'
                    if (msg.durationMs !== undefined) matched.durationMs = msg.durationMs
                  }
                }
              }
            }
            const liveThinking = childLive?.generation?.message?.content.findLast(part => part.type === 'thinking')
            const liveArgPreview = liveToolCall ? toolArgPreview(liveToolCall.arguments) : undefined
            const currentActivity = activeTool
              ? `${activeTool.replace(/^mcp__.+?__(?=.+)/, '')}${liveArgPreview ? ` · ${liveArgPreview}` : ''}`
              : liveThinking && 'thinking' in liveThinking && liveThinking.thinking.trim()
                ? redactTextFields(liveThinking.thinking).replace(/\s+/g, ' ').trim().slice(0, 100)
                : recentSteps.at(-1)?.preview
                  ? `${recentSteps.at(-1)!.label} · ${recentSteps.at(-1)!.preview}`
                  : recentSteps.at(-1)?.label
            const trimmedSteps = recentSteps.slice(-6)
            const artifacts: TeamProgressArtifact[] = []
            for (const entry of childEntries) {
              const content = artifactFrom(entry)
              if (!content) continue
              artifacts.push({
                id: entry.id,
                title: content.title,
                source: content.source,
                kind: content.image ? 'image' : artifactFormat(content.path ?? content.title, content.text, content.source).kind,
                path: content.path,
              })
            }
            if (handoffEntry && !handoffEntry.data.failed) {
              artifacts.push({
                id: handoffEntry.id,
                title: handoffEntry.data.label,
                source: 'team',
                kind: 'markdown',
              })
            }
            return {
              id,
              kind,
              role,
              profileName,
              status,
              ...(deliverable ? { deliverable } : {}),
              ...(activeTool ? { currentTool: activeTool } : {}),
              ...(currentActivity ? { currentActivity } : {}),
              ...(taskSummary ? { taskSummary } : {}),
              ...(assistantSteps > 0 ? { steps: assistantSteps } : {}),
              ...(startedAt !== undefined ? { startedAt } : {}),
              ...(finishedAt !== undefined ? { finishedAt } : {}),
              ...(lastActivityAt !== undefined ? { lastActivityAt } : {}),
              ...(childUsage ? { usage: childUsage } : {}),
              ...(childContext ? { contextUsage: childContext } : {}),
              ...(artifacts.length > 0 ? { artifacts } : {}),
              ...(trimmedSteps.length > 0 ? { recentSteps: trimmedSteps } : {}),
            }
          }

          let nodes: TeamProgressNode[]
          if (config.mode === 'orchestrator') {
            const leaderId = latestChildren[0]
            const leaderNode = await inspectChild(leaderId, 'leader', 'leader', 'Leader', config.leader.name)
            const delegatedNodes: TeamProgressNode[] = []
            if (leaderId) {
              const leaderConv = await harness.conversation(leaderId, ctx)
              if (leaderConv) {
                const [leaderEntries, leaderLive] = await Promise.all([
                  collectConversationEntriesAscending(leaderConv),
                  harness.snapshot(LiveDoc, leaderId, ctx),
                ])
                const seenDelegated = new Set<ConversationId>()
                const discovered: { details: { conversationId: number; profileId: string; profileName: string; role: string }; inFlight: boolean }[] = []
                for (const entry of leaderEntries) {
                  for (const delegated of delegationDetailsFrom(entry)) {
                    const childId = delegated.conversationId as ConversationId
                    if (seenDelegated.has(childId)) continue
                    seenDelegated.add(childId)
                    discovered.push({ details: delegated, inFlight: false })
                  }
                }
                // Include in-flight delegated workers from LiveDoc.tools so running agents appear immediately (#206).
                for (const slot of [...(leaderLive?.tools ?? []), ...(leaderLive?.nestedTools ?? [])]) {
                  if (slot.status === 'done') continue
                  const delegated = delegationDetailsOf((slot as { details?: unknown }).details)
                  if (!delegated) continue
                  const childId = delegated.conversationId as ConversationId
                  if (seenDelegated.has(childId)) continue
                  seenDelegated.add(childId)
                  discovered.push({ details: delegated, inFlight: true })
                }
                for (const { details: delegated, inFlight } of discovered) {
                  const childId = delegated.conversationId as ConversationId
                  const matchedMember = config.members.find(m => m.profile.id === delegated.profileId || m.profile.name === delegated.profileName)
                  const childNode = await inspectChild(
                    childId,
                    'member',
                    `delegated-${childId}`,
                    matchedMember?.role ?? delegated.role ?? delegated.profileName ?? 'Specialist',
                    matchedMember?.profile.name ?? delegated.profileName ?? 'Agent',
                    matchedMember?.artifact,
                    inFlight,
                  )
                  delegatedNodes.push(childNode)
                  const dConv = await harness.conversation(childId, ctx)
                  if (dConv) {
                    const dEntries = await collectConversationEntriesAscending(dConv)
                    allEntries.push(...dEntries)
                    const dUsage = projectSessionUsage(dEntries, undefined)
                    if (dUsage) {
                      if (!totalUsage.provider && dUsage.provider) totalUsage.provider = dUsage.provider
                      if (!totalUsage.model && dUsage.model) totalUsage.model = dUsage.model
                      totalUsage.totalTokens += dUsage.totalTokens
                      totalUsage.input += dUsage.input
                      totalUsage.output += dUsage.output
                      totalUsage.cacheRead += dUsage.cacheRead
                      totalUsage.cacheWrite += dUsage.cacheWrite
                    }
                  }
                }
              }
            }
            nodes = [leaderNode, ...delegatedNodes]
          } else {
            const memberNodes = await Promise.all(config.members.map((member, index) =>
              inspectChild(latestChildren[index + 1], 'member', `member-${index}`, member.role, member.profile.name, member.artifact)))
            const leaderNode = await inspectChild(latestChildren[0], 'leader', 'leader', 'Leader', config.leader.name)
            nodes = [...memberNodes, leaderNode]
          }
          const nodeStarts = nodes.map(node => node.startedAt).filter((t): t is number => t !== undefined)
          const nodeActivity = nodes.map(node => node.lastActivityAt).filter((t): t is number => t !== undefined)
          const teamStartedAt = latestStartEntry.data?.at ?? (nodeStarts.length ? Math.min(...nodeStarts) : undefined)
          const teamLastActivityAt = nodeActivity.length ? Math.max(...nodeActivity) : teamStartedAt
          const budgetExceededReason = latestRunEntry?.data?.budgetExceededReason
            ?? (state.active?.requestId === latestStartEntry.data?.requestId ? state.active?.budgetExceededReason : undefined)
          const normalizedBudget = normalizeTeamBudget(config.budget)
          teamProgress = {
            teamName: config.name,
            mode: config.mode,
            status: latestStatus,
            ...(latestStartEntry.data?.requestId ? { traceRunId: latestStartEntry.data.requestId } : {}),
            ...(teamStartedAt !== undefined ? { startedAt: teamStartedAt } : {}),
            ...(teamLastActivityAt !== undefined ? { lastActivityAt: teamLastActivityAt } : {}),
            ...(totalUsage.totalTokens > 0 ? { totalTokens: totalUsage.totalTokens } : {}),
            ...(normalizedBudget ? { budget: normalizedBudget } : {}),
            ...(budgetExceededReason ? { budgetExceededReason } : {}),
            nodes,
          }

          const contextRatio = (ctxUsage?: ContextUsage) =>
            ctxUsage?.contextWindow ? ctxUsage.totalTokens / ctxUsage.contextWindow : 0
          const runningWithCtx = nodes.filter(node => node.status === 'running' && node.contextUsage)
          if (runningWithCtx.length > 0) {
            selectedContext = runningWithCtx.sort((a, b) => contextRatio(b.contextUsage) - contextRatio(a.contextUsage))[0]?.contextUsage
          } else {
            selectedContext = nodes.find(node => node.kind === 'leader')?.contextUsage ?? nodes.findLast(node => node.contextUsage)?.contextUsage
          }
        }

        const aggregatedUsage = totalUsage.totalTokens > 0 ? totalUsage : undefined
        const aggregatedStats = projectSessionStats(allEntries)
        return { teamProgress, usage: aggregatedUsage, stats: aggregatedStats, contextUsage: selectedContext, active: Boolean(state.active) }
      }

      let latestWatchValue = watch.value
      let teamPollTimer: ReturnType<typeof setInterval> | undefined
      let projecting = false
      const syncTeamPoll = (active: boolean) => {
        if (active && !teamPollTimer) {
          teamPollTimer = setInterval(() => {
            if (!projecting) void projectRevision(latestWatchValue)
          }, 1200)
        } else if (!active && teamPollTimer) {
          clearInterval(teamPollTimer)
          teamPollTimer = undefined
        }
      }

      const projectRevision = async (value: typeof watch.value) => {
        latestWatchValue = value
        projecting = true
        const current = ++revision
        try {
          let contextUsage
          let stageRouting
          try {
            const state = value.docs['pi.agent'] as { model?: { provider: string; modelId: string } } | undefined
            const model = state?.model ?? (await harness.snapshot(SessionInfo, conversation.id, ctx))?.modelChoice ?? await modelManager.current()
            const context = await conversation.context(ctx)
            contextUsage = estimateContextUsage(context.messages, models.getModel(model.provider, model.modelId)?.contextWindow, model)
            stageRouting = sessionStageRouting(await harness.snapshot(StageRoutingDoc, conversation.id, ctx))
          } catch {
            contextUsage = undefined
          }
          let userQuestions = new Map<string, Readonly<UserQuestionRecord>>()
          try {
            const uqState = await harness.snapshot(UserQuestionStateDoc, conversation.id, ctx)
            userQuestions = new Map(Object.entries(uqState?.items ?? {}))
          } catch {
            // Non-fatal: fall back to entry metadata.
          }
          const tail = value.entries.at(-1)?.id
          let stats: SessionStats | undefined
          let parentEntries: EntryRecord[] | undefined
          const teamDoc = (value.docs['app.team'] as { team?: TeamConfiguration; active?: unknown } | undefined)
            ?? await harness.snapshot(TeamState, conversation.id, ctx)
          if (teamDoc?.team) {
            parentEntries = await collectConversationEntriesAscending(conversation)
          } else if (statsCache && statsCache.tail === tail) {
            stats = statsCache.stats
          } else {
            try {
              stats = projectSessionStats(await collectConversationEntriesAscending(conversation))
            } catch {
              stats = undefined
            }
            if (current === revision) statsCache = { tail, stats }
          }
          let teamProgress: TeamProgress | undefined
          let usageOverride: ReplyUsage | undefined
          if (parentEntries) {
            try {
              const teamTelemetry = await projectTeamTelemetry(parentEntries)
              if (teamTelemetry) {
                teamProgress = teamTelemetry.teamProgress
                usageOverride = teamTelemetry.usage
                stats = teamTelemetry.stats ?? stats
                contextUsage = teamTelemetry.contextUsage ?? contextUsage
                syncTeamPoll(teamTelemetry.active)
              }
            } catch {
              syncTeamPoll(false)
            }
          } else {
            syncTeamPoll(false)
          }
          if (current !== revision) return
          publish(projectView(value, privateCode, retryPolicy().maxRetries, contextUsage, stats, stageRouting, userQuestions, teamProgress, usageOverride))
        } finally {
          projecting = false
        }
      }
      await projectRevision(watch.value)
      watch.start(async call => {
        if (call.kind === 'value') await projectRevision(call.value)
        else { syncTeamPoll(false); end() }
      })
      return async () => { syncTeamPoll(false); await watch.stop() }
    },
    async watchActivity(publish: (activity: SessionActivity) => void, end: () => void) {
      const watch = await harness.watchTaskGraph(ctx)
      let lastKey: string | undefined
      const emit = async (graph: TaskGraph) => {
        const running = await runningSessions(graph)
        const waitingIds = await harness.commit(async tx => {
          const candidates = Object.values(graph.tasks)
            .filter(task => task.state.status === 'sleeping')
            .map(task => task.conversationId)
          if (!candidates.length) return []
          const unique = [...new Set(candidates)].sort((a, b) => a - b)
          const pendingMap = await listPendingQuestionConversationIds(tx, unique)
          return [...pendingMap.keys()]
        }, ctx)
        const visibleWaiting: number[] = []
        for (const id of waitingIds) {
          const info = await harness.snapshot(SessionInfo, id, ctx)
          if (info?.workspace && !info.deleted && !info.internal) visibleWaiting.push(id)
        }
        const key = `${running.join(',')}|${visibleWaiting.join(',')}`
        if (key === lastKey) return
        lastKey = key
        publish({ running, ...(visibleWaiting.length ? { waiting: visibleWaiting } : {}) })
      }
      await emit(watch.value)
      watch.start(async call => {
        if (call.kind === 'value') await emit(call.value)
        else end()
      })
      return async () => { await watch.stop() }
    },
    async desktopActivity() {
      const watch = await harness.watchTaskGraph(ctx)
      let graph: TaskGraph
      try {
        graph = watch.value
      } finally {
        await watch.stop()
      }
      const activeIds = [...new Set(
        Object.values(graph.tasks)
          .filter(task => runTaskKinds.has(task.kind))
          .map(task => task.conversationId),
      )].sort((a, b) => a - b)

      const items: DesktopActivityItem[] = []
      let runningSessionCount = 0
      let runningDelegationCount = 0
      for (const id of activeIds) {
        const info = await harness.snapshot(SessionInfo, id, ctx)
        if (!info || info.deleted) continue
        if (info.workspace && !info.internal) {
          runningSessionCount += 1
          items.push({ kind: 'session', label: info.title || `Session #${id}`, sessionId: id })
        } else if (info.internal && info.parent) {
          runningDelegationCount += 1
          items.push({ kind: 'delegation', label: info.title || `Subagent #${id}`, sessionId: info.parent })
        }
      }

      let queuedInputs = 0
      let pendingQuestions = 0
      const visibleIds: ConversationId[] = []
      let cursor: Cursor | undefined
      do {
        const page = await harness.commit(tx => tx.scanConversations({ order: 'descending' }, 200, cursor), ctx)
        for (const record of page.items) {
          const info = await harness.snapshot(SessionInfo, record.id, ctx)
          if (!info?.workspace || info.deleted || info.internal) continue
          visibleIds.push(record.id)
          const inbox = await harness.snapshot(InboxDoc, record.id, ctx)
          const pending = (inbox?.items ?? []).filter(item => item.mode !== 'write').length
          if (pending > 0) {
            queuedInputs += pending
            items.push({ kind: 'queue', label: info.title || `Session #${record.id}`, sessionId: record.id })
          }
        }
        cursor = page.next
      } while (cursor)

      const pendingMap = await harness.commit(tx => listPendingQuestionConversationIds(tx, visibleIds), ctx)
      for (const [id, count] of pendingMap) {
        const info = await harness.snapshot(SessionInfo, id, ctx)
        pendingQuestions += count
        items.push({ kind: 'question', label: info?.title || `Session #${id}`, sessionId: id })
      }

      const evalIds = evalManager?.activeRuns() ?? []
      for (const evalId of evalIds) {
        items.push({ kind: 'eval', label: `Evaluation ${evalId.slice(0, 8)}` })
      }

      const activeExternal = externalAgents.activeRuns()
      for (const run of activeExternal) {
        runningDelegationCount += 1
        items.push({
          kind: 'delegation',
          label: `${run.engineName}${run.role && run.role !== run.engineName ? ` · ${run.role}` : ''} (Local CLI)`,
        })
      }

      return {
        runningSessions: runningSessionCount,
        queuedInputs,
        pendingApprovals: 0,
        pendingQuestions,
        runningDelegations: runningDelegationCount,
        runningEvals: evalIds.length,
        items,
      }
    },
    async close() { await externalAgents.close(); await evalManager?.close(); await harness.close(ctx); await telemetry.close(); await sandbox?.close(); await osSandbox.close(); await mcp.close(); await memory.close() },
  }
}
