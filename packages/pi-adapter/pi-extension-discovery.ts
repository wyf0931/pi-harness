import { createHash } from 'node:crypto'
import { readFile, readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, extname, isAbsolute, join, relative, sep } from 'node:path'
import { DEFAULT_EXTENSION_DISCOVERY } from '../protocol/index.ts'
import type { PiExtensionDiscoveryPolicy, PiExtensionSource } from '../protocol/index.ts'

export type DiscoveredPiExtension = {
  id: string
  name: string
  version?: string
  description: string
  source: PiExtensionSource
  packageName?: string
  entryPath: string
  filePath: string
  workspacePath?: string
}

const ENTRY_EXTENSIONS = new Set(['.ts', '.js', '.mjs'])
const INDEX_FILES = ['index.ts', 'index.js', 'index.mjs']

function piAgentDir() {
  return process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.pi', 'agent')
}

function displayPath(filePath: string, workspaceRoot?: string) {
  if (workspaceRoot && filePath.startsWith(workspaceRoot + sep)) {
    return relative(workspaceRoot, filePath)
  }
  const home = homedir()
  if (filePath.startsWith(home + sep)) return '~/' + relative(home, filePath)
  return filePath
}

function extensionId(realFilePath: string) {
  return createHash('sha256').update(realFilePath).digest('hex').slice(0, 24)
}

async function readJson(filePath: string): Promise<Record<string, unknown> | undefined> {
  try {
    const parsed = JSON.parse(await readFile(filePath, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

async function inspectPackageManifest(packageDir: string, source: PiExtensionSource, workspaceRoot?: string): Promise<DiscoveredPiExtension[]> {
  const pkg = await readJson(join(packageDir, 'package.json'))
  const pi = pkg?.pi && typeof pkg.pi === 'object' ? pkg.pi as Record<string, unknown> : undefined
  const entries = Array.isArray(pi?.extensions) ? pi.extensions.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())) : []
  if (!entries.length) return []

  const packageName = typeof pkg?.name === 'string' && pkg.name.trim() ? pkg.name.trim() : basename(packageDir)
  const version = typeof pkg?.version === 'string' && pkg.version.trim() ? pkg.version.trim() : undefined
  const description = typeof pkg?.description === 'string' ? pkg.description.trim() : ''
  const root = await realpath(packageDir).catch(() => undefined)
  if (!root) return []

  const results: DiscoveredPiExtension[] = []
  for (const rel of entries) {
    const file = await realpath(join(root, rel)).catch(() => undefined)
    if (!file || !file.startsWith(root + sep)) continue
    const info = await stat(file).catch(() => undefined)
    if (!info?.isFile()) continue
    const suffix = entries.length > 1 ? ` (${basename(file, extname(file))})` : ''
    results.push({
      id: extensionId(file),
      name: packageName + suffix,
      version,
      description,
      source,
      packageName,
      entryPath: displayPath(file, workspaceRoot),
      filePath: file,
      workspacePath: workspaceRoot,
    })
  }
  return results
}

async function scanDirectory(folderPath: string, source: PiExtensionSource, workspaceRoot?: string): Promise<DiscoveredPiExtension[]> {
  const folder = await realpath(folderPath).catch(() => undefined)
  if (!folder) return []
  if (source === 'Workspace' && workspaceRoot) {
    const local = relative(workspaceRoot, folder)
    if (!local || isAbsolute(local) || local.split(sep)[0] === '..') return []
  }

  const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
  const found: DiscoveredPiExtension[] = []
  for (const entry of entries.slice(0, 200)) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    const candidatePath = join(folder, entry.name)
    if (entry.isFile() && ENTRY_EXTENSIONS.has(extname(entry.name)) && !entry.name.endsWith('.d.ts')) {
      const file = await realpath(candidatePath).catch(() => undefined)
      if (!file || !file.startsWith(folder + sep)) continue
      const info = await stat(file).catch(() => undefined)
      if (!info?.isFile()) continue
      found.push({
        id: extensionId(file),
        name: basename(entry.name, extname(entry.name)),
        description: '',
        source,
        entryPath: displayPath(file, workspaceRoot),
        filePath: file,
        workspacePath: source === 'Workspace' ? workspaceRoot : undefined,
      })
      continue
    }
    if (entry.isDirectory()) {
      const fromPkg = await inspectPackageManifest(candidatePath, source, source === 'Workspace' ? workspaceRoot : undefined)
      if (fromPkg.length) {
        found.push(...fromPkg)
        continue
      }
      for (const indexName of INDEX_FILES) {
        const file = await realpath(join(candidatePath, indexName)).catch(() => undefined)
        if (!file || !file.startsWith(folder + sep)) continue
        const info = await stat(file).catch(() => undefined)
        if (!info?.isFile()) continue
        found.push({
          id: extensionId(file),
          name: entry.name,
          description: '',
          source,
          entryPath: displayPath(file, workspaceRoot),
          filePath: file,
          workspacePath: source === 'Workspace' ? workspaceRoot : undefined,
        })
        break
      }
    }
  }
  return found
}

async function scanPiPackages(): Promise<DiscoveredPiExtension[]> {
  const agentDir = piAgentDir()
  const settings = await readJson(join(agentDir, 'settings.json'))
  const packages = Array.isArray(settings?.packages) ? settings.packages : []
  const npmRoot = join(agentDir, 'npm', 'node_modules')
  const found: DiscoveredPiExtension[] = []

  for (const entry of packages.slice(0, 200)) {
    const raw = typeof entry === 'string' ? entry : (entry && typeof entry === 'object' && typeof (entry as { source?: unknown }).source === 'string'
      ? (entry as { source: string }).source : '')
    if (!raw) continue
    if (raw.startsWith('npm:')) {
      const spec = raw.slice(4).trim()
      // Strip optional trailing @version while keeping scoped @org/name intact
      const pkgName = spec.startsWith('@')
        ? spec.replace(/^(@[^/@]+\/[^/@]+)(?:@.+)?$/, '$1')
        : spec.replace(/^([^/@]+)(?:@.+)?$/, '$1')
      if (!pkgName || pkgName.includes('..') || isAbsolute(pkgName)) continue
      found.push(...await inspectPackageManifest(join(npmRoot, pkgName), 'Pi package'))
    }
  }
  return found
}

export async function discoverPiExtensions(workspace?: string, policy: PiExtensionDiscoveryPolicy = DEFAULT_EXTENSION_DISCOVERY): Promise<DiscoveredPiExtension[]> {
  const workspaceRoot = workspace ? await realpath(workspace).catch(() => undefined) : undefined
  const groups: DiscoveredPiExtension[][] = []

  if (policy.includePiHome) {
    groups.push(await scanDirectory(join(piAgentDir(), 'extensions'), 'Pi'))
  }
  if (policy.includePiPackages) {
    groups.push(await scanPiPackages())
  }
  for (const userPath of policy.userPaths) {
    const resolved = userPath.startsWith('~/') ? join(homedir(), userPath.slice(2)) : userPath
    groups.push(await scanDirectory(resolved, 'User'))
  }
  if (workspaceRoot) {
    for (const relPath of policy.workspacePaths) {
      groups.push(await scanDirectory(join(workspaceRoot, relPath), 'Workspace', workspaceRoot))
    }
  }

  const byId = new Map<string, DiscoveredPiExtension>()
  for (const item of groups.flat()) {
    byId.set(item.id, item)
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name))
}
