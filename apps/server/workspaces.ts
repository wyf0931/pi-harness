import { createHash } from 'node:crypto'
import { mkdir, realpath, stat } from 'node:fs/promises'
import { basename, delimiter, isAbsolute, join } from 'node:path'
import type { WorkspaceDetails } from '../../packages/protocol/index.ts'
import type { PreferenceStore } from '../../packages/pi-adapter/preferences.ts'

async function directory(path: string, label?: string): Promise<WorkspaceDetails> {
  const canonical = await realpath(path)
  if (!(await stat(canonical)).isDirectory()) throw new Error('Workspace must be a directory')
  return { id: createHash('sha256').update(canonical).digest('hex').slice(0, 24), label: label || basename(canonical) || canonical, path: canonical }
}

export async function manageWorkspaces(store: PreferenceStore, dataDirectory: string) {
  const paths = process.env.PI_WORKSPACES?.split(delimiter).filter(Boolean) ?? [process.cwd()]
  const configured = await Promise.all(paths.map(path => directory(path)))
  const dedicatedPath = join(dataDirectory, 'workspaces', 'default')
  await mkdir(dedicatedPath, { recursive: true, mode: 0o700 })
  const dedicated = await directory(dedicatedPath, 'Default workspace')
  const list = () => [...new Map([...configured, dedicated, ...store.read().workspaces].map(item => [item.id, item])).values()]
  const currentDefault = () => list().find(item => item.id === store.read().defaultWorkspace) ?? dedicated

  async function save(path: string, label: string, create: boolean, makeDefault: boolean) {
    if (!isAbsolute(path)) return undefined
    try {
      if (create) await mkdir(path, { recursive: makeDefault, mode: 0o700 })
      const resolved = await directory(path, label)
      return await store.update(draft => {
        const existing = [...draft.workspaces, ...configured, dedicated].find(item => item.id === resolved.id)
        const workspace = makeDefault ? existing ?? resolved : resolved
        draft.workspaces = [...draft.workspaces.filter(item => item.id !== workspace.id), workspace]
        if (makeDefault) draft.defaultWorkspace = workspace.id
        return workspace
      })
    } catch (error) {
      if (['ENOENT', 'EACCES', 'EEXIST', 'ENOTDIR', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) return undefined
      if (error instanceof Error && error.message === 'Workspace must be a directory') return undefined
      throw error
    }
  }

  return {
    list,
    currentDefault,
    add: (path: string, label: string, create: boolean) => save(path, label, create, false),
    setDefault: (path: string) => save(path, '', true, true),
  }
}
