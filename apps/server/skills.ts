import { createHash } from 'node:crypto'
import { readFile, readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, sep } from 'node:path'

export async function listSkills(workspace?: string) {
  const pi = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.pi', 'agent')
  const roots = [
    { source: 'Pi', path: join(pi, 'skills') },
    ...(workspace ? [
      { source: 'Workspace', path: join(workspace, '.pi', 'skills') },
      { source: 'Workspace', path: join(workspace, '.agents', 'skills') },
    ] : []),
  ]
  const result = new Map<string, { id: string; name: string; description: string; source: string; content: string }>()
  for (const { source, path } of roots) {
    const folder = await realpath(path).catch(() => undefined)
    if (!folder) continue
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
    for (const entry of entries.slice(0, 300)) {
      const candidate = entry.isFile() && entry.name.endsWith('.md') ? join(folder, entry.name) : join(folder, entry.name, 'SKILL.md')
      const file = await realpath(candidate).catch(() => undefined)
      if (!file || !file.startsWith(folder + sep)) continue
      const info = await stat(file).catch(() => undefined)
      if (!info?.isFile() || info.size > 50_000) continue
      const content = await readFile(file, 'utf8').catch(() => '')
      if (!content) continue
      const front = /^---\r?\n([\s\S]+?)\r?\n---/.exec(content)?.[1] ?? ''
      const name = /^name:\s*(.+)$/m.exec(front)?.[1]?.trim() || entry.name.replace(/\.md$/, '')
      const description = /^description:\s*(.+)$/m.exec(front)?.[1]?.trim().replace(/^['"]|['"]$/g, '') ?? ''
      result.set(name, { id: createHash('sha256').update(file).digest('hex').slice(0, 24), name, description, source, content })
    }
  }
  return [...result.values()].sort((a, b) => a.name.localeCompare(b.name))
}
