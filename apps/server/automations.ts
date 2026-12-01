import { randomUUID } from 'node:crypto'
import type { Automation, AutomationInput } from '../../packages/protocol/index.ts'
import type { PreferenceStore } from '../../packages/pi-adapter/preferences.ts'

export function manageAutomations(store: PreferenceStore, dispatch: (item: Automation) => Promise<number>) {
  const running = new Set<string>()
  const schedule = (minutes: number) => Date.now() + minutes * 60_000

  async function run(id: string, due = false) {
    if (running.has(id)) return
    running.add(id)
    try {
      const candidate = store.read().automations.find(item => item.id === id)
      if (!candidate || (due && (!candidate.enabled || candidate.nextAt > Date.now()))) return
      const item = await store.update(draft => {
        const current = draft.automations.find(entry => entry.id === id)
        if (!current || (due && (!current.enabled || current.nextAt > Date.now()))) return
        current.nextAt = schedule(current.intervalMinutes)
        return { ...current }
      })
      if (!item) return
      const session = await dispatch(item).catch(() => undefined)
      await store.update(draft => {
        const current = draft.automations.find(entry => entry.id === id)
        if (!current) return
        if (session !== undefined) current.lastSession = session
        current.lastError = session === undefined ? 'Unable to start a session.' : undefined
      })
    } finally {
      running.delete(id)
    }
  }
  let tick: Promise<unknown> | undefined
  const timer = setInterval(() => {
    if (tick) return
    const due = store.read().automations.filter(item => item.enabled && item.nextAt <= Date.now())
    if (!due.length) return
    tick = Promise.allSettled(due.map(item => run(item.id, true))).finally(() => { tick = undefined })
  }, 1000)
  timer.unref()

  return {
    list: () => store.read().automations,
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
    run,
    async close() { clearInterval(timer); await tick },
  }
}
