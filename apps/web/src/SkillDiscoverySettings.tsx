import { HelpCircle, Pencil, Plus, Trash2 } from 'lucide-react'
import { useId, useState } from 'react'
import { DEFAULT_SKILL_DISCOVERY, DEFAULT_SKILL_REGISTRIES } from '../../../packages/protocol/index.ts'
import type { SkillDiscoveryPolicy, SkillInstallTarget, SkillRegistrySource } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, DialogActions, errorText, fieldValue, IconAction, Overlay, useLoad } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import { Select } from './SelectMenu.tsx'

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
  const { t } = useI18n()
  const switchId = useId()
  const tipId = useId()
  const [open, setOpen] = useState(false)
  return <div className="skill-directory-row">
    <div className="skill-directory-label">
      <label htmlFor={switchId}>{label}</label>
      <span className="skill-directory-help-wrap"
        onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
        <button type="button" className="btn btn-ghost icon-button skill-directory-help"
          aria-label={t('skills.pathInfoAria', { label })} aria-describedby={open ? tipId : undefined}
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
  const { t } = useI18n()
  const { data, setData, error, setError } = useLoad(loadDiscoverySettings)
  const [saving, setSaving] = useState(false)
  const [editor, setEditor] = useState<Directory | 'new'>()
  const [editorError, setEditorError] = useState('')
  const [registryEditor, setRegistryEditor] = useState<SkillRegistrySource | 'new'>()
  const [registryError, setRegistryError] = useState('')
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
    <div className="control-heading"><h2>{t('skills.discoveryTitle')}</h2></div>
    {error ? <p role="alert">{error}</p> : <p className="control-muted" role="status">{t('settings.loadingDirectories')}</p>}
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
  const registries = policy.registries ?? DEFAULT_SKILL_REGISTRIES
  const installTarget: SkillInstallTarget = policy.installTarget === 'agents-workspace' ? 'agents-workspace' : 'agents-user'

  function toggleRegistry(id: string, enabled: boolean) {
    update({ ...policy, registries: registries.map(item => item.id === id ? { ...item, enabled } : item) })
  }

  function removeRegistry(id: string) {
    update({ ...policy, registries: registries.filter(item => item.id !== id) })
  }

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
        <IconAction label={t('skills.editItemAria', { name: path })} tip={t('skills.editDirectoryTip')} disabled={saving} onClick={() => edit({ scope, path })}>
          <Pencil size={15} aria-hidden="true" />
        </IconAction>
        <button className="btn btn-ghost icon-button destructive-trigger" type="button" disabled={saving}
          aria-label={t('skills.removeItemAria', { name: path })} title={t('skills.removeDirectoryTip')}
          onClick={() => update({ ...policy, [scope]: policy[scope].filter(existing => existing !== path) })}>
          <Trash2 size={15} aria-hidden="true" />
        </button>
      </div>
    </div>)
  }

  return <section className="skill-directory-settings" aria-busy={saving}>
    <div className="control-heading">
      <h2>{t('skills.discoveryTitle')}</h2>
      <button className="btn btn-primary" type="button" aria-label={t('skills.newDirectoryAria')}
        disabled={saving} onClick={() => edit('new')}><Plus size={16} aria-hidden="true" />{t('common.new')}</button>
    </div>
    {error && <p role="alert">{error}</p>}
    <section className="skill-directory-group">
      <h3 id={heading + '-user'}>{t('skills.userLevel')}</h3>
      <fieldset className="control-card" aria-labelledby={heading + '-user'} disabled={saving}>
        <DirectorySwitch label={t('skills.piUserSkills')} path={directories.piHome}
          description={t('skills.piUserSkillsDesc')}
          checked={policy.includePiHome}
          change={includePiHome => update({ ...policy, includePiHome })} />
        <DirectorySwitch label={t('skills.agentsUserSkills')} path="~/.agents/skills"
          description={t('skills.agentsUserSkillsDesc')}
          checked={policy.userPaths.some(path => userKey(path) === agentsKey)}
          change={checked => toggleDirectory('userPaths', directories.agentsUser, checked)} />
        {customRows('userPaths', customUser)}
      </fieldset>
    </section>
    <section className="skill-directory-group">
      <h3 id={heading + '-workspace'}>{t('skills.workspaceLevel')}</h3>
      <fieldset className="control-card" aria-labelledby={heading + '-workspace'} disabled={saving}>
        <DirectorySwitch label={t('skills.piWorkspaceSkills')} path={piWorkspace}
          description={t('skills.piWorkspaceSkillsDesc')}
          checked={policy.workspacePaths.some(path => pathKey(path) === piWorkspace)}
          change={checked => toggleDirectory('workspacePaths', piWorkspace, checked)} />
        <DirectorySwitch label={t('skills.agentsWorkspaceSkills')} path={agentsWorkspace}
          description={t('skills.agentsWorkspaceSkillsDesc')}
          checked={policy.workspacePaths.some(path => pathKey(path) === agentsWorkspace)}
          change={checked => toggleDirectory('workspacePaths', agentsWorkspace, checked)} />
        {customRows('workspacePaths', customWorkspace)}
      </fieldset>
    </section>
    <section className="skill-directory-group">
      <div className="skill-registry-heading">
        <h3 id={heading + '-registries'}>{t('skills.registriesHeading')}</h3>
        <button className="btn btn-ghost btn-xs" type="button" disabled={saving}
          onClick={() => { setRegistryError(''); setRegistryEditor('new') }}>
          <Plus size={14} aria-hidden="true" />{t('skills.addRegistry')}
        </button>
      </div>
      <fieldset className="control-card" aria-labelledby={heading + '-registries'} disabled={saving}>
        <div className="skill-directory-row">
          <div className="skill-directory-label">
            <label htmlFor={heading + '-install-target'}>{t('skills.defaultInstallDir')}</label>
          </div>
          <Select id={heading + '-install-target'} size="sm" className="skill-install-target"
            ariaLabel={t('skills.defaultInstallDir')} value={installTarget}
            onChange={value => update({ ...policy, installTarget: value === 'agents-workspace' ? 'agents-workspace' : 'agents-user' })}>
            <option value="agents-user">{t('skills.installTargetGlobal')}</option>
            <option value="agents-workspace">{t('skills.installTargetWorkspace')}</option>
          </Select>
        </div>
        {registries.map(reg => (
          <div className="skill-directory-row" key={reg.id}>
            <div className="skill-directory-label">
              <label htmlFor={`${heading}-reg-${reg.id}`}>{reg.name}</label>
              {reg.url && <code className="skill-registry-url">{reg.url}</code>}
            </div>
            <div className="skill-directory-actions">
              {reg.kind === 'custom' && <>
                <IconAction label={t('skills.editItemAria', { name: reg.name })} tip={t('skills.editRegistryTip')} disabled={saving}
                  onClick={() => { setRegistryError(''); setRegistryEditor(reg) }}>
                  <Pencil size={15} aria-hidden="true" />
                </IconAction>
                <button className="btn btn-ghost icon-button destructive-trigger" type="button" disabled={saving}
                  aria-label={t('skills.removeItemAria', { name: reg.name })} title={t('skills.removeRegistryTip')} onClick={() => removeRegistry(reg.id)}>
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              </>}
              <input id={`${heading}-reg-${reg.id}`} className="toggle toggle-sm" type="checkbox" role="switch"
                checked={reg.enabled} aria-label={reg.name} onChange={event => toggleRegistry(reg.id, event.target.checked)} />
            </div>
          </div>
        ))}
      </fieldset>
    </section>
    {registryEditor && <CustomRegistryDialog registry={registryEditor === 'new' ? undefined : registryEditor} busy={saving} error={registryError}
      close={() => setRegistryEditor(undefined)} submit={async ({ name, url }) => {
        setRegistryError('')
        const id = registryEditor === 'new'
          ? `custom-${Date.now().toString(36)}`
          : registryEditor.id
        const next: SkillRegistrySource = {
          id, name, kind: 'custom', url,
          enabled: registryEditor === 'new' ? true : registryEditor.enabled,
        }
        const list = registryEditor === 'new'
          ? [...registries, next]
          : registries.map(item => item.id === id ? next : item)
        try {
          await save({ ...policy, registries: list })
          setRegistryEditor(undefined)
        } catch (cause) { setRegistryError(errorText(cause)) }
      }} />}
    {editor && <CustomDirectoryDialog directory={editor === 'new' ? undefined : editor} busy={saving} error={editorError}
      close={() => setEditor(undefined)} submit={async ({ scope, path }) => {
        setEditorError('')
        const key = scope === 'userPaths' ? userKey : pathKey
        const known = scope === 'userPaths' ? [agentsKey] : DEFAULT_SKILL_DISCOVERY.workspacePaths
        if (known.includes(key(path))) { setEditorError(t('skills.useSwitchError')); return }
        const current = policy[scope]
        const existingPath = editor === 'new' ? undefined : editor.path
        if (current.some(existing => existing !== existingPath && key(existing) === key(path))) {
          setEditorError(t('skills.alreadyListedError'))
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
  const { t } = useI18n()
  const [scope, setScope] = useState<Scope>(directory?.scope ?? 'workspacePaths')
  return <Overlay title={directory ? t('skills.editDirectory') : t('skills.newDirectoryAria')} busy={busy} close={close}>
    <form className="control-form" onSubmit={event => {
      const path = fieldValue(capture(event), 'path').trim()
      if (path) void submit({ path, scope })
    }}>
      {!directory && <div className="control-form-field">
        <span className="control-form-label">{t('skills.scope')}</span>
        <Select ariaLabel={t('skills.scope')} value={scope} disabled={busy}
          onChange={value => setScope(value === 'userPaths' ? 'userPaths' : 'workspacePaths')}>
          <option value="workspacePaths">{t('skills.workspaceLevel')}</option><option value="userPaths">{t('skills.userLevel')}</option>
        </Select>
      </div>}
      <label>{t('skills.directoryPath')}<input className="input" name="path" required spellCheck={false} disabled={busy}
        defaultValue={directory?.path} placeholder={scope === 'userPaths' ? '~/my-skills' : 'custom-skills'} /></label>
      <p className="control-muted">{scope === 'userPaths' ? t('skills.userPathHint') : t('skills.workspacePathHint')}</p>
      {error && <p role="alert">{error}</p>}
      <DialogActions action={directory ? 'Save' : 'Add'} close={close} busy={busy} />
    </form>
  </Overlay>
}

function CustomRegistryDialog({ registry, busy, error, close, submit }: {
  registry?: SkillRegistrySource; busy: boolean; error: string; close: () => void
  submit: (input: { name: string; url: string }) => Promise<void>
}) {
  const { t } = useI18n()
  return <Overlay title={registry ? t('skills.editRegistry') : t('skills.addSkillRegistry')} busy={busy} close={close}>
    <form className="control-form" onSubmit={event => {
      const form = capture(event)
      const name = fieldValue(form, 'name').trim()
      const url = fieldValue(form, 'url').trim()
      if (name && url) void submit({ name, url })
    }}>
      <label>{t('skills.registryName')}<input className="input" name="name" required maxLength={120} disabled={busy}
        defaultValue={registry?.name} placeholder={t('skills.registryNamePlaceholder')} /></label>
      <label>{t('skills.indexUrl')}<input className="input" name="url" type="url" required spellCheck={false} disabled={busy}
        defaultValue={registry?.url} placeholder="https://example.com/skills-index.json" /></label>
      <p className="control-muted">{t('skills.registryUrlHint')}</p>
      {error && <p role="alert">{error}</p>}
      <DialogActions action={registry ? 'Save' : 'Add'} close={close} busy={busy} />
    </form>
  </Overlay>
}
