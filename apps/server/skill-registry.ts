import { execFile } from 'node:child_process'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import officialSkillsJson from '../../registry/skills.json' with { type: 'json' }
import { DEFAULT_SKILL_REGISTRIES } from '../../packages/protocol/index.ts'
import type {
  RegistryInstallScope,
  SkillCatalogEntry,
  SkillDiscoveryPolicy,
  SkillInstallRequest,
  SkillInstallTarget,
  SkillRegistryCatalog,
  SkillRegistrySource,
  SkillRegistrySourceKind,
} from '../../packages/protocol/index.ts'

export const SKILL_SOURCE_METADATA_FILE = '.oma-source.json'

export type SkillSourceMetadata = {
  schemaVersion: 1
  kind: 'skill'
  name: string
  installRef: string
  sourceId?: string
  sourceName?: string
  sourceKind: SkillRegistrySourceKind
  maintainer?: string
  repo?: string
  version?: string
  scope?: RegistryInstallScope
  installedAt?: number
  updatedAt?: number
}

export type InstalledSkillReference = {
  name: string
  installRef?: string
  sourceId?: string
  sourceName?: string
  sourceKind?: SkillRegistrySourceKind
  maintainer?: string
  repo?: string
  version?: string
  scope?: RegistryInstallScope
  path?: string
}

export function normalizeSkillInstallRef(value: string): string {
  return value.trim().toLowerCase()
}

export function skillRepoFromInstallRef(installRef: string): string | undefined {
  const trimmed = installRef.trim()
  if (!trimmed) return undefined
  const at = trimmed.lastIndexOf('@')
  const prefix = at > 0 ? trimmed.slice(0, at) : trimmed
  const segments = prefix.split('/').filter(Boolean)
  if (segments.length < 2) return undefined
  return `${segments[0]}/${segments[1]}`
}

export function skillMaintainerFromInstallRef(installRef: string): string | undefined {
  return skillRepoFromInstallRef(installRef)?.split('/')[0]
}

type SkillSourceIdentity = {
  name?: string
  installRef?: string
  sourceId?: string
  sourceKind?: SkillRegistrySourceKind
}

/**
 * Matches two skill sources by canonical installRef, with stable identity for
 * official/custom indexes whose installRef may carry a version suffix.
 * A bare name never matches: same-name skills from different repos stay distinct.
 */
export function skillSourceMatches(a: SkillSourceIdentity, b: SkillSourceIdentity): boolean {
  const aRef = a.installRef?.trim()
  const bRef = b.installRef?.trim()
  if (aRef && bRef && normalizeSkillInstallRef(aRef) === normalizeSkillInstallRef(bRef)) return true
  const aName = a.name?.trim().toLowerCase() ?? ''
  const bName = b.name?.trim().toLowerCase() ?? ''
  if (!aName || aName !== bName) return false
  if (a.sourceKind === 'official' && b.sourceKind === 'official') return true
  if (a.sourceKind === 'custom' && b.sourceKind === 'custom' && Boolean(a.sourceId) && a.sourceId === b.sourceId) return true
  return false
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

export async function readSkillSourceMetadata(skillDir: string): Promise<SkillSourceMetadata | undefined> {
  try {
    const parsed = JSON.parse(await readFile(join(skillDir, SKILL_SOURCE_METADATA_FILE), 'utf8')) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    const record = parsed as Record<string, unknown>
    const name = optionalString(record.name)
    const installRef = optionalString(record.installRef)
    const sourceKind = record.sourceKind === 'official' || record.sourceKind === 'skills-sh' || record.sourceKind === 'custom'
      ? record.sourceKind
      : undefined
    if (!name || !installRef || !sourceKind) return undefined
    const scope = record.scope === 'workspace' || record.scope === 'user' ? record.scope : undefined
    return {
      schemaVersion: 1,
      kind: 'skill',
      name,
      installRef,
      sourceKind,
      ...(optionalString(record.sourceId) ? { sourceId: optionalString(record.sourceId) } : {}),
      ...(optionalString(record.sourceName) ? { sourceName: optionalString(record.sourceName) } : {}),
      ...(optionalString(record.maintainer) ? { maintainer: optionalString(record.maintainer) } : {}),
      ...(optionalString(record.repo) ? { repo: optionalString(record.repo) } : {}),
      ...(optionalString(record.version) ? { version: optionalString(record.version) } : {}),
      ...(scope ? { scope } : {}),
      ...(typeof record.installedAt === 'number' ? { installedAt: record.installedAt } : {}),
      ...(typeof record.updatedAt === 'number' ? { updatedAt: record.updatedAt } : {}),
    }
  } catch {
    return undefined
  }
}

async function writeSkillSourceMetadata(skillDir: string, metadata: SkillSourceMetadata): Promise<void> {
  await writeFile(join(skillDir, SKILL_SOURCE_METADATA_FILE), JSON.stringify(metadata, null, 2) + '\n', 'utf8')
}

export const OFFICIAL_SKILLS_INDEX: SkillCatalogEntry[] = officialSkillsJson.entries.map(entry => ({
  id: `official:${entry.name}`,
  name: entry.name,
  description: entry.description,
  source: 'Official Index',
  sourceId: 'official',
  sourceKind: 'official',
  installRef: entry.installRef,
  maintainer: entry.maintainer,
  repo: skillRepoFromInstallRef(entry.installRef),
  content: entry.payload.content,
}))

export function normalizeRegistries(registries?: SkillRegistrySource[]): SkillRegistrySource[] {
  if (!Array.isArray(registries)) return DEFAULT_SKILL_REGISTRIES.map(item => ({ ...item }))
  const seen = new Set<string>()
  const result: SkillRegistrySource[] = []
  for (const item of registries) {
    if (!item || typeof item.id !== 'string' || !item.id.trim()) continue
    const id = item.id.trim()
    if (seen.has(id)) continue
    seen.add(id)
    const kind = item.kind === 'official' || item.kind === 'skills-sh' || item.kind === 'custom' ? item.kind : 'custom'
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : id
    const url = typeof item.url === 'string' && item.url.trim() ? item.url.trim() : undefined
    if (kind === 'custom' && (!url || !/^https?:\/\//i.test(url))) {
      throw new Error(`Custom registry "${name}" must have an http(s) URL.`)
    }
    result.push({ id, name, kind, ...(url ? { url } : {}), enabled: Boolean(item.enabled) })
  }
  return result
}

export function resolveInstallDirectory(target: SkillInstallTarget, workspacePath?: string): string {
  if (target === 'agents-workspace') {
    if (!workspacePath) throw new Error('Select a workspace before installing a workspace-level skill.')
    return join(workspacePath, '.agents', 'skills')
  }
  return join(homedir(), '.agents', 'skills')
}

export function sanitizeSkillSlug(name: string): string {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
  if (!slug || slug === '.' || slug === '..') throw new Error('Invalid skill name.')
  return slug
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 5000): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return await response.json()
  } finally {
    clearTimeout(timer)
  }
}

function parseCustomEntries(payload: unknown, registry: SkillRegistrySource): SkillCatalogEntry[] {
  const raw = Array.isArray(payload)
    ? payload
    : (payload && typeof payload === 'object' && Array.isArray((payload as { skills?: unknown[] }).skills))
      ? (payload as { skills: unknown[] }).skills
      : []
  const entries: SkillCatalogEntry[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    if (!name) continue
    const description = typeof record.description === 'string' ? record.description.trim() : ''
    const installRef = typeof record.installRef === 'string' && record.installRef.trim() ? record.installRef.trim() : name
    const maintainer = typeof record.maintainer === 'string' && record.maintainer.trim()
      ? record.maintainer.trim()
      : skillMaintainerFromInstallRef(installRef)
    const repo = typeof record.repo === 'string' && record.repo.trim()
      ? record.repo.trim()
      : skillRepoFromInstallRef(installRef)
    const homepage = typeof record.homepage === 'string' && record.homepage.trim() ? record.homepage.trim() : undefined
    const content = typeof record.content === 'string' && record.content.trim() ? record.content : undefined
    entries.push({
      id: `${registry.id}:${name}`,
      name,
      description,
      source: registry.name,
      sourceId: registry.id,
      sourceKind: registry.kind,
      installRef,
      ...(maintainer ? { maintainer } : {}),
      ...(repo ? { repo } : {}),
      ...(homepage ? { homepage } : {}),
      ...(content ? { content } : {}),
    })
  }
  return entries
}

async function fetchSkillsSh(registry: SkillRegistrySource, query: string): Promise<SkillCatalogEntry[]> {
  const searchTerm = query.trim()
  if (!searchTerm) return []
  const baseUrl = (registry.url ?? 'https://skills.sh').replace(/\/$/, '')
  const payload = await fetchJsonWithTimeout(`${baseUrl}/api/search?q=${encodeURIComponent(searchTerm)}&limit=20`, 5000)
  const raw = Array.isArray(payload)
    ? payload
    : (payload && typeof payload === 'object' && Array.isArray((payload as { skills?: unknown[] }).skills))
      ? (payload as { skills: unknown[] }).skills
      : []
  const entries: SkillCatalogEntry[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    if (!name) continue
    const sourceRepo = typeof record.source === 'string' ? record.source.trim()
      : typeof record.topSource === 'string' ? record.topSource.trim() : ''
    const installRef = sourceRepo ? `${sourceRepo}@${name}` : name
    const description = typeof record.description === 'string' ? record.description.trim() : (sourceRepo ? `From ${sourceRepo}` : '')
    const maintainer = sourceRepo.includes('/') ? sourceRepo.split('/')[0] : undefined
    entries.push({
      id: `skills-sh:${installRef}`,
      name,
      description,
      source: registry.name,
      sourceId: registry.id,
      sourceKind: 'skills-sh',
      installRef,
      ...(maintainer ? { maintainer } : {}),
      ...(sourceRepo ? { repo: sourceRepo } : {}),
      homepage: sourceRepo ? `${baseUrl}/${sourceRepo}/${encodeURIComponent(name)}` : baseUrl,
    })
  }
  return entries
}

function normalizeInstalledReferences(
  installed: Set<string> | Iterable<InstalledSkillReference>,
): InstalledSkillReference[] {
  if (installed instanceof Set) {
    return [...installed]
      .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
      .map(value => ({ name: value.trim(), installRef: value.trim() }))
  }
  const result: InstalledSkillReference[] = []
  for (const item of installed) {
    if (item && typeof item.name === 'string' && item.name.trim()) result.push(item)
  }
  return result
}

function entryIsInstalled(entry: SkillCatalogEntry, installed: InstalledSkillReference[]): boolean {
  return installed.some(reference => Boolean(reference.installRef?.trim()) && skillSourceMatches(entry, reference))
}

export async function fetchSkillRegistryCatalog(
  policy: SkillDiscoveryPolicy,
  installed: Set<string> | Iterable<InstalledSkillReference>,
  query = '',
  workspacePath?: string,
): Promise<SkillRegistryCatalog> {
  const registries = normalizeRegistries(policy.registries)
  const installTarget: SkillInstallTarget = policy.installTarget === 'agents-workspace' ? 'agents-workspace' : 'agents-user'
  const installDirectory = installTarget === 'agents-workspace'
    ? (workspacePath ? join(workspacePath, '.agents', 'skills') : '<workspace>/.agents/skills')
    : join(homedir(), '.agents', 'skills')

  const entries: SkillCatalogEntry[] = []
  const warnings: string[] = []
  const needle = query.trim().toLowerCase()

  await Promise.all(registries.filter(reg => reg.enabled).map(async registry => {
    try {
      if (registry.kind === 'official') {
        const matched = OFFICIAL_SKILLS_INDEX.filter(item =>
          !needle || (item.name + ' ' + item.description).toLowerCase().includes(needle))
        entries.push(...matched)
      } else if (registry.kind === 'skills-sh') {
        const items = await fetchSkillsSh(registry, query)
        entries.push(...items)
      } else if (registry.kind === 'custom' && registry.url) {
        const payload = await fetchJsonWithTimeout(registry.url, 5000)
        const items = parseCustomEntries(payload, registry).filter(item =>
          !needle || (item.name + ' ' + item.description).toLowerCase().includes(needle))
        entries.push(...items)
      }
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause)
      warnings.push(`${registry.name}: ${reason}`)
    }
  }))

  const installedReferences = normalizeInstalledReferences(installed)
  const annotated = entries.map(entry => ({
    ...entry,
    installed: entryIsInstalled(entry, installedReferences),
  }))

  return { entries: annotated, warnings, installTarget, installDirectory }
}

export class SkillConflictError extends Error {
  readonly statusCode = 409
  constructor(message: string) {
    super(message)
    this.name = 'SkillConflictError'
  }
}

function npxExecutable(): { command: string; env: NodeJS.ProcessEnv } {
  const env: NodeJS.ProcessEnv = { ...process.env }
  const extra = [join(homedir(), '.local/share/pi-node/current/bin'), '/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.volta/bin')]
  const current = (env.PATH ?? '').split(delimiter).filter(Boolean)
  env.PATH = [...new Set([...current, ...extra])].join(delimiter)
  return { command: process.env.OMA_NPX_BIN?.trim() || 'npx', env }
}

function runNpx(args: string[], cwd: string): Promise<void> {
  const { command, env } = npxExecutable()
  return new Promise((resolvePromise, reject) => {
    execFile(command, args, { cwd, env, timeout: 60_000, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (error: Error | null, stdout: string, stderr: string) => {
      if (error) {
        const detail = String(stderr || stdout || error.message || '').trim()
        const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
        reject(new Error(missing
          ? 'npx is required to install skills.sh skills but was not found. Set OMA_NPX_BIN to the npx executable.'
          : `npx skills add failed${detail ? ': ' + detail.slice(-1200) : ''}`))
        return
      }
      resolvePromise()
    })
  })
}

export async function installRegistrySkill(
  request: SkillInstallRequest,
  policy: SkillDiscoveryPolicy,
  workspacePath?: string,
): Promise<{ name: string; installedPath: string }> {
  const target: SkillInstallTarget = policy.installTarget === 'agents-workspace' ? 'agents-workspace' : 'agents-user'
  const baseDir = resolveInstallDirectory(target, workspacePath)
  const slug = sanitizeSkillSlug(request.name)
  const skillDir = resolve(baseDir, slug)
  const rel = relative(resolve(baseDir), skillDir)
  if (!rel || isAbsolute(rel) || rel.split(sep)[0] === '..') {
    throw new Error('Invalid skill installation path.')
  }

  const existing = await stat(skillDir).catch(() => undefined)
  const existingMetadata = existing ? await readSkillSourceMetadata(skillDir) : undefined
  if (existing && !request.overwrite) {
    const existingSource = existingMetadata?.installRef
      ? ` from ${existingMetadata.installRef}`
      : ' (installation source unknown)'
    throw new SkillConflictError(
      `Skill "${request.name}" already exists at ${skillDir}${existingSource}. ` +
      `Enable overwrite to replace it with ${request.installRef}.`,
    )
  }
  if (existing && request.overwrite) await rm(skillDir, { recursive: true, force: true })

  const now = Date.now()
  const installRef = request.installRef.trim()
  const repo = request.repo?.trim() || skillRepoFromInstallRef(installRef)
  const maintainer = request.maintainer?.trim() || skillMaintainerFromInstallRef(installRef)
  const metadata: SkillSourceMetadata = {
    schemaVersion: 1,
    kind: 'skill',
    name: request.name,
    installRef,
    sourceKind: request.sourceKind,
    ...(request.sourceId?.trim() ? { sourceId: request.sourceId.trim() } : {}),
    ...(request.sourceName?.trim() ? { sourceName: request.sourceName.trim() } : {}),
    ...(maintainer ? { maintainer } : {}),
    ...(repo ? { repo } : {}),
    ...(request.version?.trim() ? { version: request.version.trim() } : {}),
    scope: target === 'agents-workspace' ? 'workspace' : 'user',
    installedAt: existingMetadata?.installedAt ?? now,
    updatedAt: now,
  }

  let content = request.content?.trim()
  if (!content && request.sourceKind === 'official') {
    const official = OFFICIAL_SKILLS_INDEX.find(item => item.name === request.name || item.installRef === request.installRef)
    content = official?.content?.trim()
  }

  if (content) {
    await mkdir(skillDir, { recursive: true })
    await writeFile(join(skillDir, 'SKILL.md'), content + '\n', 'utf8')
    await writeSkillSourceMetadata(skillDir, metadata)
    return { name: request.name, installedPath: skillDir }
  }

  if (request.sourceKind === 'skills-sh') {
    await mkdir(baseDir, { recursive: true })
    const args = ['--yes', 'skills', 'add', request.installRef, '-y']
    if (target === 'agents-user') args.push('-g')
    await runNpx(args, target === 'agents-workspace' && workspacePath ? workspacePath : homedir())
    const installed = await stat(skillDir).catch(() => undefined)
    if (!installed) {
      throw new Error(`Skill "${request.name}" was installed but its directory was not found at ${skillDir}.`)
    }
    await writeSkillSourceMetadata(skillDir, metadata)
    return { name: request.name, installedPath: skillDir }
  }

  throw new Error(`No installable content found for skill "${request.name}".`)
}

export type SkillUninstallExpected = {
  name?: string
  installRef?: string
  sourceId?: string
  sourceKind?: SkillRegistrySourceKind
  confirmed?: boolean
}

export async function uninstallRegistrySkill(
  name: string,
  policy: SkillDiscoveryPolicy,
  workspacePath?: string,
  expected?: SkillUninstallExpected,
): Promise<{ removed: boolean }> {
  const target: SkillInstallTarget = policy.installTarget === 'agents-workspace' ? 'agents-workspace' : 'agents-user'
  const baseDir = resolveInstallDirectory(target, workspacePath)
  const slug = sanitizeSkillSlug(name)
  const skillDir = resolve(baseDir, slug)
  const rel = relative(resolve(baseDir), skillDir)
  if (!rel || isAbsolute(rel) || rel.split(sep)[0] === '..') {
    throw new Error('Invalid skill path.')
  }
  const existing = await stat(skillDir).catch(() => undefined)
  if (!existing) return { removed: false }
  const metadata = await readSkillSourceMetadata(skillDir)
  if (metadata) {
    if (expected && (expected.installRef || expected.sourceId || expected.sourceKind || expected.name)) {
      const requested: SkillSourceIdentity = {
        ...(expected.name ? { name: expected.name } : { name }),
        ...(expected.installRef ? { installRef: expected.installRef } : {}),
        ...(expected.sourceId ? { sourceId: expected.sourceId } : {}),
        ...(expected.sourceKind ? { sourceKind: expected.sourceKind } : {}),
      }
      const installed: SkillSourceIdentity = {
        name: metadata.name,
        installRef: metadata.installRef,
        ...(metadata.sourceId ? { sourceId: metadata.sourceId } : {}),
        sourceKind: metadata.sourceKind,
      }
      if (!skillSourceMatches(requested, installed)) {
        const requestedSource = expected.installRef ?? expected.sourceId ?? expected.sourceKind ?? name
        throw new SkillConflictError(
          `Skill "${name}" at ${skillDir} was installed from ${metadata.installRef}, not ${requestedSource}. ` +
          'Refusing to remove a different source.',
        )
      }
    }
  } else if (!expected?.confirmed) {
    throw new SkillConflictError(
      `Skill "${name}" at ${skillDir} has no recorded install source. ` +
      'Refusing to remove a local skill with unknown source.',
    )
  }
  await rm(skillDir, { recursive: true, force: true })
  return { removed: true }
}

export function ensureAgentsUserPath(policy: SkillDiscoveryPolicy): SkillDiscoveryPolicy {
  const agentsUser = normalize(join(homedir(), '.agents', 'skills'))
  if (policy.userPaths.some(path => normalize(path) === agentsUser)) return policy
  return { ...policy, userPaths: [...policy.userPaths, agentsUser] }
}
