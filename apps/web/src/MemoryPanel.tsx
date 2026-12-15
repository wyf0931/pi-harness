import { useCallback, useEffect, useId, useState } from 'react'
import { Brain, Database, Globe, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { DEFAULT_PROFILE_ID, MEMORY_CATEGORIES } from '../../../packages/protocol/index.ts'
import type {
  AgentProfile, MemoryBackendId, MemoryCategory, MemoryEntry, MemoryHealth, MemoryListResponse, MemorySettingsResponse,
} from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { DeleteDialog, errorText, IconAction, Overlay } from './control-ui.tsx'

const CATEGORY_LABELS: Record<MemoryCategory, string> = {
  preference: 'Preference',
  fact: 'Fact',
  project: 'Project',
  procedure: 'Procedure',
  note: 'Note',
}

function formatDate(ms: number) {
  try {
    return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  } catch {
    return ''
  }
}

function parseTagsInput(raw: string): string[] {
  return [...new Set(raw.split(',').map(item => item.trim().toLowerCase()).filter(Boolean))].slice(0, 12)
}

export function MemorySettingsSection({ profiles }: { profiles: AgentProfile[] }) {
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
        ? { message: 'Connected' }
        : { message: result.detail ?? 'Check the endpoint URL and API key, then try again.', failed: true })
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
      setFeedback({ message: 'Saved' })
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
          <h2 id={headingId}>Memory backend</h2>
          <p className="control-muted">Choose where agent profiles store persistent cross-session memories. Enable or disable memory per agent in Profiles.</p>
        </div>
        {selectedHealth && <span className="memory-status-pill" data-status={selectedHealth.status}>
          {selectedHealth.status === 'ready' ? 'Ready' : selectedHealth.status === 'unconfigured' ? 'Needs setup' : 'Error'}
        </span>}
      </div>

      <div className="memory-backend-cards" role="radiogroup" aria-label="Memory backend">
        <label className="memory-choice-card" data-selected={backend === 'local' || undefined}>
          <input type="radio" name="memoryBackend" value="local" checked={backend === 'local'}
            disabled={busy} onChange={() => { setBackend('local'); setFeedback(undefined) }} />
          <div className="memory-choice-body">
            <span className="memory-choice-title"><Database size={15} aria-hidden="true" /> Local (Markdown + SQLite FTS5)</span>
            <span className="memory-choice-desc">Zero-config, private Markdown files per profile with fast local BM25 search.</span>
          </div>
        </label>
        <label className="memory-choice-card" data-selected={backend === 'mem0' || undefined}>
          <input type="radio" name="memoryBackend" value="mem0" checked={backend === 'mem0'}
            disabled={busy} onChange={() => { setBackend('mem0'); setFeedback(undefined) }} />
          <div className="memory-choice-body">
            <span className="memory-choice-title"><Globe size={15} aria-hidden="true" /> Mem0 / OpenMemory (REST API)</span>
            <span className="memory-choice-desc">Connect to Mem0 Platform or a self-hosted OpenMemory server with per-profile isolation.</span>
          </div>
        </label>
      </div>

      {backend === 'local' && selectedHealth?.storagePath && (
        <p className="control-muted memory-storage-note">
          Storage directory: <code>{selectedHealth.storagePath}</code>
        </p>
      )}

      {backend === 'mem0' && <div className="memory-mem0-fields">
        <label>Endpoint URL
          <input className="input" type="url" required value={baseUrl} disabled={busy}
            placeholder="https://api.mem0.ai or http://localhost:8765"
            onChange={event => { setBaseUrl(event.target.value); setFeedback(undefined) }} />
        </label>
        <div className="memory-mem0-row">
          <label>User ID namespace
            <input className="input" value={userId} maxLength={128} disabled={busy} placeholder="local"
              onChange={event => { setUserId(event.target.value); setFeedback(undefined) }} />
          </label>
          <label>Timeout (seconds)
            <input className="input" type="number" min={1} max={60} step={1} value={timeoutSec} disabled={busy}
              onChange={event => { setTimeoutSec(event.target.value); setFeedback(undefined) }} />
          </label>
        </div>
        <label>API key {loaded?.settings.mem0ApiKeyConfigured ? <span className="memory-inline-note">(Configured — leave blank to keep)</span> : <span className="memory-inline-note">(Optional for local OpenMemory)</span>}
          <input className="input" type="password" value={apiKey} disabled={busy || clearKey} autoComplete="off"
            placeholder={loaded?.settings.mem0ApiKeyConfigured ? '••••••••••••••••' : 'm0-...'}
            onChange={event => { setApiKey(event.target.value); setFeedback(undefined) }} />
        </label>
        {loaded?.settings.mem0ApiKeyConfigured && <label className="check-field">
          <input className="checkbox checkbox-sm" type="checkbox" checked={clearKey} disabled={busy}
            onChange={event => { setClearKey(event.target.checked); setFeedback(undefined); if (event.target.checked) setApiKey('') }} />
          Clear saved API key
        </label>}
      </div>}

      {selectedHealth?.detail && <p className={selectedHealth.status === 'error' ? 'memory-detail-error' : 'control-muted'} role="status">{selectedHealth.detail}</p>}
      {error && <p role="alert">{error}</p>}

      <div role="status" className={feedback?.failed ? 'memory-detail-error' : 'control-muted'}>{feedback?.message}</div>
      <div className="control-actions">
        {backend === 'mem0' && <button className="btn btn-ghost" type="button" disabled={busy}
          onClick={event => { if (event.currentTarget.form?.reportValidity()) void testConnection() }}>
          {testing ? 'Testing…' : 'Test connection'}
        </button>}
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {saving ? 'Saving…' : 'Save memory'}
        </button>
      </div>
    </form>

    <div className="settings-section-divider" aria-hidden="true" />

    <MemoryExplorer profiles={profiles} revision={revision} />
  </div>
}

export function ProfileMemoryDialog({ profile, close }: { profile: AgentProfile; close: () => void }) {
  return <Overlay title={`Memories · ${profile.name}`} close={close} className="memory-dialog">
    <MemoryExplorer profiles={[profile]} fixedProfileId={profile.id} />
  </Overlay>
}

export function MemoryExplorer({ profiles, fixedProfileId, revision = 0 }: {
  profiles: AgentProfile[]
  fixedProfileId?: string
  revision?: number
}) {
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
        <h2 id={headingId}>{fixedProfileId ? 'Stored memories' : 'Manage profile memories'}</h2>
        <p className="control-muted">
          {currentProfile?.memory?.enabled
            ? `Memory is enabled (${currentProfile.memory.mode === 'direct' ? 'direct tools' : 'on-demand via search_tools'}). Memories stay isolated to this profile.`
            : 'Memory is currently off for this profile. Stored entries are preserved and will not be read or written until enabled.'}
        </p>
      </div>
      <div className="memory-head-actions">
        <button className="btn btn-primary btn-sm" type="button" onClick={() => setEditing('new')}>
          <Plus size={14} aria-hidden="true" /> Add memory
        </button>
        {Boolean(data?.entries.length) && <button className="btn btn-ghost btn-sm memory-clear-btn" type="button"
          onClick={() => setClearing(true)}>Clear all</button>}
      </div>
    </div>

    <div className="memory-toolbar">
      {!fixedProfileId && <label className="memory-toolbar-profile">
        <span className="sr-only">Agent profile</span>
        <select className="select select-sm" aria-label="Memory profile" value={profileId}
          onChange={event => { setSelectedProfileId(event.target.value); setEditing(undefined) }}>
          {profiles.map(profile => <option key={profile.id} value={profile.id}>
            {profile.name} ({profile.memory?.enabled ? 'Memory on' : 'Memory off'})
          </option>)}
        </select>
      </label>}
      <label className="control-search memory-toolbar-search">
        <Search size={14} aria-hidden="true" />
        <input aria-label="Search memories" placeholder="Search memories" value={query}
          onChange={event => setQuery(event.target.value)} />
      </label>
      <label className="memory-toolbar-category">
        <span className="sr-only">Category</span>
        <select className="select select-sm" aria-label="Filter by category" value={category}
          onChange={event => setCategory(event.target.value as '' | MemoryCategory)}>
          <option value="">All categories</option>
          {MEMORY_CATEGORIES.map(cat => <option key={cat} value={cat}>{CATEGORY_LABELS[cat]}</option>)}
        </select>
      </label>
    </div>

    {editing && <MemoryEntryEditor
      profileId={profileId}
      initial={editing === 'new' ? undefined : editing}
      cancel={() => setEditing(undefined)}
      saved={() => { setEditing(undefined); void refresh() }}
    />}

    {data?.issue && <p role="alert">{data.issue}</p>}
    {error && <p role="alert">{error}</p>}

    {loading && !data && <p className="control-muted" role="status">Loading memories…</p>}
    {data && !data.entries.length && !editing && <div className="memory-empty">
      <Brain size={18} aria-hidden="true" />
      <p className="control-muted">
        {query.trim() || category ? 'No matching memories found.' : 'No memories stored for this profile yet.'}
      </p>
    </div>}

    {Boolean(data?.entries.length) && <div className="memory-entry-list">
      {data?.entries.map(entry => <article className="memory-entry-card" key={entry.id}>
        <div className="memory-entry-header">
          <div className="memory-entry-title-row">
            <h3>{entry.title}</h3>
            <span className="plugin-meta-tag">{CATEGORY_LABELS[entry.category]}</span>
            {entry.source && <span className="memory-entry-meta">{entry.source === 'agent' ? 'Agent' : entry.source === 'user' ? 'Manual' : 'External'}</span>}
          </div>
          <div className="memory-entry-actions">
            <IconAction label={`Edit memory: ${entry.title}`} tip="Edit" onClick={() => setEditing(entry)}>
              <Pencil size={15} aria-hidden="true" />
            </IconAction>
            <button className="btn btn-ghost icon-button destructive-trigger" type="button"
              aria-label={`Delete memory: ${entry.title}`} title="Delete"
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
          <span className="memory-entry-meta">Updated {formatDate(entry.updatedAt)} · <code>{entry.id}</code></span>
        </div>
      </article>)}
    </div>}

    {deleting && <DeleteDialog
      title="Delete memory?"
      description={<>Remove <strong>{deleting.title}</strong> from <strong>{currentProfile?.name ?? profileId}</strong>?</>}
      close={() => setDeleting(undefined)}
      remove={async () => {
        await controls.deleteMemoryEntry(profileId, deleting.id)
        setDeleting(undefined)
        await refresh()
      }}
    />}

    {clearing && <DeleteDialog
      title="Clear profile memories?"
      action="Delete"
      description={<>Delete all stored memories for <strong>{currentProfile?.name ?? profileId}</strong>? This cannot be undone.</>}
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
  const [title, setTitle] = useState(initial?.title ?? '')
  const [category, setCategory] = useState<MemoryCategory>(initial?.category ?? 'preference')
  const [tags, setTags] = useState(initial?.tags.join(', ') ?? '')
  const [content, setContent] = useState(initial?.content ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    if (!title.trim() || !content.trim()) {
      setError('Enter both a title and memory content.')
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
      <label className="grow">Title
        <input className="input" required maxLength={120} value={title} disabled={busy}
          placeholder="e.g. Prefer TypeScript strict mode"
          onChange={event => setTitle(event.target.value)} />
      </label>
      <label>Category
        <select className="select" value={category} disabled={busy}
          onChange={event => setCategory(event.target.value as MemoryCategory)}>
          {MEMORY_CATEGORIES.map(cat => <option key={cat} value={cat}>{CATEGORY_LABELS[cat]}</option>)}
        </select>
      </label>
    </div>
    <label>Content
      <textarea className="textarea" rows={3} required maxLength={16_000} value={content} disabled={busy}
        placeholder="Concise, durable preference, project convention, or fact to remember across chats."
        onChange={event => setContent(event.target.value)} />
    </label>
    <label>Tags <span className="memory-inline-note">(comma-separated, optional)</span>
      <input className="input" value={tags} disabled={busy} placeholder="typescript, conventions"
        onChange={event => setTags(event.target.value)} />
    </label>
    {error && <p role="alert">{error}</p>}
    <div className="control-actions">
      <button className="btn btn-ghost" type="button" disabled={busy} onClick={cancel}>Cancel</button>
      <button className="btn btn-primary" type="submit" disabled={busy}>
        {busy ? 'Saving…' : initial ? 'Save memory' : 'Add memory'}
      </button>
    </div>
  </form>
}
