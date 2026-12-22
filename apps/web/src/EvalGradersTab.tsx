import { useCallback, useState } from 'react'
import { Plus, SlidersHorizontal, Trash2 } from 'lucide-react'
import type { EvalGrader, EvalGraderPreset } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { DeleteDialog, DialogActions, errorText, Overlay, useLoad } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { Select } from './SelectMenu.tsx'

export function EvalGradersTab() {
  const { t } = useI18n()
  const load = useCallback(() => controls.evalGraderPresets(), [])
  const state = useLoad(load)
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<EvalGraderPreset>()

  async function reload() {
    try { state.setData(await controls.evalGraderPresets()) }
    catch (cause) { state.setError(errorText(cause)) }
  }

  const presets = state.data ?? []

  return <div className="eval-tabpanel">
    <div className="eval-toolbar">
      <p className="control-muted">{t('evals.graders.intro')}</p>
      {presets.length > 0 && <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
        <Plus size={15} aria-hidden="true" /> {t('evals.graders.newPreset')}
      </button>}
    </div>
    {state.error && <p role="alert">{state.error}</p>}
    {!state.data && !state.error && <p className="control-muted">{t('evals.graders.loading')}</p>}
    {state.data && presets.length === 0 && <div className="eval-empty">
      <span className="eval-empty-icon" aria-hidden="true"><SlidersHorizontal size={20} /></span>
      <h3>{t('evals.graders.emptyTitle')}</h3>
      <p className="control-muted">{t('evals.graders.emptyDesc')}</p>
      <button type="button" className="btn btn-primary btn-sm eval-empty-cta" onClick={() => setCreating(true)}>
        <Plus size={15} aria-hidden="true" /> {t('evals.graders.newPreset')}
      </button>
    </div>}
    <div className="eval-grid">
      {presets.map(preset => <article key={preset.id} className="control-card eval-card">
        <div className="eval-card-head">
          <div>
            <strong>{preset.name}</strong>
            {preset.description && <p className="control-muted eval-card-desc">{preset.description}</p>}
          </div>
          <span className="plugin-meta-tag">{t(`evals.graders.kindBadge.${preset.grader.kind}` as MessageKey)}</span>
        </div>
        <div className="eval-card-actions">
          <button type="button" className="btn btn-ghost btn-sm icon-button destructive-trigger"
            aria-label={t('evals.graders.deleteAria', { name: preset.name })} onClick={() => setDeleting(preset)}>
            <Trash2 size={14} aria-hidden="true" />
          </button>
        </div>
      </article>)}
    </div>

    {creating && <CreatePresetDialog close={() => setCreating(false)} saved={async () => { setCreating(false); await reload() }} />}
    {deleting && <DeleteDialog
      title={t('evals.graders.deleteTitle')}
      description={t('evals.graders.deleteDesc', { name: deleting.name })}
      close={() => setDeleting(undefined)}
      remove={async () => {
        await controls.evalDeleteGraderPreset(deleting.id)
        setDeleting(undefined)
        await reload()
      }}
    />}
  </div>
}

function CreatePresetDialog({ close, saved }: { close: () => void; saved: () => Promise<void> }) {
  const { t } = useI18n()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [kind, setKind] = useState<EvalGrader['kind']>('deterministic')
  const [value, setValue] = useState('')
  const [instructions, setInstructions] = useState(() => t('evals.graders.defaultRubric'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const id = crypto.randomUUID()
      let grader: EvalGrader
      if (kind === 'deterministic') {
        grader = { id, kind: 'deterministic', name, mode: 'contains', value: value.trim() || 'ok' }
      } else if (kind === 'trajectory') {
        grader = { id, kind: 'trajectory', name, zeroToolErrors: true, requiredTools: value.trim() ? value.split(',').map(s => s.trim()).filter(Boolean) : undefined }
      } else if (kind === 'outcome') {
        grader = { id, kind: 'outcome', name, command: value.trim() || undefined }
      } else {
        grader = {
          id, kind: 'llm_judge', name, judgeType: 'bool', instructions,
          criteria: { true: 'Satisfies rubric', false: 'Fails rubric' },
        }
      }
      await controls.evalCreateGraderPreset({ name, description: description.trim() || undefined, grader })
      await saved()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  return <Overlay title={t('evals.graders.createDialogTitle')} close={close}>
    <form className="control-form" onSubmit={event => { event.preventDefault(); void submit() }}>
      <label>{t('evals.graders.presetName')}
        <input className="input" required value={name} autoFocus placeholder={t('evals.graders.presetNamePlaceholder')}
          onChange={event => setName(event.target.value)} />
      </label>
      <label>{t('evals.graders.descOptional')}
        <input className="input" value={description} placeholder={t('evals.graders.descPlaceholder')}
          onChange={event => setDescription(event.target.value)} />
      </label>
      <div className="control-form-field">
        <span className="control-form-label">{t('evals.graders.kindLabel')}</span>
        <Select ariaLabel={t('evals.graders.kindLabel')} value={kind} onChange={value => setKind(value as EvalGrader['kind'])}>
          <option value="deterministic">{t('evals.graders.kindDeterministic')}</option>
          <option value="trajectory">{t('evals.graders.kindTrajectory')}</option>
          <option value="outcome">{t('evals.graders.kindOutcome')}</option>
          <option value="llm_judge">{t('evals.graders.kindLlmJudge')}</option>
        </Select>
      </div>
      {kind === 'llm_judge' ? <label>{t('evals.graders.judgeInstructions')}
        <textarea className="textarea" rows={3} required value={instructions} onChange={event => setInstructions(event.target.value)} />
      </label> : <label>{kind === 'deterministic' ? t('evals.graders.substringToCheck') : kind === 'trajectory' ? t('evals.graders.requiredTools') : t('evals.graders.verifyCommand')}
        <input className="input" value={value} onChange={event => setValue(event.target.value)} />
      </label>}
      {error && <p role="alert">{error}</p>}
      <DialogActions close={close} action="Create" busy={busy} disabled={busy || !name.trim()} />
    </form>
  </Overlay>
}
