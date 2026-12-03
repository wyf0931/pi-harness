import { useState } from 'react'
import { ChevronRight, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import { AUXILIARY_MODEL_KINDS, CUSTOM_PROVIDER_APIS, type AuxiliaryModelKind, type AuxiliaryModelSettings, type CustomProviderInput, type ModelChoice, type ModelSettings, type ProviderSummary } from '../../../packages/protocol/index.ts'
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
          {provider.custom && <button className="btn btn-ghost icon-button destructive-trigger" type="button" disabled={busy}
            aria-label={`Delete provider ${provider.name}`} title="Delete provider"
            onClick={() => setDeleting(provider)}><Trash2 size={15} aria-hidden="true" /></button>}
          {!provider.custom && provider.id !== 'deepseek' && <button className="btn btn-ghost destructive-trigger" type="button" disabled={busy}
            onClick={() => void save(() => controls.unlistProvider(provider.id))}>Remove from list<span className="sr-only"> {provider.name}</span></button>}
        </div>
        {editing === provider.id && <>
          {provider.custom && <CustomProviderForm initial={{ ...provider.custom, name: provider.name }} stored={provider.stored}
            busy={busy} close={() => setEditing(undefined)} submit={async input => {
              if (await save(() => controls.updateCustomProvider(provider.id, input))) setEditing(undefined)
            }} />}
          <ProviderEditor provider={provider} active={data.selected} busy={busy} save={save} confirmRemove={() => setRemoving(provider)} />
        </>}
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
    {data && AUXILIARY_MODEL_KINDS.map(kind => {
      const settings = data.auxiliary[kind]
      return <AuxiliaryModelForm key={JSON.stringify([kind, settings.enabled, settings.choice])}
        kind={kind} settings={settings} providers={data.providers} busy={busy}
        submit={input => save(() => controls.auxiliary(kind, input))} />
    })}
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

function AuxiliaryModelForm({ kind, settings, providers, busy, submit }: {
  kind: AuxiliaryModelKind; settings: AuxiliaryModelSettings; providers: ProviderSummary[]; busy: boolean
  submit: (input: Pick<AuxiliaryModelSettings, 'choice' | 'enabled'>) => Promise<boolean>
}) {
  const title = kind === 'image' ? 'Image generation' : 'Decision model'
  const [enabled, setEnabled] = useState(settings.enabled)
  const [provider, setProvider] = useState(settings.choice?.provider ?? '')
  const [modelId, setModelId] = useState(settings.choice?.modelId ?? '')
  const providerIds = new Set(settings.options.map(option => option.provider))
  const models = settings.options.filter(option => option.provider === provider)
  const providerConfigured = providers.find(item => item.id === provider)?.configured
  const valid = models.some(model => model.modelId === modelId)
  const changed = enabled !== settings.enabled || provider !== (settings.choice?.provider ?? '') || modelId !== (settings.choice?.modelId ?? '')
  const status = {
    disabled: 'Off', unconfigured: 'Choose a model', unavailable: 'Saved model unavailable',
    'needs-credentials': 'Needs credentials', ready: 'Ready',
  }[settings.status]
  return <form className="provider-editor control-form" aria-label={title} onSubmit={event => {
    event.preventDefault()
    void submit({ enabled, choice: valid ? { provider, modelId } : undefined })
  }}>
    <h4>{title}</h4>
    <p className="control-muted">Requires CodeMode and the matching tool in Profiles. The selected provider receives
      {kind === 'image' ? ' the image prompt' : ' the classification data and questions'} and may charge for requests.</p>
    <p role="status" className="control-muted">{status}</p>
    <label className="check-field">
      <input className="checkbox checkbox-sm" type="checkbox" checked={enabled} disabled={busy}
        onChange={event => setEnabled(event.target.checked)} />Enable {title.toLowerCase()}
    </label>
    <label>Provider<select className="select w-full" value={provider} disabled={busy}
      onChange={event => { setProvider(event.target.value); setModelId('') }}>
      <option value="">Choose a provider</option>
      {provider && !providerIds.has(provider) && <option value={provider}>{provider} (unavailable)</option>}
      {providers.filter(item => providerIds.has(item.id)).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    <label>Model<select className="select w-full" value={modelId} disabled={!provider || busy}
      onChange={event => setModelId(event.target.value)}>
      <option value="">Choose a model</option>
      {modelId && !valid && <option value={modelId}>{modelId} (unavailable)</option>}
      {models.map(item => <option key={item.modelId} value={item.modelId}>{item.name} ({item.modelId})</option>)}
    </select></label>
    {providerIds.has(provider) && !providerConfigured && <p className="control-muted">Add or edit this provider above to configure its credentials.</p>}
    <div className="control-actions">
      <button className="btn" type="submit" disabled={busy || !changed || (enabled && !valid)}>Save {title.toLowerCase()}</button>
    </div>
  </form>
}

function CustomProviderForm({ initial, stored, busy, close, submit }: {
  initial?: Omit<CustomProviderInput, 'key' | 'headers'>; stored?: boolean
  busy: boolean; close: () => void; submit: (input: CustomProviderInput) => Promise<void>
}) {
  const [rows, setRows] = useState<{ id: string; model?: CustomProviderInput['models'][number] }[]>(() =>
    initial?.models.map(model => ({ id: model.id, model })) ?? [{ id: 'first' }])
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
    const api = CUSTOM_PROVIDER_APIS.find(api => api === fieldValue(form, 'api'))
    if (!api) return
    void submit({
      name: fieldValue(form, 'name').trim(), baseUrl: fieldValue(form, 'baseUrl').trim(), api,
      key: fieldValue(form, 'key').trim() || undefined, headers,
      models: rows.map(({ id: row }) => ({
        id: fieldValue(form, `id-${row}`).trim(),
        name: fieldValue(form, `name-${row}`).trim(),
        contextWindow: Number(fieldValue(form, `context-${row}`)),
        maxTokens: Number(fieldValue(form, `output-${row}`)),
      })),
    })
  }}>
    <h4>{initial ? 'Edit custom provider' : 'Custom provider'}</h4>
    <label>Provider name<input className="input" name="name" required maxLength={96} defaultValue={initial?.name} /></label>
    <label>Endpoint URL<input className="input" name="baseUrl" type="url" required defaultValue={initial?.baseUrl} placeholder="https://example.com/v1" /></label>
    <label>Protocol<select className="select" name="api" defaultValue={initial?.api}>
      <option value="openai-completions">OpenAI Chat Completions</option>
      <option value="openai-responses">OpenAI Responses</option>
      <option value="anthropic-messages">Anthropic Messages</option>
    </select></label>
    <label>API key (optional)<input className="input" name="key" type="password" autoComplete="off"
      placeholder={stored ? 'Leave blank to keep the saved API key' : undefined} /></label>
    <details className="provider-advanced">
      <summary><ChevronRight size={15} /> Advanced settings</summary>
      <label>Request headers (optional JSON)<textarea className="textarea" name="headers" autoComplete="off"
        placeholder={initial ? 'Leave blank to keep saved headers, or enter {} to clear them' : '{"X-Gateway": "value"}'} /></label>
    </details>
    {rows.map(({ id: row, model }, index) => <fieldset key={row} className="fieldset control-form">
      <legend className="fieldset-legend">Model {index + 1}</legend>
      <label>Model ID<input className="input" name={`id-${row}`} required maxLength={240} defaultValue={model?.id} /></label>
      <label>Model name<input className="input" name={`name-${row}`} required maxLength={96} defaultValue={model?.name} /></label>
      <label>Context window<input className="input" name={`context-${row}`} type="number" min={1} required defaultValue={model?.contextWindow} /></label>
      <label>Max output tokens<input className="input" name={`output-${row}`} type="number" min={1} required defaultValue={model?.maxTokens} /></label>
      {rows.length > 1 && <button className="btn btn-ghost" type="button" disabled={busy}
        onClick={() => setRows(current => current.filter(item => item.id !== row))}>Remove model {index + 1}</button>}
    </fieldset>)}
    {error && <p className="control-message" role="alert">{error}</p>}
    <div className="control-actions">
      <button className="btn btn-ghost" type="button" disabled={busy || rows.length >= 100}
        onClick={() => { const id = crypto.randomUUID(); setRows(current => [...current, { id }]) }}>Add model</button>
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
    {!provider.custom && provider.fields.length > 0 && <Credentials key={revision} provider={provider} busy={busy} submitLabel="Save credentials" submit={async fields => {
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
