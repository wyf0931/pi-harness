import { useState } from 'react'
import { Check, KeyRound, RefreshCw, Search } from 'lucide-react'
import type { ModelChoice, ModelSettings, ProviderSummary } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, errorText, fieldValue, useLoad } from './control-ui.tsx'

export function ModelsPage({ changed }: { changed: () => void }) {
  const { data, setData, error, setError } = useLoad(controls.models)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const provider = data?.providers.find(item => item.id === (selected || data.selected.provider))
  const providers = data?.providers.filter(item => (item.name + ' ' + item.id).toLowerCase().includes(query.trim().toLowerCase()))

  async function save(action: () => Promise<ModelSettings>) {
    setBusy(true); setError('')
    try { setData(await action()); changed() }
    catch (cause) { setError(errorText(cause)) }
    finally { setBusy(false) }
  }

  return <div className="models-settings">
    <section className="models-nav" aria-label="Providers">
      <label className="control-search"><Search size={15} /><input aria-label="Search providers" placeholder="Search providers" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <div className="provider-list">{providers?.map(item => <button type="button" key={item.id} className={item.id === provider?.id ? 'selected' : ''}
        onClick={() => setSelected(item.id)}><span>{item.name}</span>{item.configured && <Check size={14} aria-label="Configured" />}</button>)}</div>
      {providers?.length === 0 && <p className="control-empty">No matching providers</p>}
    </section>
    <section className="models-body">
      {error && <p role="alert" className="control-message">{error}</p>}
      {!data && !error && <p role="status" className="control-empty">Loading providers…</p>}
      {provider && <ProviderEditor key={provider.id} provider={provider} active={data!.selected} busy={busy} save={save} />}
    </section>
  </div>
}

function ProviderEditor({ provider, active, busy, save }: {
  provider: ProviderSummary; active: ModelChoice; busy: boolean; save: (action: () => Promise<ModelSettings>) => Promise<void>
}) {
  const [modelId, setModelId] = useState('')
  const [revision, setRevision] = useState(0)
  const current = modelId || (active.provider === provider.id ? active.modelId : provider.models[0]?.id ?? '')
  return <>
    <div className="control-heading"><h2>{provider.name}</h2><span>{provider.configured ? 'Configured' : 'Needs credentials'}</span></div>
    {provider.fields.length > 0 && <form key={revision} className="control-card control-form" onSubmit={async event => {
      const form = capture(event)
      const fields = Object.fromEntries(provider.fields.map(field => [field.id, fieldValue(form, field.id).trim()]).filter(([, value]) => value))
      if (!Object.keys(fields).length) return
      await save(() => controls.provider(provider.id, fields))
      setRevision(value => value + 1)
    }}>
      <h3><KeyRound size={16} /> Credentials</h3>
      {provider.fields.map(field => <label key={field.id}>{field.label}<input className="input" name={field.id}
        type={field.secret ? 'password' : 'text'} autoComplete="off" /></label>)}
      {provider.stored && <p className="control-muted">Leave fields blank to retain saved values.</p>}
      <div className="control-actions">
        {provider.stored && <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => void save(() => controls.provider(provider.id))}>Remove saved credentials</button>}
        <button className="btn btn-primary" disabled={busy}>Save credentials</button>
      </div>
    </form>}
    {provider.fields.length === 0 && !provider.configured && <p className="control-muted">This provider uses its own authentication method. Configure it on the Host.</p>}
    <div className="control-card control-form">
      <h3>Default model</h3>
      <label>Model<select className="select" value={current} disabled={!provider.models.length}
        onChange={event => setModelId(event.target.value)}>
        {!provider.models.length && <option value="">No models available</option>}
        {provider.models.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
      </select></label>
      <p className="control-muted">Applies to new sessions.</p>
      <div className="control-actions">
        {provider.configured && <button className="btn btn-ghost" disabled={busy} type="button" onClick={() => void save(() => controls.refreshModels(provider.id))}><RefreshCw size={14} /> Refresh models</button>}
        <button className="btn btn-primary" disabled={busy || !provider.configured || !current || (active.provider === provider.id && active.modelId === current)}
          onClick={() => void save(() => controls.model({ provider: provider.id, modelId: current }))}>Set default</button>
      </div>
    </div>
  </>
}
