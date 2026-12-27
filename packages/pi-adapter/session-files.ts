import { access } from 'node:fs/promises'
import { resolve } from 'node:path'
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context'
import { LiveDoc } from '@earendil-works/pi-durable'
import type { ConversationId, Cursor, EntryId, EntryRecord, Harness, TaskId } from '@earendil-works/pi-durable'
import type {
  ArtifactFormat,
  ArtifactPreview,
  ArtifactSummary,
  ChatFile,
  ChatFilePreview,
  ChatUpload,
  SessionWorktree,
  WorkspaceDetails,
} from '../protocol/index.ts'
import {
  artifactFormat,
  artifactFrom,
  locateArtifactFile,
  maxArtifactPreview,
  openArtifactFile,
  redactArtifact,
} from './artifacts.ts'
import { describeUpload, uploadedFiles, uploadKey } from './chat-uploads.ts'
import { delegationDetailsFrom, delegationDetailsOf } from './delegation.ts'
import { validateSessionWorktree } from './git-worktree.ts'
import { TeamRunEntry } from './team.ts'

type WorktreeValidation = Awaited<ReturnType<typeof validateSessionWorktree>>

export type SessionInfoMeta = {
  workspace: string
  title: string
  worktree?: SessionWorktree
  deleted?: boolean
  internal?: boolean
  parent?: ConversationId
  evalRunId?: string
}

export type WorktreeValidationCache = ReturnType<typeof createWorktreeValidationCache>

export function createWorktreeValidationCache(ttlMs = 3_000) {
  const entries = new Map<string, { at: number; result: WorktreeValidation }>()

  const cacheKey = (worktree: SessionWorktree) => `${worktree.path}\0${worktree.branch}\0${worktree.mode}`

  return {
    async validate(worktree: SessionWorktree): Promise<WorktreeValidation> {
      const key = cacheKey(worktree)
      const now = Date.now()
      const cached = entries.get(key)
      if (cached && now - cached.at < ttlMs) {
        if (cached.result.ok) {
          // Fast stat/access check catches directory deletion immediately without spawning git.
          const stillExists = await access(worktree.path).then(() => true, () => false)
          if (stillExists) return cached.result
        } else {
          return cached.result
        }
      }
      const result = await validateSessionWorktree(worktree)
      entries.set(key, { at: Date.now(), result })
      return result
    },
    invalidate(worktreePath?: string) {
      if (!worktreePath) {
        entries.clear()
        return
      }
      const prefix = `${worktreePath}\0`
      for (const key of entries.keys()) {
        if (key.startsWith(prefix)) entries.delete(key)
      }
    },
  }
}

type ResolvedArtifactSession = {
  sessionId: ConversationId
  sessionTitle: string
  workspace: string
  workspaceLabel: string | undefined
  workspacePath: string | undefined
}

type ArtifactContent = NonNullable<ReturnType<typeof artifactFrom>>

type ArtifactRecord = {
  id: EntryId
  session: ResolvedArtifactSession
  content: ArtifactContent
}

type CachedConversationArtifacts = {
  lastEntryId: EntryId | undefined
  items: { id: EntryId; content: ArtifactContent }[]
}

export function createSessionFiles(deps: {
  harness: Harness
  getSessionInfo: (id: ConversationId) => Promise<SessionInfoMeta | undefined>
  sessionWorkspaces: () => WorkspaceDetails[]
}) {
  const { harness, getSessionInfo, sessionWorkspaces } = deps
  const artifactCache = new Map<ConversationId, CachedConversationArtifacts>()
  let artifactScans = 0
  let artifactCacheHits = 0

  async function artifactSession(id: ConversationId): Promise<ResolvedArtifactSession | undefined> {
    const leaf = await getSessionInfo(id)
    if (!leaf?.workspace || leaf.deleted) return undefined
    let currentId: ConversationId = id
    let current = leaf
    const visited = new Set<ConversationId>([id])
    for (let depth = 0; depth < 8 && current.internal; depth += 1) {
      if (current.parent === undefined || visited.has(current.parent)) return undefined
      visited.add(current.parent)
      const parent = await getSessionInfo(current.parent)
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

  async function artifactSummary({ id, session, content }: ArtifactRecord): Promise<ArtifactSummary> {
    const { workspacePath, ...source } = session
    const { text, image, ...record } = content
    if (image) return { id, ...source, ...record, size: image.size, kind: 'image', mime: image.mime }
    const file = content.source === 'file' ? await artifactFile(workspacePath, content.path) : undefined
    await file?.file.close()
    const size = content.source === 'file' ? file?.size : record.excerpt ? undefined : Buffer.byteLength(text)
    const explicitFormat = 'format' in record ? record.format : undefined
    const detected = artifactFormat(record.path ?? record.title, text, record.source, explicitFormat)
    const format: ArtifactFormat | undefined = explicitFormat
      ?? (detected.kind === 'markdown' || detected.kind === 'html' || detected.kind === 'svg' ? detected.kind : undefined)
    return { id, ...source, ...record, ...(format ? { format } : {}), size, ...detected }
  }

  async function readArtifact(id: number): Promise<ArtifactRecord | undefined> {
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
    return {
      ...summary,
      text: text.slice(0, maxArtifactPreview),
      excerpt: summary.excerpt || text.length > maxArtifactPreview || undefined,
    }
  }

  async function downloadArtifact({ content, session }: ArtifactRecord) {
    if (content.image) return { name: content.title, body: Buffer.from(content.image.data, 'base64') }
    if (content.source === 'file') {
      const opened = await artifactFile(session.workspacePath, content.path)
      if (!opened) return
      return { name: content.title, body: opened.file.createReadStream() }
    }
    const explicitFormat = 'format' in content ? content.format : undefined
    const format = artifactFormat(content.title, content.text, content.source, explicitFormat)
    const fallbackExtension = format.kind === 'markdown'
      ? '.md'
      : format.kind === 'html'
        ? '.html'
        : format.kind === 'svg'
          ? '.svg'
          : '.txt'
    const name = /\.[a-z0-9]{1,12}$/i.test(content.title) ? content.title : content.title + fallbackExtension
    return { name, body: content.text }
  }

  function artifactKey({ id, session, content }: ArtifactRecord) {
    // The write hook stores paths relative to the canonical workspace after resolving symlinks.
    if (content.source === 'file' && content.path) {
      return JSON.stringify(session.workspacePath
        ? ['file', resolve(session.workspacePath, content.path)]
        : ['unavailable-file', session.workspace, content.path])
    }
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
    const { id, title, kind, format, size, path } = summary
    return {
      id: 'output-' + id,
      group: 'output',
      title,
      kind,
      ...(format ? { format } : {}),
      size,
      path,
      messageId,
      available: summary.source !== 'file' || size !== undefined,
    }
  }

  function inputFile(entry: EntryRecord, index: number, file: ChatUpload, kind: ChatFile['kind'], size: number): ChatFile {
    return {
      id: `input-${entry.id}-${index}`,
      group: 'input',
      title: file.name,
      kind,
      size,
      available: true,
      messageId: `${entry.id}:0`,
    }
  }

  async function readChatUpload(conversationId: ConversationId, id: number, index: number) {
    const entry = await harness.commit(tx => tx.entry(id as EntryId), ctx)
    if (entry?.conversationId !== conversationId) return
    const file = uploadedFiles(entry)[index]
    if (file) return { entry, file, ...describeUpload(file) }
  }

  async function conversationArtifactsCached(conversationId: ConversationId): Promise<{ id: EntryId; content: ArtifactContent }[]> {
    const headPage = await harness.commit(
      tx => tx.scanEntries({ conversationId, order: 'descending' }, 1),
      ctx,
    )
    const lastEntryId = headPage.items[0]?.id
    const cached = artifactCache.get(conversationId)
    if (cached && cached.lastEntryId === lastEntryId) {
      artifactCacheHits += 1
      return cached.items
    }
    artifactScans += 1
    const items: { id: EntryId; content: ArtifactContent }[] = []
    if (lastEntryId !== undefined) {
      await scanEntries(conversationId, entry => {
        const content = artifactFrom(entry)
        if (content) items.push({ id: entry.id, content })
      })
    }
    artifactCache.set(conversationId, { lastEntryId, items })
    return items
  }

  return {
    scanEntries,
    invalidateConversation(conversationId: ConversationId) {
      artifactCache.delete(conversationId)
    },
    cacheStats() {
      return {
        artifactScans,
        artifactCacheHits,
        cachedConversations: artifactCache.size,
      }
    },
    async artifacts(): Promise<ArtifactSummary[]> {
      const latest = new Map<string, ArtifactRecord>()
      const seenIds = new Set<ConversationId>()
      let cursor: Cursor | undefined
      do {
        const page = await harness.commit(tx => tx.scanConversations({ order: 'descending' }, 200, cursor), ctx)
        await Promise.all(page.items.map(async record => {
          const session = await artifactSession(record.id)
          if (!session) {
            artifactCache.delete(record.id)
            return
          }
          seenIds.add(record.id)
          const extracted = await conversationArtifactsCached(record.id)
          for (const item of extracted) {
            const current: ArtifactRecord = { id: item.id, session, content: item.content }
            const key = artifactKey(current)
            const previous = latest.get(key)
            if (!previous || previous.id < item.id) latest.set(key, current)
          }
        }))
        cursor = page.next
      } while (cursor)

      for (const cachedId of artifactCache.keys()) {
        if (!seenIds.has(cachedId)) artifactCache.delete(cachedId)
      }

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
      function collectOutput(entry: EntryRecord, owner: ResolvedArtifactSession, fromParent: boolean) {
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
        return {
          ...outputFile(preview),
          text: preview.text,
          excerpt: preview.excerpt,
          image: preview.kind === 'image' ? '/api/artifacts/' + id + '/image' : undefined,
        }
      }
      const upload = await readChatUpload(conversationId, id, index)
      if (!upload) return
      const { entry, file, bytes, kind, mime, text } = upload
      return {
        ...inputFile(entry, index, file, kind, bytes.length),
        text: text?.slice(0, maxArtifactPreview),
        excerpt: text === undefined ? undefined : text.length > maxArtifactPreview,
        image: mime ? `data:${mime};base64,${bytes.toString('base64')}` : undefined,
      }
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
  }
}
