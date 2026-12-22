import { useEffect, useState } from 'react'
import type { EvalDataset } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { DialogActions, errorText, Overlay } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import { Select } from './SelectMenu.tsx'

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
  const { t } = useI18n()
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
          setError(t('evals.enterDatasetNameError'))
          setSaving(false)
          return
        }
        const created = await controls.createEvalDataset({ name: trimmed })
        datasetId = created.id
      }
      if (!datasetId) {
        setError(t('evals.chooseDatasetError'))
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

  return <Overlay title={t('evals.saveToDataset')} close={close}>
    <form className="control-form" onSubmit={event => { event.preventDefault(); void save() }}>
      {datasets && datasets.length > 0 && <div className="control-form-field">
        <span className="control-form-label">{t('evals.dataset')}</span>
        <Select ariaLabel={t('evals.dataset')} value={creatingNew ? '__new__' : selectedId} disabled={saving}
          onChange={value => {
            if (value === '__new__') setCreatingNew(true)
            else { setCreatingNew(false); setSelectedId(value) }
          }}>
          {datasets.map(item => <option key={item.id} value={item.id}>
            {item.name} ({t('evals.casesCount', { count: item.cases.length })})
          </option>)}
          <option value="__new__">{t('evals.newDatasetOption')}</option>
        </Select>
      </div>}
      {creatingNew && <label>{t('evals.newDatasetName')}
        <input className="input" value={newDatasetName} placeholder={t('evals.newDatasetPlaceholder')} required autoFocus
          disabled={saving} onChange={event => setNewDatasetName(event.target.value)} />
      </label>}
      <label>{t('evals.caseTitleOptional')}
        <input className="input" value={title} placeholder={t('evals.caseTitlePlaceholder')}
          disabled={saving} onChange={event => setTitle(event.target.value)} />
      </label>
      <p className="control-muted">{t('evals.saveToDatasetHint')}</p>
      {error && <p role="alert">{error}</p>}
      {saved && <p role="status">{t('evals.savedToDataset')}</p>}
      <DialogActions close={close} action="Save" busy={saving} disabled={saving || saved} />
    </form>
  </Overlay>
}
