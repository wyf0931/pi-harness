import type { Context } from '@earendil-works/chord/context'
import { defineExtension, defineTool } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { bool, int, obj, oneOf, opt, str } from '@earendil-works/pi-schema'
import { DEFAULT_PROFILE_ID } from '../protocol/index.ts'
import type {
  AgentProfile,
  Automation,
  AutomationInput,
  AutomationRun,
  AutomationSchedule,
  Workspace,
} from '../protocol/index.ts'
import {
  describeAutomationSchedule,
  effectiveAutomationSchedule,
  fallbackIntervalMinutes,
  normalizeAutomationSchedule,
  validateAutomationSchedule,
} from './automation-schedule.ts'
import type { GovernanceLog } from './governance-log.ts'

export type AutomationToolsSessionMeta = {
  internal?: boolean
  automation?: boolean
  evalRunId?: string
  profileId?: string
  profileName?: string
}

export type AutomationToolsController = {
  list: () => Automation[]
  activeRuns: () => AutomationRun[]
  recentRuns: (limit?: number, automationId?: string) => Promise<AutomationRun[]>
  add: (input: AutomationInput) => Promise<Automation>
  update: (id: string, input: AutomationInput) => Promise<{ status: 'missing' } | { status: 'updated'; item: Automation }>
  enable: (id: string, enabled: boolean) => Promise<boolean>
  remove: (id: string) => Promise<'missing' | 'enabled' | 'deleted'>
  run: (id: string) => Promise<void>
}

export type AutomationToolsDeps = {
  listWorkspaces: () => (Workspace & { path?: string })[]
  listProfiles: () => AgentProfile[]
  getController: () => AutomationToolsController | undefined
  governanceLog?: GovernanceLog
  getSessionMeta: (conversationId: ConversationId, context: Context) => Promise<AutomationToolsSessionMeta | undefined>
}

const HIGH_FREQUENCY_THRESHOLD_MINUTES = 15

function isWriteBlocked(meta: AutomationToolsSessionMeta | undefined): string | undefined {
  if (!meta) return undefined
  if (meta.internal) return 'Automation write tools are unavailable inside delegated subagent or team conversations.'
  if (meta.automation) return 'Automation write tools are unavailable during automated runs.'
  if (meta.evalRunId) return 'Automation write tools are unavailable during evaluation runs.'
  return undefined
}

function textResult(data: unknown, isError = false) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
    isError,
  }
}

function resolveWorkspace(workspaces: readonly (Workspace & { path?: string })[], query: string) {
  const trimmed = query.trim()
  if (!trimmed) return undefined
  return workspaces.find(item => item.id === trimmed)
    ?? workspaces.find(item => item.label.trim().toLowerCase() === trimmed.toLowerCase())
}

function resolveProfile(profiles: readonly AgentProfile[], query: string) {
  const trimmed = query.trim()
  if (!trimmed) return undefined
  return profiles.find(item => item.id === trimmed)
    ?? profiles.find(item => item.name.trim().toLowerCase() === trimmed.toLowerCase())
}

function findAutomation(items: readonly Automation[], query: string) {
  const trimmed = query.trim()
  if (!trimmed) return undefined
  return items.find(item => item.id === trimmed)
    ?? items.find(item => item.name.trim().toLowerCase() === trimmed.toLowerCase())
}

function formatAutomation(
  item: Automation,
  workspaces: readonly Workspace[],
  profiles: readonly AgentProfile[],
) {
  const schedule = effectiveAutomationSchedule(item)
  return {
    id: item.id,
    name: item.name,
    enabled: item.enabled,
    schedule,
    scheduleSummary: describeAutomationSchedule(schedule),
    intervalMinutes: item.intervalMinutes,
    nextAt: item.enabled ? new Date(item.nextAt).toISOString() : null,
    nextAtMs: item.enabled ? item.nextAt : null,
    workspace: {
      id: item.workspace,
      label: workspaces.find(ws => ws.id === item.workspace)?.label ?? null,
    },
    profile: {
      id: item.profileId ?? DEFAULT_PROFILE_ID,
      name: profiles.find(profile => profile.id === (item.profileId ?? DEFAULT_PROFILE_ID))?.name ?? null,
    },
    prompt: item.prompt,
    lastSession: item.lastSession ?? null,
    lastError: item.lastError ?? null,
  }
}

function buildScheduleFromArgs(args: {
  scheduleKind?: 'interval' | 'daily' | 'cron'
  intervalMinutes?: number
  time?: string
  cron?: string
  timezone?: string
}): { ok: true; schedule: AutomationSchedule } | { ok: false; error: string } {
  const kind = args.scheduleKind
    ?? (args.cron ? 'cron' : args.time ? 'daily' : args.intervalMinutes !== undefined ? 'interval' : undefined)
  if (!kind) {
    return {
      ok: false,
      error: 'Provide a schedule: either scheduleKind="daily" with time ("HH:mm"), scheduleKind="cron" with cron (5 fields), or scheduleKind="interval" with intervalMinutes.',
    }
  }
  const timezone = args.timezone?.trim() || undefined
  let candidate: AutomationSchedule
  if (kind === 'daily') {
    if (!args.time) return { ok: false, error: 'Daily schedule requires time in 24-hour HH:mm format (e.g. "08:00").' }
    candidate = timezone ? { kind: 'daily', time: args.time.trim(), timezone } : { kind: 'daily', time: args.time.trim() }
  } else if (kind === 'cron') {
    if (!args.cron) return { ok: false, error: 'Cron schedule requires a 5-field cron expression (e.g. "0 8 * * 1-5").' }
    candidate = timezone ? { kind: 'cron', expression: args.cron.trim(), timezone } : { kind: 'cron', expression: args.cron.trim() }
  } else {
    if (args.intervalMinutes === undefined) return { ok: false, error: 'Interval schedule requires intervalMinutes (1..43200).' }
    candidate = { kind: 'interval', intervalMinutes: args.intervalMinutes }
  }
  const error = validateAutomationSchedule(candidate)
  if (error) return { ok: false, error }
  return { ok: true, schedule: normalizeAutomationSchedule(candidate) }
}

function automationSummary(item: Automation): Record<string, unknown> {
  const schedule = effectiveAutomationSchedule(item)
  return {
    id: item.id,
    name: item.name,
    enabled: item.enabled,
    workspace: item.workspace,
    profileId: item.profileId ?? DEFAULT_PROFILE_ID,
    schedule,
    scheduleSummary: describeAutomationSchedule(schedule),
    nextAt: item.enabled ? new Date(item.nextAt).toISOString() : null,
  }
}

async function appendAudit(
  deps: AutomationToolsDeps,
  event: {
    action: string
    targetId: string
    targetLabel: string
    summary: string
    before?: Record<string, unknown>
    after?: Record<string, unknown>
    meta?: AutomationToolsSessionMeta
    conversationId?: ConversationId
  },
) {
  if (!deps.governanceLog) return
  try {
    await deps.governanceLog.append({
      kind: 'version_applied',
      actor: {
        kind: 'agent',
        name: event.meta?.profileName ?? event.meta?.profileId ?? 'Agent',
        ...(typeof event.conversationId === 'number' ? { sessionId: event.conversationId } : {}),
      },
      target: {
        kind: 'platform',
        id: event.targetId,
        name: event.targetLabel,
      },
      title: event.summary,
      change: event.after ? JSON.stringify(event.after) : event.before ? `deleted: ${JSON.stringify(event.before)}` : undefined,
      verification: {
        tier: 'tier0_none',
        status: 'pending',
        summary: `Applied via ${event.action}.`,
      },
    })
  } catch {
    // Audit logging must not break successful automation operations.
  }
}

export function automationToolsExtension(deps: AutomationToolsDeps) {
  const listWorkspacesTool = defineTool({
    name: 'list_workspaces',
    description: 'List configured Omatelier workspaces (id and label) so you can choose a valid workspace before creating or updating an automation.',
    parameters: obj({}),
    execute: async () => {
      const items = deps.listWorkspaces().map(ws => ({
        id: ws.id,
        label: ws.label,
      }))
      return textResult({ workspaces: items, count: items.length })
    },
  })

  const listAutomationsTool = defineTool({
    name: 'list_automations',
    description: 'List all configured scheduled automations with their ID, name, enabled status, schedule rule, workspace, bound agent profile, next run time, last session, and last error.',
    parameters: obj({
      enabledOnly: opt(bool({ description: 'When true, return only enabled automations.' })),
    }),
    execute: async args => {
      const controller = deps.getController()
      if (!controller) return textResult({ error: 'Automations service is not initialized.' }, true)
      const workspaces = deps.listWorkspaces()
      const profiles = deps.listProfiles()
      const raw = controller.list()
      const filtered = args.enabledOnly ? raw.filter(item => item.enabled) : raw
      return textResult({
        automations: filtered.map(item => formatAutomation(item, workspaces, profiles)),
        count: filtered.length,
        activeRunCount: controller.activeRuns().length,
      })
    },
  })

  const listAutomationRunsTool = defineTool({
    name: 'list_automation_runs',
    description: 'List recent automation run records (including currently running tasks) with status, trigger (scheduled/manual), timestamps, failure reason, and sessionId. Optionally filter by automation id or name.',
    parameters: obj({
      automation: opt(str({ description: 'Optional automation ID or exact name to filter runs.' })),
      limit: opt(int({ description: 'Maximum number of runs to return (1..50, default 20).' })),
    }),
    execute: async args => {
      const controller = deps.getController()
      if (!controller) return textResult({ error: 'Automations service is not initialized.' }, true)
      let automationId: string | undefined
      if (args.automation) {
        const match = findAutomation(controller.list(), args.automation)
        if (!match) return textResult({ error: `Automation "${args.automation}" was not found.` }, true)
        automationId = match.id
      }
      const limit = Math.max(1, Math.min(50, args.limit ?? 20))
      const runs = await controller.recentRuns(limit, automationId)
      const activeRuns = automationId
        ? controller.activeRuns().filter(run => run.automationId === automationId)
        : controller.activeRuns()
      return textResult({
        activeRuns,
        runs,
        count: runs.length,
      })
    },
  })

  const createAutomationTool = defineTool({
    name: 'create_automation',
    description: 'Create a new scheduled automation (top-level sessions only). Prefer daily ("HH:mm") or 5-field cron schedules for wall-clock requests. High-frequency intervals (<15 min) require confirmHighFrequency: true after explicit user confirmation.',
    parameters: obj({
      name: str({ description: 'Clear human-readable task name (1..96 chars).' }),
      workspace: str({ description: 'Target workspace ID or exact label (inspect with list_workspaces first).' }),
      profile: str({ description: 'Bound agent profile ID or exact name (inspect with list_agents first).' }),
      prompt: str({ description: 'Self-contained task prompt to run on each execution.' }),
      scheduleKind: opt(oneOf(['interval', 'daily', 'cron'], { description: 'Schedule type: "daily", "cron", or "interval".' })),
      intervalMinutes: opt(int({ description: 'Interval in minutes (1..43200) when scheduleKind="interval".' })),
      time: opt(str({ description: '24-hour local time "HH:mm" (e.g. "08:00") when scheduleKind="daily".' })),
      cron: opt(str({ description: 'Standard 5-field cron expression (e.g. "0 8 * * 1-5") when scheduleKind="cron".' })),
      timezone: opt(str({ description: 'Optional IANA timezone (e.g. "Asia/Shanghai", "UTC"). Omit to use system local timezone.' })),
      confirmHighFrequency: opt(bool({ description: 'Set true only after the user explicitly confirmed running every <15 minutes.' })),
    }),
    execute: async (args, api, context) => {
      const meta = await deps.getSessionMeta(api.conversationId, context)
      const blocked = isWriteBlocked(meta)
      if (blocked) return textResult({ error: blocked }, true)
      const controller = deps.getController()
      if (!controller) return textResult({ error: 'Automations service is not initialized.' }, true)

      const trimmedName = args.name.trim()
      if (!trimmedName || trimmedName.length > 96) {
        return textResult({ error: 'Automation name must be 1..96 characters.' }, true)
      }
      const trimmedPrompt = args.prompt.trim()
      if (!trimmedPrompt) return textResult({ error: 'Automation prompt must be non-empty.' }, true)

      const workspaces = deps.listWorkspaces()
      const workspace = resolveWorkspace(workspaces, args.workspace)
      if (!workspace) {
        return textResult({
          error: `Workspace "${args.workspace}" was not found. Call list_workspaces to inspect available workspaces.`,
        }, true)
      }
      const profiles = deps.listProfiles()
      const profile = resolveProfile(profiles, args.profile)
      if (!profile) {
        return textResult({
          error: `Agent profile "${args.profile}" was not found. Call list_agents to inspect available profiles.`,
        }, true)
      }
      const parsed = buildScheduleFromArgs(args)
      if (!parsed.ok) return textResult({ error: parsed.error }, true)

      if (
        parsed.schedule.kind === 'interval'
        && parsed.schedule.intervalMinutes < HIGH_FREQUENCY_THRESHOLD_MINUTES
        && !args.confirmHighFrequency
      ) {
        return textResult({
          error: `Confirmation required: interval ${parsed.schedule.intervalMinutes} min is below ${HIGH_FREQUENCY_THRESHOLD_MINUTES} min. Ask the user via ask_user first, then retry with confirmHighFrequency: true.`,
        }, true)
      }

      const created = await controller.add({
        name: trimmedName,
        workspace: workspace.id,
        profileId: profile.id,
        prompt: trimmedPrompt,
        intervalMinutes: fallbackIntervalMinutes(parsed.schedule),
        schedule: parsed.schedule,
      })

      await appendAudit(deps, {
        action: 'create_automation',
        targetId: created.id,
        targetLabel: created.name,
        summary: `Created automation "${created.name}" (${describeAutomationSchedule(effectiveAutomationSchedule(created))}).`,
        after: automationSummary(created),
        meta,
        conversationId: api.conversationId,
      })

      return textResult({
        status: 'created',
        automation: formatAutomation(created, workspaces, profiles),
      })
    },
  })

  const updateAutomationTool = defineTool({
    name: 'update_automation',
    description: 'Update an existing automation (name, prompt, workspace, agent profile, schedule) and/or toggle enabled (pause/resume). Top-level sessions only.',
    parameters: obj({
      automation: str({ description: 'Existing automation ID or exact name.' }),
      name: opt(str({ description: 'New task name (1..96 chars).' })),
      workspace: opt(str({ description: 'New workspace ID or exact label.' })),
      profile: opt(str({ description: 'New agent profile ID or exact name.' })),
      prompt: opt(str({ description: 'New task prompt.' })),
      scheduleKind: opt(oneOf(['interval', 'daily', 'cron'], { description: 'New schedule type: "daily", "cron", or "interval".' })),
      intervalMinutes: opt(int({ description: 'Interval in minutes (1..43200) when scheduleKind="interval".' })),
      time: opt(str({ description: '24-hour local time "HH:mm" when scheduleKind="daily".' })),
      cron: opt(str({ description: 'Standard 5-field cron expression when scheduleKind="cron".' })),
      timezone: opt(str({ description: 'Optional IANA timezone. Omit to use system local timezone.' })),
      enabled: opt(bool({ description: 'Set false to pause or true to resume the automation.' })),
      confirmHighFrequency: opt(bool({ description: 'Set true only after the user explicitly confirmed running every <15 minutes.' })),
    }),
    execute: async (args, api, context) => {
      const meta = await deps.getSessionMeta(api.conversationId, context)
      const blocked = isWriteBlocked(meta)
      if (blocked) return textResult({ error: blocked }, true)
      const controller = deps.getController()
      if (!controller) return textResult({ error: 'Automations service is not initialized.' }, true)

      const existing = findAutomation(controller.list(), args.automation)
      if (!existing) return textResult({ error: `Automation "${args.automation}" was not found.` }, true)

      const workspaces = deps.listWorkspaces()
      const profiles = deps.listProfiles()

      const nextName = args.name !== undefined ? args.name.trim() : existing.name
      if (!nextName || nextName.length > 96) {
        return textResult({ error: 'Automation name must be 1..96 characters.' }, true)
      }
      const nextPrompt = args.prompt !== undefined ? args.prompt.trim() : existing.prompt
      if (!nextPrompt) return textResult({ error: 'Automation prompt must be non-empty.' }, true)

      let nextWorkspaceId = existing.workspace
      if (args.workspace !== undefined) {
        const ws = resolveWorkspace(workspaces, args.workspace)
        if (!ws) return textResult({ error: `Workspace "${args.workspace}" was not found.` }, true)
        nextWorkspaceId = ws.id
      }
      let nextProfileId = existing.profileId ?? DEFAULT_PROFILE_ID
      if (args.profile !== undefined) {
        const profile = resolveProfile(profiles, args.profile)
        if (!profile) return textResult({ error: `Agent profile "${args.profile}" was not found.` }, true)
        nextProfileId = profile.id
      }

      const scheduleSupplied = args.scheduleKind !== undefined
        || args.intervalMinutes !== undefined
        || args.time !== undefined
        || args.cron !== undefined
        || args.timezone !== undefined

      let nextSchedule: AutomationSchedule | undefined = existing.schedule
      let nextIntervalMinutes = existing.intervalMinutes
      if (scheduleSupplied) {
        const parsed = buildScheduleFromArgs(args)
        if (!parsed.ok) return textResult({ error: parsed.error }, true)
        if (
          parsed.schedule.kind === 'interval'
          && parsed.schedule.intervalMinutes < HIGH_FREQUENCY_THRESHOLD_MINUTES
          && !args.confirmHighFrequency
        ) {
          return textResult({
            error: `Confirmation required: interval ${parsed.schedule.intervalMinutes} min is below ${HIGH_FREQUENCY_THRESHOLD_MINUTES} min. Ask the user via ask_user first, then retry with confirmHighFrequency: true.`,
          }, true)
        }
        nextSchedule = parsed.schedule
        nextIntervalMinutes = fallbackIntervalMinutes(parsed.schedule, existing.intervalMinutes)
      }

      const before = automationSummary(existing)
      let current = existing
      const hasFieldChange = nextName !== existing.name
        || nextPrompt !== existing.prompt
        || nextWorkspaceId !== existing.workspace
        || nextProfileId !== (existing.profileId ?? DEFAULT_PROFILE_ID)
        || scheduleSupplied

      if (hasFieldChange) {
        const result = await controller.update(existing.id, {
          name: nextName,
          workspace: nextWorkspaceId,
          profileId: nextProfileId,
          prompt: nextPrompt,
          intervalMinutes: nextIntervalMinutes,
          schedule: nextSchedule,
        })
        if (result.status === 'missing') return textResult({ error: `Automation "${existing.id}" no longer exists.` }, true)
        current = result.item
      }
      if (args.enabled !== undefined && args.enabled !== current.enabled) {
        const ok = await controller.enable(existing.id, args.enabled)
        if (!ok) return textResult({ error: `Automation "${existing.id}" no longer exists.` }, true)
        current = controller.list().find(item => item.id === existing.id) ?? current
      }

      await appendAudit(deps, {
        action: 'update_automation',
        targetId: current.id,
        targetLabel: current.name,
        summary: `Updated automation "${current.name}" (${describeAutomationSchedule(effectiveAutomationSchedule(current))}, enabled=${current.enabled}).`,
        before,
        after: automationSummary(current),
        meta,
        conversationId: api.conversationId,
      })

      return textResult({
        status: 'updated',
        automation: formatAutomation(current, workspaces, profiles),
      })
    },
  })

  const deleteAutomationTool = defineTool({
    name: 'delete_automation',
    description: 'Delete a paused scheduled automation (top-level sessions only). Requires explicit user confirmation (confirmDelete: true). Active automations must be paused first via update_automation({ enabled: false }).',
    parameters: obj({
      automation: str({ description: 'Existing automation ID or exact name to delete.' }),
      confirmDelete: bool({ description: 'Must be true only after the user explicitly confirmed deleting this automation.' }),
    }),
    execute: async (args, api, context) => {
      const meta = await deps.getSessionMeta(api.conversationId, context)
      const blocked = isWriteBlocked(meta)
      if (blocked) return textResult({ error: blocked }, true)
      const controller = deps.getController()
      if (!controller) return textResult({ error: 'Automations service is not initialized.' }, true)

      if (!args.confirmDelete) {
        return textResult({
          error: 'Deletion blocked: ask the user to explicitly confirm deletion first, then retry with confirmDelete: true.',
        }, true)
      }
      const existing = findAutomation(controller.list(), args.automation)
      if (!existing) return textResult({ error: `Automation "${args.automation}" was not found.` }, true)
      const before = automationSummary(existing)
      const result = await controller.remove(existing.id)
      if (result === 'missing') return textResult({ error: `Automation "${args.automation}" was not found.` }, true)
      if (result === 'enabled') {
        return textResult({
          error: `Automation "${existing.name}" is still active. Pause it first with update_automation({ automation: "${existing.id}", enabled: false }), confirm with the user, then delete.`,
        }, true)
      }

      await appendAudit(deps, {
        action: 'delete_automation',
        targetId: existing.id,
        targetLabel: existing.name,
        summary: `Deleted automation "${existing.name}".`,
        before,
        meta,
        conversationId: api.conversationId,
      })

      return textResult({ status: 'deleted', id: existing.id, name: existing.name })
    },
  })

  const runAutomationTool = defineTool({
    name: 'run_automation',
    description: 'Trigger an immediate manual run of an automation (top-level sessions only).',
    parameters: obj({
      automation: str({ description: 'Existing automation ID or exact name to run immediately.' }),
    }),
    execute: async (args, api, context) => {
      const meta = await deps.getSessionMeta(api.conversationId, context)
      const blocked = isWriteBlocked(meta)
      if (blocked) return textResult({ error: blocked }, true)
      const controller = deps.getController()
      if (!controller) return textResult({ error: 'Automations service is not initialized.' }, true)

      const existing = findAutomation(controller.list(), args.automation)
      if (!existing) return textResult({ error: `Automation "${args.automation}" was not found.` }, true)

      await controller.run(existing.id)
      const recent = await controller.recentRuns(1, existing.id)

      await appendAudit(deps, {
        action: 'run_automation',
        targetId: existing.id,
        targetLabel: existing.name,
        summary: `Triggered manual run for automation "${existing.name}".`,
        after: automationSummary(existing),
        meta,
        conversationId: api.conversationId,
      })

      return textResult({
        status: 'triggered',
        automation: { id: existing.id, name: existing.name },
        latestRun: recent[0] ?? null,
      })
    },
  })

  return {
    listWorkspacesExt: defineExtension({ name: 'profile-tool-list_workspaces', tools: [listWorkspacesTool] }),
    listAutomationsExt: defineExtension({ name: 'profile-tool-list_automations', tools: [listAutomationsTool] }),
    listAutomationRunsExt: defineExtension({ name: 'profile-tool-list_automation_runs', tools: [listAutomationRunsTool] }),
    createAutomationExt: defineExtension({ name: 'profile-tool-create_automation', tools: [createAutomationTool] }),
    updateAutomationExt: defineExtension({ name: 'profile-tool-update_automation', tools: [updateAutomationTool] }),
    deleteAutomationExt: defineExtension({ name: 'profile-tool-delete_automation', tools: [deleteAutomationTool] }),
    runAutomationExt: defineExtension({ name: 'profile-tool-run_automation', tools: [runAutomationTool] }),
  }
}
