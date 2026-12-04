import { useId, useState } from 'react'
import { Check, ChevronDown, Plug, Unplug } from 'lucide-react'
import { controls } from './control-api.ts'
import { capture, CollectionAction, DialogActions, errorText, fieldValue, Overlay, useLoad } from './control-ui.tsx'

export function McpPage() {
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState<{ name: string; text: string }>()
  const { data, setData, error, setError } = useLoad(controls.mcp, busy || adding ? 0 : 5000)
  async function changeConnection(name: string, enabled: boolean, text: string) {
    setBusy({ name, text })
    setError('')
    try { setData(await controls.connectMcp(name, enabled)) }
    catch (cause) { setError(errorText(cause)); setData(await controls.mcp().catch(() => data)) }
    finally { setBusy(undefined) }
  }

  return <div className="control-list">
    <div className="control-heading"><h2>MCP servers</h2><CollectionAction action="Add" item="server" onClick={() => setAdding(true)} /></div>
    {(error || data?.issue) && <p role="alert" className="control-message">{error || data?.issue}</p>}
    {data?.servers.length === 0 && <p className="control-empty">No MCP servers configured</p>}
    {data?.servers.map(server => {
      const statusText = busy?.name === server.name ? busy.text : server.status
      return <article key={server.name} className="control-card mcp-card" data-status={server.status}>
        <div className="mcp-card-main">
          <span className="plugin-icon-box mcp-icon-box" data-status={server.status} aria-hidden="true">
            <Plug size={16} />
          </span>
          <div className="mcp-card-info">
            <div className="mcp-card-title-row">
              <h3>{server.name}</h3>
              <span className="status-label mcp-status-pill" data-status={server.status}>
                <span className="status status-dot" aria-hidden="true" />
                {statusText}
              </span>
            </div>
            <p className="control-muted mcp-card-meta">
              <span className="plugin-meta-tag">{server.transport === 'stdio' ? 'stdio' : 'Streamable HTTP'}</span>
              <span aria-hidden="true">·</span>
              <span>{server.source === 'pi' ? 'Pi configuration' : 'ohmyagent'}</span>
            </p>
          </div>
          <div className="control-actions control-card-actions mcp-card-actions">
            {server.status === 'connected'
              ? <button className="btn btn-sm mcp-action-btn" data-variant="disconnect" type="button" disabled={Boolean(busy)}
                onClick={() => void changeConnection(server.name, false, 'Disconnecting…')}><Unplug size={14} aria-hidden="true" /> Disconnect</button>
              : <button className="btn btn-sm mcp-action-btn" data-variant="connect" type="button" disabled={Boolean(busy)}
                onClick={() => void changeConnection(server.name, true, 'Connecting…')}><Plug size={14} aria-hidden="true" /> Connect</button>}
            {server.enabled && server.status !== 'connected' && <button className="btn btn-ghost btn-sm" type="button" disabled={Boolean(busy)}
              onClick={() => void changeConnection(server.name, false, 'Disabling…')}>Disable</button>}
          </div>
        </div>
        {server.issue && <p className="mcp-card-issue" role="status">{server.issue}</p>}
        {server.tools.length > 0 && <details className="mcp-tools">
          <summary>
            <span>{server.tools.length} {server.tools.length === 1 ? 'tool' : 'tools'}</span>
            <ChevronDown size={13} className="mcp-tools-chevron" aria-hidden="true" />
          </summary>
          <ul className="mcp-tool-list">{server.tools.map(tool => <li key={tool}><code>{tool}</code></li>)}</ul>
        </details>}
      </article>
    })}
    {adding && <McpDialog close={() => setAdding(false)} saved={result => { setData(result); setAdding(false) }} />}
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

function McpDialog({ close, saved }: { close: () => void; saved: (data: Awaited<ReturnType<typeof controls.mcp>>) => void }) {
  const id = useId()
  const [mode, setMode] = useState<'json' | 'manual'>('json')
  const [transport, setTransport] = useState('stdio')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [json, setJson] = useState('')
  const [name, setName] = useState('')
  let server: ReturnType<typeof parseServer> | undefined
  let parseError = ''
  if (json.trim()) {
    try { server = parseServer(json) }
    catch (cause) { parseError = errorText(cause) }
  }

  async function save(input: Parameters<typeof controls.addMcp>[0]) {
    setBusy(true)
    setError('')
    try { saved(await controls.addMcp(input)) }
    catch (cause) { setError(errorText(cause)) }
    finally { setBusy(false) }
  }

  return <Overlay title="Add MCP server" close={close} busy={busy}>
    <div className="mcp-modes" role="tablist" aria-label="Configuration method"
      onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || busy) return
        event.preventDefault()
        const next = event.key === 'Home' ? 'json' : event.key === 'End' ? 'manual' : mode === 'json' ? 'manual' : 'json'
        setMode(next)
        document.getElementById(`${id}-${next}-tab`)?.focus()
      }}>
      {(['json', 'manual'] as const).map(value => <button key={value} id={`${id}-${value}-tab`}
        className="btn btn-ghost session-item" type="button" role="tab" aria-controls={`${id}-${value}-panel`}
        aria-selected={mode === value} tabIndex={mode === value ? 0 : -1} disabled={busy} onClick={() => { setMode(value); setError('') }}>
        {value === 'json' ? 'Paste JSON' : 'Manual setup'}
      </button>)}
    </div>

    <div role="tabpanel" id={`${id}-json-panel`} aria-labelledby={`${id}-json-tab`} hidden={mode !== 'json'}>
      <form className="control-form" id={`${id}-json-form`} onSubmit={event => {
        event.preventDefault()
        if (server && (server.name || name.trim())) void save({ ...server, name: server.name || name.trim() })
      }}>
        <textarea className="textarea mcp-json" rows={7} spellCheck={false} autoCapitalize="off" autoComplete="off"
          aria-label="MCP configuration JSON" aria-invalid={Boolean(parseError)} aria-describedby={parseError ? `${id}-parse-error` : undefined}
          placeholder={'{\n  "mcpServers": { … }\n}'} value={json}
          onChange={event => { setJson(event.target.value); setError('') }} />
        {parseError && <p id={`${id}-parse-error`} role="alert">{parseError}</p>}
        {server && !server.name && <label>Server name<input className="input" value={name} onChange={event => setName(event.target.value)} required /></label>}
        {server && <details className="mcp-preview">
          <summary>
            <Check size={16} className="mcp-preview-check" aria-hidden="true" />
            <strong>{server.name || name.trim() || 'Unnamed server'}</strong>
            <span>{server.transport === 'http' ? 'Streamable HTTP' : 'stdio'}</span>
            <ChevronDown size={15} className="mcp-preview-chevron" aria-hidden="true" />
          </summary>
          <dl>
            <dt>{server.transport === 'http' ? 'URL' : 'Command'}</dt>
            <dd><code>{server.transport === 'http' ? server.url : server.command}</code></dd>
            {server.transport === 'http' ? <><dt>Headers</dt><dd>{Object.keys(server.headers).length}</dd></>
              : <><dt>Arguments</dt><dd>{server.args.length}</dd><dt>Environment variables</dt><dd>{Object.keys(server.env).length}</dd></>}
          </dl>
        </details>}
      </form>
    </div>

    <div role="tabpanel" id={`${id}-manual-panel`} aria-labelledby={`${id}-manual-tab`} hidden={mode !== 'manual'}>
      <form className="control-form" id={`${id}-manual-form`} onSubmit={event => {
        const form = capture(event)
        setError('')
        try {
          const serverName = fieldValue(form, 'name').trim()
          void save(transport === 'stdio' ? {
            name: serverName, transport, command: fieldValue(form, 'command').trim(),
            args: fieldValue(form, 'args').split('\n').map(line => line.trim()).filter(Boolean),
            env: parseValues(fieldValue(form, 'env')),
          } : { name: serverName, transport: 'http', url: fieldValue(form, 'url').trim(), headers: parseValues(fieldValue(form, 'headers')) })
        } catch (cause) { setError(errorText(cause)) }
      }}>
        <div className="mcp-manual-grid">
          <label>Name<input className="input" name="name" required /></label>
          <label>Transport<select className="select" aria-label="Transport" value={transport} onChange={event => setTransport(event.target.value)}>
            <option value="stdio">stdio</option><option value="http">Streamable HTTP</option>
          </select></label>
        </div>
        {transport === 'stdio' ? <>
          <label>Command<input className="input" name="command" placeholder="Executable or absolute path" required /></label>
          <label>Arguments<textarea className="textarea" name="args" rows={2} placeholder="One argument per line" /></label>
          <label>Environment variables<textarea className="textarea" name="env" rows={2} placeholder='{"TOKEN":"${MY_TOKEN}"}' /></label>
        </> : <>
          <label>URL<input className="input" name="url" type="url" required /></label>
          <label>Headers<textarea className="textarea" name="headers" rows={2} placeholder='{"Authorization":"Bearer ${MY_TOKEN}"}' /></label>
        </>}
      </form>
    </div>
    {error && <p className="mcp-save-error" role="alert">{error}</p>}
    <DialogActions action="Add" close={close} busy={busy} form={`${id}-${mode}-form`}
      disabled={mode === 'json' && (!server || !(server.name || name.trim()))} />
  </Overlay>
}
