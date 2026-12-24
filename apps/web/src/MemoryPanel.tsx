import { useCallback, useEffect, useId, useState } from 'react'
import { Brain, Database, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { DEFAULT_PROFILE_ID, MEMORY_CATEGORIES } from '../../../packages/protocol/index.ts'
import type {
  AgentProfile, MemoryCategory, MemoryEntry, MemoryHealth, MemoryListResponse,
} from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { DeleteDialog, errorText, FieldHelp, IconAction, Overlay } from './control-ui.tsx'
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
  const [health, setHealth] = useState<MemoryHealth>()
  const [loading, setLoading] = useState(true)
  const [checking, setChecking] = useState(false)
  const [feedback, setFeedback] = useState<{ message: string; failed?: boolean }>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let active = true
    setLoading(true)
    void controls.memorySettings()
      .then(response => { if (active) setHealth(response.health) })
      .catch(cause => { if (active) setError(errorText(cause)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  async function refreshIndex() {
    setChecking(true)
    setError('')
    setFeedback(undefined)
    try {
      const result = await controls.testMemory({ backend: 'local' })
      setHealth(result)
      setRevision(current => current + 1)
      setFeedback(result.status === 'ready'
        ? { message: t('common.ready') }
        : { message: result.detail ?? t('mcp.errorStatus'), failed: true })
    } catch (cause) {
      setFeedback({ message: errorText(cause), failed: true })
    } finally {
      setChecking(false)
    }
  }

  const busy = loading || checking

  return <div className="memory-settings">
    <section className="control-form memory-settings-group" aria-labelledby={headingId}>
      <div className="memory-section-head">
        <div className="memory-section-copy">
          <div className="field-label-with-help">
            <h2 id={headingId}>{t('memory.backendHeading')}</h2>
            <FieldHelp label={t('memory.backendHelpAria')}>
              <span className="field-help-tooltip-desc">{t('memory.backendHint')}</span>
            </FieldHelp>
          </div>
        </div>
        {health && <span className="memory-status-pill" data-status={health.status}>
          {health.status === 'ready' ? t('common.ready') : t('mcp.errorStatus')}
        </span>}
      </div>

      <div className="memory-local-card">
        <div className="memory-choice-body">
          <span className="memory-choice-title"><Database size={15} aria-hidden="true" /> {t('profiles.memoryBackendLocal')}</span>
          <span className="memory-choice-desc">{t('memory.localDesc')}</span>
        </div>
        <button className="btn btn-ghost btn-sm" type="button" disabled={busy} onClick={() => void refreshIndex()}>
          <RefreshCw size={14} aria-hidden="true" />
          {checking ? t('memory.checking') : t('memory.checkIndex')}
        </button>
      </div>

      {health?.storagePath && (
        <p className="control-muted memory-storage-note">
          {t('memory.storageDirectory')} <code>{health.storagePath}</code>
        </p>
      )}

      {health?.detail && <p className={health.status === 'error' ? 'memory-detail-error' : 'control-muted'} role="status">{health.detail}</p>}
      {error && <p role="alert">{error}</p>}

      <div role="status" className={feedback?.failed ? 'memory-detail-error' : 'control-muted'}>{feedback?.message}</div>
    </section>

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
