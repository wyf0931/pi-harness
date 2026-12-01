import { Context } from '@deepseek-ai/cordis'
import { useSyncExternalStore } from 'react'
import type { ComponentType } from 'react'
import type { ToolMessage, Workspace } from '../../../packages/protocol/index.ts'

type Slots = {
  'workspace.picker': { workspaces: Workspace[]; selected: string; onSelect: (id: string) => void }
  'composer.context': { model: string; demo: boolean }
  'transcript.tool': { message: ToolMessage }
}
type SlotName = keyof Slots
type Cell<T> = { value: T }
type Contribution<K extends SlotName> = { id: string; component: ComponentType<Slots[K]> }

class UiSlots {
  private readonly entries: { [K in SlotName]: Cell<Contribution<K>[]> } = {
    'workspace.picker': { value: [] }, 'composer.context': { value: [] }, 'transcript.tool': { value: [] },
  }
  private readonly listeners = new Set<() => void>()

  register<K extends SlotName>(slot: K, id: string, component: ComponentType<Slots[K]>) {
    const cell: Cell<Contribution<K>[]> = this.entries[slot]
    if (cell.value.some(entry => entry.id === id)) throw new Error(`Duplicate UI contribution: ${id}`)
    const entry = { id, component }
    cell.value = [...cell.value, entry]
    for (const listener of this.listeners) listener()
    return () => {
      cell.value = cell.value.filter(item => item !== entry)
      for (const listener of this.listeners) listener()
    }
  }

  get<K extends SlotName>(slot: K): Contribution<K>[] {
    return this.entries[slot].value
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    uiSlots: UiSlots
  }
}

export const browserContext = new Context()
browserContext.provide('uiSlots', new UiSlots())

export function Slot<K extends SlotName>({ name, props }: { name: K; props: Slots[K] }) {
  const registry = browserContext.uiSlots
  const entries = useSyncExternalStore(registry.subscribe, () => registry.get(name))
  return entries.map(({ id, component: Component }) => <Component key={id} {...props} />)
}
