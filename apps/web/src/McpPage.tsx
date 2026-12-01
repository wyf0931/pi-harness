import { useState } from 'react'
import { ChevronDown, Plug, Plus } from 'lucide-react'
import { controls } from './control-api.ts'
import { capture, errorText, fieldValue, Overlay, useLoad } from './control-ui.tsx'

export function McpPage() {
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState('')
  const { data, setData, error, setError } = useLoad(controls.mcp, busy || adding ? 0 : 5000)
  return <div className="control-list">
    <div className="control-heading"><h2>MCP servers</h2><button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={15} /> Add server</button></div>
    {(error || data?.issue) && <p role="alert" className="control-message">{error || data?.issue}</p>}
    {data?.servers.length === 0 && <p className="control-empty">No MCP servers configured</p>}
    {data?.servers.map(server => <div key={server.name} className="control-card mcp-row">
      <div className="control-row"><Plug size={17} /><div className="grow"><h3>{server.name}</h3>
        <p className="control-muted">{server.transport === 'stdio' ? 'stdio' : 'Streamable HTTP'} · {server.source === 'pi' ? 'Pi configuration' : 'ohmyagent'}</p>
      </div><span className="status-label" data-status={server.status}>{busy === server.name ? 'Connecting…' : server.status}</span>
      <button className="btn btn-ghost" disabled={Boolean(busy)} onClick={async () => {
        setBusy(server.name); setError('')
        try { setData(await controls.connectMcp(server.name, server.status !== 'connected')) }
        catch (cause) { setError(errorText(cause)); setData(await controls.mcp().catch(() => data)) }
        finally { setBusy('') }
      }}>{server.status === 'connected' ? 'Disconnect' : 'Connect'}</button>
      {server.enabled && server.status !== 'connected' && <button className="btn btn-ghost" disabled={Boolean(busy)} onClick={async () => {
        try { setData(await controls.connectMcp(server.name, false)) } catch (cause) { setError(errorText(cause)) }
      }}>Disable</button>}</div>
      {server.issue && <p className="control-muted">{server.issue}</p>}
      {server.tools.length > 0 && <details><summary>{server.tools.length} {server.tools.length === 1 ? 'tool' : 'tools'} <ChevronDown size={13} /></summary>
        <ul>{server.tools.map(tool => <li key={tool}><code>{tool}</code></li>)}</ul></details>}
    </div>)}
    {adding && <McpDialog close={() => setAdding(false)} saved={result => { setData(result); setAdding(false) }} />}
  </div>
}

function parseValues(text: string) {
  if (!text.trim()) return {}
  const parsed: unknown = JSON.parse(text)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed) || Object.values(parsed).some(value => typeof value !== 'string')) {
    throw new Error('Enter a JSON object with string values.')
  }
  return parsed
}

function McpDialog({ close, saved }: { close: () => void; saved: (data: Awaited<ReturnType<typeof controls.mcp>>) => void }) {
  const [transport, setTransport] = useState('stdio')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <Overlay title="Add MCP server" close={close}>
    <form className="control-form" onSubmit={async event => {
      const form = capture(event)
      setBusy(true); setError('')
      try {
        const name = fieldValue(form, 'name').trim()
        const input = transport === 'stdio' ? {
          name, transport, command: fieldValue(form, 'command').trim(),
          args: fieldValue(form, 'args').split('\n').map(line => line.trim()).filter(Boolean),
          env: parseValues(fieldValue(form, 'env')),
        } : { name, transport, url: fieldValue(form, 'url').trim(), headers: parseValues(fieldValue(form, 'headers')) }
        saved(await controls.addMcp(input))
      } catch (cause) { setError(errorText(cause)) }
      finally { setBusy(false) }
    }}>
      <label>Name<input className="input" name="name" required /></label>
      <label>Transport<select className="select" value={transport} onChange={event => setTransport(event.target.value)}>
        <option value="stdio">stdio</option><option value="http">Streamable HTTP</option>
      </select></label>
      {transport === 'stdio' ? <>
        <label>Command<input className="input" name="command" placeholder="Executable or absolute path" required /></label>
        <label>Arguments <textarea className="textarea" name="args" rows={2} placeholder="One argument per line" /></label>
        <label>Environment variables <textarea className="textarea" name="env" rows={2} placeholder='{"TOKEN":"${MY_TOKEN}"}' /></label>
        <p className="control-muted">Connecting starts this command on the local Host.</p>
      </> : <>
        <label>URL<input className="input" name="url" type="url" required /></label>
        <label>Headers <textarea className="textarea" name="headers" rows={2} placeholder='{"Authorization":"Bearer ${MY_TOKEN}"}' /></label>
      </>}
      {error && <p role="alert">{error}</p>}
      <div className="control-actions"><button className="btn btn-ghost" type="button" onClick={close}>Cancel</button><button className="btn btn-primary" disabled={busy}>Save server</button></div>
    </form>
  </Overlay>
}
