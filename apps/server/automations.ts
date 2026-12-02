import { randomUUID } from 'node:crypto'
import type { Automation, AutomationInput, AutomationRun, RunOutcome } from '../../packages/protocol/index.ts'
import type { PreferenceStore } from '../../packages/pi-adapter/preferences.ts'

const retainedRuns = 100
const active = (run: AutomationRun) => run.status === 'starting' || run.status === 'running'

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
  dispatch, evidence, visible, logError,
}: {
  dispatch: (item: Automation, runId: string) => Promise<RunOutcome['reason']>
  evidence: (runId: string) => Promise<{ sessionId: number; outcome?: RunOutcome } | undefined>
  visible: (sessionId: number) => Promise<boolean>
  logError: (error: unknown) => void
}) {
  const dispatching = new Set<string>()
  const schedule = (minutes: number, from = Date.now()) => from + minutes * 60_000

  async function reconcile(run: AutomationRun, missing?: RunOutcome) {
    const record = await evidence(run.id)
    const outcome = record?.outcome ?? missing
    if (!outcome) return
    const next = { ...outcome, sessionId: record?.sessionId ?? run.sessionId }
    // The new outcome may omit a field that was already observed on a live task.
    next.startedAt ??= run.startedAt
    if (Object.entries(next).every(([key, value]) => run[key as keyof AutomationRun] === value)) return
    await store.update(draft => {
      const current = draft.automationRuns?.find(item => item.id === run.id)
      if (!current || !active(current)) return
      Object.assign(current, next)
      const item = draft.automations.find(entry => entry.id === run.automationId)
      if (item && draft.automationRuns?.find(entry => entry.automationId === item.id)?.id === run.id) {
        if (record?.sessionId) item.lastSession = record.sessionId
        delete item.lastError
      }
      draft.automationRuns = trimHistory(draft.automationRuns ?? [])
    })
  }

  if (!store.read().automationRuns) {
    await store.update(draft => {
      draft.automationRuns = draft.automations.flatMap(item => item.lastSession ? [{
        id: randomUUID(), automationId: item.id, name: item.name, workspace: item.workspace,
        trigger: 'legacy', status: 'unknown', sessionId: item.lastSession,
      }] : [])
    })
  }
  for (const run of store.read().automationRuns?.filter(active) ?? []) {
    await reconcile(run, { status: 'interrupted', reason: 'not-admitted' })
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
          id: runId, automationId: id, name: item.name, workspace: item.workspace, trigger: due ? 'scheduled' : 'manual',
          status: 'starting', acceptedAt: now, scheduledFor: due ? item.nextAt : undefined,
        }
        // The schedule and its recorded occurrence have the same commit boundary.
        if (due) item.nextAt = schedule(item.intervalMinutes, now)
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
    async history(automationId?: string, before?: string, limit = 25) {
      const runs = (store.read().automationRuns ?? []).filter(record => !automationId || record.automationId === automationId)
      const offset = before ? runs.findIndex(record => record.id === before) + 1 : 0
      const items = offset === 0 && before ? [] : runs.slice(offset, offset + limit)
      return {
        runs: await Promise.all(items.map(async record => ({ ...record,
          sessionAvailable: record.sessionId === undefined ? undefined : await visible(record.sessionId),
        }))),
        next: offset + items.length < runs.length ? items.at(-1)?.id : undefined,
      }
    },
    add: (input: AutomationInput) => store.update(draft => {
      const item = { ...input, id: randomUUID(), enabled: true, nextAt: schedule(input.intervalMinutes) }
      draft.automations.push(item)
      return item
    }),
    enable: (id: string, enabled: boolean) => store.update(draft => {
      const item = draft.automations.find(entry => entry.id === id)
      if (item) { item.enabled = enabled; if (enabled) item.nextAt = schedule(item.intervalMinutes) }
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
