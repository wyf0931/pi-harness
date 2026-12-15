import { useId, useState } from 'react'
import { ChevronRight, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import { AUXILIARY_MODEL_KINDS, CUSTOM_PROVIDER_APIS, type AuxiliaryModelKind, type AuxiliaryModelSettings, type CustomProviderInput, type ModelChoice, type ModelSettings, type ProviderSummary } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, DeleteDialog, errorText, fieldValue, useLoad } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'

const modelTabs = ['chat', ...AUXILIARY_MODEL_KINDS] as const
type ModelTab = typeof modelTabs[number]
const modelTabLabelKeys: Record<ModelTab, MessageKey> = {
  chat: 'models.tabChat',
  image: 'models.tabImage',
  classifier: 'models.tabDecision',
}

export function ModelsPage({ changed }: { changed: () => void }) {
  const { t } = useI18n()
  const tabsId = useId()
  const [tab, setTab] = useState<ModelTab>('chat')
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
  const tabId = (key: ModelTab) => `${tabsId}-${key}-tab`
  const panelId = (key: ModelTab) => `${tabsId}-${key}-panel`
  const providerTarget = (provider: string) => `${tabsId}-provider-${provider}`

  function editCredentials(provider: string) {
    const exists = managedIds.includes(provider)
    setCandidate(exists ? '' : provider)
    setAdding(exists ? undefined : 'builtin')
    setEditing(exists ? provider : undefined)
    setTab('chat')
    requestAnimationFrame(() => document.getElementById(providerTarget(provider))?.focus())
  }

  return <section className="settings-body model-settings">
    <h3>{t('models.title')}</h3>
    <div className="app-tabs model-tabs" role="tablist" aria-label={t('models.modelTypesAria')} onKeyDown={event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      const step = event.key === 'ArrowRight' ? 1 : -1
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? modelTabs.length - 1
        : (modelTabs.indexOf(tab) + step + modelTabs.length) % modelTabs.length
      const next = modelTabs[index]
      event.preventDefault()
      setTab(next)
      document.getElementById(tabId(next))?.focus()
    }}>
      {modelTabs.map(key => <button key={key} id={tabId(key)} role="tab" type="button"
        tabIndex={tab === key ? 0 : -1}
        aria-selected={tab === key} aria-controls={panelId(key)} onClick={() => setTab(key)}>
        {t(modelTabLabelKeys[key])}
      </button>)}
    </div>
    {error && <p role="alert" className="control-message">{error}</p>}
    {!data && !error && <p role="status" className="control-empty">{t('chat.loadingModels')}</p>}
    <div role="tabpanel" id={panelId('chat')} aria-labelledby={tabId('chat')} tabIndex={0} hidden={tab !== 'chat'}>
      <p className="control-muted">{t('models.chatHint')}</p>
      {data && <div className="provider-cards">
        {managed.map(provider => {
          const isEditing = editing === provider.id
          const isDefault = data.selected.provider === provider.id
          const activeModel = isDefault ? provider.models.find(item => item.id === data.selected.modelId)?.name : undefined
          return <article className="provider-entry" data-expanded={isEditing} key={provider.id} id={providerTarget(provider.id)} tabIndex={-1}>
            <div className="provider-entry-head">
              <div className="grow provider-title">
                <strong>{provider.name}</strong>
                <span className="provider-indicator" data-ready={provider.configured}>
                  {provider.configured ? t('models.configured') : t('models.needsCredentials')}
                </span>
                {isDefault && <span className="provider-default-tag" title={activeModel ? t('models.defaultModelTitle', { model: activeModel }) : t('models.defaultProviderTitle')}>
                  {t('common.default')}{activeModel ? ` · ${activeModel}` : ''}
                </span>}
              </div>
              <div className="provider-head-actions">
                <button className="settings-action settings-icon-action" type="button"
                  aria-label={isEditing ? t('models.closeEditorFor', { name: provider.name }) : t('models.editProviderAria', { name: provider.name })}
                  title={isEditing ? t('models.closeEditor') : t('common.edit')} aria-expanded={isEditing} disabled={busy}
                  onClick={() => { setAdding(undefined); setEditing(isEditing ? undefined : provider.id) }}>
                  {isEditing ? <X size={16} aria-hidden="true" /> : <Pencil size={15} aria-hidden="true" />}
                </button>
                {provider.custom && <button className="settings-action settings-icon-action destructive-trigger" type="button" disabled={busy}
                  aria-label={t('models.deleteProviderAria', { name: provider.name })} title={t('models.deleteProvider')}
                  onClick={() => setDeleting(provider)}><Trash2 size={15} aria-hidden="true" /></button>}
                {!provider.custom && provider.id !== 'deepseek' && <button className="settings-action settings-action-small destructive-trigger" type="button" disabled={busy}
                  onClick={() => void save(() => controls.unlistProvider(provider.id))}>{t('models.removeFromList')}<span className="sr-only"> {provider.name}</span></button>}
              </div>
            </div>
            {isEditing && <div className="provider-entry-body">
              {provider.custom && <CustomProviderForm embedded initial={{ ...provider.custom, name: provider.name }} stored={provider.stored}
                busy={busy} close={() => setEditing(undefined)} submit={async input => {
                  if (await save(() => controls.updateCustomProvider(provider.id, input))) setEditing(undefined)
                }} />}
              <ProviderEditor provider={provider} active={data.selected} busy={busy} save={save} confirmRemove={() => setRemoving(provider)} />
            </div>}
          </article>
        })}
        {adding === 'builtin' && <div className="provider-editor" id={providerTarget(candidate)} tabIndex={-1}>
          <h4>{t('models.thirdPartyProvider')}</h4>
          <label className="control-form">{t('models.provider')}<select className="select" aria-label={t('models.provider')} value={candidate} onChange={event => setCandidate(event.target.value)}>
            <option value="">{t('models.chooseProvider')}</option>
            {available.map(provider => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
          </select></label>
          <Credentials key={candidate} provider={chosen} busy={busy} submitLabel={t('common.add')} cancel={() => setAdding(undefined)}
            submit={async fields => {
              if (chosen && await save(() => controls.addProvider(chosen.id, fields))) { setAdding(undefined); setEditing(chosen.id); setCandidate('') }
            }} />
        </div>}
        {adding === 'custom' && <CustomProviderForm busy={busy} close={() => setAdding(undefined)}
          submit={async input => {
            if (await save(() => controls.addCustomProvider(input))) setAdding(undefined)
          }} />}
        {!adding && <div className="provider-add-row">
          <button className="settings-action provider-add" type="button" disabled={!available.length}
            onClick={() => { setEditing(undefined); setAdding('builtin') }}><Plus size={15} aria-hidden="true" /> {t('models.addProvider')}</button>
          <button className="settings-action provider-add" type="button"
            onClick={() => { setEditing(undefined); setAdding('custom') }}><Plus size={15} aria-hidden="true" /> {t('models.addCustomProvider')}</button>
        </div>}
      </div>}
    </div>
    {AUXILIARY_MODEL_KINDS.map(kind => {
      const settings = data?.auxiliary[kind]
      return <div key={kind} role="tabpanel" id={panelId(kind)} aria-labelledby={tabId(kind)}
        tabIndex={0} hidden={tab !== kind}>
        {settings && data && <AuxiliaryModelForm key={JSON.stringify([settings.enabled, settings.choice])}
          kind={kind} settings={settings} providers={data.providers} busy={busy} editCredentials={editCredentials}
          submit={input => save(() => controls.auxiliary(kind, input))} />}
      </div>
    })}
    {deleting && <DeleteDialog title={t('models.deleteCustomTitle')} action="Delete"
      description={t('models.deleteCustomDesc', { name: deleting.name })}
      close={() => setDeleting(undefined)}
      remove={async () => { setData(await controls.removeCustomProvider(deleting.id)); changed() }} />}
    {removing && <DeleteDialog title={t('models.removeCredsTitle')} action="Remove"
      description={t('models.removeCredsDesc', { name: removing.name })}
      close={() => setRemoving(undefined)}
      remove={async () => { setData(await controls.provider(removing.id)); changed() }} />}
  </section>
}

function AuxiliaryModelForm({ kind, settings, providers, busy, editCredentials, submit }: {
  kind: AuxiliaryModelKind; settings: AuxiliaryModelSettings; providers: ProviderSummary[]; busy: boolean
  editCredentials: (provider: string) => void
  submit: (input: Pick<AuxiliaryModelSettings, 'choice' | 'enabled'>) => Promise<boolean>
}) {
  const { locale, t } = useI18n()
  const title = kind === 'image' ? t('models.imageModel') : t('models.decisionModel')
  const titleParam = locale === 'en' ? title.toLowerCase() : title
  const [enabled, setEnabled] = useState(settings.enabled)
  const [provider, setProvider] = useState(settings.choice?.provider ?? '')
  const [modelId, setModelId] = useState(settings.choice?.modelId ?? '')
  const providerIds = new Set(settings.options.map(option => option.provider))
  const models = settings.options.filter(option => option.provider === provider)
  const providerConfigured = providers.find(item => item.id === provider)?.configured
  const valid = models.some(model => model.modelId === modelId)
  const changed = enabled !== settings.enabled || provider !== (settings.choice?.provider ?? '') || modelId !== (settings.choice?.modelId ?? '')
  const canSave = !busy && changed && (!enabled || valid)
  const status = {
    disabled: t('models.statusOff'), unconfigured: t('models.statusChooseModel'), unavailable: t('models.statusUnavailable'),
    'needs-credentials': t('models.needsCredentials'), ready: t('common.ready'),
  }[settings.status]
  return <form className="aux-model-card control-form" aria-label={title} onSubmit={event => {
    event.preventDefault()
    void submit({ enabled, choice: valid ? { provider, modelId } : undefined })
  }}>
    <div className="aux-model-header">
      <div className="aux-model-title">
        <h4>{title}</h4>
        <span role="status" className="aux-status-pill" data-status={settings.status}>{status}</span>
      </div>
      <label className="aux-toggle-label">
        <span className="sr-only">{t('models.enableAux', { title: titleParam })}</span>
        <input className="toggle toggle-sm" type="checkbox" role="switch" checked={enabled} disabled={busy}
          aria-label={t('models.enableAux', { title: titleParam })}
          onChange={event => setEnabled(event.target.checked)} />
      </label>
    </div>
    <p className="control-muted">{kind === 'image' ? t('models.auxHintImage') : t('models.auxHintDecision')}</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="min-w-0">{t('models.provider')}<select className="select" value={provider} disabled={busy}
        onChange={event => { setProvider(event.target.value); setModelId('') }}>
        <option value="">{t('models.chooseProvider')}</option>
        {provider && !providerIds.has(provider) && <option value={provider}>{t('models.unavailableSuffix', { id: provider })}</option>}
        {providers.filter(item => providerIds.has(item.id)).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label className="min-w-0">{t('chat.model')}<select className="select" value={modelId} disabled={!provider || busy}
        onChange={event => setModelId(event.target.value)}>
        <option value="">{t('models.statusChooseModel')}</option>
        {modelId && !valid && <option value={modelId}>{t('models.unavailableSuffix', { id: modelId })}</option>}
        {models.map(item => <option key={item.modelId} value={item.modelId}>{item.name} ({item.modelId})</option>)}
      </select></label>
    </div>
    {providerIds.has(provider) && !providerConfigured && <div className="aux-credentials-note">
      <p className="control-muted">{t('models.credsRequired')}</p>
      <button type="button" className="settings-action settings-action-small" disabled={busy}
        onClick={() => editCredentials(provider)}>{t('models.setupCreds')}</button>
    </div>}
    <div className="control-actions">
      <button className="settings-action settings-action-primary" type="submit" disabled={!canSave}>{t('models.saveAux', { title: titleParam })}</button>
    </div>
  </form>
}

function CustomProviderForm({ initial, stored, busy, close, submit, embedded = false }: {
  initial?: Omit<CustomProviderInput, 'key' | 'headers'>; stored?: boolean; embedded?: boolean
  busy: boolean; close: () => void; submit: (input: CustomProviderInput) => Promise<void>
}) {
  const { t } = useI18n()
  const [rows, setRows] = useState<{ id: string; model?: CustomProviderInput['models'][number] }[]>(() =>
    initial?.models.map(model => ({ id: model.id, model })) ?? [{ id: 'first' }])
  const [error, setError] = useState('')
  return <form className={(embedded ? 'provider-section ' : 'provider-editor ') + 'control-form'} onSubmit={event => {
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
        setError(t('models.headersJsonError'))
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
    {!embedded && <h4>{t('models.customProvider')}</h4>}
    <div className="provider-field-grid">
      <label>{t('models.providerName')}<input className="input" name="name" required maxLength={96} defaultValue={initial?.name} /></label>
      <label>{t('models.protocol')}<select className="select" name="api" defaultValue={initial?.api}>
        <option value="openai-completions">OpenAI Chat Completions</option>
        <option value="openai-responses">OpenAI Responses</option>
        <option value="anthropic-messages">Anthropic Messages</option>
      </select></label>
    </div>
    <label>{t('models.endpointUrl')}<input className="input" name="baseUrl" type="url" required defaultValue={initial?.baseUrl} placeholder="https://example.com/v1" /></label>
    <label>{t('models.apiKeyOptional')}<input className="input" name="key" type="password" autoComplete="off"
      placeholder={stored ? t('models.keepSavedApiKey') : undefined} /></label>
    <details className="provider-advanced">
      <summary><ChevronRight size={14} /> {t('models.advancedSettings')}</summary>
      <label>{t('models.requestHeadersOptional')}<textarea className="textarea" name="headers" autoComplete="off" rows={2}
        placeholder={initial ? t('models.keepSavedHeaders') : '{"X-Gateway": "value"}'} /></label>
    </details>
    <div className="provider-models-list">
      {rows.map(({ id: row, model }, index) => <fieldset key={row} className="provider-model-fields control-form">
        <div className="provider-model-head">
          <legend>{t('models.modelNumber', { index: index + 1 })}</legend>
          {rows.length > 1 && <button className="settings-action settings-icon-action destructive-trigger" type="button" disabled={busy}
            aria-label={t('models.removeModelNumber', { index: index + 1 })} title={t('models.removeModelNumber', { index: index + 1 })}
            onClick={() => setRows(current => current.filter(item => item.id !== row))}><Trash2 size={14} aria-hidden="true" /></button>}
        </div>
        <div className="provider-field-grid">
          <label>{t('models.modelId')}<input className="input" name={`id-${row}`} required maxLength={240} defaultValue={model?.id} /></label>
          <label>{t('models.modelName')}<input className="input" name={`name-${row}`} required maxLength={96} defaultValue={model?.name} /></label>
          <label>{t('models.contextWindow')}<input className="input" name={`context-${row}`} type="number" min={1} required defaultValue={model?.contextWindow} /></label>
          <label>{t('models.maxOutputTokens')}<input className="input" name={`output-${row}`} type="number" min={1} required defaultValue={model?.maxTokens} /></label>
        </div>
      </fieldset>)}
    </div>
    {error && <p className="control-message" role="alert">{error}</p>}
    <div className="provider-action-bar">
      <button className="settings-action settings-action-tonal" type="button" disabled={busy || rows.length >= 100}
        onClick={() => { const id = crypto.randomUUID(); setRows(current => [...current, { id }]) }}><Plus size={14} aria-hidden="true" /> {t('models.addModel')}</button>
      <div className="control-actions">
        <button className="settings-action" type="button" disabled={busy} onClick={close}>{t('common.cancel')}</button>
        <button className="settings-action settings-action-primary" disabled={busy}>{t('models.saveProvider')}</button>
      </div>
    </div>
  </form>
}

function Credentials({ provider, busy, submit, submitLabel, cancel, extraLeft }: {
  provider?: ProviderSummary; busy: boolean; submit: (fields: Record<string, string>) => void | Promise<void>
  submitLabel: string; cancel?: () => void; extraLeft?: React.ReactNode
}) {
  const { t } = useI18n()
  return <form className="control-form provider-credentials" onSubmit={event => {
    const form = capture(event)
    if (provider) void submit(Object.fromEntries(provider.fields.map(field =>
      [field.id, fieldValue(form, field.id).trim()]).filter(([, value]) => value)))
  }}>
    {provider?.fields.filter(field => field.secret).map(field => <label key={field.id}>{field.label}
      <input className="input" name={field.id} type="password" autoComplete="off" placeholder={provider.configured ? t('models.keepExistingAuth') : t('models.enterApiKey')} /></label>)}
    {provider?.fields.some(field => !field.secret) && <details className="provider-advanced">
      <summary><ChevronRight size={14} /> {t('models.advancedSettings')}</summary>
      {provider.fields.filter(field => !field.secret).map(field => <label key={field.id}>{field.label}<input className="input" name={field.id} /></label>)}
    </details>}
    {provider && !provider.configured && <p className="control-muted">
      {provider.fields.length ? t('models.configureCredsHere') : t('models.setupAuthOnHost')}
    </p>}
    <div className="provider-action-bar">
      <div>{extraLeft}</div>
      <div className="control-actions">
        {cancel && <button className="settings-action" type="button" disabled={busy} onClick={cancel}>{t('common.cancel')}</button>}
        <button className="settings-action settings-action-primary" disabled={busy || !provider}>{submitLabel}</button>
      </div>
    </div>
  </form>
}

function ProviderEditor({ provider, active, busy, save, confirmRemove }: {
  provider: ProviderSummary; active: ModelChoice; busy: boolean; save: (action: () => Promise<ModelSettings>) => Promise<boolean>; confirmRemove: () => void
}) {
  const { t } = useI18n()
  const [modelId, setModelId] = useState('')
  const [revision, setRevision] = useState(0)
  const current = modelId || (active.provider === provider.id ? active.modelId : provider.models[0]?.id ?? '')
  const removeButton = provider.stored ? <button className="settings-action settings-action-small destructive-trigger" type="button" disabled={busy}
    onClick={confirmRemove}>{t('models.removeSavedCreds')}</button> : undefined

  return <>
    {!provider.custom && provider.fields.length > 0 && <div className="provider-section">
      <Credentials key={revision} provider={provider} busy={busy} submitLabel={t('models.saveCredentials')} extraLeft={removeButton}
        submit={async fields => {
          if (Object.keys(fields).length && await save(() => controls.provider(provider.id, fields))) setRevision(value => value + 1)
        }} />
    </div>}
    {provider.custom && removeButton && <div className="provider-section provider-action-bar">
      {removeButton}
    </div>}
    <div className="provider-section control-form">
      <label>{t('chat.modelDefault')}<select className="select" value={current} disabled={!provider.models.length} onChange={event => setModelId(event.target.value)}>
        {!provider.models.length && <option value="">{t('models.noModelsAvailable')}</option>}
        {provider.models.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
      </select></label>
      <div className="provider-action-bar">
        <div>
          {!provider.custom && provider.configured && <button className="settings-action settings-action-small" disabled={busy} type="button"
            onClick={() => void save(() => controls.refreshModels(provider.id))}><RefreshCw size={13} /> {t('models.refreshModels')}</button>}
        </div>
        <button className="settings-action settings-action-primary" disabled={busy || !provider.configured || !current || (active.provider === provider.id && active.modelId === current)}
          onClick={() => void save(() => controls.model({ provider: provider.id, modelId: current }))}>{t('models.setDefault')}</button>
      </div>
    </div>
  </>
}
