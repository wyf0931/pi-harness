import { createHash } from 'node:crypto'
import { readFile, readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, normalize, relative, sep } from 'node:path'
import { isMap, parseDocument } from 'yaml'
import { DEFAULT_SKILL_DISCOVERY } from '../../packages/protocol/index.ts'
import type { SkillDiscoveryDirectories, SkillDiscoveryPolicy } from '../../packages/protocol/index.ts'
import type { PreferenceStore } from '../../packages/pi-adapter/preferences.ts'
import { normalizeRegistries } from './skill-registry.ts'

export type DiscoveredSkill = {
  id: string
  name: string
  description: string
  source: string
  content: string
  directory: string
}

type WatchedDir = {
  path: string
  exists: boolean
  mtimeNs: bigint
  ctimeNs: bigint
  ino: bigint
}

type WatchedFile = {
  path: string
  mtimeNs: bigint
  ctimeNs: bigint
  size: bigint
  ino: bigint
}

type SkillCacheEntry = {
  cachedAt: number
  resolvedRootPaths: (string | undefined)[]
  watchedDirs: WatchedDir[]
  watchedFiles: WatchedFile[]
  skills: DiscoveredSkill[]
}

const SKILL_CACHE_TTL_MS = 15_000
const SKILL_CACHE_MAX_ENTRIES = 32
const skillCache = new Map<string, SkillCacheEntry>()
let cacheHits = 0
let cacheMisses = 0

export function clearSkillDiscoveryCache() {
  skillCache.clear()
}

export function getSkillDiscoveryCacheStats() {
  return { hits: cacheHits, misses: cacheMisses, size: skillCache.size }
}

async function statDirFingerprint(dirPath: string): Promise<WatchedDir> {
  try {
    const info = await stat(dirPath, { bigint: true })
    return { path: dirPath, exists: info.isDirectory(), mtimeNs: info.mtimeNs, ctimeNs: info.ctimeNs, ino: info.ino }
  } catch {
    return { path: dirPath, exists: false, mtimeNs: 0n, ctimeNs: 0n, ino: 0n }
  }
}

async function statFileFingerprint(filePath: string): Promise<WatchedFile | undefined> {
  try {
    const info = await stat(filePath, { bigint: true })
    if (!info.isFile()) return undefined
    return { path: filePath, mtimeNs: info.mtimeNs, ctimeNs: info.ctimeNs, size: info.size, ino: info.ino }
  } catch {
    return undefined
  }
}

async function isCacheEntryFresh(
  entry: SkillCacheEntry,
  roots: readonly { source: string; path: string }[],
  now: number,
): Promise<boolean> {
  if (now - entry.cachedAt > SKILL_CACHE_TTL_MS) return false
  if (entry.resolvedRootPaths.length !== roots.length) return false

  const resolvedNow = await Promise.all(roots.map(root => realpath(root.path).catch(() => undefined)))
  for (let i = 0; i < roots.length; i++) {
    if (resolvedNow[i] !== entry.resolvedRootPaths[i]) return false
  }

  const [dirChecks, fileChecks] = await Promise.all([
    Promise.all(entry.watchedDirs.map(async expected => {
      const actual = await statDirFingerprint(expected.path)
      return actual.exists === expected.exists
        && actual.mtimeNs === expected.mtimeNs
        && actual.ctimeNs === expected.ctimeNs
        && actual.ino === expected.ino
    })),
    Promise.all(entry.watchedFiles.map(async expected => {
      const actual = await statFileFingerprint(expected.path)
      return actual !== undefined
        && actual.mtimeNs === expected.mtimeNs
        && actual.ctimeNs === expected.ctimeNs
        && actual.size === expected.size
        && actual.ino === expected.ino
    })),
  ])

  return dirChecks.every(Boolean) && fileChecks.every(Boolean)
}

function skillMetadata(content: string): { name?: string; description?: string } {
  const frontmatter = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)(?<=\n)---[ \t]*(?:\r?\n|$)/.exec(content)?.[1]
  if (!frontmatter) return {}
  const document = parseDocument(frontmatter)
  if (document.errors.length || !isMap(document.contents)) return {}
  const name: unknown = document.get('name')
  const description: unknown = document.get('description')
  return {
    name: typeof name === 'string' ? name.trim() : undefined,
    description: typeof description === 'string' ? description.trim() : undefined,
  }
}

function piSkillsDirectory() {
  return join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.pi', 'agent'), 'skills')
}

export function manageSkillDiscovery(store: PreferenceStore) {
  const settings = (): SkillDiscoveryPolicy => {
    const saved = store.read().skillDiscovery
    return {
      ...DEFAULT_SKILL_DISCOVERY,
      ...saved,
      installTarget: saved?.installTarget === 'agents-workspace' ? 'agents-workspace' : 'agents-user',
      registries: normalizeRegistries(saved?.registries),
    }
  }
  return {
    settings,
    directories: (): SkillDiscoveryDirectories => ({
      piHome: process.env.PI_CODING_AGENT_DIR ? piSkillsDirectory() : '~/.pi/agent/skills',
      agentsUser: join(homedir(), '.agents', 'skills'),
      separator: sep,
    }),
    list: (workspace?: string) => listSkills(workspace, settings()),
    hiddenIds: () => new Set(store.read().hiddenSkillIds ?? []),
    async setHidden(id: string, hidden: boolean) {
      await store.update(draft => {
        const current = new Set(draft.hiddenSkillIds ?? [])
        if (hidden) current.add(id)
        else current.delete(id)
        draft.hiddenSkillIds = [...current]
      })
      return { id, hidden }
    },
    async save(policy: SkillDiscoveryPolicy) {
      const userPaths = policy.userPaths.map(path => path.startsWith('~/') ? join(homedir(), path.slice(2)) : path)
      if (userPaths.some(path => !isAbsolute(path))) throw new Error('User skill directories must be absolute or start with ~/.')
      if (policy.workspacePaths.some(path => isAbsolute(path) || /^[A-Za-z]:/.test(path)
        || path.split(/[\\/]/).includes('..') || normalize(path) === '.')) {
        throw new Error('Workspace skill directories must be subdirectories relative to the workspace.')
      }
      const registries = normalizeRegistries(policy.registries)
      const installTarget = policy.installTarget === 'agents-workspace' ? 'agents-workspace' : 'agents-user'
      const saved = await store.update(draft => {
        const next: SkillDiscoveryPolicy = {
          includePiHome: policy.includePiHome,
          userPaths: [...new Set(userPaths.map(normalize))],
          workspacePaths: [...new Set(policy.workspacePaths.map(normalize))],
          installTarget,
          registries,
        }
        draft.skillDiscovery = next
        return next
      })
      clearSkillDiscoveryCache()
      return saved
    },
  }
}

export async function listSkills(workspace?: string, policy: SkillDiscoveryPolicy = DEFAULT_SKILL_DISCOVERY) {
  const workspaceRoot = workspace ? await realpath(workspace).catch(() => undefined) : undefined
  const roots = [
    ...(policy.includePiHome ? [{ source: 'Pi', path: piSkillsDirectory() }] : []),
    ...policy.userPaths.map(path => ({ source: 'User', path })),
    ...(workspaceRoot ? policy.workspacePaths.map(path => ({ source: 'Workspace', path: join(workspaceRoot, path) })) : []),
  ]

  const cacheKey = JSON.stringify({
    workspaceRoot: workspaceRoot ?? '',
    roots: roots.map(r => `${r.source}:${r.path}`),
  })
  const now = Date.now()
  const cached = skillCache.get(cacheKey)
  if (cached && await isCacheEntryFresh(cached, roots, now)) {
    cacheHits += 1
    // Refresh LRU order.
    skillCache.delete(cacheKey)
    skillCache.set(cacheKey, cached)
    return cached.skills.map(skill => ({ ...skill }))
  }
  cacheMisses += 1

  const resolvedRootPaths: (string | undefined)[] = []
  const watchedDirs: WatchedDir[] = []
  const watchedFiles: WatchedFile[] = []
  const result = new Map<string, DiscoveredSkill>()

  for (const { source, path } of roots) {
    const folder = await realpath(path).catch(() => undefined)
    resolvedRootPaths.push(folder)
    if (!folder) {
      watchedDirs.push(await statDirFingerprint(path))
      continue
    }
    if (source === 'Workspace' && workspaceRoot) {
      const local = relative(workspaceRoot, folder)
      if (!local || isAbsolute(local) || local.split(sep)[0] === '..') continue
    }
    watchedDirs.push(await statDirFingerprint(folder))
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
    for (const entry of entries.slice(0, 300)) {
      const isMarkdownFile = entry.isFile() && entry.name.endsWith('.md')
      if (!isMarkdownFile) {
        const entryPath = join(folder, entry.name)
        const dirFp = await statDirFingerprint(entryPath)
        if (dirFp.exists) watchedDirs.push(dirFp)
      }
      const candidate = isMarkdownFile ? join(folder, entry.name) : join(folder, entry.name, 'SKILL.md')
      const file = await realpath(candidate).catch(() => undefined)
      if (!file || !file.startsWith(folder + sep)) continue
      const fileFp = await statFileFingerprint(file)
      if (!fileFp || fileFp.size > 50_000n) continue
      watchedFiles.push(fileFp)
      const content = await readFile(file, 'utf8').catch(() => '')
      if (!content) continue
      const metadata = skillMetadata(content)
      const name = metadata.name || entry.name.replace(/\.md$/, '')
      const description = metadata.description ?? ''
      const directory = isMarkdownFile ? folder : join(folder, entry.name)
      result.set(name, { id: createHash('sha256').update(file).digest('hex').slice(0, 24), name, description, source, content, directory })
    }
  }

  const skills = [...result.values()].sort((a, b) => a.name.localeCompare(b.name))
  if (skillCache.size >= SKILL_CACHE_MAX_ENTRIES) {
    const oldestKey = skillCache.keys().next().value
    if (oldestKey !== undefined) skillCache.delete(oldestKey)
  }
  skillCache.set(cacheKey, {
    cachedAt: Date.now(),
    resolvedRootPaths,
    watchedDirs,
    watchedFiles,
    skills,
  })
  return skills.map(skill => ({ ...skill }))
}
