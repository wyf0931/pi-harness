import { createHash } from 'node:crypto'
import { mkdir, realpath, stat } from 'node:fs/promises'
import { basename, delimiter, isAbsolute } from 'node:path'
import type { WorkspaceDetails } from '../../packages/protocol/index.ts'
import type { PreferenceStore } from '../../packages/pi-adapter/preferences.ts'

async function directory(path: string, label?: string): Promise<WorkspaceDetails> {
  const canonical = await realpath(path)
  if (!(await stat(canonical)).isDirectory()) throw new Error('Workspace must be a directory')
  return { id: createHash('sha256').update(canonical).digest('hex').slice(0, 24), label: label || basename(canonical) || canonical, path: canonical }
}

export async function manageWorkspaces(store: PreferenceStore) {
  const paths = process.env.PI_WORKSPACES?.split(delimiter).filter(Boolean) ?? [process.cwd()]
  const configured = await Promise.all(paths.map(path => directory(path)))
  const list = () => [...new Map([...configured, ...store.read().workspaces].map(item => [item.id, item])).values()]
  return {
    list,
    async add(path: string, label: string, create: boolean) {
      if (!isAbsolute(path)) return undefined
      try {
        if (create) await mkdir(path)
        const workspace = await directory(path, label)
        await store.update(draft => {
          draft.workspaces = [...draft.workspaces.filter(item => item.id !== workspace.id), workspace]
        })
        return workspace
      } catch (error) {
        if (['ENOENT', 'EACCES', 'EEXIST', 'ENOTDIR', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) return undefined
        if (error instanceof Error && error.message === 'Workspace must be a directory') return undefined
        throw error
      }
    },
  }
}
