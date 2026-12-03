import { createHash } from 'node:crypto'
import { mkdir, realpath, stat } from 'node:fs/promises'
import { basename, delimiter, isAbsolute, join } from 'node:path'
import type { WorkspaceDetails } from '../../packages/protocol/index.ts'
import type { Preferences, PreferenceStore } from '../../packages/pi-adapter/preferences.ts'

export function workspaceFolderName(path: string) {
  return (basename(path) || path).replace(/\s+/g, '_')
}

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
  function active(preferences: Preferences) {
    const removed = new Set(preferences.removedWorkspaces?.map(item => item.id))
    return [...new Map([...configured, dedicated, ...preferences.workspaces].map(item => [item.id, item])).values()]
      .filter(item => !removed.has(item.id))
  }
  const defaultFor = (preferences: Preferences) => {
    const workspaces = active(preferences)
    return workspaces.find(item => item.id === preferences.defaultWorkspace) ?? workspaces.find(item => item.id === dedicated.id) ?? dedicated
  }
  const list = () => active(store.read())
  const currentDefault = () => defaultFor(store.read())

  async function save(path: string, label: string, create: boolean, makeDefault: boolean) {
    if (!isAbsolute(path)) return undefined
    try {
      if (create) await mkdir(path, { recursive: makeDefault, mode: 0o700 })
      const resolved = await directory(path, label || (makeDefault ? undefined : workspaceFolderName(path)))
      return await store.update(draft => {
        const existing = active(draft).find(item => item.id === resolved.id)
        const workspace = makeDefault ? existing ?? resolved : resolved
        draft.workspaces = [...draft.workspaces.filter(item => item.id !== workspace.id), workspace]
        if (draft.removedWorkspaces) draft.removedWorkspaces = draft.removedWorkspaces.filter(item => item.id !== workspace.id)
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
    rename: (id: string, label: string) => store.update(draft => {
      const workspace = active(draft).find(item => item.id === id)
      if (!workspace) return undefined
      const renamed = { ...workspace, label }
      draft.workspaces = [...new Map([...draft.workspaces, renamed].map(item => [item.id, item])).values()]
      return renamed
    }),
    remove: (id: string) => store.update(draft => {
      const { id: defaultId, label } = defaultFor(draft)
      if (id === defaultId) return 'default'
      const result = { defaultWorkspace: { id: defaultId, label } }
      if (draft.removedWorkspaces?.some(item => item.id === id)) return result
      const workspace = active(draft).find(item => item.id === id)
      if (!workspace) return undefined
      draft.workspaces = draft.workspaces.filter(item => item.id !== id)
      draft.removedWorkspaces = [...(draft.removedWorkspaces ?? []), workspace]
      return result
    }),
  }
}
