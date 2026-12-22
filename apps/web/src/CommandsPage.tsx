import { useCallback, useState } from 'react'
import type { FormEvent } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import type { CommandCatalog, CustomCommand } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { capture, CollectionAction, DeleteDialog, DialogActions, errorText, fieldValue, Overlay, useLoad } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import { RegistryDiscover, RegistryDiscoverToolbar, useRegistryDiscover } from './RegistryDiscover.tsx'
import { Select } from './SelectMenu.tsx'

export function CommandsPage({ workspace }: { workspace: string }) {
  const { t } = useI18n()
  const load = useCallback(() => api.commandCatalog(workspace), [workspace])
  const { data, setData, error, setError } = useLoad(load)
  const [view, setView] = useState<'installed' | 'discover'>('installed')
  const [editing, setEditing] = useState<CustomCommand | 'new'>()
  const [deleting, setDeleting] = useState<string>()
  const registry = useRegistryDiscover({
    kind: 'command',
    workspace,
    enabled: view === 'discover',
    onChanged: refresh,
  })

  async function refresh() {
    try {
      setData(await load())
      setError('')
    } catch (cause) {
      setError(errorText(cause))
    }
  }

  return <div className="control-list">
    <div className="control-heading">
      <div className="skills-heading-group">
        <h2>{view === 'discover' ? t('registry.discoverCommands') : t('commands.availableHeading')}</h2>
        <div className="app-tabs" role="tablist" aria-label={t('registry.commandsViewsAria')}>
          <button type="button" role="tab" aria-selected={view === 'installed'} onClick={() => setView('installed')}>{t('skills.tabInstalled')}</button>
          <button type="button" role="tab" aria-selected={view === 'discover'} onClick={() => setView('discover')}>{t('skills.tabDiscover')}</button>
        </div>
      </div>
      {view === 'discover'
        ? <div className="control-actions"><RegistryDiscoverToolbar controller={registry} /></div>
        : data && <CollectionAction item="command" ariaLabel={t('commands.newCommand')} onClick={() => setEditing('new')} />}
    </div>
    {view === 'discover' ? <RegistryDiscover controller={registry} /> : <>
      {error && <p role="alert" className="control-message">{error}</p>}
      {!data && !error && <p role="status">{t('commands.loading')}</p>}
      {data && [
        { key: 'built-in', label: t('commands.builtInGroup'), items: data.commands.filter(command => command.source === 'built-in') },
        { key: 'custom', label: t('commands.customGroup'), items: data.custom },
      ].map(group => <section className="plugin-group" key={group.key} aria-label={group.label}>
        <h2>{group.label}</h2>
        <div className="control-grid">
          {group.items.map(item => {
            const custom = 'body' in item || 'skillId' in item ? item : undefined
            return <article key={item.name} className="control-card surface-card command-card">
              <div className="command-card-head">
                <h3 className="command-card-name">/{item.name}</h3>
                <span className="plugin-meta-tag">{item.source}</span>
                {custom && <div className="command-card-actions">
                  <button className="btn btn-ghost icon-button" type="button" aria-label={t('commands.editCommandAria', { name: item.name })}
                    onClick={() => setEditing(custom)}><Pencil size={14} aria-hidden="true" /></button>
                  <button className="btn btn-ghost icon-button destructive-trigger" type="button" aria-label={t('commands.deleteCommandAria', { name: item.name })}
                    onClick={() => setDeleting(item.name)}><Trash2 size={14} aria-hidden="true" /></button>
                </div>}
              </div>
              <p className="control-muted">{item.description}</p>
              {item.argumentHint && <p className="control-muted command-card-args">{t('chat.arguments')} · <code>{item.argumentHint}</code></p>}
            </article>
          })}
        </div>
        {group.items.length === 0 && <p className="control-empty">{t('commands.empty')}</p>}
      </section>)}
    </>}
    {editing && data && <CommandForm workspace={workspace} catalog={data}
      command={editing === 'new' ? undefined : editing} close={() => setEditing(undefined)} saved={() => { void refresh() }} />}
    {deleting && <DeleteDialog title={t('commands.deleteCommandTitle', { name: deleting })} description={t('commands.deleteCommandDesc', { name: deleting })}
      close={() => setDeleting(undefined)} remove={async () => { await api.deleteCommand(deleting); await refresh() }} />}
  </div>
}

function CommandForm({ workspace, catalog, command, close, saved }: {
  workspace: string; catalog: CommandCatalog; command?: CustomCommand; close: () => void; saved: () => void
}) {
  const { t } = useI18n()
  const [source, setSource] = useState<CustomCommand['source']>(command?.source ?? 'prompt')
  const [prompt, setPrompt] = useState(command?.source === 'prompt' ? command.body : '')
  const [skillId, setSkillId] = useState(command?.source === 'skill' ? command.skillId : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    const data = capture(event)
    const fields = { name: fieldValue(data, 'name'), description: fieldValue(data, 'description'),
      argumentHint: fieldValue(data, 'argumentHint') }
    if (source === 'skill' && !skillId) {
      setError(t('commands.selectSkill'))
      return
    }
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

  return <Overlay title={command ? t('commands.editCommand') : t('commands.newCommand')} close={close} busy={busy}>
    <form className="control-form" onSubmit={event => void submit(event)}>
      <div className="command-form-grid">
        <label>{t('common.name')}<input name="name" className="input" required maxLength={64}
          pattern="[a-zA-Z0-9][a-zA-Z0-9_\\-]{0,63}" defaultValue={command?.name} placeholder="research" /></label>
        <div className="control-form-field">
          <span className="control-form-label">{t('commands.type')}</span>
          <Select ariaLabel={t('commands.type')} value={source} onChange={value => setSource(value === 'skill' ? 'skill' : 'prompt')}>
            <option value="prompt">{t('commands.promptTemplate')}</option><option value="skill">{t('commands.skill')}</option>
          </Select>
        </div>
      </div>
      <label>{t('common.description')}<input name="description" className="input" required maxLength={240} defaultValue={command?.description} placeholder={t('commands.descriptionPlaceholder')} /></label>
      <label>{t('commands.argumentHint')}<input name="argumentHint" className="input" maxLength={120} defaultValue={command?.argumentHint} placeholder={t('commands.argumentHintPlaceholder')} /></label>
      {source === 'prompt' ? <label>{t('commands.promptTemplate')}<textarea aria-label={t('commands.promptTemplate')} className="textarea" rows={5} maxLength={50_000} required
        value={prompt} onChange={event => setPrompt(event.target.value)} aria-describedby="command-template-help" placeholder={t('commands.promptPlaceholder')} />
        <small id="command-template-help" className="control-muted">{t('commands.promptHelp')}</small>
      </label> : <div className="control-form-field">
        <span className="control-form-label">{t('commands.skill')}</span>
        <Select ariaLabel={t('commands.skill')} required value={skillId} onChange={setSkillId}>
          <option value="" disabled>{t('commands.selectSkill')}</option>
          {skillId && !catalog.skills.some(item => item.id === skillId) && <option value={skillId}>{t('commands.unavailableSkill')}</option>}
          {catalog.skills.map(skill => <option key={skill.id} value={skill.id}>{skill.name} ({skill.source})</option>)}
        </Select>
      </div>}
      {error && <p className="control-message" role="alert">{error}</p>}
      <DialogActions action={command ? 'Save' : 'Create'} close={close} busy={busy} />
    </form>
  </Overlay>
}
