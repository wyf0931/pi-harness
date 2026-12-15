import { useCallback, useState } from 'react'
import { Plus, SlidersHorizontal, Trash2 } from 'lucide-react'
import type { EvalGrader, EvalGraderPreset } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { DeleteDialog, DialogActions, errorText, Overlay, useLoad } from './control-ui.tsx'

export function EvalGradersTab() {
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
      <p className="control-muted">Create reusable grader presets to share deterministic, trajectory, outcome, and LLM Judge checks across datasets.</p>
      {presets.length > 0 && <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
        <Plus size={15} aria-hidden="true" /> New grader preset
      </button>}
    </div>
    {state.error && <p role="alert">{state.error}</p>}
    {!state.data && !state.error && <p className="control-muted">Loading grader presets…</p>}
    {state.data && presets.length === 0 && <div className="eval-empty">
      <span className="eval-empty-icon" aria-hidden="true"><SlidersHorizontal size={20} /></span>
      <h3>No reusable grader presets yet</h3>
      <p className="control-muted">Save commonly used rubrics, tool assertions, or JSON schema checks for one-click reuse across datasets.</p>
      <button type="button" className="btn btn-primary btn-sm eval-empty-cta" onClick={() => setCreating(true)}>
        <Plus size={15} aria-hidden="true" /> New grader preset
      </button>
    </div>}
    <div className="eval-grid">
      {presets.map(preset => <article key={preset.id} className="control-card eval-card">
        <div className="eval-card-head">
          <div>
            <strong>{preset.name}</strong>
            {preset.description && <p className="control-muted eval-card-desc">{preset.description}</p>}
          </div>
          <span className="plugin-meta-tag">{preset.grader.kind}</span>
        </div>
        <div className="eval-card-actions">
          <button type="button" className="btn btn-ghost btn-sm icon-button destructive-trigger"
            aria-label={`Delete ${preset.name}`} onClick={() => setDeleting(preset)}>
            <Trash2 size={14} aria-hidden="true" />
          </button>
        </div>
      </article>)}
    </div>

    {creating && <CreatePresetDialog close={() => setCreating(false)} saved={async () => { setCreating(false); await reload() }} />}
    {deleting && <DeleteDialog
      title="Delete grader preset?"
      description={<>Remove <strong>{deleting.name}</strong> from the reusable library?</>}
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
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [kind, setKind] = useState<EvalGrader['kind']>('deterministic')
  const [value, setValue] = useState('')
  const [instructions, setInstructions] = useState('Did the assistant satisfy the task requirements accurately?')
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

  return <Overlay title="New reusable grader preset" close={close}>
    <form className="control-form" onSubmit={event => { event.preventDefault(); void submit() }}>
      <label>Preset name
        <input className="input" required value={name} autoFocus placeholder="e.g. Zero tool errors + read"
          onChange={event => setName(event.target.value)} />
      </label>
      <label>Description (optional)
        <input className="input" value={description} placeholder="When should this grader be applied?"
          onChange={event => setDescription(event.target.value)} />
      </label>
      <label>Grader kind
        <select className="select" value={kind} onChange={event => setKind(event.target.value as EvalGrader['kind'])}>
          <option value="deterministic">Deterministic (contains)</option>
          <option value="trajectory">Trajectory (required tools + zero errors)</option>
          <option value="outcome">Workspace outcome (command exit code)</option>
          <option value="llm_judge">LLM-as-a-Judge (bool rubric)</option>
        </select>
      </label>
      {kind === 'llm_judge' ? <label>Judge rubric instructions
        <textarea className="textarea" rows={3} required value={instructions} onChange={event => setInstructions(event.target.value)} />
      </label> : <label>{kind === 'deterministic' ? 'Substring to check' : kind === 'trajectory' ? 'Required tools (comma-separated, optional)' : 'Verification command (optional)'}
        <input className="input" value={value} onChange={event => setValue(event.target.value)} />
      </label>}
      {error && <p role="alert">{error}</p>}
      <DialogActions close={close} action="Create" busy={busy} disabled={busy || !name.trim()} />
    </form>
  </Overlay>
}
