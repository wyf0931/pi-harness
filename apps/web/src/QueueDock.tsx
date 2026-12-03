import { useState } from 'react'
import type { QueueAction, QueuedInput } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { errorText } from './control-ui.tsx'

export function QueueDock({ session, items, busy }: { session: number; items: QueuedInput[]; busy: boolean }) {
  const [expanded, setExpanded] = useState(true)
  const [editing, setEditing] = useState<{ id: number; text: string }>()
  const [pending, setPending] = useState<number>()
  const [error, setError] = useState('')

  async function update(item: number, action: QueueAction) {
    setPending(item)
    setError('')
    try {
      await api.changeQueuedInput(session, item, action)
      if (editing?.id === item) setEditing(undefined)
    } catch (cause) { setError(errorText(cause)) }
    finally { setPending(undefined) }
  }

  return <details className="collapse collapse-arrow queue-dock" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary className="collapse-title">Queued messages ({items.length})</summary>
    <div className="collapse-content">
      {error && <p role="alert">{error}</p>}
      <ul aria-label="Queued messages" className="queue-list">
        {items.map((item, index) => <li key={item.id} className="queue-row" aria-label={'Queued message ' + (index + 1)}>
          <span className="badge badge-sm badge-ghost">{item.mode === 'steer' ? 'Steer' : 'Follow-up'}</span>
          {editing?.id === item.id
            ? <form className="control-form" onSubmit={event => {
              event.preventDefault()
              if (!editing.text.trim() || pending !== undefined) return
              void update(item.id, { action: 'edit', text: editing.text })
            }}>
              <label>Queued message<textarea className="textarea w-full" rows={2} maxLength={64000}
                value={editing.text} disabled={pending === item.id}
                onChange={event => setEditing({ id: item.id, text: event.target.value })} /></label>
              <div className="control-actions">
                <button type="button" className="btn btn-ghost btn-sm" disabled={pending === item.id}
                  onClick={() => setEditing(undefined)}>Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm"
                  disabled={!editing.text.trim() || pending !== undefined}>Save</button>
              </div>
            </form>
            : <p className="queue-preview">{item.text}</p>}
          {item.attachments.map(({ mime }, i) => <p key={i} className="control-muted">Image attachment ({mime})</p>)}
          {editing?.id !== item.id && <div className="control-actions">
            <button type="button" className="btn btn-ghost btn-sm" disabled={pending !== undefined}
              onClick={() => { setError(''); setEditing({ id: item.id, text: item.text }) }}>Edit</button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={pending !== undefined}
              onClick={() => void update(item.id, { action: 'remove' })}>Remove</button>
            {(!busy || item.mode === 'followUp') && <button type="button" className="btn btn-ghost btn-sm" disabled={pending !== undefined}
              title={busy ? 'Steer at the next tool boundary' : 'Resume and send'}
              onClick={() => void update(item.id, { action: 'send' })}>Send now</button>}
          </div>}
        </li>)}
      </ul>
    </div>
  </details>
}
