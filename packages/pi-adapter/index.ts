import { readdir } from 'node:fs/promises'
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context'
import {
  createRegistry, defineDoc, defineExtension, defineTool, Harness,
} from '@earendil-works/pi-durable'
import type { ConversationId, Cursor, EntryId } from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'
import { CodingTools } from '@earendil-works/pi-durable/tools'
import { obj } from '@earendil-works/pi-schema'
import type { Session, Snapshot, Workspace } from '../protocol/index.ts'
import { configureModels } from './models.ts'
import { projectEntries, projectView } from './project.ts'

export type HostWorkspace = Workspace & { path: string }

const SessionInfo = defineDoc<Omit<Session, 'id'>>({
  kind: 'app.session', scope: 'conversation', version: 1, history: 'latest',
  fork: 'initial', checkpointWhen: () => false, initial: () => ({ workspace: '', title: 'New session' }),
})

export async function openPi(file: string, workspaces: HostWorkspace[], coding: boolean) {
  const { models, ref, demo, label } = configureModels()
  const registry = createRegistry()
  const inspect = defineExtension({
    name: 'workspace',
    tools: [defineTool({
      name: 'workspace_files',
      description: 'List visible files and folders at the active workspace root.',
      parameters: obj({}),
      execute: async (_input, api) => {
        const agent = await api.agent(ctx)
        const directory = workspaces.find(workspace => workspace.path === agent.cwd)?.path
        if (!directory) throw new Error('Workspace is unavailable')
        const files = await readdir(directory, { withFileTypes: true })
        const output = files.filter(file => !file.name.startsWith('.')).map(file =>
          file.name + (file.isDirectory() ? '/' : '')).sort().slice(0, 100).join('\n')
        return { output: [{ type: 'text', text: output || 'Workspace is empty.' }] }
      },
    })],
  })
  registry.install(inspect)
  if (coding) registry.install(CodingTools)

  const harness = await Harness.open(await openNodeSqliteStorage(file), {
    models, registry,
    env: target => {
      if (!target.cwd || !workspaces.some(workspace => workspace.path === target.cwd)) {
        throw new Error('Workspace is unavailable')
      }
      return new NodeExecutionEnv({ cwd: target.cwd })
    },
  }, ctx)
  harness.resume()
  const model = demo ? 'Demo model' : label
  async function find(id: number) {
    const conversationId = id as ConversationId
    const info = await harness.snapshot(SessionInfo, conversationId, ctx)
    return info?.workspace ? harness.conversation(conversationId, ctx) : undefined
  }

  return {
    settings: { demo, model, coding: coding && !demo, workspaces: workspaces.map(({ id, label }) => ({ id, label })) },
    async list() {
      const result: Session[] = []
      let cursor: Cursor | undefined
      do {
        const page = await harness.commit(tx => tx.scanConversations({ order: 'descending' }, 200, cursor), ctx)
        const items = await Promise.all(page.items.map(async record => {
          const info = await harness.snapshot(SessionInfo, record.id, ctx)
          return info?.workspace ? { id: record.id, ...info } : undefined
        }))
        result.push(...items.filter(item => item !== undefined))
        cursor = page.next
      } while (cursor)
      return result
    },
    async create(workspace: HostWorkspace) {
      const conversation = await harness.createConversation({
        ownership: { kind: 'ownerless' },
        agent: {
          model: ref, cwd: workspace.path, maxTurns: 12,
          extensions: coding && !demo ? [inspect, CodingTools] : [inspect],
          instructions: 'You are a coding assistant. Use the active workspace to ground your answers and explain your changes.',
        },
        init: async (tx, id) => {
          Object.assign(await tx.doc(SessionInfo, id), { workspace: workspace.id, model, demo })
        },
      }, ctx)
      return { id: conversation.id, title: 'New session', workspace: workspace.id, model, demo }
    },
    find,
    async send(conversation: NonNullable<Awaited<ReturnType<typeof find>>>, content: string, requestId: string) {
      await conversation.commit(async tx => {
        const info = await tx.doc(SessionInfo, conversation.id)
        if (info.title === 'New session') info.title = Array.from(content.replace(/\s+/g, ' ')).slice(0, 64).join('')
        await conversation.admit(tx, { type: 'input', content, requestId })
      }, ctx)
    },
    stop: (conversation: NonNullable<Awaited<ReturnType<typeof find>>>) => conversation.abort(ctx),
    async history(conversation: NonNullable<Awaited<ReturnType<typeof find>>>, before: number) {
      const page = await conversation.entries({ maxEntryId: before as EntryId }, 100, undefined, ctx)
      const entries = [...page.items].reverse()
      const previous = page.next && entries[0]
        ? (await conversation.entries({ maxEntryId: (entries[0].id - 1) as EntryId }, 1, undefined, ctx)).items[0]?.id
        : undefined
      return { messages: projectEntries(entries), before: previous }
    },
    async watch(conversation: NonNullable<Awaited<ReturnType<typeof find>>>, publish: (snapshot: Snapshot) => void, end: () => void) {
      const watch = await conversation.watch(ctx, { min: 100, max: 200 })
      publish(projectView(watch.value))
      watch.start(async call => {
        if (call.kind === 'value') publish(projectView(call.value))
        else end()
      })
      return async () => { await watch.stop() }
    },
    close: () => harness.close(ctx),
  }
}
