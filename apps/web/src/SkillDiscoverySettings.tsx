import { useId, useState } from 'react'
import { DEFAULT_SKILL_DISCOVERY } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, errorText, fieldValue, useLoad } from './control-ui.tsx'

const agentsHome = '~/.agents/skills'
const [piWorkspace, agentsWorkspace] = DEFAULT_SKILL_DISCOVERY.workspacePaths
const lines = (value: string) => value.split(/\r?\n/).map(path => path.trim()).filter(Boolean)

async function loadDiscoverySettings() {
  const [policy, directories] = await Promise.all([controls.skillDiscovery(), controls.skillDiscoveryDirectories()])
  return { policy, directories }
}

function directoryKey(path: string, separator: '/' | '\\') {
  const slashes = separator === '\\' ? path.replaceAll('\\', '/') : path
  return slashes.replace(/\/+/g, '/').replace(/^(?:\.\/)+/, '').replace(/\/\.(?=\/|$)/g, '').replace(/\/$/, '')
}

function mergePaths(previous: string[], known: string[], enabled: string[], custom: string[], key: (path: string) => string) {
  const customPaths = custom.filter(path => !known.includes(key(path)))
  let read = 0
  const result: string[] = []
  // Reuse the custom slots so a save preserves the precedence of existing directories.
  for (const path of previous) {
    const standard = key(path)
    if (known.includes(standard)) {
      if (enabled.includes(standard)) result.push(path)
    } else if (read < customPaths.length) {
      result.push(customPaths[read++])
    }
  }
  result.push(...customPaths.slice(read))
  for (const standard of enabled) {
    if (result.some(path => key(path) === standard)) continue
    const later = result.findIndex(path => known.indexOf(key(path)) > known.indexOf(standard))
    const lastStandard = result.findLastIndex(path => known.includes(key(path)))
    result.splice(later < 0 ? lastStandard + 1 : later, 0, standard)
  }
  return result
}

function DirectorySwitch({ name, label, path, checked }: { name: string; label: string; path: string; checked: boolean }) {
  const id = useId()
  return <label className="skill-directory-row">
    <span><strong id={id + '-label'}>{label}</strong><code id={id + '-path'}>{path}</code></span>
    <input className="toggle toggle-sm" type="checkbox" role="switch" name={name} defaultChecked={checked}
      aria-labelledby={id + '-label'} aria-describedby={id + '-path'} />
  </label>
}

export function SkillDiscoverySettings({ saved }: { saved: () => void }) {
  const { data, setData, error, setError } = useLoad(loadDiscoverySettings)
  const [saving, setSaving] = useState(false)
  const [revision, setRevision] = useState(0)
  const [confirmation, setConfirmation] = useState('')

  if (!data) return <section>
    <div className="control-heading"><h2>Skill discovery</h2></div>
    {error ? <p role="alert">{error}</p> : <p className="control-muted" role="status">Loading directories…</p>}
  </section>

  const { directories, policy } = data
  const pathKey = (path: string) => directoryKey(path, directories.separator)
  const userKey = (path: string) => {
    const key = pathKey(path)
    return key === pathKey(agentsHome) || key === pathKey(directories.agentsUser) ? directories.agentsUser : key
  }
  const customUser = policy.userPaths.filter(path => userKey(path) !== directories.agentsUser)
  const customWorkspace = policy.workspacePaths.filter(path => !DEFAULT_SKILL_DISCOVERY.workspacePaths.includes(pathKey(path)))

  return <section>
    <div className="control-heading"><h2>Skill discovery</h2></div>
    {error && <p className="control-message" role="alert">{error}</p>}
    <form key={revision} className="control-card control-form skill-directory-form" onChange={() => setConfirmation('')} onSubmit={async event => {
      const form = capture(event)
      setSaving(true)
      setError('')
      setConfirmation('')
      try {
        const workspaceEnabled = DEFAULT_SKILL_DISCOVERY.workspacePaths.filter(path => form.has(path))
        const policy = await controls.saveSkillDiscovery({
          includePiHome: form.has('piHome'),
          userPaths: mergePaths(data.policy.userPaths, [directories.agentsUser], form.has('agentsUser') ? [directories.agentsUser] : [],
            lines(fieldValue(form, 'userPaths')), userKey),
          workspacePaths: mergePaths(data.policy.workspacePaths, DEFAULT_SKILL_DISCOVERY.workspacePaths, workspaceEnabled,
            lines(fieldValue(form, 'workspacePaths')), pathKey),
        })
        setData({ directories, policy })
        setRevision(current => current + 1)
        setConfirmation('Skill discovery settings saved.')
        saved()
      } catch (cause) { setError(errorText(cause)) }
      finally { setSaving(false) }
    }}>
      <fieldset className="skill-directory-group" disabled={saving}>
        <legend>User-level</legend>
        <DirectorySwitch name="piHome" label="Pi user skills" path={directories.piHome} checked={policy.includePiHome} />
        <DirectorySwitch name="agentsUser" label="Agents user skills" path={agentsHome}
          checked={policy.userPaths.some(path => userKey(path) === directories.agentsUser)} />
      </fieldset>
      <fieldset className="skill-directory-group" disabled={saving}>
        <legend>Workspace-level</legend>
        <DirectorySwitch name={piWorkspace} label="Pi workspace skills" path={piWorkspace}
          checked={policy.workspacePaths.some(path => pathKey(path) === piWorkspace)} />
        <DirectorySwitch name={agentsWorkspace} label="Agents workspace skills" path={agentsWorkspace}
          checked={policy.workspacePaths.some(path => pathKey(path) === agentsWorkspace)} />
      </fieldset>
      <details className="skill-directory-advanced">
        <summary>Advanced</summary>
        <label>Custom user directories<textarea className="textarea" name="userPaths" rows={3} spellCheck={false}
          defaultValue={customUser.join('\n')} disabled={saving} /></label>
        <p className="control-muted">One absolute or home-relative path per line.</p>
        <label>Custom workspace directories<textarea className="textarea" name="workspacePaths" rows={3} spellCheck={false}
          defaultValue={customWorkspace.join('\n')} disabled={saving} /></label>
        <p className="control-muted">One workspace-relative path per line. Within each list, later paths take precedence when skill names match.</p>
      </details>
      {confirmation && <p className="control-muted" role="status">{confirmation}</p>}
      <div className="control-actions"><button className="btn btn-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button></div>
    </form>
  </section>
}
