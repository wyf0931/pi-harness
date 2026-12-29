import { randomUUID } from 'node:crypto'
import { DEFAULT_PROFILE_ID } from '../../packages/protocol/index.ts'
import type { Automation, AutomationInput, AutomationRun, RunOutcome } from '../../packages/protocol/index.ts'
import {
  automationSchedulesEqual,
  computeNextAutomationRun,
  effectiveAutomationSchedule,
  fallbackIntervalMinutes,
  normalizeAutomationSchedule,
  validateAutomationSchedule,
} from '../../packages/pi-adapter/automation-schedule.ts'
import type { PreferenceStore } from '../../packages/pi-adapter/preferences.ts'

const retainedRuns = 100
const active = (run: AutomationRun) => run.status === 'starting' || run.status === 'running'

function failureMessage(reason: RunOutcome['reason']) {
  switch (reason) {
    case 'workspace-unavailable': return 'Workspace unavailable.'
    case 'profile-unavailable': return 'Agent unavailable: profile not found.'
    case 'dispatch-failed': return 'The Host could not submit the task.'
    case 'model-unavailable': return 'Model unavailable.'
    case 'model-failed': return 'The model request failed.'
    case 'turn-limit': return 'The run reached its tool round limit.'
    case 'context-reset': return 'The conversation context was reset.'
    case 'runtime-failed': return 'The durable task failed.'
    case 'restart': return 'The Host interrupted this run.'
    case 'no-answer': return 'The run ended without an answer.'
    case 'not-admitted': return 'Pi has no recorded submission for this run.'
    default: return reason ? `Run failed: ${reason}.` : undefined
  }
}

function trimHistory(runs: AutomationRun[]) {
  const completed = new Map<string, number>()
  return runs.filter(run => {
    if (active(run)) return true
    const count = (completed.get(run.automationId) ?? 0) + 1
    completed.set(run.automationId, count)
    return count <= retainedRuns
  })
}

export async function manageAutomations(store: PreferenceStore, {
  dispatch, evidence, visible, logError, onRunFinished,
}: {
  dispatch: (item: Automation, runId: string) => Promise<RunOutcome['reason']>
  evidence: (runId: string) => Promise<{ sessionId: number; outcome?: RunOutcome } | undefined>
  visible: (sessionId: number) => Promise<boolean>
  logError: (error: unknown) => void
  onRunFinished?: (run: AutomationRun) => void
}) {
  const dispatching = new Set<string>()
  const schedule = (item: Pick<AutomationInput, 'intervalMinutes' | 'schedule'>, from = Date.now()) => {
    const resolved = effectiveAutomationSchedule(item)
    return computeNextAutomationRun(resolved, from)
  }
  const normalizeInput = (input: AutomationInput): AutomationInput => {
    if (!input.schedule) {
      return { ...input, profileId: input.profileId ?? DEFAULT_PROFILE_ID }
    }
    const normalized = normalizeAutomationSchedule(input.schedule)
    const err = validateAutomationSchedule(normalized)
    if (err) throw new Error(err)
    return {
      ...input,
      profileId: input.profileId ?? DEFAULT_PROFILE_ID,
      schedule: normalized,
      intervalMinutes: fallbackIntervalMinutes(normalized, input.intervalMinutes),
    }
  }

  async function reconcile(run: AutomationRun, missing?: RunOutcome, notify = true) {
    const record = await evidence(run.id)
    const outcome = record?.outcome ?? missing
    if (!outcome) return
    const next = { ...outcome, sessionId: record?.sessionId ?? run.sessionId }
    // The new outcome may omit a field that was already observed on a live task.
    next.startedAt ??= run.startedAt
    if (Object.entries(next).every(([key, value]) => run[key as keyof AutomationRun] === value)) return
    const finished = await store.update(draft => {
      const current = draft.automationRuns?.find(item => item.id === run.id)
      if (!current || !active(current)) return undefined
      Object.assign(current, next)
      const item = draft.automations.find(entry => entry.id === run.automationId)
      if (item && draft.automationRuns?.find(entry => entry.automationId === item.id)?.id === run.id) {
        if (record?.sessionId) {
          item.lastSession = record.sessionId
          delete item.lastError
        } else if (next.status === 'failed' && next.reason) {
          item.lastError = failureMessage(next.reason)
        }
      }
      draft.automationRuns = trimHistory(draft.automationRuns ?? [])
      return active(current) ? undefined : structuredClone(current)
    })
    if (notify && finished) {
      try {
        onRunFinished?.(finished)
      } catch (error) {
        logError(error)
      }
    }
  }

  if (store.read().automations.some(item => !item.profileId)) {
    await store.update(draft => {
      for (const item of draft.automations) item.profileId ||= DEFAULT_PROFILE_ID
    })
  }

  for (const run of store.read().automationRuns?.filter(active) ?? []) {
    await reconcile(run, { status: 'interrupted', reason: 'not-admitted' }, false)
  }

  async function run(id: string, due = false) {
    const runId = randomUUID()
    dispatching.add(runId)
    try {
      const started = await store.update(draft => {
        const item = draft.automations.find(entry => entry.id === id)
        const now = Date.now()
        if (!item || (due && (!item.enabled || item.nextAt > now))) return
        const record: AutomationRun = {
          id: runId, automationId: id, name: item.name, workspace: item.workspace, profileId: item.profileId ?? DEFAULT_PROFILE_ID,
          trigger: due ? 'scheduled' : 'manual',
          status: 'starting', acceptedAt: now, scheduledFor: due ? item.nextAt : undefined,
        }
        // The schedule and its recorded occurrence have the same commit boundary.
        if (due) item.nextAt = schedule(item, now)
        const runs = draft.automationRuns ??= []
        runs.unshift(record)
        return { item, record }
      })
      if (!started) return
      let reason: RunOutcome['reason']
      try { reason = await dispatch(started.item, runId) }
      catch (error) { logError(error); reason = 'dispatch-failed' }
      // A thrown dispatch can still have committed the admission.
      await reconcile(started.record, { status: 'failed', reason: reason ?? 'dispatch-failed', endedAt: Date.now() })
    } finally {
      dispatching.delete(runId)
    }
  }

  async function refresh() {
    const value = store.read()
    for (const record of value.automationRuns ?? []) {
      if (!active(record) || dispatching.has(record.id)) continue
      await reconcile(record, { status: 'unknown', reason: 'not-admitted' })
    }
    await Promise.all(value.automations.filter(item => item.enabled && item.nextAt <= Date.now()).map(item => run(item.id, true)))
  }

  let tick: Promise<void> | undefined
  const timer = setInterval(() => {
    if (!tick) tick = refresh().catch(logError).finally(() => { tick = undefined })
  }, 1000)
  timer.unref()

  return {
    list: () => store.read().automations,
    activeRuns: () => (store.read().automationRuns ?? []).filter(active),
    async history(automationId: string, before?: string, limit = 25) {
      const runs = (store.read().automationRuns ?? []).filter(record => record.automationId === automationId)
      const offset = before ? runs.findIndex(record => record.id === before) + 1 : 0
      const items = offset === 0 && before ? [] : runs.slice(offset, offset + limit)
      return {
        runs: await Promise.all(items.map(async record => ({ ...record,
          sessionAvailable: record.sessionId === undefined ? undefined : await visible(record.sessionId),
        }))),
        next: offset + items.length < runs.length ? items.at(-1)?.id : undefined,
      }
    },
    async recentRuns(limit = 20, automationId?: string) {
      const all = store.read().automationRuns ?? []
      const filtered = automationId ? all.filter(record => record.automationId === automationId) : all
      return filtered.slice(0, Math.max(1, Math.min(100, limit)))
    },
    add: (input: AutomationInput) => {
      const normalized = normalizeInput(input)
      return store.update(draft => {
        const item = { ...normalized, id: randomUUID(), enabled: true, nextAt: schedule(normalized) }
        draft.automations.push(item)
        return item
      })
    },
    update: (id: string, input: AutomationInput) => {
      const normalized = normalizeInput(input)
      return store.update(draft => {
        const item = draft.automations.find(entry => entry.id === id)
        if (!item) return { status: 'missing' as const }
        const scheduleChanged = !automationSchedulesEqual(
          effectiveAutomationSchedule(item),
          effectiveAutomationSchedule(normalized),
        )
        item.name = normalized.name
        item.workspace = normalized.workspace
        item.prompt = normalized.prompt
        item.intervalMinutes = normalized.intervalMinutes
        if (normalized.schedule) item.schedule = normalized.schedule
        else delete item.schedule
        item.profileId = normalized.profileId ?? DEFAULT_PROFILE_ID
        // Keep the existing nextAt when the schedule is unchanged; only an enabled
        // task whose schedule changed recomputes its next run from now.
        if (item.enabled && scheduleChanged) item.nextAt = schedule(item)
        return { status: 'updated' as const, item }
      })
    },
    enable: (id: string, enabled: boolean) => store.update(draft => {
      const item = draft.automations.find(entry => entry.id === id)
      if (item) { item.enabled = enabled; if (enabled) item.nextAt = schedule(item) }
      return Boolean(item)
    }),
    remove: (id: string) => store.update(draft => {
      const index = draft.automations.findIndex(item => item.id === id)
      if (index === -1) return 'missing'
      if (draft.automations[index].enabled) return 'enabled'
      draft.automations.splice(index, 1)
      return 'deleted'
    }),
    run,
    async close() { clearInterval(timer); await tick },
  }
}
