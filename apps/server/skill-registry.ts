import { execFile } from 'node:child_process'
import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import officialSkillsJson from '../../registry/skills.json' with { type: 'json' }
import { DEFAULT_SKILL_REGISTRIES } from '../../packages/protocol/index.ts'
import { isMissingExecutableError, missingExecutableMessage, resolveExternalExecutable } from './executables.ts'
import type {
  SkillCatalogEntry,
  SkillDiscoveryPolicy,
  SkillInstallRequest,
  SkillInstallTarget,
  SkillRegistryCatalog,
  SkillRegistrySource,
} from '../../packages/protocol/index.ts'

const execFileAsync = promisify(execFile)

export const OFFICIAL_SKILLS_INDEX: SkillCatalogEntry[] = officialSkillsJson.entries.map(entry => ({
  id: `official:${entry.name}`,
  name: entry.name,
  description: entry.description,
  source: 'Official Index',
  sourceKind: 'official',
  installRef: entry.installRef,
  maintainer: entry.maintainer,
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

function payloadSkillItems(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload
  if (payload && typeof payload === 'object' && Array.isArray((payload as { skills?: unknown[] }).skills)) {
    return (payload as { skills: unknown[] }).skills
  }
  return []
}

function parseCustomEntries(payload: unknown, registry: SkillRegistrySource): SkillCatalogEntry[] {
  const raw = payloadSkillItems(payload)
  const entries: SkillCatalogEntry[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    if (!name) continue
    const description = typeof record.description === 'string' ? record.description.trim() : ''
    const installRef = typeof record.installRef === 'string' && record.installRef.trim() ? record.installRef.trim() : name
    const maintainer = typeof record.maintainer === 'string' && record.maintainer.trim() ? record.maintainer.trim() : undefined
    const homepage = typeof record.homepage === 'string' && record.homepage.trim() ? record.homepage.trim() : undefined
    const content = typeof record.content === 'string' && record.content.trim() ? record.content : undefined
    entries.push({
      id: `${registry.id}:${name}`,
      name,
      description,
      source: registry.name,
      sourceKind: registry.kind,
      installRef,
      ...(maintainer ? { maintainer } : {}),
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
  const raw = payloadSkillItems(payload)
  const entries: SkillCatalogEntry[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    if (!name) continue
    let sourceRepo = ''
    if (typeof record.source === 'string') sourceRepo = record.source.trim()
    else if (typeof record.topSource === 'string') sourceRepo = record.topSource.trim()
    const installRef = sourceRepo ? `${sourceRepo}@${name}` : name
    let description = typeof record.description === 'string' ? record.description.trim() : ''
    if (!description && sourceRepo) description = `From ${sourceRepo}`
    const maintainer = sourceRepo.includes('/') ? sourceRepo.split('/')[0] : undefined
    entries.push({
      id: `skills-sh:${installRef}`,
      name,
      description,
      source: registry.name,
      sourceKind: 'skills-sh',
      installRef,
      ...(maintainer ? { maintainer } : {}),
      homepage: sourceRepo ? `${baseUrl}/${sourceRepo}/${encodeURIComponent(name)}` : baseUrl,
    })
  }
  return entries
}

export async function fetchSkillRegistryCatalog(
  policy: SkillDiscoveryPolicy,
  installedNames: Set<string>,
  query = '',
  workspacePath?: string,
): Promise<SkillRegistryCatalog> {
  const registries = normalizeRegistries(policy.registries)
  const installTarget: SkillInstallTarget = policy.installTarget === 'agents-workspace' ? 'agents-workspace' : 'agents-user'
  let installDirectory = join(homedir(), '.agents', 'skills')
  if (installTarget === 'agents-workspace') {
    installDirectory = workspacePath ? join(workspacePath, '.agents', 'skills') : '<workspace>/.agents/skills'
  }

  const entries: SkillCatalogEntry[] = []
  const warnings: string[] = []
  const needle = query.trim().toLowerCase()

  await Promise.all(registries.filter(reg => reg.enabled).map(async registry => {
    try {
      if (registry.kind === 'official') {
        const matched = OFFICIAL_SKILLS_INDEX.filter(item =>
          !needle || `${item.name} ${item.description}`.toLowerCase().includes(needle))
        entries.push(...matched)
      } else if (registry.kind === 'skills-sh') {
        const items = await fetchSkillsSh(registry, query)
        entries.push(...items)
      } else if (registry.kind === 'custom' && registry.url) {
        const payload = await fetchJsonWithTimeout(registry.url, 5000)
        const items = parseCustomEntries(payload, registry).filter(item =>
          !needle || `${item.name} ${item.description}`.toLowerCase().includes(needle))
        entries.push(...items)
      }
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause)
      warnings.push(`${registry.name}: ${reason}`)
    }
  }))

  const annotated = entries.map(entry => ({
    ...entry,
    installed: installedNames.has(entry.name),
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
  if (existing && !request.overwrite) {
    throw new SkillConflictError(`Skill "${request.name}" already exists at ${skillDir}.`)
  }

  let content = request.content?.trim()
  if (!content && request.sourceKind === 'official') {
    const official = OFFICIAL_SKILLS_INDEX.find(item => item.name === request.name || item.installRef === request.installRef)
    content = official?.content?.trim()
  }

  if (content) {
    await mkdir(skillDir, { recursive: true })
    await writeFile(join(skillDir, 'SKILL.md'), `${content}\n`, 'utf8')
    return { name: request.name, installedPath: skillDir }
  }

  if (request.sourceKind === 'skills-sh') {
    await mkdir(baseDir, { recursive: true })
    const args = ['--yes', 'skills', 'add', request.installRef, '-y']
    if (target === 'agents-user') args.push('-g')
    const { command, env } = resolveExternalExecutable('npx')
    try {
      await execFileAsync(command, args, {
        cwd: target === 'agents-workspace' && workspacePath ? workspacePath : homedir(),
        env,
        timeout: 60_000,
      })
    } catch (error) {
      if (isMissingExecutableError(error)) {
        throw new Error(missingExecutableMessage('npx', 'install skills from skills.sh'))
      }
      const failure = error as { stderr?: string; stdout?: string; message?: string }
      const detail = String(failure.stderr || failure.stdout || failure.message || '').trim()
      const suffix = detail ? `: ${detail.slice(-1200)}` : ''
      throw new Error(`npx skills add failed${suffix}`)
    }
    return { name: request.name, installedPath: skillDir }
  }

  throw new Error(`No installable content found for skill "${request.name}".`)
}

export async function uninstallRegistrySkill(
  name: string,
  policy: SkillDiscoveryPolicy,
  workspacePath?: string,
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
  await rm(skillDir, { recursive: true, force: true })
  return { removed: true }
}

export function ensureAgentsUserPath(policy: SkillDiscoveryPolicy): SkillDiscoveryPolicy {
  const agentsUser = normalize(join(homedir(), '.agents', 'skills'))
  if (policy.userPaths.some(path => normalize(path) === agentsUser)) return policy
  return { ...policy, userPaths: [...policy.userPaths, agentsUser] }
}
