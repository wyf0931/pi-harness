import { useState } from 'react'
import { ChevronRight, Pencil, Plus, RefreshCw, X } from 'lucide-react'
import type { ModelChoice, ModelSettings, ProviderSummary } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, DeleteDialog, errorText, fieldValue, IconAction, useLoad } from './control-ui.tsx'

export function ModelsPage({ changed }: { changed: () => void }) {
  const { data, setData, error, setError } = useLoad(controls.models)
  const [removing, setRemoving] = useState<ProviderSummary>()
  const [editing, setEditing] = useState<string>()
  const [adding, setAdding] = useState(false)
  const [candidate, setCandidate] = useState('')
  const [busy, setBusy] = useState(false)

  async function save(action: () => Promise<ModelSettings>) {
    setBusy(true)
    setError('')
    try { setData(await action()); changed(); return true }
    catch (cause) { setError(errorText(cause)); return false }
    finally { setBusy(false) }
  }

  const managedIds = data?.managedProviders ?? ['deepseek']
  const managed = data ? managedIds.flatMap(id => data.providers.find(provider => provider.id === id) ?? []) : []
  const available = data?.providers.filter(provider => !managedIds.includes(provider.id)) ?? []
  const chosen = available.find(provider => provider.id === candidate)
  return <section className="settings-body">
    <h3>Models</h3>
    <p className="control-muted">Add a provider to configure its credentials and select a default model.</p>
    {error && <p role="alert" className="control-message">{error}</p>}
    {!data && !error && <p role="status" className="control-empty">Loading providers…</p>}
    {data && <div className="provider-cards">
      {managed.map(provider => <div className="provider-entry" key={provider.id}>
        <div className="control-card control-row">
          <div className="grow provider-title">
            <strong>{provider.name}</strong>
            <span className="provider-indicator" data-ready={provider.configured}>{provider.configured ? 'Configured' : 'Needs credentials'}</span>
          </div>
          <IconAction label={`${editing === provider.id ? 'Close editor for' : 'Edit'} ${provider.name}`}
            tip={editing === provider.id ? 'Close editor' : 'Edit'} aria-expanded={editing === provider.id} disabled={busy}
            onClick={() => { setAdding(false); setEditing(editing === provider.id ? undefined : provider.id) }}>
            {editing === provider.id ? <X size={16} aria-hidden="true" /> : <Pencil size={16} aria-hidden="true" />}
          </IconAction>
          {provider.id !== 'deepseek' && <button className="btn btn-ghost destructive-trigger" type="button" disabled={busy}
            onClick={() => void save(() => controls.unlistProvider(provider.id))}>Remove from list<span className="sr-only"> {provider.name}</span></button>}
        </div>
        {editing === provider.id && <ProviderEditor provider={provider} active={data.selected} busy={busy} save={save} confirmRemove={() => setRemoving(provider)} />}
      </div>)}
      {adding ? <div className="provider-editor">
        <h4>Third-party model provider</h4>
        <label className="control-form">Provider<select className="select" aria-label="Provider" value={candidate} onChange={event => setCandidate(event.target.value)}>
          <option value="">Choose a provider</option>
          {available.map(provider => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
        </select></label>
        <Credentials key={candidate} provider={chosen} busy={busy} submitLabel="Add" cancel={() => setAdding(false)}
          submit={async fields => {
            if (chosen && await save(() => controls.addProvider(chosen.id, fields))) { setAdding(false); setEditing(chosen.id); setCandidate('') }
          }} />
      </div> : <button className="btn btn-ghost provider-add" type="button" disabled={!available.length}
        onClick={() => { setEditing(undefined); setAdding(true) }}><Plus size={16} aria-hidden="true" /> Add provider</button>}
    </div>}
    {removing && <DeleteDialog title="Remove saved credentials?" action="Remove"
      description={<>Remove the saved credentials for <strong>{removing.name}</strong>? You’ll need to re-enter these credentials to use them again.</>}
      close={() => setRemoving(undefined)}
      remove={async () => { setData(await controls.provider(removing.id)); changed() }} />}
  </section>
}

function Credentials({ provider, busy, submit, submitLabel, cancel }: {
  provider?: ProviderSummary; busy: boolean; submit: (fields: Record<string, string>) => void | Promise<void>
  submitLabel: string; cancel?: () => void
}) {
  return <form className="control-form provider-credentials" onSubmit={event => {
    const form = capture(event)
    if (provider) void submit(Object.fromEntries(provider.fields.map(field =>
      [field.id, fieldValue(form, field.id).trim()]).filter(([, value]) => value)))
  }}>
    {provider?.fields.filter(field => field.secret).map(field => <label key={field.id}>{field.label}
      <input className="input" name={field.id} type="password" autoComplete="off" placeholder={provider.configured ? 'Leave blank to use existing authentication' : 'Enter an API key'} /></label>)}
    {provider?.fields.some(field => !field.secret) && <details className="provider-advanced">
      <summary><ChevronRight size={15} /> Advanced settings</summary>
      {provider.fields.filter(field => !field.secret).map(field => <label key={field.id}>{field.label}<input className="input" name={field.id} /></label>)}
    </details>}
    {provider && !provider.configured && <p className="control-muted">
      {provider.fields.length ? 'Configure its credentials here or on the Host.' : 'Set up authentication for this provider on the Host.'}
    </p>}
    <div className="control-actions">
      {cancel && <button className="btn btn-ghost" type="button" disabled={busy} onClick={cancel}>Cancel</button>}
      <button className="btn btn-primary" disabled={busy || !provider}>{submitLabel}</button>
    </div>
  </form>
}

function ProviderEditor({ provider, active, busy, save, confirmRemove }: {
  provider: ProviderSummary; active: ModelChoice; busy: boolean; save: (action: () => Promise<ModelSettings>) => Promise<boolean>; confirmRemove: () => void
}) {
  const [modelId, setModelId] = useState('')
  const [revision, setRevision] = useState(0)
  const current = modelId || (active.provider === provider.id ? active.modelId : provider.models[0]?.id ?? '')
  return <div className="provider-editor">
    {provider.fields.length > 0 && <Credentials key={revision} provider={provider} busy={busy} submitLabel="Save credentials" submit={async fields => {
      if (Object.keys(fields).length && await save(() => controls.provider(provider.id, fields))) setRevision(value => value + 1)
    }} />}
    {provider.stored && <button className="btn btn-ghost destructive-trigger" type="button" disabled={busy}
      onClick={confirmRemove}>Remove saved credentials</button>}
    <div className="control-form">
      <label>Default model<select className="select" value={current} disabled={!provider.models.length} onChange={event => setModelId(event.target.value)}>
        {!provider.models.length && <option value="">No models available</option>}
        {provider.models.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
      </select></label>
      <div className="control-actions">
        {provider.configured && <button className="btn btn-ghost" disabled={busy} type="button" onClick={() => void save(() => controls.refreshModels(provider.id))}><RefreshCw size={14} /> Refresh models</button>}
        <button className="btn btn-primary" disabled={busy || !provider.configured || !current || (active.provider === provider.id && active.modelId === current)}
          onClick={() => void save(() => controls.model({ provider: provider.id, modelId: current }))}>Set default</button>
      </div>
    </div>
  </div>
}
