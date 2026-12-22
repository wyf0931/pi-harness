import { useCallback, useEffect, useId, useState } from 'react'
import { Brain, Database, Globe, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { DEFAULT_PROFILE_ID, MEMORY_CATEGORIES } from '../../../packages/protocol/index.ts'
import type {
  AgentProfile, MemoryBackendId, MemoryCategory, MemoryEntry, MemoryHealth, MemoryListResponse, MemorySettingsResponse,
} from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { DeleteDialog, errorText, IconAction, Overlay } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { Select } from './SelectMenu.tsx'

const CATEGORY_KEYS: Record<MemoryCategory, MessageKey> = {
  preference: 'memory.category.preference',
  fact: 'memory.category.fact',
  project: 'memory.category.project',
  procedure: 'memory.category.procedure',
  note: 'memory.category.note',
}

function parseTagsInput(raw: string): string[] {
  return [...new Set(raw.split(',').map(item => item.trim().toLowerCase()).filter(Boolean))].slice(0, 12)
}

export function MemorySettingsSection({ profiles }: { profiles: AgentProfile[] }) {
  const { t } = useI18n()
  const headingId = useId()
  const [loaded, setLoaded] = useState<MemorySettingsResponse>()
  const [backend, setBackend] = useState<MemoryBackendId>('local')
  const [baseUrl, setBaseUrl] = useState('https://api.mem0.ai')
  const [userId, setUserId] = useState('local')
  const [timeoutSec, setTimeoutSec] = useState('10')
  const [apiKey, setApiKey] = useState('')
  const [clearKey, setClearKey] = useState(false)
  const [health, setHealth] = useState<MemoryHealth>()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [feedback, setFeedback] = useState<{ message: string; failed?: boolean }>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  const syncFromResponse = useCallback((response: MemorySettingsResponse) => {
    setLoaded(response)
    setBackend(response.settings.backend)
    setBaseUrl(response.settings.mem0BaseUrl)
    setUserId(response.settings.mem0UserId)
    setTimeoutSec(String(Math.round(response.settings.mem0TimeoutMs / 1000)))
    setApiKey('')
    setClearKey(false)
    setHealth(response.health)
  }, [])

  useEffect(() => {
    let active = true
    setLoading(true)
    void controls.memorySettings()
      .then(response => { if (active) syncFromResponse(response) })
      .catch(cause => { if (active) setError(errorText(cause)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [syncFromResponse])

  function buildPayload() {
    const parsedTimeout = Math.round(Number(timeoutSec) * 1000)
    return {
      backend,
      mem0BaseUrl: baseUrl.trim(),
      mem0UserId: userId.trim() || 'local',
      mem0TimeoutMs: Number.isFinite(parsedTimeout) ? Math.max(1000, Math.min(parsedTimeout, 60_000)) : 10_000,
      ...(apiKey.trim() ? { mem0ApiKey: apiKey.trim() } : {}),
      ...(clearKey ? { clearMem0ApiKey: true } : {}),
    }
  }

  async function testConnection() {
    setTesting(true)
    setError('')
    setFeedback(undefined)
    try {
      const result = await controls.testMemory(buildPayload())
      setFeedback(result.status === 'ready'
        ? { message: t('mcp.connected') }
        : { message: result.detail ?? t('memory.checkEndpointError'), failed: true })
    } catch (cause) {
      setFeedback({ message: errorText(cause), failed: true })
    } finally {
      setTesting(false)
    }
  }

  async function save() {
    setSaving(true)
    setError('')
    setFeedback(undefined)
    try {
      const response = await controls.saveMemorySettings(buildPayload())
      syncFromResponse(response)
      setFeedback({ message: t('common.saved') })
      setRevision(current => current + 1)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setSaving(false)
    }
  }

  const busy = loading || testing || saving
  const selectedHealth = health?.backend === backend ? health : undefined

  return <div className="memory-settings">
    <form className="control-form memory-settings-group" aria-labelledby={headingId}
      onSubmit={event => { event.preventDefault(); if (!busy) void save() }}>
      <div className="memory-section-head">
        <div className="memory-section-copy">
          <h2 id={headingId}>{t('memory.backendHeading')}</h2>
          <p className="control-muted">{t('memory.backendHint')}</p>
        </div>
        {selectedHealth && <span className="memory-status-pill" data-status={selectedHealth.status}>
          {selectedHealth.status === 'ready' ? t('common.ready') : selectedHealth.status === 'unconfigured' ? t('profiles.memoryNeedsSetup') : t('mcp.errorStatus')}
        </span>}
      </div>

      <div className="memory-backend-cards" role="radiogroup" aria-label={t('memory.backendHeading')}>
        <label className="memory-choice-card" data-selected={backend === 'local' || undefined}>
          <input type="radio" name="memoryBackend" value="local" checked={backend === 'local'}
            disabled={busy} onChange={() => { setBackend('local'); setFeedback(undefined) }} />
          <div className="memory-choice-body">
            <span className="memory-choice-title"><Database size={15} aria-hidden="true" /> {t('profiles.memoryBackendLocal')}</span>
            <span className="memory-choice-desc">{t('memory.localDesc')}</span>
          </div>
        </label>
        <label className="memory-choice-card" data-selected={backend === 'mem0' || undefined}>
          <input type="radio" name="memoryBackend" value="mem0" checked={backend === 'mem0'}
            disabled={busy} onChange={() => { setBackend('mem0'); setFeedback(undefined) }} />
          <div className="memory-choice-body">
            <span className="memory-choice-title"><Globe size={15} aria-hidden="true" /> {t('memory.mem0Title')}</span>
            <span className="memory-choice-desc">{t('memory.mem0Desc')}</span>
          </div>
        </label>
      </div>

      {backend === 'local' && selectedHealth?.storagePath && (
        <p className="control-muted memory-storage-note">
          {t('memory.storageDirectory')} <code>{selectedHealth.storagePath}</code>
        </p>
      )}

      {backend === 'mem0' && <div className="memory-mem0-fields">
        <label>{t('models.endpointUrl')}
          <input className="input" type="url" required value={baseUrl} disabled={busy}
            placeholder={t('memory.endpointPlaceholder')}
            onChange={event => { setBaseUrl(event.target.value); setFeedback(undefined) }} />
        </label>
        <div className="memory-mem0-row">
          <label>{t('memory.userIdNamespace')}
            <input className="input" value={userId} maxLength={128} disabled={busy} placeholder="local"
              onChange={event => { setUserId(event.target.value); setFeedback(undefined) }} />
          </label>
          <label>{t('memory.timeoutSeconds')}
            <input className="input" type="number" min={1} max={60} step={1} value={timeoutSec} disabled={busy}
              onChange={event => { setTimeoutSec(event.target.value); setFeedback(undefined) }} />
          </label>
        </div>
        <label>{t('models.apiKey')} {loaded?.settings.mem0ApiKeyConfigured
          ? <span className="memory-inline-note">{t('memory.apiKeyConfiguredNote')}</span>
          : <span className="memory-inline-note">{t('memory.apiKeyOptionalNote')}</span>}
          <input className="input" type="password" value={apiKey} disabled={busy || clearKey} autoComplete="off"
            placeholder={loaded?.settings.mem0ApiKeyConfigured ? '••••••••••••••••' : 'm0-...'}
            onChange={event => { setApiKey(event.target.value); setFeedback(undefined) }} />
        </label>
        {loaded?.settings.mem0ApiKeyConfigured && <label className="check-field">
          <input className="checkbox checkbox-sm" type="checkbox" checked={clearKey} disabled={busy}
            onChange={event => { setClearKey(event.target.checked); setFeedback(undefined); if (event.target.checked) setApiKey('') }} />
          {t('memory.clearSavedKey')}
        </label>}
      </div>}

      {selectedHealth?.detail && <p className={selectedHealth.status === 'error' ? 'memory-detail-error' : 'control-muted'} role="status">{selectedHealth.detail}</p>}
      {error && <p role="alert">{error}</p>}

      <div role="status" className={feedback?.failed ? 'memory-detail-error' : 'control-muted'}>{feedback?.message}</div>
      <div className="control-actions">
        {backend === 'mem0' && <button className="btn btn-ghost" type="button" disabled={busy}
          onClick={event => { if (event.currentTarget.form?.reportValidity()) void testConnection() }}>
          {testing ? t('memory.testing') : t('models.testConnection')}
        </button>}
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {saving ? t('common.saving') : t('memory.saveMemory')}
        </button>
      </div>
    </form>

    <div className="settings-section-divider" aria-hidden="true" />

    <MemoryExplorer profiles={profiles} revision={revision} />
  </div>
}

export function ProfileMemoryDialog({ profile, close }: { profile: AgentProfile; close: () => void }) {
  const { t } = useI18n()
  return <Overlay title={t('memory.dialogTitle', { name: profile.name })} close={close} className="memory-dialog">
    <MemoryExplorer profiles={[profile]} fixedProfileId={profile.id} />
  </Overlay>
}

export function MemoryExplorer({ profiles, fixedProfileId, revision = 0 }: {
  profiles: AgentProfile[]
  fixedProfileId?: string
  revision?: number
}) {
  const { t, formatDate } = useI18n()
  const headingId = useId()
  const [selectedProfileId, setSelectedProfileId] = useState(fixedProfileId ?? profiles[0]?.id ?? DEFAULT_PROFILE_ID)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<'' | MemoryCategory>('')
  const [data, setData] = useState<MemoryListResponse>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<'new' | MemoryEntry>()
  const [deleting, setDeleting] = useState<MemoryEntry>()
  const [clearing, setClearing] = useState(false)

  const profileId = fixedProfileId ?? (profiles.some(item => item.id === selectedProfileId) ? selectedProfileId : (profiles[0]?.id ?? DEFAULT_PROFILE_ID))
  const currentProfile = profiles.find(item => item.id === profileId)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const response = await controls.memoryEntries(profileId, {
        q: query.trim() || undefined,
        category: category || undefined,
        limit: 100,
      })
      setData(response)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLoading(false)
    }
  }, [profileId, query, category])

  useEffect(() => {
    const timer = setTimeout(() => { void refresh() }, query.trim() ? 150 : 0)
    return () => clearTimeout(timer)
  }, [refresh, query, revision])

  return <section className="memory-explorer" aria-labelledby={headingId}>
    <div className="memory-section-head">
      <div className="memory-section-copy">
        <h2 id={headingId}>{fixedProfileId ? t('memory.storedHeading') : t('memory.manageHeading')}</h2>
        <p className="control-muted">
          {currentProfile?.memory?.enabled
            ? (currentProfile.memory.mode === 'direct' ? t('memory.enabledDirect') : t('memory.enabledDeferred'))
            : t('memory.disabledNotice')}
        </p>
      </div>
      <div className="memory-head-actions">
        <button className="btn btn-primary btn-sm" type="button" onClick={() => setEditing('new')}>
          <Plus size={14} aria-hidden="true" /> {t('memory.addMemory')}
        </button>
        {Boolean(data?.entries.length) && <button className="btn btn-ghost btn-sm memory-clear-btn" type="button"
          onClick={() => setClearing(true)}>{t('memory.clearAll')}</button>}
      </div>
    </div>

    <div className="memory-toolbar">
      {!fixedProfileId && <div className="memory-toolbar-profile">
        <span className="sr-only">{t('chat.agentProfile')}</span>
        <Select size="sm" ariaLabel={t('memory.profileAria')} value={profileId}
          onChange={value => { setSelectedProfileId(value); setEditing(undefined) }}>
          {profiles.map(profile => <option key={profile.id} value={profile.id}>
            {profile.name} ({profile.memory?.enabled ? t('memory.on') : t('profiles.memoryOff')})
          </option>)}
        </Select>
      </div>}
      <label className="control-search memory-toolbar-search">
        <Search size={14} aria-hidden="true" />
        <input aria-label={t('memory.searchPlaceholder')} placeholder={t('memory.searchPlaceholder')} value={query}
          onChange={event => setQuery(event.target.value)} />
      </label>
      <div className="memory-toolbar-category">
        <span className="sr-only">{t('memory.category')}</span>
        <Select size="sm" ariaLabel={t('memory.filterByCategory')} value={category}
          onChange={value => setCategory(value as '' | MemoryCategory)}>
          <option value="">{t('memory.allCategories')}</option>
          {MEMORY_CATEGORIES.map(cat => <option key={cat} value={cat}>{t(CATEGORY_KEYS[cat])}</option>)}
        </Select>
      </div>
    </div>

    {editing && <MemoryEntryEditor
      profileId={profileId}
      initial={editing === 'new' ? undefined : editing}
      cancel={() => setEditing(undefined)}
      saved={() => { setEditing(undefined); void refresh() }}
    />}

    {data?.issue && <p role="alert">{data.issue}</p>}
    {error && <p role="alert">{error}</p>}

    {loading && !data && <p className="control-muted" role="status">{t('memory.loading')}</p>}
    {data && !data.entries.length && !editing && <div className="memory-empty">
      <Brain size={18} aria-hidden="true" />
      <p className="control-muted">
        {query.trim() || category ? t('memory.emptyMatch') : t('memory.emptyProfile')}
      </p>
    </div>}

    {Boolean(data?.entries.length) && <div className="memory-entry-list">
      {data?.entries.map(entry => <article className="memory-entry-card" key={entry.id}>
        <div className="memory-entry-header">
          <div className="memory-entry-title-row">
            <h3>{entry.title}</h3>
            <span className="plugin-meta-tag">{t(CATEGORY_KEYS[entry.category])}</span>
            {entry.source && <span className="memory-entry-meta">
              {entry.source === 'agent' ? t('memory.sourceAgent') : entry.source === 'user' ? t('memory.sourceManual') : t('memory.sourceExternal')}
            </span>}
          </div>
          <div className="memory-entry-actions">
            <IconAction label={t('memory.editMemoryAria', { title: entry.title })} tip={t('common.edit')} onClick={() => setEditing(entry)}>
              <Pencil size={15} aria-hidden="true" />
            </IconAction>
            <button className="btn btn-ghost icon-button destructive-trigger" type="button"
              aria-label={t('memory.deleteMemoryAria', { title: entry.title })} title={t('common.delete')}
              onClick={() => setDeleting(entry)}>
              <Trash2 size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
        <p className="memory-entry-content">{entry.content}</p>
        <div className="memory-entry-footer">
          {entry.tags.length > 0 && <span className="memory-entry-tags">
            {entry.tags.map(tag => <span className="plugin-meta-tag" key={tag}>#{tag}</span>)}
          </span>}
          <span className="memory-entry-meta">
            {t('memory.updatedAt', { date: formatDate(entry.updatedAt, { month: 'short', day: 'numeric', year: 'numeric' }) })} · <code>{entry.id}</code>
          </span>
        </div>
      </article>)}
    </div>}

    {deleting && <DeleteDialog
      title={t('memory.deleteTitle')}
      description={t('memory.deleteDesc', { title: deleting.title, profile: currentProfile?.name ?? profileId })}
      close={() => setDeleting(undefined)}
      remove={async () => {
        await controls.deleteMemoryEntry(profileId, deleting.id)
        setDeleting(undefined)
        await refresh()
      }}
    />}

    {clearing && <DeleteDialog
      title={t('memory.clearTitle')}
      action="Delete"
      description={t('memory.clearDesc', { profile: currentProfile?.name ?? profileId })}
      close={() => setClearing(false)}
      remove={async () => {
        await controls.clearProfileMemory(profileId)
        setClearing(false)
        await refresh()
      }}
    />}
  </section>
}

function MemoryEntryEditor({ profileId, initial, cancel, saved }: {
  profileId: string
  initial?: MemoryEntry
  cancel: () => void
  saved: () => void
}) {
  const { t } = useI18n()
  const [title, setTitle] = useState(initial?.title ?? '')
  const [category, setCategory] = useState<MemoryCategory>(initial?.category ?? 'preference')
  const [tags, setTags] = useState(initial?.tags.join(', ') ?? '')
  const [content, setContent] = useState(initial?.content ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    if (!title.trim() || !content.trim()) {
      setError(t('memory.titleAndContentError'))
      return
    }
    setBusy(true)
    setError('')
    try {
      await controls.saveMemoryEntry(profileId, {
        ...(initial ? { id: initial.id } : {}),
        title: title.trim(),
        category,
        content: content.trim(),
        tags: parseTagsInput(tags),
      })
      saved()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  return <form className="control-form memory-entry-editor" onSubmit={event => { event.preventDefault(); void submit() }}>
    <div className="memory-editor-row">
      <label className="grow">{t('common.title')}
        <input className="input" required maxLength={120} value={title} disabled={busy}
          placeholder={t('memory.titlePlaceholder')}
          onChange={event => setTitle(event.target.value)} />
      </label>
      <div className="control-form-field">
        <span className="control-form-label">{t('memory.category')}</span>
        <Select ariaLabel={t('memory.category')} value={category} disabled={busy}
          onChange={value => setCategory(value as MemoryCategory)}>
          {MEMORY_CATEGORIES.map(cat => <option key={cat} value={cat}>{t(CATEGORY_KEYS[cat])}</option>)}
        </Select>
      </div>
    </div>
    <label>{t('memory.content')}
      <textarea className="textarea" rows={3} required maxLength={16_000} value={content} disabled={busy}
        placeholder={t('memory.contentPlaceholder')}
        onChange={event => setContent(event.target.value)} />
    </label>
    <label>{t('memory.tags')} <span className="memory-inline-note">{t('memory.tagsNote')}</span>
      <input className="input" value={tags} disabled={busy} placeholder={t('memory.tagsPlaceholder')}
        onChange={event => setTags(event.target.value)} />
    </label>
    {error && <p role="alert">{error}</p>}
    <div className="control-actions">
      <button className="btn btn-ghost" type="button" disabled={busy} onClick={cancel}>{t('common.cancel')}</button>
      <button className="btn btn-primary" type="submit" disabled={busy}>
        {busy ? t('common.saving') : initial ? t('memory.saveMemory') : t('memory.addMemory')}
      </button>
    </div>
  </form>
}
