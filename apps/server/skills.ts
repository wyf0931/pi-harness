import { createHash } from 'node:crypto'
import { readFile, readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, normalize, relative, sep } from 'node:path'
import { isMap, parseDocument } from 'yaml'
import { DEFAULT_SKILL_DISCOVERY } from '../../packages/protocol/index.ts'
import type { SkillDiscoveryDirectories, SkillDiscoveryPolicy } from '../../packages/protocol/index.ts'
import type { PreferenceStore } from '../../packages/pi-adapter/preferences.ts'
import { normalizeRegistries } from './skill-registry.ts'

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
      return store.update(draft => {
        const saved: SkillDiscoveryPolicy = {
          includePiHome: policy.includePiHome,
          userPaths: [...new Set(userPaths.map(normalize))],
          workspacePaths: [...new Set(policy.workspacePaths.map(normalize))],
          installTarget,
          registries,
        }
        draft.skillDiscovery = saved
        return saved
      })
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
  const result = new Map<string, { id: string; name: string; description: string; source: string; content: string; directory: string }>()
  for (const { source, path } of roots) {
    const folder = await realpath(path).catch(() => undefined)
    if (!folder) continue
    if (source === 'Workspace' && workspaceRoot) {
      const local = relative(workspaceRoot, folder)
      if (!local || isAbsolute(local) || local.split(sep)[0] === '..') continue
    }
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
    for (const entry of entries.slice(0, 300)) {
      const isMarkdownFile = entry.isFile() && entry.name.endsWith('.md')
      const candidate = isMarkdownFile ? join(folder, entry.name) : join(folder, entry.name, 'SKILL.md')
      const file = await realpath(candidate).catch(() => undefined)
      if (!file || !file.startsWith(folder + sep)) continue
      const info = await stat(file).catch(() => undefined)
      if (!info?.isFile() || info.size > 50_000) continue
      const content = await readFile(file, 'utf8').catch(() => '')
      if (!content) continue
      const metadata = skillMetadata(content)
      const name = metadata.name || entry.name.replace(/\.md$/, '')
      const description = metadata.description ?? ''
      const directory = isMarkdownFile ? folder : join(folder, entry.name)
      result.set(name, { id: createHash('sha256').update(file).digest('hex').slice(0, 24), name, description, source, content, directory })
    }
  }
  return [...result.values()].sort((a, b) => a.name.localeCompare(b.name))
}
