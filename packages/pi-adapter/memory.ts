import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { defineExtension, defineTool } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import type { Context } from '@earendil-works/chord/context'
import { arr, int, lit, obj, opt, str, union } from '@earendil-works/pi-schema'
import {
  DEFAULT_PROFILE_ID, MEMORY_BACKENDS, MEMORY_CATEGORIES,
} from '../protocol/index.ts'
import type {
  MemoryBackendId, MemoryBackendSettings, MemoryBackendSettingsInput, MemoryCategory,
  MemoryEntry, MemoryEntryInput, MemoryHealth, MemoryListResponse,
} from '../protocol/index.ts'
import type { PreferenceStore, StoredMemorySettings } from './preferences.ts'
import { isBunRuntime } from './sqlite.ts'

export const DEFAULT_MEM0_BASE_URL = 'https://api.mem0.ai'
export const DEFAULT_MEM0_USER_ID = 'local'
export const DEFAULT_MEM0_TIMEOUT_MS = 10_000
const MIN_MEM0_TIMEOUT_MS = 1_000
const MAX_MEM0_TIMEOUT_MS = 60_000

const MAX_TITLE_CHARS = 120
const MAX_CONTENT_CHARS = 16_000
const MAX_TAGS = 12
const MAX_TAG_CHARS = 48
const MAX_ENTRIES_PER_PROFILE = 500
const DEFAULT_SEARCH_LIMIT = 8
const MAX_SEARCH_LIMIT = 30
const MAX_SNIPPET_CHARS = 240
const MAX_ERROR_CHARS = 240
const INDEX_FILE_NAME = 'MEMORY.md'

const PROFILE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/
const ENTRY_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/

export type MemoryQueryOptions = {
  query?: string
  category?: MemoryCategory
  limit?: number
}

export type MemoryScopeResolution = {
  enabled: boolean
  profileId: string
}

export interface MemoryBackend {
  readonly id: MemoryBackendId
  health(): Promise<MemoryHealth>
  list(profileId: string, options?: MemoryQueryOptions): Promise<{ entries: MemoryEntry[]; total: number }>
  get(profileId: string, entryId: string): Promise<MemoryEntry | undefined>
  upsert(profileId: string, input: MemoryEntryInput, source: 'agent' | 'user'): Promise<MemoryEntry>
  remove(profileId: string, entryId: string): Promise<boolean>
  clear(profileId: string): Promise<number>
  close?(): Promise<void>
}

interface SyncSqliteStatement {
  run(...params: unknown[]): unknown
  get(...params: unknown[]): unknown
  all(...params: unknown[]): unknown[]
}

interface SyncSqliteDatabase {
  exec(sql: string): void
  prepare(sql: string): SyncSqliteStatement
  close(): void
}

async function openSyncSqlite(file: string): Promise<SyncSqliteDatabase> {
  if (file !== ':memory:') await mkdir(dirname(file), { recursive: true })
  if (isBunRuntime) {
    const moduleName = 'bun:sqlite'
    const { Database } = await import(moduleName) as {
      Database: new (filename: string, options?: { create?: boolean; readonly?: boolean; strict?: boolean }) => {
        exec(sql: string): void
        query(sql: string): SyncSqliteStatement
        close(): void
      }
    }
    const db = new Database(file, { create: true, strict: false })
    return {
      exec: sql => db.exec(sql),
      prepare: sql => db.query(sql),
      close: () => db.close(),
    }
  }
  const moduleName = 'node:sqlite'
  const { DatabaseSync } = await import(moduleName) as {
    DatabaseSync: new (filename: string) => SyncSqliteDatabase
  }
  return new DatabaseSync(file)
}

export function assertProfileId(profileId: string): string {
  const trimmed = profileId.trim()
  if (!PROFILE_ID_PATTERN.test(trimmed)) {
    throw new Error('Invalid profile ID for memory scope.')
  }
  return trimmed
}

export function assertEntryId(entryId: string): string {
  const trimmed = entryId.trim()
  const upper = trimmed.toUpperCase()
  if (!ENTRY_ID_PATTERN.test(trimmed) || trimmed === '.' || trimmed === '..' || upper === INDEX_FILE_NAME.toUpperCase() || upper === 'MEMORY') {
    throw new Error('Invalid memory entry ID.')
  }
  return trimmed
}

function safeChildPath(root: string, ...segments: string[]): string {
  const base = resolve(root)
  const target = resolve(base, ...segments)
  const rel = relative(base, target)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error('Memory path escapes the storage root.')
  }
  return target
}

function normalizeCategory(value: unknown): MemoryCategory {
  return typeof value === 'string' && (MEMORY_CATEGORIES as readonly string[]).includes(value)
    ? value as MemoryCategory
    : 'note'
}

function normalizeTags(tags?: readonly string[]): string[] {
  if (!Array.isArray(tags)) return []
  const cleaned: string[] = []
  const seen = new Set<string>()
  for (const raw of tags) {
    if (typeof raw !== 'string') continue
    const tag = raw.trim().toLowerCase().replace(/\s+/g, '-').slice(0, MAX_TAG_CHARS)
    if (!tag || seen.has(tag)) continue
    seen.add(tag)
    cleaned.push(tag)
    if (cleaned.length >= MAX_TAGS) break
  }
  return cleaned
}

function normalizeTitle(title: string, fallbackContent: string): string {
  const trimmed = title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_CHARS)
  if (trimmed) return trimmed
  const firstLine = fallbackContent.split(/\r?\n/).find(line => line.trim())?.replace(/^#+\s*/, '').trim() ?? 'Memory'
  return firstLine.slice(0, MAX_TITLE_CHARS) || 'Memory'
}

function normalizeContent(content: string): string {
  const trimmed = content.trim()
  if (!trimmed) throw new Error('Memory content cannot be empty.')
  if (trimmed.length > MAX_CONTENT_CHARS) {
    throw new Error(`Memory content exceeds the ${MAX_CONTENT_CHARS} character limit.`)
  }
  return trimmed
}

function slugifyId(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 44)
  const suffix = randomUUID().slice(0, 8)
  return base ? `${base}-${suffix}` : `mem-${suffix}`
}

function makeSnippet(content: string, query?: string): string {
  const compact = content.replace(/\s+/g, ' ').trim()
  if (compact.length <= MAX_SNIPPET_CHARS) return compact
  if (query) {
    const terms = extractQueryTerms(query)
    const lower = compact.toLowerCase()
    for (const term of terms) {
      const idx = lower.indexOf(term)
      if (idx >= 0) {
        const start = Math.max(0, idx - 60)
        const end = Math.min(compact.length, start + MAX_SNIPPET_CHARS)
        return (start > 0 ? '…' : '') + compact.slice(start, end).trim() + (end < compact.length ? '…' : '')
      }
    }
  }
  return compact.slice(0, MAX_SNIPPET_CHARS - 1).trimEnd() + '…'
}

function extractQueryTerms(query: string): string[] {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return []
  const parts = normalized.match(/[\p{L}\p{N}_-]+/gu) ?? []
  const terms: string[] = []
  const seen = new Set<string>()
  for (const part of parts) {
    if (seen.has(part)) continue
    seen.add(part)
    terms.push(part)
  }
  return terms.slice(0, 16)
}

function buildFtsQuery(query: string): string | undefined {
  const terms = extractQueryTerms(query)
  // FTS5 unicode61 works best for Latin/numeric tokens; keep clean prefix matches.
  const ftsTerms = terms
    .filter(term => /[a-z0-9]/i.test(term))
    .map(term => `"${term.replaceAll('"', '""')}"*`)
  if (!ftsTerms.length) return undefined
  return ftsTerms.join(' OR ')
}

function scoreSubstringMatch(entry: MemoryEntry, query: string): number {
  const raw = query.trim().toLowerCase()
  if (!raw) return 0
  const title = entry.title.toLowerCase()
  const tags = entry.tags.join(' ').toLowerCase()
  const content = entry.content.toLowerCase()
  let score = 0
  if (title.includes(raw)) score += 10
  if (tags.includes(raw)) score += 6
  if (content.includes(raw)) score += 4

  const terms = extractQueryTerms(raw)
  for (const term of terms) {
    if (title.includes(term)) score += 4
    if (tags.includes(term)) score += 2.5
    if (content.includes(term)) score += 1.5
    // Handle contiguous CJK phrases by checking overlapping bigrams when full phrase didn't match.
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(term) && term.length >= 2) {
      let bigramHits = 0
      const total = Math.min(term.length - 1, 12)
      for (let i = 0; i < total; i++) {
        const gram = term.slice(i, i + 2)
        if (title.includes(gram)) bigramHits += 2
        else if (tags.includes(gram)) bigramHits += 1.5
        else if (content.includes(gram)) bigramHits += 1
      }
      if (bigramHits > 0) score += bigramHits / total
    }
  }
  return score
}

export function sanitizeMemoryError(error: unknown, secrets: readonly string[] = []): string {
  let message = error instanceof Error ? error.message : String(error ?? 'Memory operation failed.')
  message = message.replace(/\s+/g, ' ').trim()
  for (const secret of secrets) {
    if (secret && secret.length >= 4) message = message.split(secret).join('[REDACTED]')
  }
  message = message
    .replace(/(?:Bearer|Token)\s+[A-Za-z0-9._~+/=-]+/gi, 'Token [REDACTED]')
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)[^@\s/]+@/gi, '$1[REDACTED]@')
    .replace(/\b(api_?key|token|secret|password|authorization)=([^\s&;]+)/gi, '$1=[REDACTED]')
  if (message.length > MAX_ERROR_CHARS) message = message.slice(0, MAX_ERROR_CHARS - 1) + '…'
  return message || 'Memory operation failed.'
}

export function validateMem0BaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  const parsed = URL.parse(trimmed)
  if (!parsed || !['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Mem0 endpoint must be a valid http(s) URL without credentials, query, or fragment.')
  }
  return parsed.href.replace(/\/+$/, '')
}

function serializeMarkdownEntry(entry: MemoryEntry): string {
  const frontmatter = stringifyYaml({
    id: entry.id,
    title: entry.title,
    category: entry.category,
    tags: entry.tags,
    source: entry.source ?? 'agent',
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  }).trimEnd()
  return `---\n${frontmatter}\n---\n\n${entry.content.trim()}\n`
}

function parseMarkdownEntry(profileId: string, fallbackId: string, raw: string, fallbackTime: number): MemoryEntry {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (!match) {
    const content = raw.trim()
    return {
      id: fallbackId,
      profileId,
      title: normalizeTitle('', content),
      category: 'note',
      content,
      tags: [],
      createdAt: fallbackTime,
      updatedAt: fallbackTime,
      source: 'user',
    }
  }
  let meta: Record<string, unknown> = {}
  try {
    const parsed = parseYaml(match[1])
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) meta = parsed as Record<string, unknown>
  } catch {
    // Fall back to defaults if a user hand-edited malformed YAML frontmatter.
  }
  const content = match[2].trim()
  const createdAt = typeof meta.createdAt === 'number' && Number.isFinite(meta.createdAt) ? meta.createdAt : fallbackTime
  const updatedAt = typeof meta.updatedAt === 'number' && Number.isFinite(meta.updatedAt) ? meta.updatedAt : fallbackTime
  const source = meta.source === 'agent' || meta.source === 'user' || meta.source === 'external' ? meta.source : 'user'
  return {
    id: typeof meta.id === 'string' && ENTRY_ID_PATTERN.test(meta.id) ? meta.id : fallbackId,
    profileId,
    title: normalizeTitle(typeof meta.title === 'string' ? meta.title : '', content),
    category: normalizeCategory(meta.category),
    content,
    tags: normalizeTags(Array.isArray(meta.tags) ? meta.tags.map(String) : []),
    createdAt,
    updatedAt,
    source,
  }
}

function renderIndexMarkdown(profileId: string, entries: readonly MemoryEntry[]): string {
  const lines = [
    `# Memory Index (${profileId})`,
    '',
    '<!-- Auto-generated index maintained by ohmyagent. Individual *.md files are the source of truth. -->',
    '',
  ]
  if (!entries.length) {
    lines.push('_No memories stored yet._', '')
    return lines.join('\n')
  }
  const byCategory = new Map<MemoryCategory, MemoryEntry[]>()
  for (const entry of entries) {
    const bucket = byCategory.get(entry.category) ?? []
    bucket.push(entry)
    byCategory.set(entry.category, bucket)
  }
  for (const category of MEMORY_CATEGORIES) {
    const items = byCategory.get(category)
    if (!items?.length) continue
    lines.push(`## ${category[0].toUpperCase()}${category.slice(1)}`, '')
    for (const item of items) {
      const tags = item.tags.length ? ` [${item.tags.join(', ')}]` : ''
      const preview = makeSnippet(item.content).slice(0, 120)
      lines.push(`- [${item.title}](./${item.id}.md) (\`${item.id}\`)${tags} — ${preview}`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

async function atomicWriteFile(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temp = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, content, { flag: 'wx', mode: 0o600, flush: true })
    await rename(temp, path)
  } finally {
    await rm(temp, { force: true }).catch(() => {})
  }
}

type EntryRow = {
  profile_id: string
  id: string
  title: string
  category: string
  content: string
  tags_json: string
  source: string
  created_at: number
  updated_at: number
  mtime_ms: number
}

function rowToEntry(row: EntryRow): MemoryEntry {
  let tags: string[] = []
  try {
    const parsed = JSON.parse(row.tags_json)
    if (Array.isArray(parsed)) tags = normalizeTags(parsed.map(String))
  } catch {
    tags = []
  }
  const source = row.source === 'agent' || row.source === 'user' || row.source === 'external' ? row.source : 'agent'
  return {
    id: row.id,
    profileId: row.profile_id,
    title: row.title,
    category: normalizeCategory(row.category),
    content: row.content,
    tags,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    source,
  }
}

export class LocalMarkdownMemoryBackend implements MemoryBackend {
  readonly id = 'local' as const
  readonly rootDir: string
  readonly indexFile: string
  private dbPromise?: Promise<SyncSqliteDatabase>
  private closed = false

  constructor(dataDir: string) {
    this.rootDir = resolve(dataDir, 'memories')
    this.indexFile = resolve(dataDir, 'memory-index.sqlite')
  }

  private async db(): Promise<SyncSqliteDatabase> {
    if (this.closed) throw new Error('Local memory index is closed.')
    if (!this.dbPromise) {
      this.dbPromise = (async () => {
        const database = await openSyncSqlite(this.indexFile)
        database.exec(`
          PRAGMA journal_mode = WAL;
          PRAGMA synchronous = NORMAL;
          PRAGMA busy_timeout = 5000;
          CREATE TABLE IF NOT EXISTS memory_entries (
            profile_id TEXT NOT NULL,
            id TEXT NOT NULL,
            title TEXT NOT NULL,
            category TEXT NOT NULL,
            content TEXT NOT NULL,
            tags_json TEXT NOT NULL,
            source TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            mtime_ms REAL NOT NULL,
            PRIMARY KEY (profile_id, id)
          );
          CREATE INDEX IF NOT EXISTS idx_memory_entries_profile_updated
            ON memory_entries (profile_id, updated_at DESC);
          CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
            profile_id UNINDEXED,
            id UNINDEXED,
            title,
            category,
            tags,
            content,
            tokenize = 'unicode61 remove_diacritics 2'
          );
        `)
        return database
      })()
    }
    return this.dbPromise
  }

  private profileDir(profileId: string): string {
    return safeChildPath(this.rootDir, assertProfileId(profileId))
  }

  private entryPath(profileId: string, entryId: string): string {
    return safeChildPath(this.profileDir(profileId), `${assertEntryId(entryId)}.md`)
  }

  private async syncProfile(rawProfileId: string): Promise<void> {
    const profileId = assertProfileId(rawProfileId)
    const dir = this.profileDir(profileId)
    const db = await this.db()

    let files: string[] = []
    try {
      const dirents = await readdir(dir, { withFileTypes: true })
      files = dirents
        .filter(d => d.isFile() && d.name.endsWith('.md') && d.name.toUpperCase() !== INDEX_FILE_NAME.toUpperCase())
        .map(d => d.name)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }

    const existingRows = db.prepare('SELECT id, mtime_ms FROM memory_entries WHERE profile_id = ?').all(profileId) as { id: string; mtime_ms: number }[]
    const indexed = new Map(existingRows.map(row => [row.id, Number(row.mtime_ms)]))
    const onDiskIds = new Set<string>()

    for (const fileName of files) {
      const id = fileName.slice(0, -3)
      if (!ENTRY_ID_PATTERN.test(id)) continue
      onDiskIds.add(id)
      const fullPath = safeChildPath(dir, fileName)
      const info = await stat(fullPath)
      const previousMtime = indexed.get(id)
      if (previousMtime !== undefined && Math.abs(previousMtime - info.mtimeMs) < 0.5) continue
      const raw = await readFile(fullPath, 'utf8')
      const entry = parseMarkdownEntry(profileId, id, raw, Math.round(info.mtimeMs))
      entry.id = id
      this.upsertIndexRow(db, entry, info.mtimeMs)
    }

    for (const id of indexed.keys()) {
      if (!onDiskIds.has(id)) {
        this.deleteIndexRow(db, profileId, id)
      }
    }
  }

  private upsertIndexRow(db: SyncSqliteDatabase, entry: MemoryEntry, mtimeMs: number): void {
    db.prepare(`
      INSERT INTO memory_entries (profile_id, id, title, category, content, tags_json, source, created_at, updated_at, mtime_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(profile_id, id) DO UPDATE SET
        title = excluded.title,
        category = excluded.category,
        content = excluded.content,
        tags_json = excluded.tags_json,
        source = excluded.source,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        mtime_ms = excluded.mtime_ms
    `).run(
      entry.profileId, entry.id, entry.title, entry.category, entry.content,
      JSON.stringify(entry.tags), entry.source ?? 'agent', entry.createdAt, entry.updatedAt, mtimeMs,
    )
    db.prepare('DELETE FROM memory_fts WHERE profile_id = ? AND id = ?').run(entry.profileId, entry.id)
    db.prepare('INSERT INTO memory_fts (profile_id, id, title, category, tags, content) VALUES (?, ?, ?, ?, ?, ?)')
      .run(entry.profileId, entry.id, entry.title, entry.category, entry.tags.join(' '), entry.content)
  }

  private deleteIndexRow(db: SyncSqliteDatabase, profileId: string, id: string): void {
    db.prepare('DELETE FROM memory_entries WHERE profile_id = ? AND id = ?').run(profileId, id)
    db.prepare('DELETE FROM memory_fts WHERE profile_id = ? AND id = ?').run(profileId, id)
  }

  private async rewriteIndexMarkdown(profileId: string): Promise<void> {
    const db = await this.db()
    const rows = db.prepare('SELECT * FROM memory_entries WHERE profile_id = ? ORDER BY updated_at DESC').all(profileId) as EntryRow[]
    const entries = rows.map(rowToEntry)
    const dir = this.profileDir(profileId)
    if (!entries.length) {
      await rm(safeChildPath(dir, INDEX_FILE_NAME), { force: true }).catch(() => {})
      return
    }
    await atomicWriteFile(safeChildPath(dir, INDEX_FILE_NAME), renderIndexMarkdown(profileId, entries))
  }

  async health(): Promise<MemoryHealth> {
    try {
      await mkdir(this.rootDir, { recursive: true, mode: 0o700 })
      const dirents = await readdir(this.rootDir, { withFileTypes: true })
      const profileDirs = dirents.filter(d => d.isDirectory() && PROFILE_ID_PATTERN.test(d.name)).map(d => d.name)
      for (const profileId of profileDirs) {
        await this.syncProfile(profileId)
      }
      const db = await this.db()
      const counts = db.prepare('SELECT profile_id, COUNT(*) AS count FROM memory_entries GROUP BY profile_id').all() as { profile_id: string; count: number }[]
      const profileCounts: Record<string, number> = {}
      let totalEntries = 0
      for (const row of counts) {
        if (!profileDirs.includes(row.profile_id)) {
          await this.syncProfile(row.profile_id)
          continue
        }
        profileCounts[row.profile_id] = Number(row.count)
        totalEntries += Number(row.count)
      }
      return {
        backend: 'local',
        status: 'ready',
        detail: `Local Markdown + SQLite FTS5 (${totalEntries} ${totalEntries === 1 ? 'entry' : 'entries'})`,
        storagePath: this.rootDir,
        totalEntries,
        profileCounts,
      }
    } catch (error) {
      return {
        backend: 'local',
        status: 'error',
        detail: sanitizeMemoryError(error),
        storagePath: this.rootDir,
      }
    }
  }

  async list(rawProfileId: string, options: MemoryQueryOptions = {}): Promise<{ entries: MemoryEntry[]; total: number }> {
    const profileId = assertProfileId(rawProfileId)
    await this.syncProfile(profileId)
    const db = await this.db()
    const limit = Math.max(1, Math.min(options.limit ?? MAX_SEARCH_LIMIT, MAX_ENTRIES_PER_PROFILE))
    const query = options.query?.trim() ?? ''
    const category = options.category

    if (!query) {
      const rows = category
        ? db.prepare('SELECT * FROM memory_entries WHERE profile_id = ? AND category = ? ORDER BY updated_at DESC LIMIT ?').all(profileId, category, limit) as EntryRow[]
        : db.prepare('SELECT * FROM memory_entries WHERE profile_id = ? ORDER BY updated_at DESC LIMIT ?').all(profileId, limit) as EntryRow[]
      const totalRow = category
        ? db.prepare('SELECT COUNT(*) AS count FROM memory_entries WHERE profile_id = ? AND category = ?').get(profileId, category) as { count: number }
        : db.prepare('SELECT COUNT(*) AS count FROM memory_entries WHERE profile_id = ?').get(profileId) as { count: number }
      return {
        entries: rows.map(row => {
          const entry = rowToEntry(row)
          return { ...entry, snippet: makeSnippet(entry.content) }
        }),
        total: Number(totalRow?.count ?? rows.length),
      }
    }

    const scored = new Map<string, { entry: MemoryEntry; score: number }>()
    const ftsQuery = buildFtsQuery(query)
    if (ftsQuery) {
      try {
        const ftsRows = db.prepare(`
          SELECT e.*, -bm25(memory_fts, 3.0, 1.0, 2.0, 1.0) AS rank
          FROM memory_fts
          JOIN memory_entries e
            ON e.profile_id = memory_fts.profile_id AND e.id = memory_fts.id
          WHERE memory_fts MATCH ? AND memory_fts.profile_id = ?
          ${category ? 'AND e.category = ?' : ''}
          ORDER BY rank DESC, e.updated_at DESC
          LIMIT ?
        `).all(...(category ? [ftsQuery, profileId, category, limit * 2] : [ftsQuery, profileId, limit * 2])) as (EntryRow & { rank: number })[]
        for (const row of ftsRows) {
          const entry = rowToEntry(row)
          const bm25Score = Number.isFinite(row.rank) ? Math.max(0.1, Number(row.rank) + 1) : 1
          scored.set(entry.id, { entry, score: bm25Score })
        }
      } catch {
        // Malformed FTS5 token falls back cleanly to substring/CJK scoring below.
      }
    }

    // Hybrid substring + CJK scoring so non-whitespace languages and exact identifiers always match.
    const allRows = category
      ? db.prepare('SELECT * FROM memory_entries WHERE profile_id = ? AND category = ? ORDER BY updated_at DESC').all(profileId, category) as EntryRow[]
      : db.prepare('SELECT * FROM memory_entries WHERE profile_id = ? ORDER BY updated_at DESC').all(profileId) as EntryRow[]
    for (const row of allRows) {
      const entry = rowToEntry(row)
      const subScore = scoreSubstringMatch(entry, query)
      if (subScore <= 0) continue
      const existing = scored.get(entry.id)
      if (existing) existing.score += subScore
      else scored.set(entry.id, { entry, score: subScore })
    }

    const sorted = [...scored.values()]
      .sort((a, b) => b.score - a.score || b.entry.updatedAt - a.entry.updatedAt)
    const sliced = sorted.slice(0, limit).map(({ entry, score }) => ({
      ...entry,
      snippet: makeSnippet(entry.content, query),
      score: Number(score.toFixed(3)),
    }))
    return { entries: sliced, total: sorted.length }
  }

  async get(rawProfileId: string, rawEntryId: string): Promise<MemoryEntry | undefined> {
    const profileId = assertProfileId(rawProfileId)
    const entryId = assertEntryId(rawEntryId)
    await this.syncProfile(profileId)
    const db = await this.db()
    const row = db.prepare('SELECT * FROM memory_entries WHERE profile_id = ? AND id = ?').get(profileId, entryId) as EntryRow | undefined
    return row ? rowToEntry(row) : undefined
  }

  async upsert(rawProfileId: string, input: MemoryEntryInput, source: 'agent' | 'user'): Promise<MemoryEntry> {
    const profileId = assertProfileId(rawProfileId)
    await this.syncProfile(profileId)
    const db = await this.db()

    const content = normalizeContent(input.content)
    const title = normalizeTitle(input.title, content)
    const category = normalizeCategory(input.category)
    const tags = normalizeTags(input.tags)
    const now = Date.now()

    let id: string
    let existing: MemoryEntry | undefined
    if (input.id?.trim()) {
      id = assertEntryId(input.id)
      existing = await this.get(profileId, id)
    } else {
      // Deduplicate by exact case-insensitive title within the same profile so updates don't spam duplicates.
      const match = db.prepare('SELECT * FROM memory_entries WHERE profile_id = ? AND lower(title) = lower(?) LIMIT 1')
        .get(profileId, title) as EntryRow | undefined
      if (match) {
        existing = rowToEntry(match)
        id = existing.id
      } else {
        const countRow = db.prepare('SELECT COUNT(*) AS count FROM memory_entries WHERE profile_id = ?').get(profileId) as { count: number }
        if (Number(countRow?.count ?? 0) >= MAX_ENTRIES_PER_PROFILE) {
          throw new Error(`This profile reached the maximum of ${MAX_ENTRIES_PER_PROFILE} memory entries. Delete outdated memories first.`)
        }
        id = slugifyId(title)
      }
    }

    const entry: MemoryEntry = {
      id,
      profileId,
      title,
      category,
      content,
      tags,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      source,
    }

    const filePath = this.entryPath(profileId, id)
    await atomicWriteFile(filePath, serializeMarkdownEntry(entry))
    const info = await stat(filePath)
    this.upsertIndexRow(db, entry, info.mtimeMs)
    await this.rewriteIndexMarkdown(profileId)
    return entry
  }

  async remove(rawProfileId: string, rawEntryId: string): Promise<boolean> {
    const profileId = assertProfileId(rawProfileId)
    const entryId = assertEntryId(rawEntryId)
    await this.syncProfile(profileId)
    const existing = await this.get(profileId, entryId)
    if (!existing) return false
    const filePath = this.entryPath(profileId, entryId)
    await rm(filePath, { force: true })
    const db = await this.db()
    this.deleteIndexRow(db, profileId, entryId)
    await this.rewriteIndexMarkdown(profileId)
    return true
  }

  async clear(rawProfileId: string): Promise<number> {
    const profileId = assertProfileId(rawProfileId)
    await this.syncProfile(profileId)
    const db = await this.db()
    const countRow = db.prepare('SELECT COUNT(*) AS count FROM memory_entries WHERE profile_id = ?').get(profileId) as { count: number }
    const removed = Number(countRow?.count ?? 0)
    await rm(this.profileDir(profileId), { recursive: true, force: true })
    db.prepare('DELETE FROM memory_entries WHERE profile_id = ?').run(profileId)
    db.prepare('DELETE FROM memory_fts WHERE profile_id = ?').run(profileId)
    return removed
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    const pending = this.dbPromise
    this.dbPromise = undefined
    if (pending) {
      try {
        const database = await pending
        database.close()
      } catch {
        // Ignore close errors during shutdown.
      }
    }
  }
}

type Mem0Config = {
  baseUrl: string
  userId: string
  timeoutMs: number
  apiKey?: string
}

type Mem0Record = {
  id?: string
  memory?: string
  text?: string
  content?: string
  metadata?: Record<string, unknown>
  agent_id?: string
  created_at?: string | number
  updated_at?: string | number
  score?: number
}

function parseMem0Timestamp(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value > 1e12 ? value : value * 1000
  if (typeof value === 'string') {
    const ms = Date.parse(value)
    if (Number.isFinite(ms)) return ms
  }
  return fallback
}

function mem0AgentId(profileId: string): string {
  return `ohmyagent:${assertProfileId(profileId)}`
}

function mem0RecordToEntry(profileId: string, record: Mem0Record, query?: string): MemoryEntry | undefined {
  const id = typeof record.id === 'string' && record.id.trim() ? record.id.trim() : undefined
  const content = (record.memory ?? record.text ?? record.content ?? '').trim()
  if (!id || !content) return undefined
  const meta = record.metadata ?? {}
  const now = Date.now()
  const title = normalizeTitle(typeof meta.title === 'string' ? meta.title : '', content)
  const category = normalizeCategory(meta.category)
  const tags = normalizeTags(Array.isArray(meta.tags) ? meta.tags.map(String) : [])
  const createdAt = parseMem0Timestamp(record.created_at, now)
  const updatedAt = parseMem0Timestamp(record.updated_at, createdAt)
  return {
    id,
    profileId,
    title,
    category,
    content,
    tags,
    createdAt,
    updatedAt,
    source: meta.source === 'user' || meta.source === 'agent' ? meta.source : 'external',
    snippet: makeSnippet(content, query),
    ...(typeof record.score === 'number' && Number.isFinite(record.score) ? { score: Number(record.score.toFixed(3)) } : {}),
  }
}

function extractMem0Records(payload: unknown): Mem0Record[] {
  if (Array.isArray(payload)) return payload as Mem0Record[]
  if (payload && typeof payload === 'object') {
    const objPayload = payload as Record<string, unknown>
    if (Array.isArray(objPayload.results)) return objPayload.results as Mem0Record[]
    if (Array.isArray(objPayload.memories)) return objPayload.memories as Mem0Record[]
    if (Array.isArray(objPayload.data)) return objPayload.data as Mem0Record[]
    if (typeof objPayload.id === 'string') return [objPayload as Mem0Record]
  }
  return []
}

export class Mem0MemoryBackend implements MemoryBackend {
  readonly id = 'mem0' as const
  private readonly getConfig: () => Mem0Config

  constructor(getConfig: () => Mem0Config) {
    this.getConfig = getConfig
  }

  private secrets(): string[] {
    const key = this.getConfig().apiKey
    return key ? [key] : []
  }

  private async request(method: string, path: string, body?: unknown): Promise<unknown> {
    const config = this.getConfig()
    const baseUrl = validateMem0BaseUrl(config.baseUrl)
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (config.apiKey) headers.Authorization = `Token ${config.apiKey}`
    const url = `${baseUrl}${path}`
    try {
      const response = await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(config.timeoutMs),
      })
      const text = await response.text()
      let data: unknown = undefined
      if (text) {
        try { data = JSON.parse(text) } catch { data = text }
      }
      if (!response.ok) {
        const detail = typeof data === 'object' && data !== null && 'detail' in data
          ? String((data as { detail: unknown }).detail)
          : typeof data === 'object' && data !== null && 'error' in data
            ? String((data as { error: unknown }).error)
            : typeof data === 'string' && data ? data : response.statusText
        throw new Error(`Mem0 returned HTTP ${response.status}: ${detail}`)
      }
      return data
    } catch (error) {
      throw new Error(sanitizeMemoryError(error, this.secrets()))
    }
  }

  async health(): Promise<MemoryHealth> {
    const config = this.getConfig()
    let baseUrl: string
    try {
      baseUrl = validateMem0BaseUrl(config.baseUrl)
    } catch (error) {
      return { backend: 'mem0', status: 'error', detail: sanitizeMemoryError(error, this.secrets()) }
    }
    if (baseUrl === DEFAULT_MEM0_BASE_URL && !config.apiKey) {
      return {
        backend: 'mem0',
        status: 'unconfigured',
        detail: 'Add a Mem0 API key or point Base URL to a local OpenMemory / self-hosted Mem0 server.',
      }
    }
    try {
      const params = new URLSearchParams({
        user_id: config.userId,
        agent_id: mem0AgentId(DEFAULT_PROFILE_ID),
        limit: '1',
      })
      await this.request('GET', `/v1/memories/?${params.toString()}`)
      return {
        backend: 'mem0',
        status: 'ready',
        detail: `Connected to Mem0 API (${baseUrl})`,
      }
    } catch (error) {
      return {
        backend: 'mem0',
        status: 'error',
        detail: sanitizeMemoryError(error, this.secrets()),
      }
    }
  }

  async list(rawProfileId: string, options: MemoryQueryOptions = {}): Promise<{ entries: MemoryEntry[]; total: number }> {
    const profileId = assertProfileId(rawProfileId)
    const config = this.getConfig()
    const agentId = mem0AgentId(profileId)
    const limit = Math.max(1, Math.min(options.limit ?? MAX_SEARCH_LIMIT, 100))
    const query = options.query?.trim() ?? ''

    let payload: unknown
    if (query) {
      payload = await this.request('POST', '/v1/memories/search/', {
        query,
        user_id: config.userId,
        agent_id: agentId,
        limit,
      })
    } else {
      const params = new URLSearchParams({
        user_id: config.userId,
        agent_id: agentId,
        limit: String(limit),
      })
      payload = await this.request('GET', `/v1/memories/?${params.toString()}`)
    }

    const records = extractMem0Records(payload)
      .filter(record => !record.agent_id || record.agent_id === agentId)
    const entries = records
      .map(record => mem0RecordToEntry(profileId, record, query))
      .filter((entry): entry is MemoryEntry => entry !== undefined)
      .filter(entry => !options.category || entry.category === options.category)
    return { entries, total: entries.length }
  }

  async get(rawProfileId: string, rawEntryId: string): Promise<MemoryEntry | undefined> {
    const profileId = assertProfileId(rawProfileId)
    const entryId = rawEntryId.trim()
    if (!entryId || /[/?#\\]/.test(entryId)) throw new Error('Invalid memory entry ID.')
    const agentId = mem0AgentId(profileId)
    try {
      const payload = await this.request('GET', `/v1/memories/${encodeURIComponent(entryId)}/`)
      const [record] = extractMem0Records(payload)
      if (!record) return undefined
      if (record.agent_id && record.agent_id !== agentId) return undefined
      const metaProfile = record.metadata?.ohmyagent_profile_id
      if (typeof metaProfile === 'string' && metaProfile !== profileId) return undefined
      return mem0RecordToEntry(profileId, record)
    } catch (error) {
      const msg = sanitizeMemoryError(error, this.secrets())
      if (/HTTP 404\b/.test(msg)) return undefined
      throw new Error(msg)
    }
  }

  async upsert(rawProfileId: string, input: MemoryEntryInput, source: 'agent' | 'user'): Promise<MemoryEntry> {
    const profileId = assertProfileId(rawProfileId)
    const config = this.getConfig()
    const content = normalizeContent(input.content)
    const title = normalizeTitle(input.title, content)
    const category = normalizeCategory(input.category)
    const tags = normalizeTags(input.tags)
    const agentId = mem0AgentId(profileId)
    const metadata = {
      title,
      category,
      tags,
      source,
      ohmyagent_profile_id: profileId,
    }

    if (input.id?.trim()) {
      const entryId = input.id.trim()
      if (/[/?#\\]/.test(entryId)) throw new Error('Invalid memory entry ID.')
      const owned = await this.get(profileId, entryId)
      if (!owned) throw new Error('Memory entry not found for this profile.')
      const payload = await this.request('PUT', `/v1/memories/${encodeURIComponent(entryId)}/`, {
        text: content,
        metadata,
      })
      const [record] = extractMem0Records(payload)
      return (record && mem0RecordToEntry(profileId, { ...record, id: record.id ?? entryId, memory: record.memory ?? content, metadata })) ?? {
        ...owned,
        title,
        category,
        content,
        tags,
        updatedAt: Date.now(),
        source,
      }
    }

    const payload = await this.request('POST', '/v1/memories/', {
      messages: [{ role: 'user', content: `[${category}] ${title}: ${content}` }],
      user_id: config.userId,
      agent_id: agentId,
      metadata,
    })
    const [record] = extractMem0Records(payload)
    const now = Date.now()
    if (record) {
      const entry = mem0RecordToEntry(profileId, { ...record, metadata: { ...metadata, ...record.metadata } })
      if (entry) return entry
    }
    return {
      id: randomUUID(),
      profileId,
      title,
      category,
      content,
      tags,
      createdAt: now,
      updatedAt: now,
      source,
    }
  }

  async remove(rawProfileId: string, rawEntryId: string): Promise<boolean> {
    const profileId = assertProfileId(rawProfileId)
    const entryId = rawEntryId.trim()
    if (!entryId || /[/?#\\]/.test(entryId)) throw new Error('Invalid memory entry ID.')
    const owned = await this.get(profileId, entryId)
    if (!owned) return false
    await this.request('DELETE', `/v1/memories/${encodeURIComponent(entryId)}/`)
    return true
  }

  async clear(rawProfileId: string): Promise<number> {
    const profileId = assertProfileId(rawProfileId)
    const config = this.getConfig()
    const listed = await this.list(profileId, { limit: 100 })
    const params = new URLSearchParams({
      user_id: config.userId,
      agent_id: mem0AgentId(profileId),
    })
    await this.request('DELETE', `/v1/memories/?${params.toString()}`)
    return listed.total
  }
}

function readStoredSettings(store: PreferenceStore): StoredMemorySettings {
  const raw = store.read().memory
  const backend: MemoryBackendId = raw?.backend && (MEMORY_BACKENDS as readonly string[]).includes(raw.backend)
    ? raw.backend
    : 'local'
  return {
    backend,
    mem0BaseUrl: raw?.mem0BaseUrl || DEFAULT_MEM0_BASE_URL,
    mem0UserId: raw?.mem0UserId || DEFAULT_MEM0_USER_ID,
    mem0TimeoutMs: clampTimeout(raw?.mem0TimeoutMs),
    mem0ApiKey: raw?.mem0ApiKey,
  }
}

function clampTimeout(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_MEM0_TIMEOUT_MS
  return Math.max(MIN_MEM0_TIMEOUT_MS, Math.min(Math.round(value), MAX_MEM0_TIMEOUT_MS))
}

function toPublicSettings(stored: StoredMemorySettings): MemoryBackendSettings {
  return {
    backend: stored.backend,
    mem0BaseUrl: stored.mem0BaseUrl || DEFAULT_MEM0_BASE_URL,
    mem0UserId: stored.mem0UserId || DEFAULT_MEM0_USER_ID,
    mem0TimeoutMs: clampTimeout(stored.mem0TimeoutMs),
    mem0ApiKeyConfigured: Boolean(stored.mem0ApiKey),
  }
}

const categorySchema = union([
  lit('preference'),
  lit('fact'),
  lit('project'),
  lit('procedure'),
  lit('note'),
], { description: 'Memory category: preference, fact, project, procedure, or note.' })

export function manageMemory(
  dataDir: string,
  store: PreferenceStore,
  resolveScope: (conversationId: ConversationId, context: Context) => Promise<MemoryScopeResolution>,
) {
  const local = new LocalMarkdownMemoryBackend(dataDir)
  const mem0 = new Mem0MemoryBackend(() => {
    const stored = readStoredSettings(store)
    return {
      baseUrl: stored.mem0BaseUrl || DEFAULT_MEM0_BASE_URL,
      userId: stored.mem0UserId || DEFAULT_MEM0_USER_ID,
      timeoutMs: clampTimeout(stored.mem0TimeoutMs),
      apiKey: stored.mem0ApiKey,
    }
  })

  function activeBackend(): MemoryBackend {
    return readStoredSettings(store).backend === 'mem0' ? mem0 : local
  }

  function buildTools() {
    const searchTool = defineTool({
      name: 'search_memory',
      description: 'Search or browse persistent memories for the active agent profile. Returns compact memory cards (id, title, category, tags, snippet); call read_memory(id) for full details.',
      parameters: obj({
        query: opt(str({ description: 'Keywords or phrase to search. Omit or leave empty to list recent memories.' })),
        category: opt(categorySchema),
        limit: opt(int({ description: `Maximum entries to return (1-${MAX_SEARCH_LIMIT}, default ${DEFAULT_SEARCH_LIMIT}).` })),
      }),
      replay: 'safe',
      execute: async ({ query, category, limit }, api, context) => {
        const scope = await resolveScope(api.conversationId, context)
        if (!scope.enabled) {
          return { isError: true, output: [{ type: 'text', text: 'Persistent memory is disabled for this agent profile.' }] }
        }
        try {
          const backend = activeBackend()
          const max = Math.max(1, Math.min(limit ?? DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT))
          const { entries, total } = await backend.list(scope.profileId, { query, category, limit: max })
          if (!entries.length) {
            return { output: [{ type: 'text', text: query ? `No memories matched "${query}".` : 'No memories stored for this profile yet.' }] }
          }
          const lines = entries.map(entry => {
            const tags = entry.tags.length ? ` [${entry.tags.join(', ')}]` : ''
            return `- (${entry.id}) [${entry.category}] ${entry.title}${tags}\n  ${entry.snippet ?? makeSnippet(entry.content, query)}`
          })
          const header = `Found ${entries.length} of ${total} memories (${backend.id} backend):`
          return { output: [{ type: 'text', text: `${header}\n${lines.join('\n')}` }] }
        } catch (error) {
          return { isError: true, output: [{ type: 'text', text: `Memory search failed: ${sanitizeMemoryError(error)}` }] }
        }
      },
    })

    const readTool = defineTool({
      name: 'read_memory',
      description: 'Read the full content and metadata of a specific persistent memory entry by its id.',
      parameters: obj({
        id: str({ description: 'The memory entry id returned by search_memory or save_memory.' }),
      }),
      replay: 'safe',
      execute: async ({ id }, api, context) => {
        const scope = await resolveScope(api.conversationId, context)
        if (!scope.enabled) {
          return { isError: true, output: [{ type: 'text', text: 'Persistent memory is disabled for this agent profile.' }] }
        }
        try {
          const entry = await activeBackend().get(scope.profileId, id)
          if (!entry) {
            return { isError: true, output: [{ type: 'text', text: `Memory "${id}" was not found for this profile.` }] }
          }
          const tags = entry.tags.length ? entry.tags.join(', ') : 'none'
          const text = [
            `# ${entry.title}`,
            `id: ${entry.id}`,
            `category: ${entry.category}`,
            `tags: ${tags}`,
            `updatedAt: ${new Date(entry.updatedAt).toISOString()}`,
            '',
            entry.content,
          ].join('\n')
          return { output: [{ type: 'text', text }] }
        } catch (error) {
          return { isError: true, output: [{ type: 'text', text: `Memory read failed: ${sanitizeMemoryError(error)}` }] }
        }
      },
    })

    const saveTool = defineTool({
      name: 'save_memory',
      description: 'Create or update a durable persistent memory entry for the active agent profile. Store stable preferences, project conventions, facts, or decisions; never store secrets, tokens, or ephemeral chatter.',
      parameters: obj({
        id: opt(str({ description: 'Existing memory id to update. Omit to create a new entry (or update an entry with the same title).' })),
        title: str({ description: 'Short descriptive title for this memory.' }),
        category: opt(categorySchema),
        content: str({ description: 'Concise, durable Markdown content to remember across chats.' }),
        tags: opt(arr(str(), { description: 'Optional lowercase tags for retrieval.' })),
      }),
      replay: 'unsafe',
      execute: async ({ id, title, category, content, tags }, api, context) => {
        const scope = await resolveScope(api.conversationId, context)
        if (!scope.enabled) {
          return { isError: true, output: [{ type: 'text', text: 'Persistent memory is disabled for this agent profile.' }] }
        }
        try {
          const saved = await activeBackend().upsert(scope.profileId, {
            id,
            title,
            category: category ?? 'note',
            content,
            tags,
          }, 'agent')
          return {
            output: [{
              type: 'text',
              text: `Saved memory "${saved.title}" (id: ${saved.id}, category: ${saved.category}).`,
            }],
          }
        } catch (error) {
          return { isError: true, output: [{ type: 'text', text: `Memory save failed: ${sanitizeMemoryError(error)}` }] }
        }
      },
    })

    const deleteTool = defineTool({
      name: 'delete_memory',
      description: 'Delete an outdated or incorrect persistent memory entry by its id for the active agent profile.',
      parameters: obj({
        id: str({ description: 'The memory entry id to delete.' }),
      }),
      replay: 'unsafe',
      execute: async ({ id }, api, context) => {
        const scope = await resolveScope(api.conversationId, context)
        if (!scope.enabled) {
          return { isError: true, output: [{ type: 'text', text: 'Persistent memory is disabled for this agent profile.' }] }
        }
        try {
          const deleted = await activeBackend().remove(scope.profileId, id)
          if (!deleted) {
            return { isError: true, output: [{ type: 'text', text: `Memory "${id}" was not found for this profile.` }] }
          }
          return { output: [{ type: 'text', text: `Deleted memory "${id}".` }] }
        } catch (error) {
          return { isError: true, output: [{ type: 'text', text: `Memory delete failed: ${sanitizeMemoryError(error)}` }] }
        }
      },
    })

    return [searchTool, readTool, saveTool, deleteTool]
  }

  const tools = buildTools()
  const directExtension = defineExtension({ name: 'app-memory', tools })
  const deferredExtension = defineExtension({
    name: 'app-memory-deferred',
    tools: tools.map(tool => ({ ...tool, deferred: true })),
  })

  return {
    directExtension,
    deferredExtension,
    async settings() {
      const stored = readStoredSettings(store)
      const health = await activeBackend().health()
      return { settings: toPublicSettings(stored), health }
    },
    async saveSettings(input: MemoryBackendSettingsInput) {
      const baseUrl = input.mem0BaseUrl !== undefined ? validateMem0BaseUrl(input.mem0BaseUrl) : undefined
      const stored = await store.update(draft => {
        const current = draft.memory ?? { backend: 'local' as const }
        const next: StoredMemorySettings = {
          backend: input.backend,
          mem0BaseUrl: baseUrl ?? current.mem0BaseUrl ?? DEFAULT_MEM0_BASE_URL,
          mem0UserId: input.mem0UserId !== undefined ? (input.mem0UserId.trim() || DEFAULT_MEM0_USER_ID) : (current.mem0UserId ?? DEFAULT_MEM0_USER_ID),
          mem0TimeoutMs: input.mem0TimeoutMs !== undefined ? clampTimeout(input.mem0TimeoutMs) : clampTimeout(current.mem0TimeoutMs),
          mem0ApiKey: input.clearMem0ApiKey
            ? undefined
            : input.mem0ApiKey !== undefined && input.mem0ApiKey.trim() !== ''
              ? input.mem0ApiKey.trim()
              : current.mem0ApiKey,
        }
        draft.memory = next
        return next
      })
      const health = await activeBackend().health()
      return { settings: toPublicSettings(stored), health }
    },
    async testConnection(candidate?: MemoryBackendSettingsInput): Promise<MemoryHealth> {
      if (!candidate) return activeBackend().health()
      if (candidate.backend === 'local') return local.health()
      const current = readStoredSettings(store)
      const apiKey = candidate.clearMem0ApiKey
        ? undefined
        : candidate.mem0ApiKey?.trim() || current.mem0ApiKey
      const probe = new Mem0MemoryBackend(() => ({
        baseUrl: candidate.mem0BaseUrl?.trim() || current.mem0BaseUrl || DEFAULT_MEM0_BASE_URL,
        userId: candidate.mem0UserId?.trim() || current.mem0UserId || DEFAULT_MEM0_USER_ID,
        timeoutMs: clampTimeout(candidate.mem0TimeoutMs ?? current.mem0TimeoutMs),
        apiKey,
      }))
      return probe.health()
    },
    async listEntries(profileId: string, options?: MemoryQueryOptions): Promise<MemoryListResponse> {
      const backend = activeBackend()
      try {
        const { entries, total } = await backend.list(profileId, options)
        return { profileId: assertProfileId(profileId), backend: backend.id, entries, total }
      } catch (error) {
        return {
          profileId: assertProfileId(profileId),
          backend: backend.id,
          entries: [],
          total: 0,
          issue: sanitizeMemoryError(error),
        }
      }
    },
    async saveEntry(profileId: string, input: MemoryEntryInput): Promise<MemoryEntry> {
      return activeBackend().upsert(profileId, input, 'user')
    },
    async deleteEntry(profileId: string, entryId: string): Promise<boolean> {
      return activeBackend().remove(profileId, entryId)
    },
    async clearProfile(profileId: string): Promise<number> {
      return activeBackend().clear(profileId)
    },
    async close(): Promise<void> {
      await local.close()
    },
  }
}

export type MemoryManager = ReturnType<typeof manageMemory>
