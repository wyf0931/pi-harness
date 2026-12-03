import { useEffect, useId, useRef, useState } from 'react'
import { FolderOpen } from 'lucide-react'
import type { WorkspaceFolderSelection } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { errorText } from './control-ui.tsx'

export function useWorkspaceFolderPicker(selected: (folder: WorkspaceFolderSelection) => void, setError: (error: string) => void) {
  const [picking, setPicking] = useState(false)
  const pending = useRef<AbortController>(null)
  useEffect(() => () => pending.current?.abort(), [])

  async function chooseFolder() {
    if (pending.current) return
    const request = new AbortController()
    pending.current = request
    setPicking(true)
    setError('')
    try {
      const { selection } = await controls.chooseWorkspaceFolder(request.signal)
      if (selection && !request.signal.aborted) selected(selection)
    } catch (cause) {
      if (!request.signal.aborted) setError(errorText(cause))
    } finally {
      pending.current = null
      if (!request.signal.aborted) setPicking(false)
    }
  }

  return { picking, chooseFolder }
}

export function WorkspaceFolderField({ path, changePath, picker, disabled, autoFocus, placeholder }: {
  path: string; changePath: (path: string) => void; picker?: ReturnType<typeof useWorkspaceFolderPicker>
  disabled?: boolean; autoFocus?: boolean; placeholder?: string
}) {
  const id = useId()
  return <div className="workspace-folder-field">
    <label htmlFor={id}>Folder path</label>
    <div className="workspace-folder-controls">
      <input className="input" id={id} value={path} placeholder={placeholder} autoFocus={autoFocus && !picker}
        required maxLength={4096} disabled={disabled} onChange={event => changePath(event.target.value)} />
      {picker && <button className="btn btn-outline" type="button" autoFocus={autoFocus} disabled={disabled} aria-disabled={picker.picking}
        onClick={() => void picker.chooseFolder()}><FolderOpen size={15} aria-hidden="true" />{picker.picking ? 'Opening…' : 'Choose folder…'}</button>}
    </div>
  </div>
}
