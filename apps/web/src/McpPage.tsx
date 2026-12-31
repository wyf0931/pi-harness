import { useId, useState } from 'react'
import { Check, ChevronDown, Compass, Pencil, Plug, Plus, RefreshCw, Trash2 } from 'lucide-react'
import type { McpServerDetails } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { capture, CollectionAction, DeleteDialog, DialogActions, errorText, fieldValue, Overlay, useLoad } from './control-ui.tsx'
import { EmptyState } from './EmptyState.tsx'
import { useI18n } from './i18n/index.ts'
import { RegistryDiscover, RegistryDiscoverToolbar, useRegistryDiscover } from './RegistryDiscover.tsx'
import { Select } from './SelectMenu.tsx'
import { SkeletonList } from './Skeleton.tsx'
import { useToast } from './Toast.tsx'

export function McpPage() {
  const { t } = useI18n()
  const toast = useToast()
  const [view, setView] = useState<'installed' | 'discover'>('installed')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<McpServerDetails>()
  const [deleting, setDeleting] = useState<string>()
  const [loadingEdit, setLoadingEdit] = useState('')
  const [reloading, setReloading] = useState(false)
  const { data, setData, error, setError } = useLoad(controls.mcp)
  const registry = useRegistryDiscover({
    kind: 'mcp',
    enabled: view === 'discover',
    onChanged: async () => { setData(await controls.mcp()) },
  })

  async function reload() {
    setReloading(true)
    setError('')
    try { setData(await controls.mcp()) }
    catch (cause) { setError(errorText(cause)) }
    finally { setReloading(false) }
  }

  async function openEdit(name: string) {
    setLoadingEdit(name)
    setError('')
    try { setEditing(await controls.mcpServer(name)) }
    catch (cause) { setError(errorText(cause)) }
    finally { setLoadingEdit('') }
  }

  const busy = Boolean(loadingEdit) || reloading

  return <div className="control-list">
    <div className="control-heading">
      <div className="skills-heading-group">
        <h2>{view === 'discover' ? t('registry.discoverMcp') : t('mcp.availableHeading')}</h2>
        <div className="app-tabs" role="tablist" aria-label={t('registry.mcpViewsAria')}>
          <button type="button" role="tab" aria-selected={view === 'installed'} onClick={() => setView('installed')}>{t('skills.tabInstalled')}</button>
          <button type="button" role="tab" aria-selected={view === 'discover'} onClick={() => setView('discover')}>{t('skills.tabDiscover')}</button>
        </div>
      </div>
      {view === 'discover' ? <div className="control-actions">
        <RegistryDiscoverToolbar controller={registry} />
      </div> : <div className="control-actions">
        <button className="btn btn-ghost btn-sm" type="button" disabled={busy}
          onClick={() => void reload()}>
          <RefreshCw size={14} aria-hidden="true" /> {reloading ? t('common.reloading') : t('common.reload')}
        </button>
        <CollectionAction action="Add" item="server" ariaLabel={t('mcp.addServerAction')} onClick={() => setAdding(true)} />
      </div>}
    </div>
    {view === 'discover' ? <RegistryDiscover controller={registry} /> : <>
      <p className="control-muted">{t('mcp.catalogHint')}</p>
      {(error || data?.issue) && <p role="alert" className="control-message">{error || data?.issue}</p>}
      {!data && !error && <SkeletonList count={4} label={t('common.loading')} />}
      {data?.servers.length === 0 && <EmptyState
        icon={<Plug size={22} />}
        title={t('empty.mcpTitle')}
        description={t('empty.mcpDesc')}
        primaryAction={{ label: t('mcp.addServerAction'), icon: <Plus size={15} aria-hidden="true" />, onClick: () => setAdding(true) }}
        secondaryAction={{ label: t('empty.browseDiscover'), icon: <Compass size={15} aria-hidden="true" />, onClick: () => setView('discover') }}
      />}
      {data && data.servers.length > 0 && <div className="control-grid">
      {data.servers.map(server => {
        return <article key={server.name} className="control-card surface-card mcp-card">
          <div className="mcp-card-main">
            <span className="plugin-icon-box mcp-icon-box" aria-hidden="true">
              <Plug size={16} />
            </span>
            <div className="mcp-card-info">
              <div className="mcp-card-title-row">
                <h3>{server.name}</h3>
              </div>
              <p className="control-muted mcp-card-meta">
                <span>{server.transport === 'stdio' ? 'stdio' : 'Streamable HTTP'}</span>
                <span aria-hidden="true">·</span>
                <span>{server.source === 'pi' ? t('mcp.piConfig') : 'Omatelier'}</span>
                <span aria-hidden="true">·</span>
                <span>{t('mcp.scopeGlobal')}</span>
              </p>
            </div>
            {server.source === 'harness' && <div className="control-actions control-card-actions mcp-card-actions">
              <button className="btn btn-ghost icon-button" type="button" aria-label={t('mcp.editServerNamed', { name: server.name })} title={t('common.edit')}
                disabled={busy} onClick={() => void openEdit(server.name)}>
                <Pencil size={15} aria-hidden="true" />
              </button>
              <button className="btn btn-ghost icon-button destructive-trigger" type="button" aria-label={t('mcp.deleteServerTitle', { name: server.name })} title={t('common.delete')}
                disabled={busy} onClick={() => setDeleting(server.name)}>
                <Trash2 size={15} aria-hidden="true" />
              </button>
            </div>}
          </div>
          {server.tools.length > 0 && <details className="mcp-tools">
            <summary>
              <span>{t('extensions.toolsCount', { count: server.tools.length })}</span>
              <ChevronDown size={13} className="mcp-tools-chevron" aria-hidden="true" />
            </summary>
            <ul className="mcp-tool-list">{server.tools.map(tool => <li key={tool}><code>{tool}</code></li>)}</ul>
          </details>}
        </article>
      })}
      </div>}
    </>}
    {adding && <McpDialog close={() => setAdding(false)} saved={result => { setData(result); setAdding(false); toast.success(t('toast.mcpSaved')) }} />}
    {editing && <McpDialog initial={editing} close={() => setEditing(undefined)} saved={result => { setData(result); setEditing(undefined); toast.success(t('toast.mcpSaved')) }} />}
    {deleting && <DeleteDialog title={t('mcp.deleteServerTitle', { name: deleting })}
      description={t('mcp.deleteServerDesc', { name: deleting })}
      close={() => setDeleting(undefined)}
      remove={async () => {
        setData(await controls.removeMcp(deleting))
        toast.info(t('toast.mcpDeleted'))
      }} />}
  </div>
}

function objectValue(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringValues(value: unknown) {
  if (!objectValue(value) || Object.values(value).some(item => typeof item !== 'string')) {
    throw new Error('Enter a JSON object with string values.')
  }
  return value as Record<string, string>
}

function parseValues(text: string) {
  return text.trim() ? stringValues(JSON.parse(text)) : {}
}

function parseServer(text: string) {
  let parsed: unknown
  try { parsed = JSON.parse(text) }
  catch { throw new Error('Enter valid JSON for the MCP server configuration.') }
  if (!objectValue(parsed)) throw new Error('Enter an MCP server configuration object.')

  let config = parsed
  let name = typeof parsed.name === 'string' ? parsed.name : ''
  if (Object.hasOwn(parsed, 'mcpServers')) {
    if (!objectValue(parsed.mcpServers)) throw new Error('mcpServers must be an object.')
    const servers = Object.entries(parsed.mcpServers)
    if (servers.length !== 1) throw new Error('Paste one MCP server at a time.')
    const [key, server] = servers[0]
    if (!objectValue(server)) throw new Error('The MCP server must be a configuration object.')
    config = server
    name = key
  }

  if (config.type !== undefined && config.transport !== undefined && config.type !== config.transport) {
    throw new Error('The type and transport fields disagree.')
  }
  const transport = config.type ?? config.transport ?? (Object.hasOwn(config, 'url') ? 'http' : 'stdio')
  if (transport !== 'http' && transport !== 'stdio') throw new Error('Use a stdio or Streamable HTTP configuration.')
  const fields = transport === 'http' ? ['url', 'headers'] : ['command', 'args', 'env']
  if (Object.keys(config).some(field => !['name', 'type', 'transport', ...fields].includes(field))) {
    throw new Error('This configuration contains fields that the Add server form does not support.')
  }
  if (transport === 'http') {
    if (typeof config.url !== 'string' || !/^https?:\/\//i.test(config.url)) throw new Error('Enter an HTTP or HTTPS URL.')
    return { name, transport: 'http' as const, url: config.url, headers: config.headers === undefined ? {} : stringValues(config.headers) }
  }
  if (typeof config.command !== 'string' || !config.command.trim()) throw new Error('Enter an executable command.')
  const args = config.args === undefined ? [] : config.args
  if (!Array.isArray(args) || args.some(item => typeof item !== 'string')) throw new Error('Arguments must be a JSON array of strings.')
  return { name, transport: 'stdio' as const, command: config.command, args, env: config.env === undefined ? {} : stringValues(config.env) }
}

function McpDialog({ initial, close, saved }: {
  initial?: McpServerDetails; close: () => void; saved: (data: Awaited<ReturnType<typeof controls.mcp>>) => void
}) {
  const { t } = useI18n()
  const id = useId()
  const isEdit = Boolean(initial)
  const [mode, setMode] = useState<'json' | 'manual'>(isEdit ? 'manual' : 'json')
  const [transport, setTransport] = useState<'stdio' | 'http'>(initial?.transport ?? 'stdio')
  const [clearSecret, setClearSecret] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [json, setJson] = useState('')
  const [name, setName] = useState('')
  let server: ReturnType<typeof parseServer> | undefined
  let parseError = ''
  if (!isEdit && json.trim()) {
    try { server = parseServer(json) }
    catch (cause) { parseError = errorText(cause) }
  }

  const secretKeys = initial
    ? (transport === 'stdio' && initial.transport === 'stdio' ? initial.envKeys
      : transport === 'http' && initial.transport === 'http' ? initial.headerKeys : [])
    : []

  async function save(input: Parameters<typeof controls.addMcp>[0]) {
    setBusy(true)
    setError('')
    try { saved(await controls.addMcp(input)) }
    catch (cause) { setError(errorText(cause)) }
    finally { setBusy(false) }
  }

  async function saveUpdate(input: Parameters<typeof controls.updateMcp>[1]) {
    if (!initial) return
    setBusy(true)
    setError('')
    try { saved(await controls.updateMcp(initial.name, input)) }
    catch (cause) { setError(errorText(cause)) }
    finally { setBusy(false) }
  }

  return <Overlay title={initial ? t('mcp.editServerNamed', { name: initial.name }) : t('mcp.addServer')} close={close} busy={busy}>
    {!isEdit && <div className="app-tabs mcp-modes" role="tablist" aria-label={t('mcp.configMethodAria')}
      onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || busy) return
        event.preventDefault()
        const next = event.key === 'Home' ? 'json' : event.key === 'End' ? 'manual' : mode === 'json' ? 'manual' : 'json'
        setMode(next)
        document.getElementById(`${id}-${next}-tab`)?.focus()
      }}>
      {(['json', 'manual'] as const).map(value => <button key={value} id={`${id}-${value}-tab`}
        type="button" role="tab" aria-controls={`${id}-${value}-panel`}
        aria-selected={mode === value} tabIndex={mode === value ? 0 : -1} disabled={busy} onClick={() => { setMode(value); setError('') }}>
        {value === 'json' ? t('mcp.pasteJson') : t('mcp.manualSetup')}
      </button>)}
    </div>}

    {!isEdit && <div role="tabpanel" id={`${id}-json-panel`} aria-labelledby={`${id}-json-tab`} hidden={mode !== 'json'}>
      <form className="control-form" id={`${id}-json-form`} onSubmit={event => {
        event.preventDefault()
        if (server && (server.name || name.trim())) void save({ ...server, name: server.name || name.trim() })
      }}>
        <textarea className="textarea mcp-json" rows={7} spellCheck={false} autoCapitalize="off" autoComplete="off"
          aria-label={t('mcp.jsonAria')} aria-invalid={Boolean(parseError)} aria-describedby={parseError ? `${id}-parse-error` : undefined}
          placeholder={'{\n  "mcpServers": { … }\n}'} value={json}
          onChange={event => { setJson(event.target.value); setError('') }} />
        {parseError && <p id={`${id}-parse-error`} role="alert">{parseError}</p>}
        {server && !server.name && <label>{t('mcp.serverName')}<input className="input" value={name} onChange={event => setName(event.target.value)} required /></label>}
        {server && <details className="mcp-preview">
          <summary>
            <Check size={16} className="mcp-preview-check" aria-hidden="true" />
            <strong>{server.name || name.trim() || t('mcp.unnamedServer')}</strong>
            <span>{server.transport === 'http' ? 'Streamable HTTP' : 'stdio'}</span>
            <ChevronDown size={15} className="mcp-preview-chevron" aria-hidden="true" />
          </summary>
          <dl>
            <dt>{server.transport === 'http' ? t('mcp.url') : t('mcp.command')}</dt>
            <dd><code>{server.transport === 'http' ? server.url : server.command}</code></dd>
            {server.transport === 'http' ? <><dt>{t('mcp.headers')}</dt><dd>{Object.keys(server.headers).length}</dd></>
              : <><dt>{t('mcp.args')}</dt><dd>{server.args.length}</dd><dt>{t('mcp.env')}</dt><dd>{Object.keys(server.env).length}</dd></>}
          </dl>
        </details>}
      </form>
    </div>}

    <div role="tabpanel" id={`${id}-manual-panel`} aria-labelledby={isEdit ? undefined : `${id}-manual-tab`} hidden={mode !== 'manual'}>
      <form className="control-form" id={`${id}-manual-form`} onSubmit={event => {
        const form = capture(event)
        setError('')
        try {
          if (initial) {
            if (transport === 'stdio') {
              const rawEnv = fieldValue(form, 'env')
              void saveUpdate({
                transport: 'stdio',
                command: fieldValue(form, 'command').trim(),
                args: fieldValue(form, 'args').split('\n').map(line => line.trim()).filter(Boolean),
                env: rawEnv.trim() ? parseValues(rawEnv) : (clearSecret ? {} : undefined),
              })
            } else {
              const rawHeaders = fieldValue(form, 'headers')
              void saveUpdate({
                transport: 'http',
                url: fieldValue(form, 'url').trim(),
                headers: rawHeaders.trim() ? parseValues(rawHeaders) : (clearSecret ? {} : undefined),
              })
            }
            return
          }
          const serverName = fieldValue(form, 'name').trim()
          void save(transport === 'stdio' ? {
            name: serverName, transport, command: fieldValue(form, 'command').trim(),
            args: fieldValue(form, 'args').split('\n').map(line => line.trim()).filter(Boolean),
            env: parseValues(fieldValue(form, 'env')),
          } : { name: serverName, transport: 'http', url: fieldValue(form, 'url').trim(), headers: parseValues(fieldValue(form, 'headers')) })
        } catch (cause) { setError(errorText(cause)) }
      }}>
        <div className="mcp-manual-grid">
          <label>{t('common.name')}<input className="input" name="name" required defaultValue={initial?.name} disabled={isEdit} /></label>
          <div className="control-form-field">
            <span className="control-form-label">{t('mcp.transport')}</span>
            <Select ariaLabel={t('mcp.transport')} value={transport}
              onChange={value => { setTransport(value === 'http' ? 'http' : 'stdio'); setClearSecret(false) }}>
              <option value="stdio">stdio</option><option value="http">Streamable HTTP</option>
            </Select>
          </div>
        </div>
        {transport === 'stdio' ? <>
          <label>{t('mcp.command')}<input className="input" name="command" placeholder={t('mcp.commandPlaceholder')} required
            defaultValue={initial?.transport === 'stdio' ? initial.command : ''} /></label>
          <label>{t('mcp.args')}<textarea className="textarea" name="args" rows={2} placeholder={t('mcp.argsPlaceholder')}
            defaultValue={initial?.transport === 'stdio' ? initial.args.join('\n') : ''} /></label>
          <details className="surface-disclosure" open={isEdit && secretKeys.length > 0}>
            <summary className="surface-disclosure-summary">
              <span className="surface-disclosure-heading">
                <span>{t('mcp.advancedEnvTitle')}</span>
                <span className="control-muted">
                  {secretKeys.length > 0 ? t('mcp.optionalConfigured', { count: secretKeys.length }) : t('mcp.optionalNone')}
                </span>
              </span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div className="surface-disclosure-body">
              <label>{t('mcp.env')}
                <textarea className="textarea" name="env" rows={2}
                  placeholder={secretKeys.length ? t('mcp.configuredKeepExisting', { keys: secretKeys.join(', ') }) : '{"TOKEN":"${MY_TOKEN}"}'} />
              </label>
              {secretKeys.length > 0 && <label className="check-field">
                <input className="checkbox checkbox-sm" type="checkbox" checked={clearSecret} onChange={event => setClearSecret(event.target.checked)} />
                {t('mcp.clearEnv')}
              </label>}
            </div>
          </details>
        </> : <>
          <label>{t('mcp.url')}<input className="input" name="url" type="url" required
            defaultValue={initial?.transport === 'http' ? initial.url : ''} /></label>
          <details className="surface-disclosure" open={isEdit && secretKeys.length > 0}>
            <summary className="surface-disclosure-summary">
              <span className="surface-disclosure-heading">
                <span>{t('mcp.advancedHeadersTitle')}</span>
                <span className="control-muted">
                  {secretKeys.length > 0 ? t('mcp.optionalConfigured', { count: secretKeys.length }) : t('mcp.optionalNone')}
                </span>
              </span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div className="surface-disclosure-body">
              <label>{t('mcp.headers')}
                <textarea className="textarea" name="headers" rows={2}
                  placeholder={secretKeys.length ? t('mcp.configuredKeepExisting', { keys: secretKeys.join(', ') }) : '{"Authorization":"Bearer ${MY_TOKEN}"}'} />
              </label>
              {secretKeys.length > 0 && <label className="check-field">
                <input className="checkbox checkbox-sm" type="checkbox" checked={clearSecret} onChange={event => setClearSecret(event.target.checked)} />
                {t('mcp.clearHeaders')}
              </label>}
            </div>
          </details>
        </>}
      </form>
    </div>
    {error && <p className="mcp-save-error" role="alert">{error}</p>}
    <DialogActions action={isEdit ? 'Save' : 'Add'} close={close} busy={busy} form={`${id}-${mode}-form`}
      disabled={!isEdit && mode === 'json' && (!server || !(server.name || name.trim()))} />
  </Overlay>
}
