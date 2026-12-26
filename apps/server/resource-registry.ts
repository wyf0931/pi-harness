import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import officialAgentsJson from '../../registry/agents.json' with { type: 'json' }
import officialCommandsJson from '../../registry/commands.json' with { type: 'json' }
import officialExtensionsJson from '../../registry/extensions.json' with { type: 'json' }
import officialMcpJson from '../../registry/mcp-servers.json' with { type: 'json' }
import officialSkillsJson from '../../registry/skills.json' with { type: 'json' }
import officialTeamsJson from '../../registry/teams.json' with { type: 'json' }
import {
  DEFAULT_PROFILE_MEMORY,
  DEFAULT_PROFILE_TOOLS,
  defaultRegistrySources,
  MAX_TEAM_MEMBERS,
  PROFILE_TOOLS,
  TEAM_MODES,
} from '../../packages/protocol/index.ts'
import type {
  AgentRegistryPayload,
  CommandRegistryPayload,
  ExtensionRegistryPayload,
  RegistryAgentDependency,
  RegistryAgentDependencySummary,
  RegistryDependencyCandidate,
  RegistryDependencyKind,
  RegistryDependencyOutcome,
  RegistryDependencySelection,
  RegistryDependencyStatus,
  InstalledRegistryRecord,
  McpRegistryPayload,
  ProfileTool,
  RegistryCatalogEntry,
  RegistryCatalogResponse,
  RegistryEntryPayload,
  RegistryInstallRequest,
  RegistryInstallResult,
  RegistryInstallScope,
  RegistryResourceKind,
  RegistrySource,
  RegistrySourceKind,
  RegistryUninstallRequest,
  RegistryUpgradeRequest,
  SkillRegistryPayload,
  TeamMode,
  TeamRegistryPayload,
} from '../../packages/protocol/index.ts'
import type { manageMcp } from '../../packages/pi-adapter/mcp.ts'
import type { managePiExtensions } from '../../packages/pi-adapter/pi-extension-bridge.ts'
import type { PreferenceStore } from '../../packages/pi-adapter/preferences.ts'
import type { manageCommands } from './commands.ts'
import { commandName } from './commands.ts'
import { isMissingExecutableError, missingExecutableMessage, resolveExternalExecutable } from './executables.ts'
import type { manageProfiles } from './profiles.ts'
import type { manageSkillDiscovery } from './skills.ts'
import {
  ensureAgentsUserPath,
  fetchSkillRegistryCatalog,
  installRegistrySkill,
  normalizeRegistries,
  readSkillSourceMetadata,
  resolveInstallDirectory,
  sanitizeSkillSlug,
  skillMaintainerFromInstallRef,
  skillRepoFromInstallRef,
  skillSourceMatches,
  uninstallRegistrySkill,
} from './skill-registry.ts'
import type { InstalledSkillReference, SkillUninstallExpected } from './skill-registry.ts'
import type { manageTeams } from './teams.ts'

type RawRegistryEntry = {
  name: string
  description: string
  maintainer?: string
  repo?: string
  version: string
  installRef: string
  homepage?: string
  tags?: string[]
  payload: RegistryEntryPayload
}

type InstalledSkillState = {
  id: string
  name: string
  directory?: string
  localSource: string
  scope: RegistryInstallScope
  managed: boolean
  installRef?: string
  sourceId?: string
  sourceName?: string
  sourceKind?: RegistrySourceKind
  maintainer?: string
  repo?: string
  version?: string
  record?: InstalledRegistryRecord
}

const ALLOWED_EXT_FILES = new Set(['index.js', 'index.mjs', 'index.ts'])
const PROFILE_TOOL_SET = new Set<string>(PROFILE_TOOLS)
const MCP_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/
const NPM_PACKAGE_NAME_RE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i
const NPM_VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

const SECURITY_NOTICES: Record<RegistryResourceKind, string> = {
  skill: 'Skills add instruction files that agents can follow during sessions. Review the SKILL.md content before installing.',
  command: 'Commands inject prompt templates into chat sessions when invoked via /name. Review the prompt body before installing.',
  mcp: 'MCP servers execute local commands or connect to external HTTP endpoints. Installed to the global MCP catalog without auto-mounting onto any Profile; review before mounting.',
  extension: 'Extensions execute JavaScript/TypeScript inside the ohmyagent Host process. Review the code carefully before installing.',
  agent: 'Agents create a Profile with custom system instructions, tool permissions, and memory settings. Review before installing.',
  team: 'Teams configure multi-agent collaboration workflows and reference agent profiles by name. Missing official agents can be installed automatically; uninstalling a team never deletes its agents.',
}

export class RegistryConflictError extends Error {
  readonly statusCode = 409
  readonly code: 'conflict' | 'locally_modified' | 'installed_newer'
  constructor(message: string, code: 'conflict' | 'locally_modified' | 'installed_newer' = 'conflict') {
    super(message)
    this.name = 'RegistryConflictError'
    this.code = code
  }
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function parseSemver(value: string): { major: number; minor: number; patch: number; pre: string } | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(value.trim())
  if (!match) return undefined
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), pre: match[4] ?? '' }
}

/**
 * Returns >0 if a > b, <0 if a < b, 0 if equal.
 * Falls back to non-zero (upgradeable) when non-SemVer refs differ.
 */
export function compareRegistryVersions(a: string, b: string): number {
  const va = a.trim()
  const vb = b.trim()
  if (va === vb) return 0
  const sa = parseSemver(va)
  const sb = parseSemver(vb)
  if (!sa || !sb) return 1
  if (sa.major !== sb.major) return sa.major - sb.major
  if (sa.minor !== sb.minor) return sa.minor - sb.minor
  if (sa.patch !== sb.patch) return sa.patch - sb.patch
  if (!sa.pre && sb.pre) return 1
  if (sa.pre && !sb.pre) return -1
  return sa.pre.localeCompare(sb.pre)
}

function piAgentDir(): string {
  return process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.pi', 'agent')
}

function isNpmExtensionPayload(payload: ExtensionRegistryPayload | RegistryEntryPayload | undefined): payload is { packageName: string; version?: string } {
  return Boolean(payload && typeof payload === 'object' && typeof (payload as { packageName?: unknown }).packageName === 'string')
}

function piNpmDir(): string {
  return join(piAgentDir(), 'npm')
}

function piNpmPackageDir(packageName: string): string {
  return join(piNpmDir(), 'node_modules', ...packageName.split('/'))
}

function npmPackageFromSpec(value: string): string | undefined {
  if (!value.startsWith('npm:')) return undefined
  const spec = value.slice(4).trim()
  if (!spec) return undefined
  const packageName = spec.startsWith('@')
    ? spec.replace(/^(@[^/@]+\/[^/@]+)(?:@.+)?$/, '$1')
    : spec.replace(/^([^/@]+)(?:@.+)?$/, '$1')
  return NPM_PACKAGE_NAME_RE.test(packageName) ? packageName : undefined
}

async function readPiSettingsFile(): Promise<Record<string, unknown>> {
  const file = join(piAgentDir(), 'settings.json')
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`Pi settings at ${file} must be a JSON object.`)
    }
    return parsed as Record<string, unknown>
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw error
  }
}

async function writePiSettingsFile(settings: Record<string, unknown>): Promise<void> {
  await mkdir(piAgentDir(), { recursive: true })
  await writeFile(join(piAgentDir(), 'settings.json'), `${JSON.stringify(settings, null, 2)}\n`, 'utf8')
}

function runNpm(args: string[], cwd: string): Promise<{ stdout: string; stderr: string }> {
  const { command, env } = resolveExternalExecutable('npm')
  return new Promise((resolvePromise, reject) => {
    execFile(command, args, { cwd, env, timeout: 180_000, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (error: Error | null, stdout: string, stderr: string) => {
      if (error) {
        const detail = String(stderr || stdout || error.message || '').trim()
        const missing = isMissingExecutableError(error)
        const suffix = detail ? `: ${detail.slice(-1200)}` : ''
        reject(new Error(missing
          ? missingExecutableMessage('npm', 'install Pi extension packages')
          : `npm ${args[0]} failed${suffix}`))
        return
      }
      resolvePromise({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
    })
  })
}

async function ensurePiNpmProject(): Promise<void> {
  const dir = piNpmDir()
  await mkdir(dir, { recursive: true })
  const manifest = join(dir, 'package.json')
  if (!await stat(manifest).catch(() => undefined)) {
    await writeFile(manifest, `${JSON.stringify({ name: 'pi-extensions', private: true, dependencies: {} }, null, 2)}\n`, 'utf8')
  }
}

function packageEntrySource(entry: unknown): string {
  if (typeof entry === 'string') return entry
  if (entry && typeof entry === 'object' && typeof (entry as { source?: unknown }).source === 'string') {
    return (entry as { source: string }).source
  }
  return ''
}

async function installNpmPiPackage(packageName: string, version: string | undefined, overwrite: boolean): Promise<string> {
  const settings = await readPiSettingsFile()
  const packages = Array.isArray(settings.packages) ? [...settings.packages] : []
  const alreadyListed = packages.some(entry => npmPackageFromSpec(packageEntrySource(entry)) === packageName)
  const installedDir = await stat(piNpmPackageDir(packageName)).catch(() => undefined)
  if ((installedDir || alreadyListed) && !overwrite) {
    throw new RegistryConflictError(`Extension "${packageName}" is already installed in Pi packages.`, 'conflict')
  }
  await ensurePiNpmProject()
  const spec = version ? `${packageName}@${version}` : packageName
  await runNpm(['install', '--ignore-scripts', '--no-audit', '--no-fund', '--save', '--save-exact', spec], piNpmDir())
  const marker = `npm:${packageName}`
  let found = false
  const nextPackages = packages.map(entry => {
    if (npmPackageFromSpec(packageEntrySource(entry)) !== packageName) return entry
    found = true
    return typeof entry === 'string' ? marker : entry
  })
  if (!found) nextPackages.push(marker)
  const nextSettings = { ...settings, packages: nextPackages }
  await writePiSettingsFile(nextSettings)
  return piNpmPackageDir(packageName)
}

async function uninstallNpmPiPackage(packageName: string): Promise<{ removed: boolean }> {
  const settings = await readPiSettingsFile()
  const packages = Array.isArray(settings.packages) ? [...settings.packages] : []
  const nextPackages = packages.filter(entry => npmPackageFromSpec(packageEntrySource(entry)) !== packageName)
  const settingsChanged = nextPackages.length !== packages.length
  if (settingsChanged) {
    await writePiSettingsFile({ ...settings, packages: nextPackages })
  }
  const packageDir = piNpmPackageDir(packageName)
  const existed = Boolean(await stat(packageDir).catch(() => undefined))
  if (existed) {
    try {
      await runNpm(['uninstall', '--ignore-scripts', '--no-audit', '--no-fund', packageName], piNpmDir())
    } catch {
      await rm(packageDir, { recursive: true, force: true })
    }
    if (await stat(packageDir).catch(() => undefined)) {
      await rm(packageDir, { recursive: true, force: true })
    }
  }
  return { removed: existed || settingsChanged }
}

function resolveExtensionInstallDir(scope: RegistryInstallScope, workspacePath?: string): string {
  if (scope === 'workspace') {
    if (!workspacePath) throw new Error('Select a workspace before installing a workspace-level extension.')
    return join(workspacePath, '.pi', 'extensions')
  }
  return join(piAgentDir(), 'extensions')
}

function safeSubdir(baseDir: string, name: string): string {
  const slug = sanitizeSkillSlug(name)
  const targetDir = resolve(baseDir, slug)
  const rel = relative(resolve(baseDir), targetDir)
  if (!rel || isAbsolute(rel) || rel.split(sep)[0] === '..') {
    throw new Error('Invalid installation path.')
  }
  return targetDir
}

function installRecordKey(kind: RegistryResourceKind, name: string, scope: RegistryInstallScope): string {
  const normalized = kind === 'agent' || kind === 'team' ? name.trim().toLowerCase() : name.trim()
  return `${kind}:${scope}:${normalized}`
}

function officialEntriesFor(kind: RegistryResourceKind): RawRegistryEntry[] {
  let source: { entries: unknown } = officialAgentsJson
  if (kind === 'skill') source = officialSkillsJson
  else if (kind === 'command') source = officialCommandsJson
  else if (kind === 'mcp') source = officialMcpJson
  else if (kind === 'extension') source = officialExtensionsJson
  else if (kind === 'team') source = officialTeamsJson
  // SAFETY: all official registry JSON files are validated by scripts/validate-registry.mjs to match RawRegistryEntry.
  return source.entries as RawRegistryEntry[]
}

function validateAndNormalizePayload(kind: RegistryResourceKind, raw: unknown): RegistryEntryPayload | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  if (kind === 'skill') {
    if (typeof obj.content !== 'string' || !obj.content.trim()) return undefined
    return { content: obj.content }
  }
  if (kind === 'command') {
    if (typeof obj.body !== 'string' || !obj.body.trim()) return undefined
    const argumentHint = typeof obj.argumentHint === 'string' && obj.argumentHint.trim() ? obj.argumentHint.trim() : undefined
    return { body: obj.body.trim(), ...(argumentHint ? { argumentHint } : {}) }
  }
  if (kind === 'mcp') {
    if (obj.transport === 'stdio') {
      if (typeof obj.command !== 'string' || !obj.command.trim()) return undefined
      const args = Array.isArray(obj.args) && obj.args.every(item => typeof item === 'string') ? obj.args : []
      const env = obj.env && typeof obj.env === 'object' && !Array.isArray(obj.env)
        ? Object.fromEntries(Object.entries(obj.env as Record<string, unknown>).filter(([, v]) => typeof v === 'string') as [string, string][])
        : {}
      return { transport: 'stdio', command: obj.command.trim(), args, env }
    }
    if (obj.transport === 'http') {
      if (typeof obj.url !== 'string' || !/^https?:\/\//i.test(obj.url.trim())) return undefined
      const headers = obj.headers && typeof obj.headers === 'object' && !Array.isArray(obj.headers)
        ? Object.fromEntries(Object.entries(obj.headers as Record<string, unknown>).filter(([, v]) => typeof v === 'string') as [string, string][])
        : {}
      return { transport: 'http', url: obj.url.trim(), headers }
    }
    return undefined
  }
  if (kind === 'extension') {
    if (typeof obj.packageName === 'string') {
      const packageName = obj.packageName.trim()
      if (!NPM_PACKAGE_NAME_RE.test(packageName)) return undefined
      const version = typeof obj.version === 'string' && obj.version.trim() ? obj.version.trim() : undefined
      if (version && !NPM_VERSION_RE.test(version)) return undefined
      return { packageName, ...(version ? { version } : {}) }
    }
    const filename = typeof obj.filename === 'string' && ALLOWED_EXT_FILES.has(obj.filename)
      ? obj.filename as 'index.js' | 'index.mjs' | 'index.ts'
      : 'index.js'
    if (typeof obj.content !== 'string' || !obj.content.trim()) return undefined
    return { filename, content: obj.content }
  }
  if (kind === 'agent') {
    if (typeof obj.instructions !== 'string' || !obj.instructions.trim()) return undefined
    const tools = Array.isArray(obj.tools)
      ? [...new Set(obj.tools.filter((t): t is ProfileTool => typeof t === 'string' && PROFILE_TOOL_SET.has(t)))]
      : undefined
    const mem = obj.memory && typeof obj.memory === 'object' ? obj.memory as Record<string, unknown> : undefined
    const memory = mem
      ? { enabled: Boolean(mem.enabled), mode: (mem.mode === 'direct' ? 'direct' : 'deferred') as 'direct' | 'deferred' }
      : { ...DEFAULT_PROFILE_MEMORY }
    const strList = (val: unknown) => Array.isArray(val)
      ? val.filter((v): v is string => typeof v === 'string' && Boolean(v.trim())).map(v => v.trim())
      : []
    return {
      instructions: obj.instructions.trim(),
      ...(tools ? { tools } : {}),
      memory,
      recommendedSkills: strList(obj.recommendedSkills),
      recommendedMcpServers: strList(obj.recommendedMcpServers),
      recommendedExtensions: strList(obj.recommendedExtensions),
    }
  }
  if (kind === 'team') {
    const mode = typeof obj.mode === 'string' && TEAM_MODES.includes(obj.mode as TeamMode) ? obj.mode as TeamMode : undefined
    if (!mode) return undefined
    if (typeof obj.leader !== 'string' || !obj.leader.trim()) return undefined
    if (!Array.isArray(obj.members) || obj.members.length < 1 || obj.members.length > MAX_TEAM_MEMBERS) return undefined
    const members: TeamRegistryPayload['members'] = []
    for (const rawMember of obj.members) {
      if (!rawMember || typeof rawMember !== 'object') return undefined
      const m = rawMember as Record<string, unknown>
      if (typeof m.agent !== 'string' || !m.agent.trim()) return undefined
      if (typeof m.role !== 'string' || !m.role.trim()) return undefined
      if (typeof m.artifact !== 'string' || !m.artifact.trim()) return undefined
      members.push({
        agent: m.agent.trim(),
        ...(typeof m.agentRef === 'string' && m.agentRef.trim() ? { agentRef: m.agentRef.trim() } : {}),
        role: m.role.trim(),
        artifact: m.artifact.trim(),
        handoff: typeof m.handoff === 'string' ? m.handoff.trim() : '',
      })
    }
    const recommendedAgents = Array.isArray(obj.recommendedAgents)
      ? obj.recommendedAgents.filter((v): v is string => typeof v === 'string' && Boolean(v.trim())).map(v => v.trim())
      : undefined
    const rawBudget = obj.budget && typeof obj.budget === 'object' ? obj.budget as Record<string, unknown> : undefined
    const budget = rawBudget
      ? {
          ...(typeof rawBudget.maxTotalTokens === 'number' && Number.isFinite(rawBudget.maxTotalTokens) && rawBudget.maxTotalTokens > 0 ? { maxTotalTokens: Math.floor(rawBudget.maxTotalTokens) } : {}),
          ...(typeof rawBudget.maxDurationMs === 'number' && Number.isFinite(rawBudget.maxDurationMs) && rawBudget.maxDurationMs > 0 ? { maxDurationMs: Math.floor(rawBudget.maxDurationMs) } : {}),
          ...(typeof rawBudget.maxDelegations === 'number' && Number.isFinite(rawBudget.maxDelegations) && rawBudget.maxDelegations >= 1 ? { maxDelegations: Math.floor(rawBudget.maxDelegations) } : {}),
          ...(typeof rawBudget.maxChildTurns === 'number' && Number.isFinite(rawBudget.maxChildTurns) && rawBudget.maxChildTurns >= 1 ? { maxChildTurns: Math.floor(rawBudget.maxChildTurns) } : {}),
        }
      : undefined
    const hasBudget = budget && Object.keys(budget).length > 0
    return {
      mode,
      leader: obj.leader.trim(),
      ...(typeof obj.leaderRef === 'string' && obj.leaderRef.trim() ? { leaderRef: obj.leaderRef.trim() } : {}),
      workflow: typeof obj.workflow === 'string' ? obj.workflow.trim() : '',
      members,
      ...(hasBudget ? { budget } : {}),
      ...(recommendedAgents ? { recommendedAgents } : {}),
    }
  }
  return undefined
}

function parseCustomRegistryPayload(
  kind: RegistryResourceKind,
  rawJson: unknown,
  registry: RegistrySource,
): { entries: RawRegistryEntry[]; skipped: number } {
  let rawList: unknown[] | undefined
  if (Array.isArray(rawJson)) {
    rawList = rawJson
  } else if (rawJson && typeof rawJson === 'object') {
    const obj = rawJson as Record<string, unknown>
    if (obj.kind && obj.kind !== kind) {
      throw new Error(`Registry kind mismatch: expected "${kind}", got "${String(obj.kind)}".`)
    }
    if (Array.isArray(obj.entries)) rawList = obj.entries
    else if (kind === 'skill' && Array.isArray(obj.skills)) rawList = obj.skills
  }
  if (!rawList) throw new Error('Invalid registry format: expected an "entries" array.')

  const entries: RawRegistryEntry[] = []
  let skipped = 0
  for (const item of rawList) {
    if (!item || typeof item !== 'object') {
      skipped++
      continue
    }
    const rec = item as Record<string, unknown>
    const name = typeof rec.name === 'string' ? rec.name.trim() : ''
    if (!name) {
      skipped++
      continue
    }
    if (kind === 'command' && !commandName.safeParse(name).success) {
      skipped++
      continue
    }
    if (kind === 'mcp' && !MCP_NAME_RE.test(name)) {
      skipped++
      continue
    }
    const rawPayload = rec.payload ?? (kind === 'skill' && typeof rec.content === 'string' ? { content: rec.content } : undefined)
    const payload = validateAndNormalizePayload(kind, rawPayload)
    if (!payload) {
      skipped++
      continue
    }
    const description = typeof rec.description === 'string' ? rec.description.trim() : ''
    const version = typeof rec.version === 'string' && rec.version.trim() ? rec.version.trim() : '1.0.0'
    const installRef = typeof rec.installRef === 'string' && rec.installRef.trim() ? rec.installRef.trim() : `${registry.id}/${name}@${version}`
    const maintainer = typeof rec.maintainer === 'string' && rec.maintainer.trim() ? rec.maintainer.trim() : undefined
    const repo = typeof rec.repo === 'string' && rec.repo.trim() ? rec.repo.trim() : undefined
    const homepage = typeof rec.homepage === 'string' && rec.homepage.trim() ? rec.homepage.trim() : undefined
    const tags = Array.isArray(rec.tags) ? rec.tags.filter((t): t is string => typeof t === 'string' && Boolean(t.trim())) : undefined
    entries.push({
      name,
      description,
      version,
      installRef,
      ...(maintainer ? { maintainer } : {}),
      ...(repo ? { repo } : {}),
      ...(homepage ? { homepage } : {}),
      ...(tags?.length ? { tags } : {}),
      payload,
    })
  }
  return { entries, skipped }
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

function hashPayload(kind: RegistryResourceKind, description: string, payload: RegistryEntryPayload): string {
  if (kind === 'skill') {
    return sha256((payload as SkillRegistryPayload).content.trim())
  }
  if (kind === 'command') {
    const p = payload as CommandRegistryPayload
    return sha256(JSON.stringify({ description: description.trim(), argumentHint: p.argumentHint?.trim() ?? '', body: p.body.trim() }))
  }
  if (kind === 'mcp') {
    const p = payload as McpRegistryPayload
    if (p.transport === 'stdio') {
      return sha256(JSON.stringify({ transport: 'stdio', command: p.command, args: p.args, env: p.env ?? {} }))
    }
    return sha256(JSON.stringify({ transport: 'http', url: p.url, headers: p.headers ?? {} }))
  }
  if (kind === 'extension') {
    const p = payload as ExtensionRegistryPayload
    if (isNpmExtensionPayload(p)) {
      return sha256(JSON.stringify({ packageName: p.packageName, version: p.version ?? '' }))
    }
    return sha256(p.content.trim())
  }
  if (kind === 'team') {
    const p = payload as TeamRegistryPayload
    return sha256(JSON.stringify({
      mode: p.mode,
      leader: p.leader.trim(),
      workflow: p.workflow.trim(),
      members: p.members.map(member => ({
        agent: member.agent.trim(),
        role: member.role.trim(),
        artifact: member.artifact.trim(),
        handoff: member.handoff.trim(),
      })),
    }))
  }
  const p = payload as AgentRegistryPayload
  const tools = [...(p.tools ?? DEFAULT_PROFILE_TOOLS)].sort()
  const memory = { enabled: Boolean(p.memory?.enabled), mode: p.memory?.mode === 'direct' ? 'direct' : 'deferred' }
  return sha256(JSON.stringify({ description: description.trim(), instructions: p.instructions.trim(), tools, memory }))
}

function formatPreview(kind: RegistryResourceKind, name: string, description: string, payload?: RegistryEntryPayload): string {
  if (!payload) return `Install reference for ${name} (fetched on install).`
  if (kind === 'skill') return (payload as SkillRegistryPayload).content.trim()
  if (kind === 'command') {
    const p = payload as CommandRegistryPayload
    const hint = p.argumentHint ? ` ${p.argumentHint}` : ''
    return `/${name}${hint}\n\n${p.body}`
  }
  if (kind === 'mcp') {
    return JSON.stringify({ mcpServers: { [name]: payload } }, null, 2)
  }
  if (kind === 'team') {
    const p = payload as TeamRegistryPayload
    const roster = p.members.map(member => `- ${member.role} (${member.agent}) -> ${member.artifact}`).join('\n')
    return `Mode: ${p.mode}\nLeader: ${p.leader}\n\nMembers:\n${roster}\n\nWorkflow:\n${p.workflow}`
  }
  if (kind === 'extension') {
    const p = payload as ExtensionRegistryPayload
    if (isNpmExtensionPayload(p)) {
      const versionSuffix = p.version ? `@${p.version}` : ''
      const spec = `${p.packageName}${versionSuffix}`
      return `npm package: ${spec}\n\nInstalls the Pi extension package into the Pi npm directory and registers "npm:${p.packageName}" in ~/.pi/agent/settings.json.`
    }
    return `// ${p.filename}\n${p.content.trim()}`
  }
  const p = payload as AgentRegistryPayload
  return JSON.stringify({
    name,
    description,
    tools: p.tools ?? [...DEFAULT_PROFILE_TOOLS],
    memory: p.memory ?? DEFAULT_PROFILE_MEMORY,
    instructions: p.instructions,
    ...(p.recommendedSkills?.length ? { recommendedSkills: p.recommendedSkills } : {}),
    ...(p.recommendedMcpServers?.length ? { recommendedMcpServers: p.recommendedMcpServers } : {}),
    ...(p.recommendedExtensions?.length ? { recommendedExtensions: p.recommendedExtensions } : {}),
  }, null, 2)
}

export function manageResourceRegistry(deps: {
  store: PreferenceStore
  skillDiscovery: ReturnType<typeof manageSkillDiscovery>
  commands: ReturnType<typeof manageCommands>
  mcp: ReturnType<typeof manageMcp>
  extensions: ReturnType<typeof managePiExtensions>
  profiles: ReturnType<typeof manageProfiles>
  teams: ReturnType<typeof manageTeams>
}) {
  const { store, skillDiscovery, commands, mcp, extensions, profiles, teams } = deps

  function getInstallScope(kind: RegistryResourceKind): RegistryInstallScope {
    if (kind === 'skill') {
      return skillDiscovery.settings().installTarget === 'agents-workspace' ? 'workspace' : 'user'
    }
    if (kind === 'extension') {
      return store.read().extensionInstallScope === 'workspace' ? 'workspace' : 'user'
    }
    return 'user'
  }

  function getSources(kind: RegistryResourceKind): RegistrySource[] {
    if (kind === 'skill') {
      return normalizeRegistries(skillDiscovery.settings().registries)
    }
    const stored = store.read().registrySources?.[kind]
    if (!Array.isArray(stored)) return defaultRegistrySources(kind)
    return normalizeSources(kind, stored)
  }

  function normalizeSources(kind: RegistryResourceKind, sources: RegistrySource[]): RegistrySource[] {
    if (kind === 'skill') return normalizeRegistries(sources)
    const seen = new Set<string>()
    const result: RegistrySource[] = []
    for (const item of sources) {
      if (!item || typeof item.id !== 'string' || !item.id.trim()) continue
      const id = item.id.trim()
      if (seen.has(id)) continue
      seen.add(id)
      const sourceKind = item.kind === 'official' ? 'official' : 'custom'
      const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : id
      const url = typeof item.url === 'string' && item.url.trim() ? item.url.trim() : undefined
      if (sourceKind === 'custom' && (!url || !/^https?:\/\//i.test(url))) {
        throw new Error(`Custom registry "${name}" must have an http(s) URL.`)
      }
      result.push({ id, name, kind: sourceKind, ...(url ? { url } : {}), enabled: Boolean(item.enabled) })
    }
    return result
  }

  async function saveSources(kind: RegistryResourceKind, sources: RegistrySource[], installScope?: RegistryInstallScope) {
    const normalized = normalizeSources(kind, sources)
    if (kind === 'skill') {
      const current = skillDiscovery.settings()
      let nextTarget = current.installTarget
      if (installScope === 'workspace') nextTarget = 'agents-workspace'
      else if (installScope === 'user') nextTarget = 'agents-user'
      await skillDiscovery.save({ ...current, registries: normalized, installTarget: nextTarget })
      return { sources: normalized, installScope: getInstallScope('skill') }
    }
    await store.update(draft => {
      draft.registrySources = { ...draft.registrySources, [kind]: normalized }
      if (kind === 'extension' && installScope) {
        draft.extensionInstallScope = installScope
      }
    })
    return { sources: normalized, installScope: getInstallScope(kind) }
  }

  type DependencyCandidateInternal = RegistryDependencyCandidate & {
    name: string
    description: string
    maintainer?: string
    repo?: string
    payload?: RegistryEntryPayload
  }

  type ResolvedAgentDependency = {
    kind: RegistryDependencyKind
    name: string
    status: RegistryDependencyStatus
    source?: string
    sourceId?: string
    sourceKind?: RegistrySourceKind
    installRef?: string
    version?: string
    installedScope?: RegistryInstallScope
    existingSource?: string
    reason?: string
    candidates?: DependencyCandidateInternal[]
    requiredEnv?: string[]
    installedTargetId?: string
    description?: string
    maintainer?: string
    repo?: string
    payload?: RegistryEntryPayload
  }

  type DependencyContext = {
    workspacePath?: string
    skills: Awaited<ReturnType<typeof skillDiscovery.list>>
    skillStates: InstalledSkillState[]
    mcpServers: Awaited<ReturnType<typeof mcp.list>>['servers']
    extensions: Awaited<ReturnType<typeof extensions.listAll>>
    skillSources: RegistrySource[]
    mcpSources: RegistrySource[]
    extensionSources: RegistrySource[]
    sourceEntries: Map<string, Promise<{ entries: RawRegistryEntry[]; error?: string }>>
    skillsShResults: Map<string, Promise<{ candidates: DependencyCandidateInternal[]; error?: string }>>
  }

  async function createDependencyContext(workspacePath?: string): Promise<DependencyContext> {
    const [skills, mcpList, discoveredExtensions] = await Promise.all([
      skillDiscovery.list(workspacePath),
      mcp.list(),
      extensions.listAll(),
    ])
    return {
      workspacePath,
      skills,
      skillStates: await collectInstalledSkillStates(skills),
      mcpServers: mcpList.servers,
      extensions: discoveredExtensions,
      skillSources: getSources('skill'),
      mcpSources: getSources('mcp'),
      extensionSources: getSources('extension'),
      sourceEntries: new Map(),
      skillsShResults: new Map(),
    }
  }

  function templateVariables(kind: RegistryDependencyKind, payload?: RegistryEntryPayload): string[] {
    if (kind !== 'mcp' || !payload) return []
    const mcpPayload = payload as McpRegistryPayload
    const values = mcpPayload.transport === 'stdio'
      ? Object.values(mcpPayload.env ?? {})
      : Object.values(mcpPayload.headers ?? {})
    const variables = new Set<string>()
    for (const value of values) {
      for (const match of value.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) variables.add(match[1])
    }
    return [...variables]
  }

  function storedMcpRequiredEnv(name: string): string[] {
    const config = store.read().mcp[name]
    if (!config) return []
    return templateVariables('mcp', config.url !== undefined
      ? { transport: 'http', url: config.url, headers: config.headers ?? {} }
      : { transport: 'stdio', command: config.command ?? '', args: config.args ?? [], env: config.env ?? {} })
  }

  function candidateFromEntry(kind: RegistryDependencyKind, source: RegistrySource, entry: RawRegistryEntry): DependencyCandidateInternal {
    const repo = entry.repo ?? (kind === 'skill' ? skillRepoFromInstallRef(entry.installRef) : undefined)
    const maintainer = entry.maintainer ?? (kind === 'skill' ? skillMaintainerFromInstallRef(entry.installRef) : undefined)
    return {
      name: entry.name,
      source: source.name,
      sourceId: source.id,
      sourceKind: source.kind,
      installRef: entry.installRef,
      version: source.kind === 'skills-sh' ? 'latest' : entry.version,
      description: entry.description,
      ...(maintainer ? { maintainer } : {}),
      ...(repo ? { repo } : {}),
      ...(entry.payload ? { payload: entry.payload } : {}),
    }
  }

  async function loadSourceEntries(
    ctx: DependencyContext,
    kind: RegistryDependencyKind,
    source: RegistrySource,
  ): Promise<{ entries: RawRegistryEntry[]; error?: string }> {
    const key = `${kind}:${source.id}:${source.url ?? ''}`
    const cached = ctx.sourceEntries.get(key)
    if (cached) return cached
    const pending = (async () => {
      try {
        if (source.kind === 'official') return { entries: officialEntriesFor(kind) }
        if (source.kind === 'custom' && source.url) {
          const payload = await fetchJsonWithTimeout(source.url, 5000)
          return { entries: parseCustomRegistryPayload(kind, payload, source).entries }
        }
        return { entries: [] }
      } catch (cause) {
        return { entries: [], error: cause instanceof Error ? cause.message : String(cause) }
      }
    })()
    ctx.sourceEntries.set(key, pending)
    return pending
  }

  async function querySkillsSh(
    ctx: DependencyContext,
    source: RegistrySource,
    name: string,
  ): Promise<{ candidates: DependencyCandidateInternal[]; error?: string }> {
    const key = `${source.id}:${source.url ?? ''}:${name.trim().toLowerCase()}`
    const cached = ctx.skillsShResults.get(key)
    if (cached) return cached
    const pending = (async () => {
      try {
        const policy = {
          ...skillDiscovery.settings(),
          registries: [source],
        }
        const catalog = await fetchSkillRegistryCatalog(policy, [], name, ctx.workspacePath)
        const exact = catalog.entries.filter(item => item.name.trim().toLowerCase() === name.trim().toLowerCase())
        const candidates = exact.map(item => ({
          name: item.name,
          source: item.source,
          sourceId: item.sourceId ?? source.id,
          sourceKind: 'skills-sh' as const,
          installRef: item.installRef,
          version: 'latest',
          description: item.description,
          ...(item.maintainer ? { maintainer: item.maintainer } : {}),
          ...(item.repo ? { repo: item.repo } : {}),
        }))
        return {
          candidates,
          ...(catalog.warnings.length && candidates.length === 0 ? { error: catalog.warnings.join('; ') } : {}),
        }
      } catch (cause) {
        return { candidates: [], error: cause instanceof Error ? cause.message : String(cause) }
      }
    })()
    ctx.skillsShResults.set(key, pending)
    return pending
  }

  function dedupeCandidates(candidates: DependencyCandidateInternal[]): DependencyCandidateInternal[] {
    const seen = new Set<string>()
    const result: DependencyCandidateInternal[] = []
    for (const candidate of candidates) {
      const key = `${candidate.sourceId}:${candidate.sourceKind}:${candidate.installRef.trim().toLowerCase()}`
      if (seen.has(key)) continue
      seen.add(key)
      result.push(candidate)
    }
    return result
  }

  async function resolveRegistryCandidates(
    ctx: DependencyContext,
    kind: RegistryDependencyKind,
    name: string,
    includeSkillsSh: boolean,
  ): Promise<{ candidates: DependencyCandidateInternal[]; reasons: string[] }> {
    const sources = kind === 'skill' ? ctx.skillSources : kind === 'mcp' ? ctx.mcpSources : ctx.extensionSources
    const normalized = name.trim().toLowerCase()
    const reasons: string[] = []
    for (const source of sources.filter(item => item.enabled && item.kind === 'official')) {
      const loaded = await loadSourceEntries(ctx, kind, source)
      if (loaded.error) {
        reasons.push(`${source.name}: ${loaded.error}`)
        continue
      }
      const matched = loaded.entries.filter(entry => entry.name.trim().toLowerCase() === normalized)
      if (matched.length) return { candidates: dedupeCandidates(matched.map(entry => candidateFromEntry(kind, source, entry))), reasons }
    }
    const customCandidates: DependencyCandidateInternal[] = []
    for (const source of sources.filter(item => item.enabled && item.kind === 'custom')) {
      const loaded = await loadSourceEntries(ctx, kind, source)
      if (loaded.error) {
        reasons.push(`${source.name}: ${loaded.error}`)
        continue
      }
      for (const entry of loaded.entries.filter(item => item.name.trim().toLowerCase() === normalized)) {
        customCandidates.push(candidateFromEntry(kind, source, entry))
      }
    }
    if (customCandidates.length) return { candidates: dedupeCandidates(customCandidates), reasons }
    if (includeSkillsSh && kind === 'skill') {
      const skillsShCandidates: DependencyCandidateInternal[] = []
      for (const source of sources.filter(item => item.enabled && item.kind === 'skills-sh')) {
        const result = await querySkillsSh(ctx, source, name)
        if (result.error) reasons.push(`${source.name}: ${result.error}`)
        skillsShCandidates.push(...result.candidates)
      }
      return { candidates: dedupeCandidates(skillsShCandidates), reasons }
    }
    return { candidates: [], reasons }
  }

  function findSkillState(ctx: DependencyContext, name: string): InstalledSkillState | undefined {
    const normalized = name.trim().toLowerCase()
    return ctx.skillStates.find(state => state.name.trim().toLowerCase() === normalized)
  }

  function extensionMatches(
    extension: Awaited<ReturnType<typeof extensions.listAll>>[number],
    name: string,
    packageName?: string,
  ): boolean {
    const normalized = name.trim().toLowerCase()
    let slug = ''
    try {
      slug = sanitizeSkillSlug(name)
    } catch {
      slug = normalized
    }
    const extName = extension.name.trim().toLowerCase()
    const extPackage = extension.packageName?.trim().toLowerCase()
    return extName === normalized
      || extName === slug
      || extPackage === normalized
      || Boolean(packageName && extPackage === packageName.trim().toLowerCase())
      || Boolean(packageName && extName === packageName.trim().toLowerCase())
  }

  async function resolveAgentDependency(
    ctx: DependencyContext,
    kind: RegistryDependencyKind,
    name: string,
  ): Promise<ResolvedAgentDependency> {
    if (kind === 'skill') {
      const state = findSkillState(ctx, name)
      if (state) {
        if (state.managed) {
          const { candidates } = await resolveRegistryCandidates(ctx, 'skill', name, false)
          if (candidates.length > 0) {
            const identity = skillStateReference(state)
            const matches = candidates.some(candidate => skillSourceMatches(candidate, identity))
            if (!matches) {
              return {
                kind,
                name,
                status: 'conflict',
                existingSource: state.installRef ?? state.sourceName ?? state.localSource,
                reason: `Same-name skill is already installed from ${state.installRef ?? state.sourceName ?? 'another source'}.`,
                candidates,
                ...(state.scope ? { installedScope: state.scope } : {}),
                installedTargetId: state.id,
              }
            }
          }
        }
        return {
          kind,
          name,
          status: 'installed',
          source: state.sourceName ?? state.localSource,
          ...(state.sourceId ? { sourceId: state.sourceId } : {}),
          ...(state.sourceKind ? { sourceKind: state.sourceKind } : {}),
          ...(state.installRef ? { installRef: state.installRef } : {}),
          ...(state.version ? { version: state.version } : {}),
          installedScope: state.scope,
          installedTargetId: state.id,
        }
      }
      const { candidates, reasons } = await resolveRegistryCandidates(ctx, 'skill', name, true)
      return dependencyFromCandidates(kind, name, candidates, reasons, 'No enabled registry source provides this skill.')
    }
    if (kind === 'mcp') {
      const normalized = name.trim().toLowerCase()
      const existing = ctx.mcpServers.find(server => server.name.trim().toLowerCase() === normalized)
      if (existing) {
        const record = findInstallRecord('mcp', existing.name, 'user')
        const requiredEnv = storedMcpRequiredEnv(existing.name)
        return {
          kind,
          name,
          status: 'installed',
          source: existing.source,
          ...(record?.sourceId ? { sourceId: record.sourceId } : {}),
          ...(record?.sourceKind ? { sourceKind: record.sourceKind } : {}),
          ...(record?.installRef ? { installRef: record.installRef } : {}),
          ...(record?.version ? { version: record.version } : {}),
          ...(requiredEnv.length ? { requiredEnv } : {}),
          installedTargetId: existing.name,
        }
      }
      const { candidates, reasons } = await resolveRegistryCandidates(ctx, 'mcp', name, false)
      const resolved = dependencyFromCandidates(kind, name, candidates, reasons, 'No enabled registry source provides this MCP server.')
      if (resolved.payload) {
        const requiredEnv = templateVariables('mcp', resolved.payload)
        if (requiredEnv.length) resolved.requiredEnv = requiredEnv
      }
      return resolved
    }
    const direct = ctx.extensions.find(extension => extensionMatches(extension, name))
    if (direct) {
      const record = findInstallRecord('extension', name, getInstallScope('extension'))
      return {
        kind,
        name,
        status: 'installed',
        source: direct.source,
        ...(record?.sourceId ? { sourceId: record.sourceId } : {}),
        ...(record?.sourceKind ? { sourceKind: record.sourceKind } : {}),
        ...(record?.installRef ? { installRef: record.installRef } : {}),
        ...(direct.version || record?.version ? { version: direct.version ?? record?.version } : {}),
        installedTargetId: direct.id,
      }
    }
    const { candidates, reasons } = await resolveRegistryCandidates(ctx, 'extension', name, false)
    const packageNames = candidates
      .map(candidate => (isNpmExtensionPayload(candidate.payload) ? candidate.payload.packageName : undefined))
      .filter((value): value is string => Boolean(value))
    const installed = ctx.extensions.find(extension => extensionMatches(extension, name) || packageNames.some(pkg => extensionMatches(extension, name, pkg)))
    if (installed) {
      const record = findInstallRecord('extension', name, getInstallScope('extension'))
      return {
        kind,
        name,
        status: 'installed',
        source: installed.source,
        ...(record?.sourceId ? { sourceId: record.sourceId } : {}),
        ...(record?.sourceKind ? { sourceKind: record.sourceKind } : {}),
        ...(record?.installRef ? { installRef: record.installRef } : {}),
        ...(installed.version || record?.version ? { version: installed.version ?? record?.version } : {}),
        installedTargetId: installed.id,
      }
    }
    return dependencyFromCandidates(kind, name, candidates, reasons, 'No enabled registry source provides this extension.')
  }

  function dependencyFromCandidates(
    kind: RegistryDependencyKind,
    name: string,
    candidates: DependencyCandidateInternal[],
    reasons: string[],
    fallbackReason: string,
  ): ResolvedAgentDependency {
    if (candidates.length === 0) {
      return { kind, name, status: 'unresolved', reason: reasons.length ? reasons.join('; ') : fallbackReason }
    }
    if (candidates.length > 1) {
      return { kind, name, status: 'ambiguous', candidates, reason: 'Multiple same-name sources found.' }
    }
    const candidate = candidates[0]
    return {
      kind,
      name,
      status: 'available',
      source: candidate.source,
      sourceId: candidate.sourceId,
      sourceKind: candidate.sourceKind,
      installRef: candidate.installRef,
      version: candidate.version,
      description: candidate.description,
      ...(candidate.maintainer ? { maintainer: candidate.maintainer } : {}),
      ...(candidate.repo ? { repo: candidate.repo } : {}),
      ...(candidate.payload ? { payload: candidate.payload } : {}),
      ...(kind === 'mcp' ? { requiredEnv: templateVariables('mcp', candidate.payload) } : {}),
    }
  }

  function selectionMatchesCandidate(selection: RegistryDependencySelection, candidate: DependencyCandidateInternal): boolean {
    return selection.installRef.trim().toLowerCase() === candidate.installRef.trim().toLowerCase()
      && selection.sourceId === candidate.sourceId
      && selection.sourceKind === candidate.sourceKind
  }

  function applyDependencySelection(
    dependency: ResolvedAgentDependency,
    selections: RegistryDependencySelection[] | undefined,
  ): ResolvedAgentDependency {
    if (!selections?.length) return dependency
    const selection = selections.find(item =>
      item.kind === dependency.kind && item.name.trim().toLowerCase() === dependency.name.trim().toLowerCase())
    if (!selection) return dependency
    const candidate = dependency.candidates?.find(item => selectionMatchesCandidate(selection, item))
    if (!candidate) {
      if (dependency.status === 'ambiguous') {
        return { ...dependency, reason: `Selected source for ${dependency.kind} "${dependency.name}" is not available.` }
      }
      return dependency
    }
    return {
      kind: dependency.kind,
      name: dependency.name,
      status: 'available',
      source: candidate.source,
      sourceId: candidate.sourceId,
      sourceKind: candidate.sourceKind,
      installRef: candidate.installRef,
      version: candidate.version,
      description: candidate.description,
      ...(candidate.maintainer ? { maintainer: candidate.maintainer } : {}),
      ...(candidate.repo ? { repo: candidate.repo } : {}),
      ...(candidate.payload ? { payload: candidate.payload } : {}),
      ...(dependency.kind === 'mcp' ? { requiredEnv: templateVariables('mcp', candidate.payload) } : {}),
    }
  }

  async function resolveAgentDependencies(
    ctx: DependencyContext,
    payload: AgentRegistryPayload,
    selections?: RegistryDependencySelection[],
  ): Promise<ResolvedAgentDependency[]> {
    const specs: Array<{ kind: RegistryDependencyKind; name: string }> = [
      ...(payload.recommendedSkills ?? []).map(name => ({ kind: 'skill' as const, name })),
      ...(payload.recommendedMcpServers ?? []).map(name => ({ kind: 'mcp' as const, name })),
      ...(payload.recommendedExtensions ?? []).map(name => ({ kind: 'extension' as const, name })),
    ]
    return await Promise.all(specs.map(async spec =>
      applyDependencySelection(await resolveAgentDependency(ctx, spec.kind, spec.name), selections)))
  }

  function publicDependency(dependency: ResolvedAgentDependency): RegistryAgentDependency {
    const candidates = dependency.candidates?.map(candidate => ({
      source: candidate.source,
      sourceId: candidate.sourceId,
      sourceKind: candidate.sourceKind,
      installRef: candidate.installRef,
      version: candidate.version,
    }))
    return {
      kind: dependency.kind,
      name: dependency.name,
      status: dependency.status,
      ...(dependency.source ? { source: dependency.source } : {}),
      ...(dependency.sourceId ? { sourceId: dependency.sourceId } : {}),
      ...(dependency.sourceKind ? { sourceKind: dependency.sourceKind } : {}),
      ...(dependency.installRef ? { installRef: dependency.installRef } : {}),
      ...(dependency.version ? { version: dependency.version } : {}),
      ...(dependency.installedScope ? { installedScope: dependency.installedScope } : {}),
      ...(dependency.existingSource ? { existingSource: dependency.existingSource } : {}),
      ...(dependency.reason ? { reason: dependency.reason } : {}),
      ...(candidates?.length ? { candidates } : {}),
      ...(dependency.requiredEnv?.length ? { requiredEnv: dependency.requiredEnv } : {}),
    }
  }

  function destinationFor(kind: RegistryResourceKind, scope: RegistryInstallScope, workspacePath?: string, name?: string, payload?: RegistryEntryPayload): string {
    if (kind === 'skill') {
      let base = join(homedir(), '.agents', 'skills')
      if (scope === 'workspace') base = workspacePath ? join(workspacePath, '.agents', 'skills') : '<workspace>/.agents/skills'
      return name ? join(base, sanitizeSkillSlug(name), 'SKILL.md') : base
    }
    if (kind === 'extension') {
      if (isNpmExtensionPayload(payload)) return piNpmPackageDir(payload.packageName)
      let base = join(piAgentDir(), 'extensions')
      if (scope === 'workspace') base = workspacePath ? join(workspacePath, '.pi', 'extensions') : '<workspace>/.pi/extensions'
      return name ? join(base, sanitizeSkillSlug(name)) : base
    }
    if (kind === 'command') return 'Host preferences (commands)'
    if (kind === 'mcp') return 'Global MCP catalog (Host preferences, unmounted by default)'
    if (kind === 'team') return 'Host preferences (Teams)'
    return 'Host preferences (Agent profiles)'
  }

  function findInstallRecord(kind: RegistryResourceKind, name: string, scope: RegistryInstallScope): InstalledRegistryRecord | undefined {
    const installs = store.read().registryInstalls ?? {}
    return installs[installRecordKey(kind, name, scope)]
      ?? Object.values(installs).find(rec => rec.kind === kind && rec.name.toLowerCase() === name.trim().toLowerCase())
  }

  async function saveInstallRecord(record: InstalledRegistryRecord) {
    await store.update(draft => {
      draft.registryInstalls = {
        ...draft.registryInstalls,
        [installRecordKey(record.kind, record.name, record.scope)]: record,
      }
    })
  }

  async function removeInstallRecord(kind: RegistryResourceKind, name: string, scope: RegistryInstallScope) {
    await store.update(draft => {
      if (!draft.registryInstalls) return
      const key = installRecordKey(kind, name, scope)
      delete draft.registryInstalls[key]
      for (const [k, rec] of Object.entries(draft.registryInstalls)) {
        if (rec.kind === kind && rec.name.toLowerCase() === name.trim().toLowerCase()) {
          delete draft.registryInstalls[k]
        }
      }
    })
  }

  function skillStateReference(state: InstalledSkillState): InstalledSkillReference {
    return {
      name: state.name,
      ...(state.installRef ? { installRef: state.installRef } : {}),
      ...(state.sourceId ? { sourceId: state.sourceId } : {}),
      ...(state.sourceName ? { sourceName: state.sourceName } : {}),
      ...(state.sourceKind ? { sourceKind: state.sourceKind } : {}),
      ...(state.maintainer ? { maintainer: state.maintainer } : {}),
      ...(state.repo ? { repo: state.repo } : {}),
      ...(state.version ? { version: state.version } : {}),
      scope: state.scope,
      ...(state.directory ? { path: state.directory } : {}),
    }
  }

  async function collectInstalledSkillStates(
    installedSkills: Awaited<ReturnType<typeof skillDiscovery.list>>,
  ): Promise<InstalledSkillState[]> {
    const records = Object.values(store.read().registryInstalls ?? {}).filter(record => record.kind === 'skill')
    const states: InstalledSkillState[] = []
    for (const skill of installedSkills) {
      const directory = (skill as { directory?: string }).directory
      const metadata = directory ? await readSkillSourceMetadata(directory) : undefined
      const nameMatches = records.filter(record => record.name.toLowerCase() === skill.name.toLowerCase())
      const record = (directory ? nameMatches.find(record => record.targetId === directory) : undefined)
        ?? (metadata?.installRef
          ? nameMatches.find(record => record.installRef.trim().toLowerCase() === metadata.installRef.trim().toLowerCase())
          : undefined)
        ?? (metadata?.scope ? nameMatches.find(record => record.scope === metadata.scope) : undefined)
        ?? nameMatches[0]
      const installRef = metadata?.installRef ?? record?.installRef
      const sourceKind = metadata?.sourceKind ?? record?.sourceKind
      const scope = metadata?.scope ?? record?.scope ?? (skill.source === 'Workspace' ? 'workspace' : 'user')
      states.push({
        id: skill.id,
        name: metadata?.name ?? skill.name,
        ...(directory ? { directory } : {}),
        localSource: skill.source,
        scope,
        managed: Boolean(installRef),
        ...(installRef ? { installRef } : {}),
        ...(metadata?.sourceId || record?.sourceId ? { sourceId: metadata?.sourceId ?? record?.sourceId } : {}),
        ...(metadata?.sourceName || record?.sourceName ? { sourceName: metadata?.sourceName ?? record?.sourceName } : {}),
        ...(sourceKind ? { sourceKind } : {}),
        ...(metadata?.maintainer || record?.maintainer || (installRef ? skillMaintainerFromInstallRef(installRef) : undefined)
          ? { maintainer: metadata?.maintainer ?? record?.maintainer ?? skillMaintainerFromInstallRef(installRef ?? '') }
          : {}),
        ...(metadata?.repo || record?.repo || (installRef ? skillRepoFromInstallRef(installRef) : undefined)
          ? { repo: metadata?.repo ?? record?.repo ?? skillRepoFromInstallRef(installRef ?? '') }
          : {}),
        ...(metadata?.version || record?.version ? { version: metadata?.version ?? record?.version } : {}),
        ...(record ? { record } : {}),
      })
    }
    return states
  }

  function skillStateMatchesEntry(state: InstalledSkillState, entry: {
    name: string
    installRef: string
    sourceId?: string
    sourceKind: RegistrySourceKind
  }): boolean {
    if (!state.managed) return false
    return skillSourceMatches(entry, skillStateReference(state))
  }

  function findSkillInstallRecordForIdentity(
    identity: { name: string; installRef?: string; sourceId?: string; sourceKind?: RegistrySourceKind },
    preferredScope?: RegistryInstallScope,
  ): InstalledRegistryRecord | undefined {
    const records = Object.values(store.read().registryInstalls ?? {})
      .filter(record => record.kind === 'skill' && skillSourceMatches(identity, record))
    return (preferredScope ? records.find(record => record.scope === preferredScope) : undefined) ?? records[0]
  }

  async function removeSkillInstallRecord(record: InstalledRegistryRecord) {
    await store.update(draft => {
      if (!draft.registryInstalls) return
      delete draft.registryInstalls[installRecordKey('skill', record.name, record.scope)]
      for (const [key, candidate] of Object.entries(draft.registryInstalls)) {
        if (candidate.kind === 'skill' && candidate.name.toLowerCase() === record.name.toLowerCase()
          && candidate.scope === record.scope && candidate.sourceId === record.sourceId
          && candidate.installRef.trim().toLowerCase() === record.installRef.trim().toLowerCase()) {
          delete draft.registryInstalls[key]
        }
      }
    })
  }

  function sameNameConflictFor(
    states: InstalledSkillState[],
    entry: { name: string; installRef: string; sourceId?: string; sourceKind: RegistrySourceKind },
    workspacePath?: string,
  ): RegistryCatalogEntry['sameNameConflict'] {
    const conflict = states.find(state => state.name.trim().toLowerCase() === entry.name.trim().toLowerCase())
    if (!conflict) return undefined
    return {
      name: conflict.name,
      path: conflict.record?.targetId ?? conflict.directory ?? destinationFor('skill', conflict.scope, workspacePath, conflict.name),
      scope: conflict.scope,
      managed: conflict.managed,
      ...(conflict.installRef ? { installRef: conflict.installRef } : {}),
      ...(conflict.sourceId ? { sourceId: conflict.sourceId } : {}),
      ...(conflict.sourceName ? { source: conflict.sourceName } : {}),
      ...(conflict.sourceKind ? { sourceKind: conflict.sourceKind } : {}),
      ...(conflict.maintainer ? { maintainer: conflict.maintainer } : {}),
      ...(conflict.repo ? { repo: conflict.repo } : {}),
      ...(conflict.version ? { version: conflict.version } : {}),
    }
  }

  async function currentLocalHash(
    kind: RegistryResourceKind,
    name: string,
    scope: RegistryInstallScope,
    workspacePath?: string,
    packageName?: string,
  ): Promise<string | undefined> {
    if (kind === 'skill') {
      try {
        const baseDir = resolveInstallDirectory(scope === 'workspace' ? 'agents-workspace' : 'agents-user', workspacePath)
        const dir = safeSubdir(baseDir, name)
        const text = await readFile(join(dir, 'SKILL.md'), 'utf8')
        return sha256(text.trim())
      } catch {
        return undefined
      }
    }
    if (kind === 'command') {
      const cmd = commands.custom().find(item => item.name === name)
      if (!cmd || cmd.source !== 'prompt') return undefined
      return hashPayload('command', cmd.description, { argumentHint: cmd.argumentHint, body: cmd.body })
    }
    if (kind === 'mcp') {
      const cfg = store.read().mcp[name]
      if (!cfg) return undefined
      const payload: McpRegistryPayload = cfg.url
        ? { transport: 'http', url: cfg.url, headers: cfg.headers ?? {} }
        : { transport: 'stdio', command: cfg.command ?? '', args: cfg.args ?? [], env: cfg.env ?? {} }
      return hashPayload('mcp', '', payload)
    }
    if (kind === 'extension') {
      if (packageName) {
        try {
          const pkg = JSON.parse(await readFile(join(piNpmPackageDir(packageName), 'package.json'), 'utf8')) as Record<string, unknown>
          const installedName = typeof pkg.name === 'string' && pkg.name.trim() ? pkg.name.trim() : packageName
          const installedVersion = typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : undefined
          return hashPayload('extension', '', { packageName: installedName, ...(installedVersion ? { version: installedVersion } : {}) })
        } catch {
          return undefined
        }
      }
      try {
        const baseDir = resolveExtensionInstallDir(scope, workspacePath)
        const dir = safeSubdir(baseDir, name)
        for (const filename of ALLOWED_EXT_FILES) {
          const text = await readFile(join(dir, filename), 'utf8').catch(() => undefined)
          if (text !== undefined) return sha256(text.trim())
        }
        return undefined
      } catch {
        return undefined
      }
    }
    if (kind === 'team') {
      const team = teams.list().find(item => item.name.toLowerCase() === name.trim().toLowerCase())
      if (!team) return undefined
      const profileNameById = new Map(profiles.list().map(item => [item.id, item.name]))
      return hashPayload('team', '', {
        mode: team.mode,
        workflow: team.workflow,
        leader: profileNameById.get(team.leaderProfileId) ?? team.leaderProfileId,
        members: team.members.map(member => ({
          agent: profileNameById.get(member.profileId) ?? member.profileId,
          role: member.role,
          artifact: member.artifact,
          handoff: member.handoff,
        })),
      })
    }
    const profile = profiles.list().find(item => item.name.toLowerCase() === name.trim().toLowerCase())
    if (!profile) return undefined
    return hashPayload('agent', profile.description, {
      instructions: profile.instructions,
      tools: profile.tools,
      memory: profile.memory,
    })
  }

  async function catalog(kind: RegistryResourceKind, query = '', workspacePath?: string): Promise<RegistryCatalogResponse> {
    const sources = getSources(kind)
    const installScope = getInstallScope(kind)
    const installDestination = destinationFor(kind, installScope, workspacePath)
    const warnings: string[] = []
    const needle = query.trim().toLowerCase()

    // Collect currently installed state for accurate status & dependency resolution
    const installedSkills = kind === 'skill' || kind === 'agent'
      ? await skillDiscovery.list(workspacePath)
      : []
    const installedSkillStates = kind === 'skill' || kind === 'agent' ? await collectInstalledSkillStates(installedSkills) : []
    const installedSkillReferences = installedSkillStates.filter(state => state.managed).map(skillStateReference)
    const installedCommandNames = kind === 'command'
      ? new Set(commands.custom().map(c => c.name))
      : new Set<string>()
    const mcpList = kind === 'mcp' || kind === 'agent' ? await mcp.list() : undefined
    const installedMcpNames = new Set((mcpList?.servers ?? []).map(s => s.name))
    const installedExtensions = kind === 'agent'
      ? await extensions.listAll()
      : kind === 'extension'
        ? await extensions.list(workspacePath)
        : []
    const installedExtNames = new Set(installedExtensions.map(e => e.name.toLowerCase()))
    const installedExtPackages = new Map<string, string | undefined>()
    for (const ext of installedExtensions) {
      if (ext.packageName) installedExtPackages.set(ext.packageName.toLowerCase(), ext.version)
    }
    const installedProfiles = kind === 'agent' || kind === 'team' ? profiles.list() : []
    const installedTeams = kind === 'team' ? teams.list() : []
    const dependencyContext: DependencyContext | undefined = kind === 'agent'
      ? {
        workspacePath,
        skills: installedSkills,
        skillStates: installedSkillStates,
        mcpServers: mcpList?.servers ?? [],
        extensions: installedExtensions,
        skillSources: getSources('skill'),
        mcpSources: getSources('mcp'),
        extensionSources: getSources('extension'),
        sourceEntries: new Map(),
        skillsShResults: new Map(),
      }
      : undefined

    const entries: RegistryCatalogEntry[] = []

    const matchesQuery = (name: string, description: string, tags?: string[]) =>
      !needle || `${name} ${description} ${(tags ?? []).join(' ')}`.toLowerCase().includes(needle)

    const buildEntry = async (
      raw: RawRegistryEntry,
      source: RegistrySource,
    ): Promise<RegistryCatalogEntry> => {
      let record = kind === 'skill' ? undefined : findInstallRecord(kind, raw.name, installScope)
      const npmPackage = kind === 'extension' && isNpmExtensionPayload(raw.payload) ? raw.payload.packageName : undefined
      let isInstalled = false
      let targetId = record?.targetId
      let skillState: InstalledSkillState | undefined
      let sameNameConflict: RegistryCatalogEntry['sameNameConflict']

      if (kind === 'skill') {
        const identity = { name: raw.name, installRef: raw.installRef, sourceId: source.id, sourceKind: source.kind }
        skillState = installedSkillStates.find(state => skillStateMatchesEntry(state, identity))
        isInstalled = Boolean(skillState)
        if (skillState) {
          record = skillState.record ?? findSkillInstallRecordForIdentity(identity, installScope)
          targetId = record?.targetId ?? skillState.directory
        } else {
          sameNameConflict = sameNameConflictFor(installedSkillStates, identity, workspacePath)
        }
      } else if (kind === 'command') {
        isInstalled = installedCommandNames.has(raw.name)
      } else if (kind === 'mcp') {
        isInstalled = installedMcpNames.has(raw.name)
      } else if (kind === 'extension') {
        const slug = sanitizeSkillSlug(raw.name)
        isInstalled = Boolean(npmPackage && installedExtPackages.has(npmPackage.toLowerCase()))
          || installedExtNames.has(raw.name.toLowerCase()) || installedExtNames.has(slug)
      } else if (kind === 'agent') {
        const found = installedProfiles.find(p => p.name.toLowerCase() === raw.name.toLowerCase())
        isInstalled = Boolean(found)
        if (found) targetId = found.id
      } else if (kind === 'team') {
        const found = installedTeams.find(item => item.name.toLowerCase() === raw.name.toLowerCase())
        isInstalled = Boolean(found)
        if (found) targetId = found.id
      }

      const installedVersion = isInstalled
        ? (record?.version ?? skillState?.version ?? (npmPackage ? installedExtPackages.get(npmPackage.toLowerCase()) : undefined))
        : undefined
      const cmp = installedVersion ? compareRegistryVersions(raw.version, installedVersion) : 0
      const upgradeAvailable = Boolean(isInstalled && record && installedVersion && cmp > 0)
      const installedNewer = Boolean(isInstalled && record && installedVersion && cmp < 0)
      let locallyModified = false
      if (isInstalled && record?.contentHash) {
        const localHash = await currentLocalHash(kind, raw.name, record.scope, workspacePath, record.packageName)
        if (localHash && localHash !== record.contentHash) locallyModified = true
      }

      const missingDependencies: string[] = []
      let dependencies: RegistryAgentDependency[] | undefined
      if (kind === 'agent' && dependencyContext) {
        const p = raw.payload as AgentRegistryPayload
        const resolved = await resolveAgentDependencies(dependencyContext, p)
        dependencies = resolved.map(publicDependency)
        for (const dep of resolved) {
          if (dep.status === 'installed') continue
          const label = dep.kind === 'skill' ? 'Skill' : dep.kind === 'mcp' ? 'MCP server' : 'Extension'
          missingDependencies.push(`${label}: ${dep.name}`)
        }
      } else if (kind === 'team') {
        const p = raw.payload as TeamRegistryPayload
        const requiredNames = [...new Set([p.leader, ...p.members.map(member => member.agent)])]
        for (const agentName of requiredNames) {
          const exists = installedProfiles.some(profile => profile.name.toLowerCase() === agentName.toLowerCase())
          if (!exists) missingDependencies.push(`Agent: ${agentName}`)
        }
      }

      const repo = raw.repo ?? (kind === 'skill' ? skillRepoFromInstallRef(raw.installRef) : undefined)
      const maintainer = raw.maintainer ?? (kind === 'skill' ? skillMaintainerFromInstallRef(raw.installRef) : undefined)

      return {
        id: `${source.id}:${raw.name}`,
        kind,
        name: raw.name,
        description: raw.description,
        source: source.name,
        sourceId: source.id,
        sourceKind: source.kind,
        ...(maintainer ? { maintainer } : {}),
        ...(repo ? { repo } : {}),
        version: raw.version,
        installRef: raw.installRef,
        homepage: raw.homepage,
        tags: raw.tags,
        payload: raw.payload,
        preview: formatPreview(kind, raw.name, raw.description, raw.payload),
        destination: destinationFor(kind, installScope, workspacePath, raw.name, raw.payload),
        securityNotice: SECURITY_NOTICES[kind],
        installed: isInstalled,
        ...(installedVersion ? { installedVersion } : {}),
        ...(isInstalled && (record || skillState) ? { installedScope: record?.scope ?? skillState?.scope } : {}),
        ...(targetId ? { installedTargetId: targetId } : {}),
        ...(upgradeAvailable ? { upgradeAvailable } : {}),
        ...(installedNewer ? { installedNewer } : {}),
        ...(locallyModified ? { locallyModified } : {}),
        ...(missingDependencies.length ? { missingDependencies } : {}),
        ...(dependencies?.length ? { dependencies } : {}),
        ...(sameNameConflict ? { sameNameConflict } : {}),
      }
    }

    await Promise.all(sources.filter(src => src.enabled).map(async source => {
      try {
        if (source.kind === 'official') {
          const matched = officialEntriesFor(kind).filter(item => matchesQuery(item.name, item.description, item.tags))
          entries.push(...await Promise.all(matched.map(item => buildEntry(item, source))))
        } else if (kind === 'skill' && source.kind === 'skills-sh') {
          const legacy = await fetchSkillRegistryCatalog(
            { ...skillDiscovery.settings(), registries: [source] },
            installedSkillReferences,
            query,
            workspacePath,
          )
          warnings.push(...legacy.warnings)
          for (const item of legacy.entries) {
            const identity = {
              name: item.name,
              installRef: item.installRef,
              sourceId: item.sourceId ?? source.id,
              sourceKind: 'skills-sh' as const,
            }
            const state = installedSkillStates.find(candidate => skillStateMatchesEntry(candidate, identity))
            const record = state?.record ?? (state ? findSkillInstallRecordForIdentity(identity, installScope) : undefined)
            const installedVersion = record?.version ?? state?.version
            const repo = item.repo ?? skillRepoFromInstallRef(item.installRef)
            const maintainer = item.maintainer ?? skillMaintainerFromInstallRef(item.installRef)
            const sameNameConflict = state ? undefined : sameNameConflictFor(installedSkillStates, identity, workspacePath)
            entries.push({
              id: item.id,
              kind: 'skill',
              name: item.name,
              description: item.description,
              source: item.source,
              sourceId: item.sourceId ?? source.id,
              sourceKind: 'skills-sh',
              ...(maintainer ? { maintainer } : {}),
              ...(repo ? { repo } : {}),
              version: 'latest',
              installRef: item.installRef,
              homepage: item.homepage,
              preview: `Will install via: npx --yes skills add ${item.installRef} -y${installScope === 'user' ? ' -g' : ''}`,
              destination: destinationFor('skill', installScope, workspacePath, item.name),
              securityNotice: SECURITY_NOTICES.skill,
              installed: Boolean(state),
              ...(installedVersion ? { installedVersion } : {}),
              ...(state ? { installedScope: record?.scope ?? state.scope } : {}),
              ...(state ? { installedTargetId: record?.targetId ?? state.directory } : {}),
              ...(sameNameConflict ? { sameNameConflict } : {}),
            })
          }
        } else if (source.kind === 'custom' && source.url) {
          const payload = await fetchJsonWithTimeout(source.url, 5000)
          const parsed = parseCustomRegistryPayload(kind, payload, source)
          if (parsed.skipped > 0) {
            warnings.push(`${source.name}: skipped ${parsed.skipped} malformed ${parsed.skipped === 1 ? 'entry' : 'entries'}.`)
          }
          const matched = parsed.entries.filter(item => matchesQuery(item.name, item.description, item.tags))
          entries.push(...await Promise.all(matched.map(item => buildEntry(item, source))))
        }
      } catch (cause) {
        const reason = cause instanceof Error ? cause.message : String(cause)
        warnings.push(`${source.name}: ${reason}`)
      }
    }))

    return {
      kind,
      entries,
      warnings,
      installScope,
      installDestination,
      sources,
    }
  }

  function resolveEntryPayload(kind: RegistryResourceKind, request: RegistryInstallRequest | RegistryUpgradeRequest): {
    description: string
    version: string
    payload?: RegistryEntryPayload
  } {
    if (request.sourceKind === 'official') {
      const official = officialEntriesFor(kind).find(item =>
        item.name.toLowerCase() === request.name.trim().toLowerCase() || item.installRef === request.installRef)
      if (official) {
        return {
          description: official.description,
          version: request.version?.trim() || official.version,
          payload: request.payload ? validateAndNormalizePayload(kind, request.payload) ?? official.payload : official.payload,
        }
      }
    }
    const payload = request.payload ? validateAndNormalizePayload(kind, request.payload) : undefined
    return {
      description: request.description?.trim() ?? '',
      version: request.version?.trim() || '1.0.0',
      payload,
    }
  }

  async function applyWrite(
    kind: RegistryResourceKind,
    mode: 'install' | 'upgrade',
    request: RegistryInstallRequest | RegistryUpgradeRequest,
    workspacePath?: string,
  ): Promise<RegistryInstallResult> {
    const scope: RegistryInstallScope = request.scope ?? getInstallScope(kind)
    const overwrite = mode === 'upgrade' ? true : Boolean((request as RegistryInstallRequest).overwrite)
    const force = mode === 'upgrade' ? Boolean((request as RegistryUpgradeRequest).force) : false
    const resolved = resolveEntryPayload(kind, request)
    const sourceId = request.sourceId?.trim() || request.sourceKind
    let fallbackSourceName = 'Custom Registry'
    if (request.sourceKind === 'official') fallbackSourceName = 'Official Index'
    else if (request.sourceKind === 'skills-sh') fallbackSourceName = 'skills.sh'
    const sourceName = getSources(kind).find(s => s.id === sourceId)?.name ?? fallbackSourceName
    const skillIdentity = { name: request.name, installRef: request.installRef, sourceId, sourceKind: request.sourceKind }
    const maintainer = request.maintainer?.trim() || (kind === 'skill' ? skillMaintainerFromInstallRef(request.installRef) : undefined)
    const repo = kind === 'skill' ? skillRepoFromInstallRef(request.installRef) : undefined

    // Upgrade guards: prevent silent downgrade & silent overwrite of local modifications
    if (mode === 'upgrade') {
      const record = kind === 'skill'
        ? findSkillInstallRecordForIdentity(skillIdentity, scope)
        : findInstallRecord(kind, request.name, scope)
      const isBuiltinDefaultChat = kind === 'agent'
        && request.name.trim().toLowerCase() === 'chat'
        && profiles.list().some(item => item.id === 'default' && item.name.toLowerCase() === 'chat')
      if (!record && !isBuiltinDefaultChat) {
        throw new Error(`"${request.name}" is not tracked as a registry-installed ${kind}.`)
      }
      if (record) {
        const cmp = compareRegistryVersions(resolved.version, record.version)
        if (cmp < 0 && !force) {
          throw new RegistryConflictError(
            `Installed version (${record.version}) is newer than registry version (${resolved.version}). Refusing to downgrade.`,
            'installed_newer',
          )
        }
        const localHash = await currentLocalHash(kind, request.name, record.scope, workspacePath, record.packageName)
        if (localHash && record.contentHash && localHash !== record.contentHash && !force) {
          throw new RegistryConflictError(
            `"${request.name}" has local modifications. Confirm force upgrade to overwrite local changes.`,
            'locally_modified',
          )
        }
      }
    }

    const now = Date.now()
    const existingRecord = kind === 'skill'
      ? findSkillInstallRecordForIdentity(skillIdentity, scope)
      : findInstallRecord(kind, request.name, scope)

    if (kind === 'skill') {
      const skillPayload = resolved.payload as SkillRegistryPayload | undefined
      const policy = {
        ...skillDiscovery.settings(),
        installTarget: (scope === 'workspace' ? 'agents-workspace' : 'agents-user') as 'agents-workspace' | 'agents-user',
      }
      const result = await installRegistrySkill({
        name: request.name,
        sourceKind: request.sourceKind,
        installRef: request.installRef,
        sourceId,
        sourceName,
        ...(maintainer ? { maintainer } : {}),
        ...(repo ? { repo } : {}),
        version: resolved.version,
        content: skillPayload?.content,
        overwrite,
      }, policy, workspacePath)
      if (scope === 'user') {
        const currentPolicy = skillDiscovery.settings()
        const nextPolicy = ensureAgentsUserPath(currentPolicy)
        if (nextPolicy !== currentPolicy) await skillDiscovery.save(nextPolicy)
      }
      const finalHash = skillPayload?.content
        ? sha256(skillPayload.content.trim())
        : (await currentLocalHash('skill', request.name, scope, workspacePath) ?? '')
      await saveInstallRecord({
        kind: 'skill',
        name: request.name,
        sourceId,
        sourceName,
        sourceKind: request.sourceKind,
        installRef: request.installRef,
        version: resolved.version,
        contentHash: finalHash,
        scope,
        targetId: result.installedPath,
        ...(maintainer ? { maintainer } : {}),
        ...(repo ? { repo } : {}),
        installedAt: existingRecord?.installedAt ?? now,
        updatedAt: now,
      })
      return { kind: 'skill', name: request.name, version: resolved.version, destination: result.installedPath }
    }

    if (!resolved.payload) {
      throw new Error(`Invalid or missing payload for ${kind} "${request.name}".`)
    }

    if (kind === 'command') {
      const name = commandName.parse(request.name)
      const p = resolved.payload as CommandRegistryPayload
      const description = resolved.description || `Installed command /${name}`
      const existing = commands.custom().find(item => item.name === name)
      if (existing && !overwrite) {
        throw new RegistryConflictError(`Command "/${name}" already exists.`, 'conflict')
      }
      const status = await commands.save(
        { name, description, ...(p.argumentHint ? { argumentHint: p.argumentHint } : {}), source: 'prompt', body: p.body },
        existing ? name : undefined,
      )
      if (status === 'conflict') throw new RegistryConflictError(`Command "/${name}" conflicts with an existing command.`, 'conflict')
      await saveInstallRecord({
        kind: 'command',
        name,
        sourceId,
        sourceName,
        sourceKind: request.sourceKind,
        installRef: request.installRef,
        version: resolved.version,
        contentHash: hashPayload('command', description, p),
        scope: 'user',
        installedAt: existingRecord?.installedAt ?? now,
        updatedAt: now,
      })
      return { kind: 'command', name, version: resolved.version, destination: destinationFor('command', 'user') }
    }

    if (kind === 'mcp') {
      if (!MCP_NAME_RE.test(request.name)) throw new Error('Invalid MCP server name.')
      const p = resolved.payload as McpRegistryPayload
      const list = await mcp.list()
      const existing = list.servers.find(s => s.name === request.name)
      if (existing && !overwrite) {
        throw new RegistryConflictError(`MCP server "${request.name}" already exists.`, 'conflict')
      }
      if (existing?.source === 'pi') {
        throw new RegistryConflictError(`MCP server "${request.name}" is managed by Pi configuration (read-only).`, 'conflict')
      }
      if (existing) {
        const res = p.transport === 'stdio'
          ? await mcp.update(request.name, { transport: 'stdio', command: p.command, args: p.args, env: p.env ?? {} })
          : await mcp.update(request.name, { transport: 'http', url: p.url, headers: p.headers ?? {} })
        if (res !== 'ok') throw new Error(`Failed to update MCP server "${request.name}" (${res}).`)
      } else {
        const ok = p.transport === 'stdio'
          ? await mcp.add({ name: request.name, command: p.command, args: p.args, env: p.env ?? {} })
          : await mcp.add({ name: request.name, url: p.url, headers: p.headers ?? {} })
        if (!ok) throw new Error(`Invalid MCP configuration for "${request.name}".`)
      }
      await saveInstallRecord({
        kind: 'mcp',
        name: request.name,
        sourceId,
        sourceName,
        sourceKind: request.sourceKind,
        installRef: request.installRef,
        version: resolved.version,
        contentHash: hashPayload('mcp', '', p),
        scope: 'user',
        installedAt: existingRecord?.installedAt ?? now,
        updatedAt: now,
      })
      return { kind: 'mcp', name: request.name, version: resolved.version, destination: destinationFor('mcp', 'user') }
    }

    if (kind === 'extension') {
      const p = resolved.payload as ExtensionRegistryPayload
      if (isNpmExtensionPayload(p)) {
        const version = p.version ?? resolved.version
        const targetDir = await installNpmPiPackage(p.packageName, version, overwrite)
        await extensions.reload(workspacePath)
        await saveInstallRecord({
          kind: 'extension',
          name: request.name,
          sourceId,
          sourceName,
          sourceKind: request.sourceKind,
          installRef: request.installRef,
          version,
          contentHash: hashPayload('extension', '', { packageName: p.packageName, version }),
          scope: 'user',
          targetId: targetDir,
          packageName: p.packageName,
          installedAt: existingRecord?.installedAt ?? now,
          updatedAt: now,
        })
        return { kind: 'extension', name: request.name, version, destination: targetDir }
      }
      const baseDir = resolveExtensionInstallDir(scope, workspacePath)
      const extDir = safeSubdir(baseDir, request.name)
      const exists = await stat(extDir).catch(() => undefined)
      if (exists && !overwrite) {
        throw new RegistryConflictError(`Extension "${request.name}" already exists at ${extDir}.`, 'conflict')
      }
      await mkdir(extDir, { recursive: true })
      const pkg = {
        name: sanitizeSkillSlug(request.name),
        version: resolved.version,
        description: resolved.description || `Extension ${request.name}`,
        type: 'module',
        pi: { extensions: [`./${p.filename}`] },
      }
      await writeFile(join(extDir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`, 'utf8')
      await writeFile(join(extDir, p.filename), `${p.content.trim()}\n`, 'utf8')
      await extensions.reload(workspacePath)
      await saveInstallRecord({
        kind: 'extension',
        name: request.name,
        sourceId,
        sourceName,
        sourceKind: request.sourceKind,
        installRef: request.installRef,
        version: resolved.version,
        contentHash: hashPayload('extension', '', p),
        scope,
        targetId: extDir,
        installedAt: existingRecord?.installedAt ?? now,
        updatedAt: now,
      })
      return { kind: 'extension', name: request.name, version: resolved.version, destination: extDir }
    }

    if (kind === 'team') {
      const p = resolved.payload as TeamRegistryPayload
      const existing = teams.list().find(item => item.name.toLowerCase() === request.name.trim().toLowerCase())
      if (existing && !overwrite) {
        throw new RegistryConflictError(`Team "${request.name}" already exists.`, 'conflict')
      }
      const warnings: string[] = []
      const officialAgents = officialEntriesFor('agent')
      const resolveOrInstallAgent = async (agentName: string): Promise<string> => {
        const match = profiles.list().find(item => item.name.toLowerCase() === agentName.toLowerCase())
        if (match) return match.id
        const official = officialAgents.find(entry => entry.name.toLowerCase() === agentName.toLowerCase())
        if (!official) {
          throw new Error(`Team "${request.name}" requires agent "${agentName}", which is not installed or available in the official index.`)
        }
        const officialPayload = official.payload as AgentRegistryPayload
        const availableSkills = await skillDiscovery.list(workspacePath)
        const skillByName = new Map(availableSkills.map(item => [item.name.toLowerCase(), item.id]))
        const boundSkillIds: string[] = []
        const missingDeps: string[] = []
        for (const reqSkill of officialPayload.recommendedSkills ?? []) {
          const found = skillByName.get(reqSkill.toLowerCase())
          if (found) boundSkillIds.push(found)
          else missingDeps.push(`Skill: ${reqSkill}`)
        }
        const configuredMcp = new Set((await mcp.list()).servers.map(item => item.name.toLowerCase()))
        const boundMcp: string[] = []
        for (const reqMcp of officialPayload.recommendedMcpServers ?? []) {
          if (configuredMcp.has(reqMcp.toLowerCase())) boundMcp.push(reqMcp)
          else missingDeps.push(`MCP: ${reqMcp}`)
        }
        const createdProfile = await profiles.add({
          name: official.name,
          description: official.description,
          instructions: officialPayload.instructions,
          skillIds: [...new Set(boundSkillIds)],
          extensionIds: [],
          mcpServers: [...new Set(boundMcp)],
          tools: officialPayload.tools ?? [...DEFAULT_PROFILE_TOOLS],
          memory: officialPayload.memory ?? { ...DEFAULT_PROFILE_MEMORY },
        })
        if (!createdProfile) throw new Error(`Failed to install official agent "${agentName}".`)
        await saveInstallRecord({
          kind: 'agent',
          name: official.name,
          sourceId: 'official',
          sourceName: 'Official Index',
          sourceKind: 'official',
          installRef: official.installRef,
          version: official.version,
          contentHash: hashPayload('agent', official.description, officialPayload),
          scope: 'user',
          targetId: createdProfile.id,
          installedAt: now,
          updatedAt: now,
        })
        if (missingDeps.length) {
          warnings.push(`Agent "${official.name}" installed; optional dependencies not yet installed locally: ${missingDeps.join(', ')}.`)
        }
        return createdProfile.id
      }
      const leaderProfileId = await resolveOrInstallAgent(p.leader)
      const resolvedMembers = []
      for (const member of p.members) {
        const profileId = await resolveOrInstallAgent(member.agent)
        resolvedMembers.push({ profileId, role: member.role, artifact: member.artifact, handoff: member.handoff })
      }
      const teamPayload = {
        name: request.name.trim(),
        workflow: p.workflow,
        mode: p.mode,
        leaderProfileId,
        members: resolvedMembers,
        ...(p.budget ? { budget: p.budget } : {}),
      }
      const saved = existing
        ? await teams.save(existing.id, teamPayload)
        : await teams.add(teamPayload)
      if (!('team' in saved) || !saved.team) {
        throw new Error(saved.error ?? `Failed to save team "${request.name}".`)
      }
      const canonicalHash = hashPayload('team', '', {
        mode: p.mode,
        workflow: p.workflow,
        leader: p.leader,
        members: p.members.map(member => ({
          agent: member.agent,
          role: member.role,
          artifact: member.artifact,
          handoff: member.handoff,
        })),
      })
      await saveInstallRecord({
        kind: 'team',
        name: request.name.trim(),
        sourceId,
        sourceName,
        sourceKind: request.sourceKind,
        installRef: request.installRef,
        version: resolved.version,
        contentHash: canonicalHash,
        scope: 'user',
        targetId: saved.team.id,
        installedAt: existingRecord?.installedAt ?? now,
        updatedAt: now,
      })
      return {
        kind: 'team',
        name: request.name.trim(),
        version: resolved.version,
        destination: destinationFor('team', 'user'),
        targetId: saved.team.id,
        ...(warnings.length ? { warnings } : {}),
      }
    }

    // kind === 'agent'
    const p = resolved.payload as AgentRegistryPayload
    const description = resolved.description || `Agent ${request.name}`
    const existing = profiles.list().find(item => item.name.toLowerCase() === request.name.trim().toLowerCase())
    if (existing && !overwrite) {
      throw new RegistryConflictError(`Agent profile "${request.name}" already exists.`, 'conflict')
    }

    const warnings: string[] = []
    const allowUnresolved = Boolean(request.allowUnresolvedDependencies)
    const dependencyContext = await createDependencyContext(workspacePath)
    const resolvedDependencies = await resolveAgentDependencies(dependencyContext, p, request.dependencySelections)
    const dependencyLabel = (kind: RegistryDependencyKind) => kind === 'skill' ? 'skill' : kind === 'mcp' ? 'MCP server' : 'extension'
    const blocking = resolvedDependencies.filter(dep => dep.status !== 'installed' && dep.status !== 'available')
    if (blocking.length > 0 && !allowUnresolved) {
      const details = blocking.map(dep => {
        if (dep.status === 'ambiguous') {
          return `${dependencyLabel(dep.kind)} "${dep.name}" has multiple sources (${(dep.candidates ?? []).map(candidate => candidate.installRef).join(', ')})`
        }
        if (dep.status === 'conflict') {
          return `${dependencyLabel(dep.kind)} "${dep.name}" conflicts with existing ${dep.existingSource ?? 'installation'}`
        }
        return `${dependencyLabel(dep.kind)} "${dep.name}" cannot be resolved (${dep.reason ?? 'no source'})`
      })
      throw new Error(`Cannot install agent "${request.name}" because recommended dependencies need attention: ${details.join('; ')}. Resolve them, choose a source, or confirm installing without unresolved dependencies.`)
    }

    const installedOutcomes: RegistryDependencyOutcome[] = []
    const reusedOutcomes: RegistryDependencyOutcome[] = []
    const skippedOutcomes: RegistryDependencyOutcome[] = []
    const requiredEnv = new Set<string>()
    const skillBindings: Array<{ name: string; id?: string }> = []
    const mcpBindings: string[] = []
    const extensionBindings: Array<{ name: string; id?: string; packageName?: string }> = []

    for (const dep of resolvedDependencies) {
      const label = dependencyLabel(dep.kind)
      if (dep.status === 'installed') {
        const outcome: RegistryDependencyOutcome = {
          kind: dep.kind,
          name: dep.name,
          action: 'reused',
          ...(dep.source ? { source: dep.source } : {}),
          ...(dep.sourceId ? { sourceId: dep.sourceId } : {}),
          ...(dep.sourceKind ? { sourceKind: dep.sourceKind } : {}),
          ...(dep.installRef ? { installRef: dep.installRef } : {}),
          ...(dep.version ? { version: dep.version } : {}),
          ...(dep.installedTargetId ? { targetId: dep.installedTargetId } : {}),
          ...(dep.requiredEnv?.length ? { requiredEnv: dep.requiredEnv } : {}),
        }
        reusedOutcomes.push(outcome)
        if (dep.kind === 'skill') skillBindings.push({ name: dep.name, ...(dep.installedTargetId ? { id: dep.installedTargetId } : {}) })
        else if (dep.kind === 'mcp') mcpBindings.push(dep.installedTargetId ?? dep.name)
        else extensionBindings.push({
          name: dep.name,
          ...(dep.installedTargetId ? { id: dep.installedTargetId } : {}),
          ...(isNpmExtensionPayload(dep.payload) ? { packageName: dep.payload.packageName } : {}),
        })
        for (const key of dep.requiredEnv ?? []) requiredEnv.add(key)
        if (dep.kind === 'mcp' && dep.requiredEnv?.length) {
          warnings.push(`MCP server "${dep.name}" requires environment variables: ${dep.requiredEnv.join(', ')}.`)
        }
        continue
      }
      if (dep.status !== 'available') {
        const reason = dep.status === 'ambiguous'
          ? `multiple same-name sources found (${(dep.candidates ?? []).map(candidate => candidate.installRef).join(', ')})`
          : dep.status === 'conflict'
            ? `same-name resource already installed from ${dep.existingSource ?? 'another source'}`
            : (dep.reason ?? 'no enabled source provides it')
        skippedOutcomes.push({
          kind: dep.kind,
          name: dep.name,
          action: 'skipped',
          reason,
          ...(dep.source ? { source: dep.source } : {}),
          ...(dep.sourceId ? { sourceId: dep.sourceId } : {}),
          ...(dep.sourceKind ? { sourceKind: dep.sourceKind } : {}),
          ...(dep.installRef ? { installRef: dep.installRef } : {}),
          ...(dep.existingSource ? { source: dep.existingSource } : {}),
        })
        warnings.push(`Recommended ${label} "${dep.name}" was not installed: ${reason}.`)
        continue
      }
      if (!dep.sourceKind || !dep.installRef) {
        throw new Error(`Failed to install recommended ${label} "${dep.name}" for agent "${request.name}": missing source information.`)
      }
      let result: RegistryInstallResult
      try {
        result = await applyWrite(dep.kind, 'install', {
          name: dep.name,
          ...(dep.description ? { description: dep.description } : {}),
          ...(dep.sourceId ? { sourceId: dep.sourceId } : {}),
          sourceKind: dep.sourceKind,
          installRef: dep.installRef,
          ...(dep.maintainer ? { maintainer: dep.maintainer } : {}),
          ...(dep.version ? { version: dep.version } : {}),
          ...(dep.payload ? { payload: dep.payload } : {}),
          overwrite: false,
        }, workspacePath)
      } catch (cause) {
        const reason = cause instanceof Error ? cause.message : String(cause)
        throw new Error(`Failed to install recommended ${label} "${dep.name}" for agent "${request.name}": ${reason}`)
      }
      const outcome: RegistryDependencyOutcome = {
        kind: dep.kind,
        name: dep.name,
        action: 'installed',
        ...(dep.source ? { source: dep.source } : {}),
        ...(dep.sourceId ? { sourceId: dep.sourceId } : {}),
        ...(dep.sourceKind ? { sourceKind: dep.sourceKind } : {}),
        ...(dep.installRef ? { installRef: dep.installRef } : {}),
        version: result.version,
        ...(result.targetId ?? result.destination ? { targetId: result.targetId ?? result.destination } : {}),
        ...(dep.requiredEnv?.length ? { requiredEnv: dep.requiredEnv } : {}),
      }
      installedOutcomes.push(outcome)
      if (dep.kind === 'skill') skillBindings.push({ name: dep.name })
      else if (dep.kind === 'mcp') mcpBindings.push(dep.name)
      else extensionBindings.push({
        name: dep.name,
        ...(isNpmExtensionPayload(dep.payload) ? { packageName: dep.payload.packageName } : {}),
      })
      for (const key of dep.requiredEnv ?? []) requiredEnv.add(key)
      if (dep.kind === 'mcp' && dep.requiredEnv?.length) {
        warnings.push(`MCP server "${dep.name}" requires environment variables: ${dep.requiredEnv.join(', ')}.`)
      }
    }

    const finalSkills = await skillDiscovery.list(workspacePath)
    const finalExtensions = await extensions.listAll()
    const skillIds: string[] = [...(existing?.skillIds ?? [])]
    for (const binding of skillBindings) {
      const id = binding.id ?? finalSkills.find(skill => skill.name.trim().toLowerCase() === binding.name.trim().toLowerCase())?.id
      if (!id) throw new Error(`Installed recommended skill "${binding.name}" could not be discovered.`)
      if (!skillIds.includes(id)) skillIds.push(id)
    }
    const mcpServers: string[] = [...(existing?.mcpServers ?? [])]
    for (const name of mcpBindings) {
      if (!mcpServers.includes(name)) mcpServers.push(name)
    }
    const extensionIds: string[] = [...(existing?.extensionIds ?? [])]
    for (const binding of extensionBindings) {
      const id = binding.id ?? finalExtensions.find(ext => extensionMatches(ext, binding.name, binding.packageName))?.id
      if (!id) throw new Error(`Installed recommended extension "${binding.name}" could not be discovered.`)
      if (!extensionIds.includes(id)) extensionIds.push(id)
    }

    const profileInput = {
      name: request.name.trim(),
      description,
      instructions: p.instructions,
      skillIds,
      extensionIds,
      mcpServers,
      tools: p.tools ?? [...DEFAULT_PROFILE_TOOLS],
      memory: p.memory ?? { ...DEFAULT_PROFILE_MEMORY },
    }
    let targetId: string
    if (existing?.id === 'default') {
      const saved = await profiles.saveDefault({
        description,
        instructions: p.instructions,
        skillIds,
        extensionIds,
        mcpServers,
        tools: p.tools ?? [...DEFAULT_PROFILE_TOOLS],
        memory: p.memory ?? { ...DEFAULT_PROFILE_MEMORY },
        inheritSkills: skillIds.length > 0 ? false : (existing.inheritSkills ?? true),
        inheritExtensions: extensionIds.length > 0 ? false : (existing.inheritExtensions ?? true),
        inheritMcp: false,
        worktreeDefault: existing.worktreeDefault,
        defaultModel: existing.defaultModel,
        stageRouting: existing.stageRouting,
      })
      targetId = saved.id
    } else if (existing) {
      const saved = await profiles.save(existing.id, profileInput)
      if (!saved.profile) throw new Error(`Failed to update agent profile "${request.name}".`)
      targetId = saved.profile.id
    } else {
      const added = await profiles.add(profileInput)
      if (!added) throw new RegistryConflictError(`Agent profile "${request.name}" already exists.`, 'conflict')
      targetId = added.id
    }

    await saveInstallRecord({
      kind: 'agent',
      name: request.name.trim(),
      sourceId,
      sourceName,
      sourceKind: request.sourceKind,
      installRef: request.installRef,
      version: resolved.version,
      contentHash: hashPayload('agent', description, p),
      scope: 'user',
      targetId,
      installedAt: existingRecord?.installedAt ?? now,
      updatedAt: now,
    })

    const dependencySummary: RegistryAgentDependencySummary = {
      installed: installedOutcomes,
      reused: reusedOutcomes,
      skipped: skippedOutcomes,
      requiredEnv: [...requiredEnv],
    }
    return {
      kind: 'agent',
      name: request.name.trim(),
      version: resolved.version,
      destination: destinationFor('agent', 'user'),
      targetId,
      ...(warnings.length ? { warnings } : {}),
      ...(resolvedDependencies.length ? { dependencies: dependencySummary } : {}),
    }
  }

  async function uninstallSkill(request: RegistryUninstallRequest, workspacePath?: string): Promise<{ removed: boolean }> {
    const name = request.name.trim()
    const installRef = request.installRef?.trim()
    const sourceId = request.sourceId?.trim()
    const sourceKind = request.sourceKind
    const hasIdentity = Boolean(installRef || sourceId || sourceKind)
    const records = Object.values(store.read().registryInstalls ?? {})
      .filter(record => record.kind === 'skill' && record.name.toLowerCase() === name.toLowerCase())
    const identity = {
      name,
      ...(installRef ? { installRef } : {}),
      ...(sourceId ? { sourceId } : {}),
      ...(sourceKind ? { sourceKind } : {}),
    }
    let record: InstalledRegistryRecord | undefined
    if (hasIdentity) {
      record = records.find(candidate => skillSourceMatches(identity, candidate))
      if (!record && records.length > 0) {
        const other = records[0]
        const requestedSource = installRef ?? sourceId ?? sourceKind ?? name
        throw new RegistryConflictError(
          `Skill "${name}" is installed from ${other.installRef}, not ${requestedSource}. Refusing to remove a different source.`,
          'conflict',
        )
      }
    } else {
      record = (request.scope ? records.find(candidate => candidate.scope === request.scope) : undefined) ?? records[0]
    }
    const scope: RegistryInstallScope = record?.scope ?? request.scope ?? getInstallScope('skill')
    const policy = {
      ...skillDiscovery.settings(),
      installTarget: (scope === 'workspace' ? 'agents-workspace' : 'agents-user') as 'agents-workspace' | 'agents-user',
    }
    const expected: SkillUninstallExpected | undefined = hasIdentity
      ? { ...identity, confirmed: Boolean(record) }
      : record
        ? {
          name: record.name,
          installRef: record.installRef,
          sourceId: record.sourceId,
          sourceKind: record.sourceKind,
          confirmed: true,
        }
        : undefined
    const result = await uninstallRegistrySkill(name, policy, workspacePath, expected)
    if (record) await removeSkillInstallRecord(record)
    return result
  }

  async function uninstall(kind: RegistryResourceKind, request: RegistryUninstallRequest, workspacePath?: string): Promise<{ removed: boolean }> {
    if (kind === 'skill') return await uninstallSkill(request, workspacePath)
    const record = findInstallRecord(kind, request.name, request.scope ?? getInstallScope(kind))
    const scope: RegistryInstallScope = request.scope ?? record?.scope ?? getInstallScope(kind)

    if (kind === 'command') {
      const removed = await commands.remove(request.name)
      await removeInstallRecord('command', request.name, 'user')
      return { removed }
    }
    if (kind === 'mcp') {
      const result = await mcp.remove(request.name)
      if (result === 'read-only') throw new Error('Pi-imported MCP servers are read-only and cannot be uninstalled here.')
      await removeInstallRecord('mcp', request.name, 'user')
      return { removed: result === 'ok' }
    }
    if (kind === 'extension') {
      const officialPayload = officialEntriesFor('extension').find(entry => entry.name.toLowerCase() === request.name.trim().toLowerCase())?.payload
      let npmPackage = record?.packageName
        ?? (record?.installRef ? npmPackageFromSpec(record.installRef) : undefined)
        ?? (isNpmExtensionPayload(officialPayload) ? officialPayload.packageName : undefined)
      if (!npmPackage && !record) {
        const settings: Record<string, unknown> = await readPiSettingsFile().catch(() => ({}))
        const entries = Array.isArray(settings.packages) ? settings.packages : []
        for (const entry of entries) {
          const listed = npmPackageFromSpec(packageEntrySource(entry))
          if (listed && listed.toLowerCase() === request.name.trim().toLowerCase()) {
            npmPackage = listed
            break
          }
        }
      }
      if (npmPackage) {
        const result = await uninstallNpmPiPackage(npmPackage)
        await extensions.reload(workspacePath)
        await removeInstallRecord('extension', request.name, scope)
        return result
      }
      const baseDir = resolveExtensionInstallDir(scope, workspacePath)
      const extDir = safeSubdir(baseDir, request.name)
      const exists = await stat(extDir).catch(() => undefined)
      if (!exists) {
        await removeInstallRecord('extension', request.name, scope)
        return { removed: false }
      }
      await rm(extDir, { recursive: true, force: true })
      await extensions.reload(workspacePath)
      await removeInstallRecord('extension', request.name, scope)
      return { removed: true }
    }
    if (kind === 'team') {
      const team = teams.list().find(item => item.name.toLowerCase() === request.name.trim().toLowerCase())
      if (!team) {
        await removeInstallRecord('team', request.name, 'user')
        return { removed: false }
      }
      const result = await teams.remove(team.id)
      await removeInstallRecord('team', request.name, 'user')
      return { removed: result === 'removed' }
    }
    // kind === 'agent'
    const profile = profiles.list().find(item => item.name.toLowerCase() === request.name.trim().toLowerCase())
    if (!profile) {
      await removeInstallRecord('agent', request.name, 'user')
      return { removed: false }
    }
    if (profile.id === 'default') throw new Error('The default Chat agent cannot be uninstalled.')
    const referencedTeam = teams.list().find(team =>
      team.leaderProfileId === profile.id || team.members.some(member => member.profileId === profile.id))
    if (referencedTeam) {
      throw new RegistryConflictError(
        `Agent "${profile.name}" is used by team "${referencedTeam.name}". Remove it from the team before uninstalling.`,
        'conflict',
      )
    }
    const result = await profiles.remove(profile.id)
    await removeInstallRecord('agent', request.name, 'user')
    return { removed: result === 'removed' }
  }

  return {
    getSources,
    getInstallScope,
    saveSources,
    catalog,
    install: (kind: RegistryResourceKind, request: RegistryInstallRequest, workspacePath?: string) =>
      applyWrite(kind, 'install', request, workspacePath),
    upgrade: (kind: RegistryResourceKind, request: RegistryUpgradeRequest, workspacePath?: string) =>
      applyWrite(kind, 'upgrade', request, workspacePath),
    uninstall,
  }
}
