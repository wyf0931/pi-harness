import { useState } from 'react'
import { ChevronRight, Pencil, Plus, RefreshCw, X } from 'lucide-react'
import type { CustomProviderInput, ModelChoice, ModelSettings, ProviderSummary } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, DeleteDialog, errorText, fieldValue, IconAction, useLoad } from './control-ui.tsx'

export function ModelsPage({ changed }: { changed: () => void }) {
  const { data, setData, error, setError } = useLoad(controls.models)
  const [removing, setRemoving] = useState<ProviderSummary>()
  const [deleting, setDeleting] = useState<ProviderSummary>()
  const [editing, setEditing] = useState<string>()
  const [adding, setAdding] = useState<'builtin' | 'custom'>()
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
            onClick={() => { setAdding(undefined); setEditing(editing === provider.id ? undefined : provider.id) }}>
            {editing === provider.id ? <X size={16} aria-hidden="true" /> : <Pencil size={16} aria-hidden="true" />}
          </IconAction>
          {provider.custom && <button className="btn btn-ghost destructive-trigger" type="button" disabled={busy}
            onClick={() => setDeleting(provider)}>Delete provider<span className="sr-only"> {provider.name}</span></button>}
          {!provider.custom && provider.id !== 'deepseek' && <button className="btn btn-ghost destructive-trigger" type="button" disabled={busy}
            onClick={() => void save(() => controls.unlistProvider(provider.id))}>Remove from list<span className="sr-only"> {provider.name}</span></button>}
        </div>
        {editing === provider.id && <ProviderEditor provider={provider} active={data.selected} busy={busy} save={save} confirmRemove={() => setRemoving(provider)} />}
      </div>)}
      {adding === 'builtin' && <div className="provider-editor">
        <h4>Third-party model provider</h4>
        <label className="control-form">Provider<select className="select" aria-label="Provider" value={candidate} onChange={event => setCandidate(event.target.value)}>
          <option value="">Choose a provider</option>
          {available.map(provider => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
        </select></label>
        <Credentials key={candidate} provider={chosen} busy={busy} submitLabel="Add" cancel={() => setAdding(undefined)}
          submit={async fields => {
            if (chosen && await save(() => controls.addProvider(chosen.id, fields))) { setAdding(undefined); setEditing(chosen.id); setCandidate('') }
          }} />
      </div>}
      {adding === 'custom' && <CustomProviderForm busy={busy} close={() => setAdding(undefined)}
        submit={async input => {
          if (await save(() => controls.addCustomProvider(input))) setAdding(undefined)
        }} />}
      {!adding && <div className="control-actions">
        <button className="btn btn-ghost provider-add" type="button" disabled={!available.length}
          onClick={() => { setEditing(undefined); setAdding('builtin') }}><Plus size={16} aria-hidden="true" /> Add provider</button>
        <button className="btn btn-ghost provider-add" type="button"
          onClick={() => { setEditing(undefined); setAdding('custom') }}><Plus size={16} aria-hidden="true" /> Add custom provider</button>
      </div>}
    </div>}
    {deleting && <DeleteDialog title="Delete custom provider?" action="Delete"
      description={<>Delete <strong>{deleting.name}</strong>, its models, and its saved credentials?</>}
      close={() => setDeleting(undefined)}
      remove={async () => { setData(await controls.removeCustomProvider(deleting.id)); changed() }} />}
    {removing && <DeleteDialog title="Remove saved credentials?" action="Remove"
      description={<>Remove the saved credentials for <strong>{removing.name}</strong>? You’ll need to re-enter these credentials to use them again.</>}
      close={() => setRemoving(undefined)}
      remove={async () => { setData(await controls.provider(removing.id)); changed() }} />}
  </section>
}

function CustomProviderForm({ busy, close, submit }: {
  busy: boolean; close: () => void; submit: (input: CustomProviderInput) => Promise<void>
}) {
  const [rows, setRows] = useState(['first'])
  const [error, setError] = useState('')
  return <form className="provider-editor control-form" onSubmit={event => {
    const form = capture(event)
    const headerText = fieldValue(form, 'headers').trim()
    let headers: Record<string, string> | undefined
    if (headerText) {
      try {
        const parsed: unknown = JSON.parse(headerText)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
          Object.values(parsed).some(value => typeof value !== 'string')) throw new Error()
        headers = Object.fromEntries(Object.entries(parsed))
      } catch {
        setError('Enter headers as a JSON object with text values.')
        return
      }
    }
    setError('')
    const api = fieldValue(form, 'api') === 'anthropic-messages' ? 'anthropic-messages' : 'openai-completions'
    void submit({
      name: fieldValue(form, 'name').trim(), baseUrl: fieldValue(form, 'baseUrl').trim(), api,
      key: fieldValue(form, 'key').trim() || undefined, headers,
      models: rows.map(row => ({
        id: fieldValue(form, `id-${row}`).trim(),
        name: fieldValue(form, `name-${row}`).trim(),
        contextWindow: Number(fieldValue(form, `context-${row}`)),
        maxTokens: Number(fieldValue(form, `output-${row}`)),
      })),
    })
  }}>
    <h4>Custom provider</h4>
    <label>Provider name<input className="input" name="name" required maxLength={96} /></label>
    <label>Endpoint URL<input className="input" name="baseUrl" type="url" required placeholder="https://example.com/v1" /></label>
    <label>Protocol<select className="select" name="api">
      <option value="openai-completions">OpenAI compatible</option>
      <option value="anthropic-messages">Anthropic Messages</option>
    </select></label>
    <label>API key (optional)<input className="input" name="key" type="password" autoComplete="off" /></label>
    <details className="provider-advanced">
      <summary><ChevronRight size={15} /> Advanced settings</summary>
      <label>Request headers (optional JSON)<textarea className="textarea" name="headers" autoComplete="off"
        placeholder={'{"X-Gateway": "value"}'} /></label>
    </details>
    {rows.map((row, index) => <fieldset key={row} className="fieldset control-form">
      <legend className="fieldset-legend">Model {index + 1}</legend>
      <label>Model ID<input className="input" name={`id-${row}`} required maxLength={240} /></label>
      <label>Model name<input className="input" name={`name-${row}`} required maxLength={96} /></label>
      <label>Context window<input className="input" name={`context-${row}`} type="number" min={1} required /></label>
      <label>Max output tokens<input className="input" name={`output-${row}`} type="number" min={1} required /></label>
      {rows.length > 1 && <button className="btn btn-ghost" type="button" disabled={busy}
        onClick={() => setRows(current => current.filter(item => item !== row))}>Remove model {index + 1}</button>}
    </fieldset>)}
    {error && <p className="control-message" role="alert">{error}</p>}
    <div className="control-actions">
      <button className="btn btn-ghost" type="button" disabled={busy || rows.length >= 100}
        onClick={() => { const id = crypto.randomUUID(); setRows(current => [...current, id]) }}>Add model</button>
      <button className="btn btn-ghost" type="button" disabled={busy} onClick={close}>Cancel</button>
      <button className="btn btn-primary" disabled={busy}>Save provider</button>
    </div>
  </form>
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
        {!provider.custom && provider.configured && <button className="btn btn-ghost" disabled={busy} type="button" onClick={() => void save(() => controls.refreshModels(provider.id))}><RefreshCw size={14} /> Refresh models</button>}
        <button className="btn btn-primary" disabled={busy || !provider.configured || !current || (active.provider === provider.id && active.modelId === current)}
          onClick={() => void save(() => controls.model({ provider: provider.id, modelId: current }))}>Set default</button>
      </div>
    </div>
  </div>
}
