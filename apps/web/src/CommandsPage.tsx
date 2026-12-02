import { useCallback, useState } from 'react'
import type { FormEvent } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import type { CommandCatalog, CustomCommand } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { capture, CollectionAction, DeleteDialog, DialogActions, errorText, fieldValue, Overlay, useLoad } from './control-ui.tsx'

export function CommandsPage({ workspace }: { workspace: string }) {
  const load = useCallback(() => api.commandCatalog(workspace), [workspace])
  const { data, setData, error, setError } = useLoad(load)
  const [editing, setEditing] = useState<CustomCommand | 'new'>()
  const [deleting, setDeleting] = useState<string>()

  function refresh() {
    void load().then(next => { setData(next); setError('') }, cause => setError(errorText(cause)))
  }

  return <div className="control-list">
    <div className="control-actions">
      {data && <CollectionAction item="command" onClick={() => setEditing('new')} />}
    </div>
    {error && <p role="alert" className="control-message">{error}</p>}
    {!data && !error && <p role="status">Loading commands…</p>}
    {data && [
      { label: 'Built-in', items: data.commands.filter(command => command.source === 'built-in') },
      { label: 'Custom', items: data.custom },
      { label: 'Plugin and skill commands', items: data.commands.filter(command => command.contributor || command.source === 'plugin') },
    ].map(group => <section className="plugin-group" key={group.label} aria-label={group.label}>
      <h2>{group.label}</h2>
      <div className="control-grid">
        {group.items.map(item => {
          const custom = 'body' in item || 'skillId' in item ? item : undefined
          return <article key={item.name} className="control-card">
            <div className="control-row">
              <h3 className="grow">/{item.name}</h3>
              <span className="badge badge-ghost badge-sm">{item.source}</span>
              {custom && <>
                <button className="btn btn-ghost icon-button" type="button" aria-label={'Edit /' + item.name}
                  onClick={() => setEditing(custom)}><Pencil size={15} aria-hidden="true" /></button>
                <button className="btn btn-ghost icon-button destructive-trigger" type="button" aria-label={'Delete /' + item.name}
                  onClick={() => setDeleting(item.name)}><Trash2 size={15} aria-hidden="true" /></button>
              </>}
            </div>
            <p className="control-muted">{item.description}</p>
            {item.argumentHint && <p className="control-muted">Arguments · {item.argumentHint}</p>}
            {'contributor' in item && item.contributor && <p className="control-muted">{item.contributor}</p>}
          </article>
        })}
      </div>
      {group.items.length === 0 && <p className="control-empty">No commands</p>}
    </section>)}
    {editing && data && <CommandForm workspace={workspace} catalog={data}
      command={editing === 'new' ? undefined : editing} close={() => setEditing(undefined)} saved={refresh} />}
    {deleting && <DeleteDialog title={'Delete /' + deleting} description="This command will be removed from the chat menu."
      close={() => setDeleting(undefined)} remove={async () => { await api.deleteCommand(deleting); refresh() }} />}
  </div>
}

function CommandForm({ workspace, catalog, command, close, saved }: {
  workspace: string; catalog: CommandCatalog; command?: CustomCommand; close: () => void; saved: () => void
}) {
  const [source, setSource] = useState<CustomCommand['source']>(command?.source ?? 'prompt')
  const [prompt, setPrompt] = useState(command?.source === 'prompt' ? command.body : '')
  const [skillId, setSkillId] = useState(command?.source === 'skill' ? command.skillId : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    const data = capture(event)
    const fields = { name: fieldValue(data, 'name'), description: fieldValue(data, 'description'),
      argumentHint: fieldValue(data, 'argumentHint') }
    setBusy(true)
    setError('')
    try {
      await api.saveCommand({ workspace, previous: command?.name,
        command: source === 'prompt' ? { ...fields, source, body: prompt } : { ...fields, source, skillId } })
      saved()
      close()
    } catch (cause) { setError(errorText(cause)) }
    finally { setBusy(false) }
  }

  return <Overlay title={command ? 'Edit command' : 'New command'} close={close} busy={busy}>
    <form className="control-form" onSubmit={event => void submit(event)}>
      <label>Name<input name="name" className="input" required maxLength={64}
        pattern="[a-zA-Z0-9][a-zA-Z0-9_\\-]{0,63}" defaultValue={command?.name} placeholder="research" /></label>
      <label>Description<input name="description" className="input" required maxLength={240} defaultValue={command?.description} /></label>
      <label>Argument hint<input name="argumentHint" className="input" maxLength={120} defaultValue={command?.argumentHint} /></label>
      <label>Type<select aria-label="Type" className="select" value={source} onChange={event => setSource(event.target.value === 'skill' ? 'skill' : 'prompt')}>
        <option value="prompt">Prompt template</option><option value="skill">Skill</option>
      </select></label>
      {source === 'prompt' ? <label>Prompt template<textarea aria-label="Prompt template" className="textarea" rows={5} maxLength={50_000} required
        value={prompt} onChange={event => setPrompt(event.target.value)} aria-describedby="command-template-help" />
        <small id="command-template-help" className="control-muted">Use {'{{args}}'} to place the arguments in the prompt. Otherwise they are appended.</small>
      </label> : <label>Skill<select aria-label="Skill" className="select" required value={skillId} onChange={event => setSkillId(event.target.value)}>
        <option value="" disabled>Select a skill</option>
        {skillId && !catalog.skills.some(item => item.id === skillId) && <option value={skillId}>Unavailable in this workspace</option>}
        {catalog.skills.map(skill => <option key={skill.id} value={skill.id}>{skill.name} ({skill.source})</option>)}
      </select></label>}
      {error && <p className="control-message" role="alert">{error}</p>}
      <DialogActions action={command ? 'Save' : 'Create'} close={close} busy={busy} />
    </form>
  </Overlay>
}
