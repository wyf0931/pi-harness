import { useEffect, useId, useRef, useState } from 'react'
import { FolderOpen } from 'lucide-react'
import type { WorkspaceFolderSelection } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { errorText } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'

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
  const { t } = useI18n()
  const id = useId()
  return <div className="workspace-folder-field">
    <label htmlFor={id}>{t('sidebar.folderPath')}</label>
    <div className="workspace-folder-controls">
      <input className="workspace-folder-path" id={id} value={path} placeholder={placeholder}
        ref={input => { if (input) input.autofocus = Boolean(autoFocus) }}
        required maxLength={4096} disabled={disabled} onChange={event => changePath(event.target.value)} />
      {picker && <button className="settings-action workspace-folder-chooser" type="button" disabled={disabled} aria-disabled={picker.picking}
        onClick={() => void picker.chooseFolder()}><FolderOpen size={15} aria-hidden="true" />{picker.picking ? t('sidebar.openingFolder') : t('sidebar.chooseFolderEllipsis')}</button>}
    </div>
  </div>
}
