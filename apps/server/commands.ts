import { z } from 'zod'
import type { CommandInfo, CustomCommand } from '../../packages/protocol/index.ts'
import type { PreferenceStore } from '../../packages/pi-adapter/preferences.ts'
import type { manageSkillDiscovery } from './skills.ts'

declare module 'fastify' {
  interface FastifyInstance {
    registerCommand: ReturnType<typeof manageCommands>['register']
  }
}

const builtins: CommandInfo[] = [
  { source: 'built-in', name: 'new', description: 'Start a new chat' },
  { source: 'built-in', name: 'model', description: 'Choose a model' },
  { source: 'built-in', name: 'settings', description: 'Open Settings' },
]
export const commandName = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'Use 1–64 letters, digits, hyphens or underscores, starting with a letter or digit.')
const fields = {
  name: commandName,
  description: z.string().trim().min(1).max(240),
  argumentHint: z.string().trim().max(120).optional(),
}
export const customCommand = z.discriminatedUnion('source', [
  z.object({ ...fields, source: z.literal('prompt'), body: z.string().trim().min(1).max(50_000) }),
  z.object({ ...fields, source: z.literal('skill'), skillId: z.string().min(1).max(64) }),
])

export function manageCommands(store: PreferenceStore, skills: ReturnType<typeof manageSkillDiscovery>) {
  const plugins = new Map<string, { info: CommandInfo; expand: (args: string) => string | Promise<string> }>()
  const custom = () => store.read().commands ?? []

  async function registry(workspace?: string) {
    const discovered = await skills.list(workspace)
    const byId = new Map(discovered.map(skill => [skill.id, skill]))
    const items = new Map<string, { info: CommandInfo; expand?: (args: string) => string | Promise<string> }>()
    for (const info of builtins) items.set(info.name, { info })
    for (const item of plugins.values()) items.set(item.info.name, item)
    for (const item of custom()) {
      const { name, description, argumentHint, source } = item
      items.set(name, { info: { name, description, argumentHint, source },
        expand: args => item.source === 'prompt'
          ? (item.body.includes('{{args}}') ? item.body.replaceAll('{{args}}', () => args) : joinPrompt(item.body, args))
          : joinPrompt(byId.get(item.skillId)?.content ?? '', args, byId.has(item.skillId)),
      })
    }
    for (const skill of discovered) {
      const suffix = commandName.safeParse(skill.name)
      if (!suffix.success) continue
      const name = 'skill:' + suffix.data
      if (!items.has(name)) items.set(name, { info: { name, source: 'skill', description: skill.description,
        argumentHint: 'Task', contributor: skill.source }, expand: args => joinPrompt(skill.content, args) })
    }
    return { items, discovered }
  }

  return {
    custom,
    register(info: Omit<CommandInfo, 'source'>, expand: (args: string) => string | Promise<string>) {
      const name = commandName.parse(info.name)
      if (builtins.some(item => item.name === name) || plugins.has(name) || custom().some(item => item.name === name)) {
        throw new Error('This command name is already in use.')
      }
      plugins.set(name, { info: { ...info, name, source: 'plugin' }, expand })
      return () => { plugins.delete(name) }
    },
    async list(workspace?: string) { return [...(await registry(workspace)).items.values()].map(item => item.info) },
    async catalog(workspace: string) {
      const { items, discovered } = await registry(workspace)
      return { commands: [...items.values()].map(item => item.info), custom: custom(),
        skills: discovered.map(({ id, name, description, source }) => ({ id, name, description, source })) }
    },
    async resolve(name: string, workspace?: string) { return (await registry(workspace)).items.get(name) },
    async save(item: CustomCommand, previous?: string) {
      return store.update(draft => {
        const all = draft.commands ?? []
        if (previous && !all.some(command => command.name === previous)) return 'missing'
        if (builtins.some(command => command.name === item.name) || plugins.has(item.name) ||
          all.some(command => command.name === item.name && command.name !== previous)) return 'conflict'
        draft.commands = previous ? all.map(command => command.name === previous ? item : command) : [...all, item]
        return 'saved'
      })
    },
    async remove(name: string) {
      return store.update(draft => {
        const current = draft.commands ?? []
        const next = current.filter(item => item.name !== name)
        if (next.length === current.length) return false
        draft.commands = next
        return true
      })
    },
  }
}

function joinPrompt(body: string, args: string, available = true) {
  if (!available) throw new Error('This skill is unavailable in the current workspace.')
  return args ? body + '\n\n' + args : body
}
