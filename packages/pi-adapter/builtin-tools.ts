import { readdir } from 'node:fs/promises'
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context'
import type { Context } from '@earendil-works/chord/context'
import { defineExtension, defineTool } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { arr, bool, int, obj, oneOf, opt, str } from '@earendil-works/pi-schema'
import type {
  AgentProfile,
  AnomalySessionSummary,
  ProjectCostReport,
  SessionDiagnosticReport,
  SessionWorktree,
  Skill,
  WorkspaceDetails,
} from '../protocol/index.ts'
import { validateSessionWorktree } from './git-worktree.ts'
import type { GovernanceLog } from './governance-log.ts'
import type { PreferenceStore } from './preferences.ts'
import { formatProjectCostReportMarkdown } from './project-cost.ts'
import { formatSessionDiagnosticMarkdown } from './session-diagnostics.ts'

export type BuiltinToolSessionMeta = {
  workspace?: string
  worktree?: SessionWorktree
  deleted?: boolean
  internal?: boolean
  parent?: ConversationId
  profile?: { id: string; name: string }
}

export function createBuiltinToolExtensions(deps: {
  store: PreferenceStore
  governanceLog: GovernanceLog
  evalAllowedCwds: ReadonlySet<string>
  sessionWorkspaces: () => WorkspaceDetails[]
  listProfiles: () => AgentProfile[]
  getSessionInfo: (id: ConversationId, context: Context) => Promise<BuiltinToolSessionMeta | undefined>
  visibleSkills: (id: ConversationId) => Promise<(Skill & { content: string })[]>
  computeProjectCostReport: (
    workspaceId: string,
    options?: { scope?: 'workspace' | 'session' | 'sessions'; sessionId?: number; sessionIds?: number[]; persist?: boolean; limitSessions?: number },
  ) => Promise<ProjectCostReport | undefined>
  diagnoseSessionById: (sessionId: number, options?: { allowInternal?: boolean }) => Promise<SessionDiagnosticReport | undefined>
  listAnomalySessions: (workspaceId?: string, limit?: number) => Promise<AnomalySessionSummary[]>
}) {
  const {
    store,
    governanceLog,
    evalAllowedCwds,
    sessionWorkspaces,
    listProfiles,
    getSessionInfo,
    visibleSkills,
    computeProjectCostReport,
    diagnoseSessionById,
    listAnomalySessions,
  } = deps

  const inspect = defineExtension({
    name: 'workspace',
    tools: [defineTool({
      name: 'list_workspace_files',
      description: 'List visible files and folders at the active workspace root.',
      parameters: obj({}),
      execute: async (_input, api) => {
        const [agent, info] = await Promise.all([
          api.agent(ctx),
          getSessionInfo(api.conversationId, ctx),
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

  const listSkillsExt = defineExtension({
    name: 'profile-tool-list_skills',
    tools: [
      defineTool({
        name: 'list_skills',
        description: 'List skills available to the active agent profile.',
        parameters: obj({}),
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
        name: 'load_skill',
        description: 'Read the full instructions of an available skill by its name.',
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
        const info = await getSessionInfo(api.conversationId, context)
        if (!info?.workspace || info.deleted) {
          return { isError: true, output: [{ type: 'text', text: 'Current workspace is unavailable.' }] }
        }
        let rootId: ConversationId = api.conversationId
        let cursorInfo: typeof info | undefined = info
        for (let depth = 0; depth < 8 && cursorInfo?.internal && cursorInfo.parent !== undefined; depth += 1) {
          rootId = cursorInfo.parent
          cursorInfo = await getSessionInfo(rootId, context)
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
        const info = await getSessionInfo(api.conversationId, context)
        if (!info?.workspace || info.deleted) {
          return { isError: true, output: [{ type: 'text', text: 'Current workspace is unavailable.' }] }
        }
        let targetId = args.sessionId
        if (targetId === undefined) {
          let rootId: ConversationId = api.conversationId
          let cursorInfo: typeof info | undefined = info
          for (let depth = 0; depth < 8 && cursorInfo?.internal && cursorInfo.parent !== undefined; depth += 1) {
            rootId = cursorInfo.parent
            cursorInfo = await getSessionInfo(rootId, context)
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
        const info = await getSessionInfo(api.conversationId, context)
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
        const info = await getSessionInfo(api.conversationId, context)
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

  return {
    inspect,
    listSkillsExt,
    loadSkillExt,
    projectCostExt,
    inspectSessionTraceExt,
    listAnomalySessionsExt,
    listGovernanceEventsExt,
    publishGovernanceBriefingExt,
  }
}
