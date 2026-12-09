import { HelpCircle, Pencil, Plus, Trash2 } from 'lucide-react'
import { useId, useState } from 'react'
import { DEFAULT_SKILL_DISCOVERY } from '../../../packages/protocol/index.ts'
import type { SkillDiscoveryPolicy } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, DialogActions, errorText, fieldValue, IconAction, Overlay, useLoad } from './control-ui.tsx'

const [piWorkspace, agentsWorkspace] = DEFAULT_SKILL_DISCOVERY.workspacePaths
type Scope = 'userPaths' | 'workspacePaths'
type Directory = { scope: Scope; path: string }

async function loadDiscoverySettings() {
  const [policy, directories] = await Promise.all([controls.skillDiscovery(), controls.skillDiscoveryDirectories()])
  return { policy, directories }
}

function directoryKey(path: string, separator: '/' | '\\') {
  const slashes = separator === '\\' ? path.replaceAll('\\', '/') : path
  return slashes.replace(/\/+/g, '/').replace(/^(?:\.\/)+/, '').replace(/\/\.(?=\/|$)/g, '').replace(/\/$/, '')
}

function togglePath(previous: string[], known: string[], path: string, enabled: boolean, key: (path: string) => string) {
  const standard = key(path)
  if (!enabled) return previous.filter(existing => key(existing) !== standard)
  const next = [...previous]
  const later = next.findIndex(existing => known.indexOf(key(existing)) > known.indexOf(standard))
  const last = next.findLastIndex(existing => known.includes(key(existing)))
  next.splice(later < 0 ? last + 1 : later, 0, path)
  return next
}

function DirectorySwitch({ label, path, description, checked, change }: {
  label: string; path: string; description: string; checked: boolean; change: (enabled: boolean) => void
}) {
  const switchId = useId()
  const tipId = useId()
  const [open, setOpen] = useState(false)
  return <div className="skill-directory-row">
    <div className="skill-directory-label">
      <label htmlFor={switchId}>{label}</label>
      <span className="skill-directory-help-wrap"
        onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
        <button type="button" className="btn btn-ghost icon-button skill-directory-help"
          aria-label={`${label} path info`} aria-describedby={open ? tipId : undefined}
          onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
          onKeyDown={event => {
            if (event.key === 'Escape' && open) {
              event.preventDefault()
              event.stopPropagation()
              setOpen(false)
            }
          }}
          onClick={() => setOpen(value => !value)}>
          <HelpCircle size={14} aria-hidden="true" />
        </button>
        {open && <span id={tipId} role="tooltip" className="skill-directory-tooltip">
          <span className="skill-directory-tooltip-desc">{description}</span>
          <code>{path}</code>
        </span>}
      </span>
    </div>
    <input id={switchId} className="toggle toggle-sm" type="checkbox" role="switch" checked={checked}
      aria-label={label} onChange={event => change(event.target.checked)} />
  </div>
}

export function SkillDiscoverySettings({ saved }: { saved: () => void }) {
  const { data, setData, error, setError } = useLoad(loadDiscoverySettings)
  const [saving, setSaving] = useState(false)
  const [editor, setEditor] = useState<Directory | 'new'>()
  const [editorError, setEditorError] = useState('')
  const heading = useId()

  async function save(policy: SkillDiscoveryPolicy) {
    if (!data) return
    setSaving(true)
    try {
      setData({ ...data, policy: await controls.saveSkillDiscovery(policy) })
      saved()
    } finally { setSaving(false) }
  }

  function update(policy: SkillDiscoveryPolicy) {
    setError('')
    void save(policy).catch(cause => setError(errorText(cause)))
  }

  function edit(directory: Directory | 'new') {
    setEditorError('')
    setEditor(directory)
  }

  if (!data) return <section>
    <div className="control-heading"><h2>Skill discovery</h2></div>
    {error ? <p role="alert">{error}</p> : <p className="control-muted" role="status">Loading directories…</p>}
  </section>

  const { directories, policy } = data
  const pathKey = (path: string) => directoryKey(path, directories.separator)
  const agentsKey = pathKey(directories.agentsUser)
  const home = agentsKey.slice(0, -'/.agents/skills'.length)
  const userKey = (path: string) => {
    const key = pathKey(path)
    return key.startsWith('~/') ? home + key.slice(1) : key
  }
  const customUser = policy.userPaths.filter(path => userKey(path) !== agentsKey)
  const customWorkspace = policy.workspacePaths.filter(path => !DEFAULT_SKILL_DISCOVERY.workspacePaths.includes(pathKey(path)))

  function toggleDirectory(scope: Scope, standard: string, checked: boolean) {
    const user = scope === 'userPaths'
    const key = user ? userKey : pathKey
    const known = user ? [agentsKey] : DEFAULT_SKILL_DISCOVERY.workspacePaths
    const current = policy[scope]
    update({ ...policy, [scope]: togglePath(current, known, standard, checked, key) })
  }

  function customRows(scope: Scope, paths: string[]) {
    return paths.map(path => <div className="skill-directory-row" key={path}>
      <code>{path}</code>
      <div className="skill-directory-actions">
        <IconAction label={`Edit ${path}`} tip="Edit directory" disabled={saving} onClick={() => edit({ scope, path })}>
          <Pencil size={15} aria-hidden="true" />
        </IconAction>
        <button className="btn btn-ghost icon-button destructive-trigger" type="button" disabled={saving}
          aria-label={`Remove ${path}`} title="Remove directory"
          onClick={() => update({ ...policy, [scope]: policy[scope].filter(existing => existing !== path) })}>
          <Trash2 size={15} aria-hidden="true" />
        </button>
      </div>
    </div>)
  }

  return <section className="skill-directory-settings" aria-busy={saving}>
    <div className="control-heading">
      <h2>Skill discovery</h2>
      <button className="btn btn-primary" type="button" aria-label="New skill directory"
        disabled={saving} onClick={() => edit('new')}><Plus size={16} aria-hidden="true" />New</button>
    </div>
    {error && <p role="alert">{error}</p>}
    <section className="skill-directory-group">
      <h3 id={heading + '-user'}>User-level</h3>
      <fieldset className="control-card" aria-labelledby={heading + '-user'} disabled={saving}>
        <DirectorySwitch label="Pi user skills" path={directories.piHome}
          description="Global Pi user skills (~/.pi/agent/skills, or <PI_CODING_AGENT_DIR>/skills if set)."
          checked={policy.includePiHome}
          change={includePiHome => update({ ...policy, includePiHome })} />
        <DirectorySwitch label="Agents user skills" path="~/.agents/skills"
          description="Global Agents user skills directory shared across agents."
          checked={policy.userPaths.some(path => userKey(path) === agentsKey)}
          change={checked => toggleDirectory('userPaths', directories.agentsUser, checked)} />
        {customRows('userPaths', customUser)}
      </fieldset>
    </section>
    <section className="skill-directory-group">
      <h3 id={heading + '-workspace'}>Workspace-level</h3>
      <fieldset className="control-card" aria-labelledby={heading + '-workspace'} disabled={saving}>
        <DirectorySwitch label="Pi workspace skills" path={piWorkspace}
          description="Project Pi skills inside the active workspace (<workspace>/.pi/skills)."
          checked={policy.workspacePaths.some(path => pathKey(path) === piWorkspace)}
          change={checked => toggleDirectory('workspacePaths', piWorkspace, checked)} />
        <DirectorySwitch label="Agents workspace skills" path={agentsWorkspace}
          description="Project Agents skills inside the active workspace (<workspace>/.agents/skills)."
          checked={policy.workspacePaths.some(path => pathKey(path) === agentsWorkspace)}
          change={checked => toggleDirectory('workspacePaths', agentsWorkspace, checked)} />
        {customRows('workspacePaths', customWorkspace)}
      </fieldset>
    </section>
    {editor && <CustomDirectoryDialog directory={editor === 'new' ? undefined : editor} busy={saving} error={editorError}
      close={() => setEditor(undefined)} submit={async ({ scope, path }) => {
        setEditorError('')
        const key = scope === 'userPaths' ? userKey : pathKey
        const known = scope === 'userPaths' ? [agentsKey] : DEFAULT_SKILL_DISCOVERY.workspacePaths
        if (known.includes(key(path))) { setEditorError('Use the switch for this directory.'); return }
        const current = policy[scope]
        const existingPath = editor === 'new' ? undefined : editor.path
        if (current.some(existing => existing !== existingPath && key(existing) === key(path))) {
          setEditorError('This directory is already listed.')
          return
        }
        try {
          await save({ ...policy, [scope]: existingPath === undefined ? [...current, path] :
            current.map(existing => existing === existingPath ? path : existing) })
          setEditor(undefined)
        } catch (cause) { setEditorError(errorText(cause)) }
      }} />}
  </section>
}

function CustomDirectoryDialog({ directory, busy, error, close, submit }: {
  directory?: Directory; busy: boolean; error: string; close: () => void; submit: (directory: Directory) => Promise<void>
}) {
  const [scope, setScope] = useState<Scope>(directory?.scope ?? 'workspacePaths')
  return <Overlay title={directory ? 'Edit skill directory' : 'New skill directory'} busy={busy} close={close}>
    <form className="control-form" onSubmit={event => {
      const path = fieldValue(capture(event), 'path').trim()
      if (path) void submit({ path, scope })
    }}>
      {!directory && <label>Scope<select className="select" value={scope} disabled={busy}
        onChange={event => setScope(event.target.value === 'userPaths' ? 'userPaths' : 'workspacePaths')}>
        <option value="workspacePaths">Workspace-level</option><option value="userPaths">User-level</option>
      </select></label>}
      <label>Directory path<input className="input" name="path" required spellCheck={false} disabled={busy}
        defaultValue={directory?.path} placeholder={scope === 'userPaths' ? '~/my-skills' : 'custom-skills'} /></label>
      <p className="control-muted">{scope === 'userPaths' ? 'Enter an absolute path or a path starting with ~/.' :
        'Enter a path relative to the workspace.'}</p>
      {error && <p role="alert">{error}</p>}
      <DialogActions action={directory ? 'Save' : 'Add'} close={close} busy={busy} />
    </form>
  </Overlay>
}
