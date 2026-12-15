import { useEffect, useState } from 'react'
import type { EvalDataset } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { DialogActions, errorText, Overlay } from './control-ui.tsx'

export function SaveToEvalDialog({
  sessionId,
  messageId,
  runId,
  defaultTitle,
  close,
}: {
  sessionId: number
  messageId?: string
  runId?: string
  defaultTitle?: string
  close: () => void
}) {
  const [datasets, setDatasets] = useState<EvalDataset[]>()
  const [selectedId, setSelectedId] = useState('')
  const [creatingNew, setCreatingNew] = useState(false)
  const [newDatasetName, setNewDatasetName] = useState('')
  const [title, setTitle] = useState(defaultTitle ?? '')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    void controls.evalDatasets().then(list => {
      if (!active) return
      setDatasets(list)
      if (list.length) setSelectedId(list[0].id)
      else setCreatingNew(true)
    }).catch(cause => {
      if (active) setError(errorText(cause))
    })
    return () => { active = false }
  }, [])

  async function save() {
    if (saving) return
    setSaving(true)
    setError('')
    try {
      let datasetId = selectedId
      if (creatingNew) {
        const trimmed = newDatasetName.trim()
        if (!trimmed) {
          setError('Enter a name for the new dataset.')
          setSaving(false)
          return
        }
        const created = await controls.createEvalDataset({ name: trimmed })
        datasetId = created.id
      }
      if (!datasetId) {
        setError('Choose or create a dataset.')
        setSaving(false)
        return
      }
      await controls.importEvalCaseFromSession(datasetId, {
        sessionId,
        messageId,
        runId,
        title: title.trim() || undefined,
      })
      setSaved(true)
      setTimeout(close, 450)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setSaving(false)
    }
  }

  return <Overlay title="Save to eval dataset" close={close}>
    <form className="control-form" onSubmit={event => { event.preventDefault(); void save() }}>
      {datasets && datasets.length > 0 && <label>Dataset
        <select className="select" value={creatingNew ? '__new__' : selectedId} disabled={saving}
          onChange={event => {
            if (event.target.value === '__new__') setCreatingNew(true)
            else { setCreatingNew(false); setSelectedId(event.target.value) }
          }}>
          {datasets.map(item => <option key={item.id} value={item.id}>
            {item.name} ({item.cases.length} {item.cases.length === 1 ? 'case' : 'cases'})
          </option>)}
          <option value="__new__">+ New dataset…</option>
        </select>
      </label>}
      {creatingNew && <label>New dataset name
        <input className="input" value={newDatasetName} placeholder="e.g. Regression suite" required autoFocus
          disabled={saving} onChange={event => setNewDatasetName(event.target.value)} />
      </label>}
      <label>Case title (optional)
        <input className="input" value={title} placeholder="Auto-filled from chat title"
          disabled={saving} onChange={event => setTitle(event.target.value)} />
      </label>
      <p className="control-muted">Imports the user prompt and records source session metadata for regression testing.</p>
      {error && <p role="alert">{error}</p>}
      {saved && <p role="status">Saved to eval dataset.</p>}
      <DialogActions close={close} action="Save" busy={saving} disabled={saving || saved} />
    </form>
  </Overlay>
}
