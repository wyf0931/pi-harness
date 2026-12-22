import { useId, useState } from 'react'
import { ChevronRight, Download, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import {
  AUXILIARY_MODEL_KINDS, CUSTOM_PROVIDER_APIS, type AuxiliaryModelKind, type AuxiliaryModelSettings,
  type CustomProviderApi, type CustomProviderInput, type FetchCustomModelsResult, type ModelChoice,
  type ModelInputModality, type ModelSettings, type ProviderSummary, type StageRoutingSettings, type ThinkingLevelMap,
} from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, DeleteDialog, errorText, fieldValue, useLoad } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { Select } from './SelectMenu.tsx'
import { StageRoutingFields } from './StageRoutingFields.tsx'
import type { StageRoleValues } from './StageRoutingFields.tsx'

const modelTabs = ['chat', ...AUXILIARY_MODEL_KINDS, 'stage'] as const
type ModelTab = typeof modelTabs[number]
const modelTabLabelKeys: Record<ModelTab, MessageKey> = {
  chat: 'models.tabChat',
  image: 'models.tabImage',
  classifier: 'models.tabDecision',
  stage: 'models.tabStage',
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

  const managedIds = data?.managedProviders ?? []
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
    if (!data?.providers.find(item => item.id === provider)?.custom) setTab('chat')
    requestAnimationFrame(() => document.getElementById(providerTarget(provider))?.focus())
  }

  function switchTab(next: ModelTab) {
    if (tab === next) return
    setEditing(undefined)
    setAdding(undefined)
    setTab(next)
  }

  const reusableProviders = tab === 'image' || tab === 'classifier'
    ? managed.filter(provider => provider.custom && !provider.custom.models.some(model => model.type === tab))
    : []
  const reuseProvider = reusableProviders.find(provider => provider.id === candidate)
  const addProviderRow = !adding && <div className="provider-add-row">
    {tab === 'chat' && <button className="settings-action provider-add" type="button" disabled={!available.length}
      onClick={() => { setEditing(undefined); setAdding('builtin') }}><Plus size={15} aria-hidden="true" /> {t('models.addProvider')}</button>}
    <button className="settings-action provider-add" type="button" disabled={busy}
      onClick={() => { setEditing(undefined); setCandidate(''); setAdding('custom') }}><Plus size={15} aria-hidden="true" /> {t('models.addCustomProvider')}</button>
  </div>

  const customEditor = adding === 'custom' && tab !== 'stage' && <>
    {reusableProviders.length > 0 && <div className="control-form-field">
      <span className="control-form-label">{t('models.customProvider')}</span>
      <Select ariaLabel={t('models.customProvider')} disabled={busy} value={candidate} onChange={setCandidate}>
        <option value="">{t('models.newCustomProvider')}</option>
        {reusableProviders.map(provider => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
      </Select>
    </div>}
    <CustomProviderForm key={reuseProvider?.id ?? 'new'} kind={tab} busy={busy} close={() => setAdding(undefined)}
      providerId={reuseProvider?.id} stored={reuseProvider?.stored}
      initial={reuseProvider?.custom && { ...reuseProvider.custom, name: reuseProvider.name }}
      submit={async input => {
        if (await save(() => reuseProvider
          ? controls.updateCustomProvider(reuseProvider.id, input)
          : controls.addCustomProvider(input))) setAdding(undefined)
      }} />
  </>

  const cards = data && <div className="provider-cards">
    {tab !== 'chat' && addProviderRow}
    {tab !== 'chat' && customEditor}
    {managed.filter(provider => tab === 'chat' || provider.custom?.models.some(model => model.type === tab)).map(provider => {
      const isEditing = editing === provider.id
      const isDefault = tab === 'chat' && data.selected.provider === provider.id
      const activeModel = isDefault ? provider.models.find(item => item.id === data.selected.modelId)?.name : undefined
      return <article className="provider-entry" data-expanded={isEditing} key={provider.id} id={providerTarget(provider.id)} tabIndex={-1}>
        <div className="provider-entry-head">
          <div className="grow provider-title">
            <span className="provider-indicator" data-ready={provider.configured}
              title={provider.configured ? t('models.configured') : t('models.needsCredentials')}>
              <span className="sr-only">{provider.configured ? t('models.configured') : t('models.needsCredentials')}</span>
            </span>
            <strong>{provider.name}</strong>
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
            <button className="settings-action settings-icon-action destructive-trigger" type="button" disabled={busy}
              aria-label={t('models.removeProviderAria', { name: provider.name })} title={t('common.remove')}
              onClick={() => setDeleting(provider)}><Trash2 size={15} aria-hidden="true" /></button>
          </div>
        </div>
        {isEditing && <div className="provider-entry-body">
          {provider.custom && <CustomProviderForm kind={tab === 'stage' ? 'chat' : tab} embedded providerId={provider.id} initial={{ ...provider.custom, name: provider.name }} stored={provider.stored}
            busy={busy} close={() => setEditing(undefined)} submit={async input => {
              if (await save(() => controls.updateCustomProvider(provider.id, input))) setEditing(undefined)
            }} />}
          {tab === 'chat' && <ProviderEditor provider={provider} active={data.selected} busy={busy} save={save} confirmRemove={() => setRemoving(provider)} />}
        </div>}
      </article>
    })}
    {adding === 'builtin' && <div className="provider-editor" id={providerTarget(candidate)} tabIndex={-1}>
      <h4>{t('models.thirdPartyProvider')}</h4>
      <div className="control-form-field">
        <span className="control-form-label">{t('models.provider')}</span>
        <Select ariaLabel={t('models.provider')} value={candidate} onChange={setCandidate}>
          <option value="">{t('models.chooseProvider')}</option>
          {available.map(provider => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
        </Select>
      </div>
      <Credentials key={candidate} provider={chosen} busy={busy} submitLabel={t('common.add')} cancel={() => setAdding(undefined)}
        submit={async fields => {
          if (chosen && await save(() => controls.addProvider(chosen.id, fields))) { setAdding(undefined); setEditing(chosen.id); setCandidate('') }
        }} />
    </div>}
    {tab === 'chat' && customEditor}
    {tab === 'chat' && addProviderRow}
  </div>

  return <section className="settings-body model-settings">
    <h3>{t('models.title')}</h3>
    <div className="app-tabs model-tabs" role="tablist" aria-label={t('models.modelTypesAria')} onKeyDown={event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      const step = event.key === 'ArrowRight' ? 1 : -1
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? modelTabs.length - 1
        : (modelTabs.indexOf(tab) + step + modelTabs.length) % modelTabs.length
      const next = modelTabs[index]
      event.preventDefault()
      switchTab(next)
      document.getElementById(tabId(next))?.focus()
    }}>
      {modelTabs.map(key => <button key={key} id={tabId(key)} role="tab" type="button"
        tabIndex={tab === key ? 0 : -1}
        aria-selected={tab === key} aria-controls={panelId(key)} onClick={() => switchTab(key)}>
        {t(modelTabLabelKeys[key])}
      </button>)}
    </div>
    {error && <p role="alert" className="control-message">{error}</p>}
    {!data && !error && <p role="status" className="control-empty">{t('chat.loadingModels')}</p>}
    <div role="tabpanel" id={panelId('chat')} aria-labelledby={tabId('chat')} tabIndex={0} hidden={tab !== 'chat'}>
      <p className="control-muted">{t('models.chatHint')}</p>
      {tab === 'chat' && cards}
    </div>
    {AUXILIARY_MODEL_KINDS.map(kind => {
      const settings = data?.auxiliary[kind]
      return <div key={kind} role="tabpanel" id={panelId(kind)} aria-labelledby={tabId(kind)}
        tabIndex={0} hidden={tab !== kind}>
        {settings && data && <AuxiliaryModelForm key={JSON.stringify([settings.enabled, settings.choice])}
          kind={kind} settings={settings} providers={data.providers} busy={busy} editCredentials={editCredentials}
          submit={input => save(() => controls.auxiliary(kind, input))} />}
        {tab === kind && cards}
      </div>
    })}
    <div role="tabpanel" id={panelId('stage')} aria-labelledby={tabId('stage')} tabIndex={0} hidden={tab !== 'stage'}>
      {data && <StageRoutingForm settings={data.stageRouting} busy={busy}
        submit={input => save(() => controls.saveStageRouting(input))} />}
    </div>
    {deleting && <DeleteDialog title={t('models.removeProviderTitle')} action="Remove"
      description={t('models.removeProviderDesc', { name: deleting.name })}
      close={() => setDeleting(undefined)}
      remove={async () => {
        setData(await controls.removeModelProvider(deleting.id))
        if (editing === deleting.id) setEditing(undefined)
        changed()
      }} />}
    {removing && <DeleteDialog title={t('models.removeCredsTitle')} action="Remove"
      description={t('models.removeCredsDesc', { name: removing.name })}
      close={() => setRemoving(undefined)}
      remove={async () => { setData(await controls.provider(removing.id)); changed() }} />}
  </section>
}

function StageRoutingForm({ settings, busy, submit }: {
  settings: StageRoutingSettings; busy: boolean
  submit: (input: { enabled: boolean; plan?: ModelChoice; execute?: ModelChoice; verify?: ModelChoice; maxReplans: number }) => Promise<boolean>
}) {
  const { t } = useI18n()
  const [enabled, setEnabled] = useState(settings.enabled)
  const [roles, setRoles] = useState<StageRoleValues>({ plan: settings.plan, execute: settings.execute, verify: settings.verify })
  const [maxReplans, setMaxReplans] = useState(String(settings.maxReplans))
  const [saved, setSaved] = useState(false)
  const parsedReplans = Number(maxReplans)
  const replansValid = maxReplans.trim() !== '' && Number.isInteger(parsedReplans) && parsedReplans >= 0 && parsedReplans <= 10
  const changed = enabled !== settings.enabled || maxReplans !== String(settings.maxReplans) ||
    JSON.stringify({ plan: roles.plan, execute: roles.execute, verify: roles.verify }) !==
    JSON.stringify({ plan: settings.plan, execute: settings.execute, verify: settings.verify })
  const canSave = !busy && changed && replansValid && (!enabled || Boolean(roles.plan && roles.execute))
  const status = {
    disabled: t('models.statusOff'), unconfigured: t('models.statusChooseModel'), unavailable: t('models.statusUnavailable'),
    'needs-credentials': t('models.needsCredentials'), ready: t('common.ready'),
  }[settings.status]
  return <form className="aux-model-card stage-routing-form" aria-label={t('models.stageTitle')} onSubmit={async event => {
    event.preventDefault()
    if (!canSave) return
    setSaved(false)
    const ok = await submit({
      enabled, maxReplans: parsedReplans,
      ...(roles.plan ? { plan: { provider: roles.plan.provider, modelId: roles.plan.modelId, ...(roles.plan.thinkingLevel ? { thinkingLevel: roles.plan.thinkingLevel } : {}) } } : {}),
      ...(roles.execute ? { execute: { provider: roles.execute.provider, modelId: roles.execute.modelId, ...(roles.execute.thinkingLevel ? { thinkingLevel: roles.execute.thinkingLevel } : {}) } } : {}),
      ...(roles.verify && typeof roles.verify === 'object' ? { verify: { provider: roles.verify.provider, modelId: roles.verify.modelId, ...(roles.verify.thinkingLevel ? { thinkingLevel: roles.verify.thinkingLevel } : {}) } } : {}),
    })
    if (ok) setSaved(true)
  }}>
    <div className="aux-model-header">
      <div className="aux-model-title">
        <h4>{t('models.stageTitle')}</h4>
        <span role="status" className="aux-status-pill" data-status={settings.status}>{status}</span>
      </div>
      <label className="aux-toggle-label">
        <span className="sr-only">{t('models.stageEnabled')}</span>
        <input className="toggle toggle-sm" type="checkbox" role="switch" checked={enabled} disabled={busy}
          aria-label={t('models.stageEnabled')} onChange={event => { setEnabled(event.target.checked); setSaved(false) }} />
      </label>
    </div>
    <p className="control-muted">{t('models.stageHint')}</p>
    <StageRoutingFields options={settings.options} value={roles} disabled={busy} onChange={next => { setRoles(next); setSaved(false) }} />
    <label className="control-form">{t('models.stageMaxReplans')}
      <input className="input" type="number" min={0} max={10} step={1} value={maxReplans} disabled={busy}
        aria-label={t('models.stageMaxReplans')} onChange={event => { setMaxReplans(event.target.value); setSaved(false) }} />
      <span className="control-muted">{t('models.stageMaxReplansHint')}</span>
    </label>
    <div className="control-actions">
      <span role="status">{saved ? t('common.saved') : ''}</span>
      <button className="btn btn-primary" type="submit" disabled={!canSave}>
        {busy ? t('common.saving') : t('models.saveStageRouting')}
      </button>
    </div>
  </form>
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
      <div className="control-form-field min-w-0">
        <span className="control-form-label">{t('models.provider')}</span>
        <Select ariaLabel={t('models.provider')} value={provider} disabled={busy}
          onChange={value => { setProvider(value); setModelId('') }}>
          <option value="">{t('models.chooseProvider')}</option>
          {provider && !providerIds.has(provider) && <option value={provider}>{t('models.unavailableSuffix', { id: provider })}</option>}
          {providers.filter(item => providerIds.has(item.id)).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </Select>
      </div>
      <div className="control-form-field min-w-0">
        <span className="control-form-label">{t('chat.model')}</span>
        <Select ariaLabel={t('chat.model')} value={modelId} disabled={!provider || busy} onChange={setModelId}>
          <option value="">{t('models.statusChooseModel')}</option>
          {modelId && !valid && <option value={modelId}>{t('models.unavailableSuffix', { id: modelId })}</option>}
          {models.map(item => <option key={item.modelId} value={item.modelId}>{item.name} ({item.modelId})</option>)}
        </Select>
      </div>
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

type InputChoice = '' | 'text' | 'text+image'
type ModelDraft = {
  rowId: string
  id: string
  name: string
  contextWindow: string
  maxTokens: string
  input: InputChoice
  thinkingLevelMap?: ThinkingLevelMap
  fromFetch?: boolean
  inferredInput?: ModelInputModality[]
  inferredInputSource?: 'metadata' | 'heuristic'
}

function modelDraftFromSaved(model: CustomProviderInput['models'][number]): ModelDraft {
  return {
    rowId: model.id,
    id: model.id,
    name: model.name,
    contextWindow: String(model.contextWindow),
    maxTokens: String(model.maxTokens),
    input: model.input?.includes('image') ? 'text+image' : 'text',
    thinkingLevelMap: model.thinkingLevelMap,
  }
}

function isBlankManualRow(row: ModelDraft) {
  return !row.fromFetch && !row.id.trim() && !row.name.trim() && !row.contextWindow.trim() && !row.maxTokens.trim()
}

function rowNeedsConfirm(row: ModelDraft) {
  return Boolean(row.fromFetch && (!row.contextWindow.trim() || !row.maxTokens.trim() || !row.input))
}

function CustomProviderForm({ kind, providerId, initial, stored, busy, close, submit, embedded = false }: {
  kind: Exclude<ModelTab, 'stage'>; providerId?: string; initial?: Omit<CustomProviderInput, 'key' | 'headers'>; stored?: boolean; embedded?: boolean
  busy: boolean; close: () => void; submit: (input: CustomProviderInput) => Promise<void>
}) {
  const { t } = useI18n()
  const [name, setName] = useState(initial?.name ?? '')
  const [api, setApi] = useState<CustomProviderApi>(initial?.api ?? CUSTOM_PROVIDER_APIS[0])
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? '')
  const [key, setKey] = useState('')
  const [headersText, setHeadersText] = useState('')
  const [modelsPath, setModelsPath] = useState(initial?.modelsPath ?? '')
  const otherModels = initial?.models.filter(model => (model.type ?? 'chat') !== kind) ?? []
  const currentModels = initial?.models.filter(model => (model.type ?? 'chat') === kind)
  const [rows, setRows] = useState<ModelDraft[]>(() =>
    currentModels?.length ? currentModels.map(modelDraftFromSaved) : [{ rowId: 'first', id: '', name: '', contextWindow: '', maxTokens: '', input: 'text' }])
  const [error, setError] = useState('')
  const [fetching, setFetching] = useState(false)
  const [fetchError, setFetchError] = useState('')
  const [fetchStatus, setFetchStatus] = useState('')
  const [fetched, setFetched] = useState<FetchCustomModelsResult>()
  const [fetchQuery, setFetchQuery] = useState('')
  const [selectedFetchIds, setSelectedFetchIds] = useState<Set<string>>(() => new Set())

  const defaultModelsPath = api === 'anthropic-messages' ? '/v1/models' : '/models'
  const existingIds = new Set([...otherModels.map(model => model.id), ...rows.map(row => row.id.trim()).filter(Boolean)])

  function updateRow(rowId: string, patch: Partial<ModelDraft>) {
    setRows(current => current.map(item => item.rowId === rowId ? { ...item, ...patch } : item))
  }

  function parseOptionalHeaders(): { ok: true; headers?: Record<string, string> } | { ok: false } {
    const trimmed = headersText.trim()
    if (!trimmed) return { ok: true, headers: undefined }
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
        Object.values(parsed).some(value => typeof value !== 'string')) throw new Error()
      return { ok: true, headers: Object.fromEntries(Object.entries(parsed)) }
    } catch {
      return { ok: false }
    }
  }

  async function handleFetchModels() {
    setFetchError('')
    setFetchStatus('')
    const trimmedUrl = baseUrl.trim()
    if (!trimmedUrl || !/^https?:\/\//i.test(trimmedUrl)) {
      setFetchError(t('models.fetchEndpointRequired'))
      return
    }
    const parsedHeaders = parseOptionalHeaders()
    if (!parsedHeaders.ok) {
      setFetchError(t('models.headersJsonError'))
      return
    }
    setFetching(true)
    try {
      const result = await controls.fetchCustomModels({
        ...(providerId ? { providerId } : {}),
        baseUrl: trimmedUrl,
        api,
        modelsPath: modelsPath.trim() || undefined,
        key: key.trim() || undefined,
        headers: parsedHeaders.headers,
      })
      setFetched(result)
      setFetchQuery('')
      setSelectedFetchIds(new Set())
    } catch (cause) {
      setFetchError(errorText(cause))
    } finally {
      setFetching(false)
    }
  }

  function toggleFetchedSelection(id: string) {
    setSelectedFetchIds(current => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function addSelectedFetched() {
    if (!fetched) return
    const chosen = fetched.models.filter(item => selectedFetchIds.has(item.id))
    if (!chosen.length) return
    const liveIds = new Set([...otherModels.map(model => model.id), ...rows.map(row => row.id.trim()).filter(Boolean)])
    const toAdd: ModelDraft[] = []
    let skipped = 0
    for (const item of chosen) {
      if (liveIds.has(item.id)) {
        skipped += 1
        continue
      }
      liveIds.add(item.id)
      toAdd.push({
        rowId: crypto.randomUUID(),
        id: item.id,
        name: item.name ?? item.id,
        contextWindow: item.contextWindow !== undefined ? String(item.contextWindow) : '',
        maxTokens: item.maxTokens !== undefined ? String(item.maxTokens) : '',
        input: '',
        fromFetch: true,
        inferredInput: item.inferredInput,
        inferredInputSource: item.inferredInputSource,
      })
    }
    if (!toAdd.length) {
      setFetchStatus(t('models.skippedAllDuplicatesStatus'))
      setSelectedFetchIds(new Set())
      return
    }
    const replaceBlank = rows.length === 1 && isBlankManualRow(rows[0])
    const baseRows = replaceBlank ? [] : rows
    const allowedCount = Math.max(0, 100 - otherModels.length - baseRows.length)
    const addedRows = toAdd.slice(0, allowedCount)
    setRows([...baseRows, ...addedRows])
    setFetchStatus(skipped > 0
      ? t('models.addedModelsWithSkippedStatus', { added: addedRows.length, skipped })
      : t('models.addedModelsStatus', { count: addedRows.length }))
    setFetched(undefined)
    setSelectedFetchIds(new Set())
    setError('')
  }

  const filteredFetched = fetched?.models.filter(item => {
    const needle = fetchQuery.trim().toLowerCase()
    if (!needle) return true
    return item.id.toLowerCase().includes(needle) || (item.name?.toLowerCase().includes(needle) ?? false)
  }) ?? []
  const selectableCount = fetched?.models.filter(item => !existingIds.has(item.id)).length ?? 0

  return <form className={(embedded ? 'provider-section ' : 'provider-editor ') + 'control-form'} onSubmit={event => {
    event.preventDefault()
    const parsedHeaders = parseOptionalHeaders()
    if (!parsedHeaders.ok) {
      setError(t('models.headersJsonError'))
      return
    }
    const seenIds = new Set(otherModels.map(model => model.id))
    const models: CustomProviderInput['models'] = [...otherModels]
    for (const row of rows) {
      const modelId = row.id.trim()
      const modelName = row.name.trim()
      const contextWindow = Number(row.contextWindow)
      const maxTokens = Number(row.maxTokens)
      if (!modelId || !modelName || !Number.isInteger(contextWindow) || contextWindow < 1 ||
        !Number.isInteger(maxTokens) || maxTokens < 1 || (row.input !== 'text' && row.input !== 'text+image')) {
        setError(t('models.confirmFieldsBeforeSave'))
        return
      }
      if (maxTokens > contextWindow) {
        setError(t('models.maxTokensExceedsContextError'))
        return
      }
      if (seenIds.has(modelId)) {
        setError(t('models.duplicateModelIdsError'))
        return
      }
      seenIds.add(modelId)
      models.push({
        type: kind,
        id: modelId,
        name: modelName,
        contextWindow,
        maxTokens,
        input: row.input === 'text+image' ? ['text', 'image'] : ['text'],
        ...(row.id === row.rowId && row.thinkingLevelMap ? { thinkingLevelMap: row.thinkingLevelMap } : {}),
      })
    }
    setError('')
    void submit({
      name: name.trim(),
      baseUrl: baseUrl.trim(),
      api,
      modelsPath: modelsPath.trim() || undefined,
      key: key.trim() || undefined,
      headers: parsedHeaders.headers,
      models,
    })
  }}>
    {!embedded && <h4>{t('models.customProvider')}</h4>}
    <div className="provider-field-grid">
      <label>{t('models.providerName')}<input className="input" name="name" required maxLength={96} value={name}
        onChange={event => setName(event.target.value)} /></label>
      {kind === 'chat' ? <div className="control-form-field">
        <span className="control-form-label">{t('models.protocol')}</span>
        <Select ariaLabel={t('models.protocol')} name="api" value={api}
          onChange={value => setApi(value as CustomProviderApi)}>
          <option value="openai-completions">OpenAI Chat Completions</option>
          <option value="openai-responses">OpenAI Responses</option>
          <option value="anthropic-messages">Anthropic Messages</option>
        </Select>
      </div> : <label>{t('models.protocol')}<input className="input" readOnly
        value={kind === 'image' ? 'OpenRouter Chat Images' : 'TypeSafe System One'} /></label>}
    </div>
    <label>{t('models.endpointUrl')}<input className="input" name="baseUrl" type="url" required value={baseUrl}
      onChange={event => setBaseUrl(event.target.value)} placeholder="https://example.com/v1" /></label>
    <label>{t('models.apiKeyOptional')}<input className="input" name="key" type="password" autoComplete="off" value={key}
      onChange={event => setKey(event.target.value)}
      placeholder={stored ? t('models.keepSavedApiKey') : undefined} /></label>
    <details className="provider-advanced">
      <summary><ChevronRight size={14} /> {t('models.advancedSettings')}</summary>
      <label>{t('models.modelsPathOptional')}<input className="input" name="modelsPath" maxLength={512} value={modelsPath}
        onChange={event => setModelsPath(event.target.value)} placeholder={defaultModelsPath} />
        <span className="control-muted model-field-hint">{t('models.modelsPathHint', { defaultPath: defaultModelsPath })}</span>
      </label>
      <label>{t('models.requestHeadersOptional')}<textarea className="textarea" name="headers" autoComplete="off" rows={2}
        value={headersText} onChange={event => setHeadersText(event.target.value)}
        placeholder={initial ? t('models.keepSavedHeaders') : '{"X-Gateway": "value"}'} /></label>
    </details>
    <div className="provider-models-toolbar">
      <span className="provider-models-heading">{t('models.modelsSectionTitle')}</span>
      <button className="settings-action settings-action-small" type="button" disabled={busy || fetching}
        onClick={() => void handleFetchModels()}>
        <Download size={13} aria-hidden="true" /> {fetching ? t('models.fetchingModels') : t('models.fetchModels')}
      </button>
    </div>
    {fetchError && <p className="control-message" role="alert">{fetchError}</p>}
    {fetchStatus && <p className="model-fetch-status" role="status">{fetchStatus}</p>}
    {fetched && <section className="fetched-models-panel" role="region" aria-label={t('models.fetchedModelsAria')}>
      <div className="fetched-models-head">
        <div>
          <strong>{t('models.fetchedModelsTitle', { count: fetched.models.length })}</strong>
          <p className="control-muted fetched-models-endpoint">{t('models.fetchedModelsSummary', { endpoint: fetched.endpoint })}</p>
        </div>
        <button className="settings-action settings-icon-action" type="button" aria-label={t('common.closeDialog')}
          onClick={() => setFetched(undefined)}><X size={14} aria-hidden="true" /></button>
      </div>
      <p className="control-muted fetched-models-notice">{t('models.fetchedModelsNotice')}</p>
      {!fetched.models.length ? <p className="control-muted">{t('models.fetchedModelsEmpty')}</p> : <>
        {fetched.models.length > 5 && <input className="input" type="search" aria-label={t('models.filterFetchedModels')}
          placeholder={t('models.filterFetchedModelsPlaceholder')} value={fetchQuery}
          onChange={event => setFetchQuery(event.target.value)} />}
        {selectableCount === 0 && <p className="control-muted" role="status">{t('models.allFetchedAlreadyAdded')}</p>}
        <div className="fetched-models-list">
          {!filteredFetched.length ? <p className="control-muted">{t('models.noMatchingFetchedModels')}</p>
            : filteredFetched.map(item => {
              const alreadyAdded = existingIds.has(item.id)
              const checked = alreadyAdded || selectedFetchIds.has(item.id)
              const missingLimits = item.contextWindow === undefined || item.maxTokens === undefined
              return <label key={item.id} className="fetched-model-row" data-added={alreadyAdded ? 'true' : undefined}>
                <input type="checkbox" className="checkbox checkbox-xs" checked={checked} disabled={alreadyAdded}
                  onChange={() => toggleFetchedSelection(item.id)} />
                <span className="fetched-model-main">
                  <span className="fetched-model-id">{item.id}</span>
                  {item.name && item.name !== item.id && <span className="fetched-model-name">{item.name}</span>}
                  <span className="fetched-model-badges">
                    {alreadyAdded && <span className="fetched-model-pill" data-tone="muted">{t('models.alreadyAdded')}</span>}
                    {item.contextWindow !== undefined && <span className="fetched-model-pill">{t('models.contextBadge', { value: item.contextWindow.toLocaleString() })}</span>}
                    {item.maxTokens !== undefined && <span className="fetched-model-pill">{t('models.maxOutputBadge', { value: item.maxTokens.toLocaleString() })}</span>}
                    {missingLimits && !alreadyAdded && <span className="fetched-model-pill" data-tone="warn">{t('models.fieldsToConfirm')}</span>}
                    {item.inferredInput && !alreadyAdded && <span className="fetched-model-pill" data-tone="accent">
                      {item.inferredInput.includes('image') ? t('models.suggestedTextImage') : t('models.suggestedTextOnly')}
                    </span>}
                  </span>
                </span>
              </label>
            })}
        </div>
        <div className="provider-action-bar">
          <button className="settings-action settings-action-small" type="button" onClick={() => setFetched(undefined)}>{t('common.cancel')}</button>
          <button className="settings-action settings-action-primary settings-action-small" type="button"
            disabled={selectedFetchIds.size === 0} onClick={addSelectedFetched}>
            {t('models.addSelectedModels', { count: selectedFetchIds.size })}
          </button>
        </div>
      </>}
    </section>}
    <p className="control-muted">{t('models.sharedProvider', { type: t(modelTabLabelKeys[kind]) })}</p>
    <div className="provider-models-list">
      {rows.map((row, index) => {
        const needsConfirm = rowNeedsConfirm(row)
        return <fieldset key={row.rowId} className="provider-model-fields control-form"
          aria-label={t('models.modelNumber', { index: index + 1 })}>
          <div className="provider-model-head">
            <legend>{t('models.modelNumber', { index: index + 1 })}</legend>
            {needsConfirm && <span className="model-confirm-badge">{t('models.needsConfirmation')}</span>}
            {rows.length + otherModels.length > 1 && <button className="settings-action settings-icon-action destructive-trigger provider-model-remove" type="button" disabled={busy}
              aria-label={t('models.removeModelNumber', { index: index + 1 })} title={t('models.removeModelNumber', { index: index + 1 })}
              onClick={() => setRows(current => current.filter(item => item.rowId !== row.rowId))}><Trash2 size={14} aria-hidden="true" /></button>}
          </div>
          <div className="provider-field-grid">
            <label>{t('models.modelId')}<input className="input" name={`id-${row.rowId}`} required maxLength={240} value={row.id}
              onChange={event => updateRow(row.rowId, { id: event.target.value })} /></label>
            <label>{t('models.modelName')}<input className="input" name={`name-${row.rowId}`} required maxLength={96} value={row.name}
              onChange={event => updateRow(row.rowId, { name: event.target.value })} /></label>
            <label>{t('models.contextWindow')}<input className="input" name={`context-${row.rowId}`} type="number" min={1} required
              value={row.contextWindow} placeholder={row.fromFetch ? t('models.toConfirmPlaceholder') : undefined}
              data-pending={row.fromFetch && !row.contextWindow.trim() ? 'true' : undefined}
              onChange={event => updateRow(row.rowId, { contextWindow: event.target.value })} /></label>
            <label>{t('models.maxOutputTokens')}<input className="input" name={`output-${row.rowId}`} type="number" min={1} required
              value={row.maxTokens} placeholder={row.fromFetch ? t('models.toConfirmPlaceholder') : undefined}
              data-pending={row.fromFetch && !row.maxTokens.trim() ? 'true' : undefined}
              onChange={event => updateRow(row.rowId, { maxTokens: event.target.value })} /></label>
          </div>
          <div className="control-form-field">
            <span className="control-form-label">{t('models.inputType')}</span>
            <Select ariaLabel={t('models.inputType')} name={`input-${row.rowId}`} required value={row.input}
              pending={row.input === ''}
              onChange={value => updateRow(row.rowId, { input: value as InputChoice })}>
              {row.input === '' && <option value="">{t('models.confirmInputType')}</option>}
              <option value="text">{t('models.inputTextOnly')}</option>
              <option value="text+image">{t('models.inputTextImage')}</option>
            </Select>
          </div>
          {row.inferredInput && row.input === '' && <div className="model-inferred-hint">
            <span>{t(row.inferredInput.includes('image') ? 'models.inferredTextImageHint' : 'models.inferredTextOnlyHint', {
              source: t(row.inferredInputSource === 'metadata' ? 'models.inferredSourceMetadata' : 'models.inferredSourceHeuristic'),
            })}</span>
            <button type="button" className="settings-action settings-action-small"
              onClick={() => updateRow(row.rowId, { input: row.inferredInput!.includes('image') ? 'text+image' : 'text' })}>
              {t('models.confirmSuggestedInput')}
            </button>
          </div>}
          {needsConfirm && <p className="control-muted model-field-hint">{t('models.unprovidedMetaNote')}</p>}
        </fieldset>
      })}
    </div>
    {error && <p className="control-message" role="alert">{error}</p>}
    <div className="provider-action-bar">
      <button className="settings-action settings-action-tonal" type="button" disabled={busy || rows.length + otherModels.length >= 100}
        onClick={() => {
          const rowId = crypto.randomUUID()
          setRows(current => [...current, { rowId, id: '', name: '', contextWindow: '', maxTokens: '', input: 'text' }])
        }}><Plus size={14} aria-hidden="true" /> {t('models.addModel')}</button>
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
      <div className="control-form-field">
        <span className="control-form-label">{t('chat.modelDefault')}</span>
        <Select ariaLabel={t('chat.modelDefault')} value={current} disabled={!provider.models.length} onChange={setModelId}>
          {!provider.models.length && <option value="">{t('models.noModelsAvailable')}</option>}
          {provider.models.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
        </Select>
      </div>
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
