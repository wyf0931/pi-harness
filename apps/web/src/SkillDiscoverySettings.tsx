import { useState } from 'react'
import { controls } from './control-api.ts'
import { capture, errorText, fieldValue, useLoad } from './control-ui.tsx'

const lines = (value: string) => value.split(/\r?\n/).map(path => path.trim()).filter(Boolean)

export function SkillDiscoverySettings({ saved }: { saved: () => void }) {
  const { data, setData, error, setError } = useLoad(controls.skillDiscovery)
  const [saving, setSaving] = useState(false)
  const [revision, setRevision] = useState(0)
  const [confirmation, setConfirmation] = useState('')

  return <section>
    <div className="control-heading"><h2>Skill discovery</h2></div>
    {error && <p className="control-message" role="alert">{error}</p>}
    {!data && !error && <p className="control-muted" role="status">Loading directories…</p>}
    {data && <form key={revision} className="control-card control-form" onChange={() => setConfirmation('')} onSubmit={async event => {
      const form = capture(event)
      setSaving(true)
      setError('')
      setConfirmation('')
      try {
        setData(await controls.saveSkillDiscovery({
          includePiHome: form.has('piHome'), userPaths: lines(fieldValue(form, 'userPaths')),
          workspacePaths: lines(fieldValue(form, 'workspacePaths')),
        }))
        setRevision(current => current + 1)
        setConfirmation('Skill discovery settings saved.')
        saved()
      } catch (cause) { setError(errorText(cause)) }
      finally { setSaving(false) }
    }}>
      <label className="check-field"><input className="checkbox checkbox-sm" type="checkbox" name="piHome"
        defaultChecked={data.includePiHome} />Include the Pi user skills directory</label>
      <label>User skill directories<textarea className="textarea" name="userPaths" rows={3} spellCheck={false}
        defaultValue={data.userPaths.join('\n')} placeholder="~/.agents/skills" /></label>
      <p className="control-muted">One absolute or home-relative path per line. These directories are available across workspaces.</p>
      <label>Workspace skill directories<textarea className="textarea" name="workspacePaths" rows={3} spellCheck={false}
        defaultValue={data.workspacePaths.join('\n')} /></label>
      <p className="control-muted">One path relative to the workspace per line. Later directories take precedence when names match.</p>
      {confirmation && <p className="control-muted" role="status">{confirmation}</p>}
      <div className="control-actions"><button className="btn btn-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button></div>
    </form>}
  </section>
}
