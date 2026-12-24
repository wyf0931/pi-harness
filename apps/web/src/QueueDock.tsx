import { useId, useState } from 'react'
import { ArrowUp, Check, ChevronDown, ChevronRight, Paperclip, Pencil, Trash2, X } from 'lucide-react'
import type { QueueAction, QueuedInput } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { errorText } from './control-ui.tsx'
import { isImeComposing } from './keyboard.ts'
import { useI18n } from './i18n/index.ts'

export function QueueDock({ session, items, busy }: { session: number; items: QueuedInput[]; busy: boolean }) {
  const { t } = useI18n()
  const listId = useId()
  const [collapsed, setCollapsed] = useState(false)
  const [editing, setEditing] = useState<{ id: number; text: string }>()
  const [pending, setPending] = useState<number>()
  const [error, setError] = useState('')
  const activeEdit = items.some(item => item.id === editing?.id)
  const expanded = items.length === 1 || !collapsed || activeEdit

  function finishEdit(item: number) {
    setEditing(undefined)
    requestAnimationFrame(() => document.getElementById(listId + '-edit-' + item)?.focus())
  }

  async function update(item: number, action: QueueAction) {
    setPending(item)
    setError('')
    try {
      await api.changeQueuedInput(session, item, action)
      if (action.action === 'edit') finishEdit(item)
    } catch (cause) { setError(errorText(cause)) }
    finally { setPending(undefined) }
  }

  return <section className="queue-dock" aria-label={t('chat.messageQueueAria')}>
    {items.length > 1 && <button className="btn btn-ghost queue-toggle" type="button"
      aria-controls={listId} aria-expanded={expanded} aria-disabled={activeEdit}
      onClick={() => { if (!activeEdit) setCollapsed(value => !value) }}>
      {expanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
      {t('chat.queuedMessagesCount', { count: items.length })}
    </button>}
    {error && <p className="queue-error" role="alert">{error}</p>}
    <ul id={listId} role="list" aria-label={t('chat.queuedMessagesAria')} hidden={!expanded} className="queue-list">
      {items.map((item, index) => <li key={item.id} className="queue-row" aria-label={t('chat.queuedMessageIndex', { index: index + 1 })}>
        <span className="badge badge-sm badge-ghost">{item.mode === 'steer' ? t('chat.steerBadge') : t('chat.followUp')}</span>
        {editing?.id === item.id
          ? <form className="queue-editor" onSubmit={event => {
            event.preventDefault()
            if (!editing.text.trim() || pending !== undefined) return
            void update(item.id, { action: 'edit', text: editing.text })
          }}>
            <textarea className="textarea" aria-label={t('chat.queuedMessageAria')} rows={2} maxLength={64000} autoFocus
              value={editing.text} readOnly={pending === item.id}
              onChange={event => setEditing({ id: item.id, text: event.target.value })}
              onKeyDown={event => {
                if (isImeComposing(event) || pending !== undefined) return
                if (event.key === 'Escape') { event.preventDefault(); finishEdit(item.id) }
                if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit() }
              }} />
            <div className="queue-actions">
              <button type="button" className="btn btn-ghost icon-button" aria-label={t('chat.cancelEdit')} title={t('chat.cancelEdit')}
                disabled={pending !== undefined} onClick={() => finishEdit(item.id)}><X size={15} aria-hidden="true" /></button>
              <button type="submit" className="btn btn-ghost icon-button" aria-label={t('common.save')} title={t('common.save')}
                disabled={!editing.text.trim() || pending !== undefined}><Check size={15} aria-hidden="true" /></button>
            </div>
          </form>
          : <>
            {item.attachments.length > 0 && <span className="queue-attachments"
              aria-label={t('chat.attachmentsCount', { count: item.attachments.length })}
              title={item.attachments.map(attachment => 'name' in attachment ? attachment.name : attachment.mime).join(', ')}>
              <Paperclip size={13} aria-hidden="true" />{item.attachments.length}
            </span>}
            <p className="queue-preview" title={item.text}>{item.text}</p>
            <div className="queue-actions queue-row-actions">
              {(!busy || item.mode === 'followUp') && <button type="button" className="btn btn-ghost icon-button"
                aria-label={t('chat.sendNowAria')} title={busy ? t('chat.sendNowBoundaryTitle') : t('chat.sendNowAria')}
                disabled={pending !== undefined} onClick={() => void update(item.id, { action: 'send' })}>
                <ArrowUp size={15} aria-hidden="true" />
              </button>}
              <button type="button" className="btn btn-ghost icon-button" aria-label={t('common.remove')} title={t('common.remove')}
                disabled={pending !== undefined} onClick={() => void update(item.id, { action: 'remove' })}>
                <Trash2 size={15} aria-hidden="true" />
              </button>
              <button id={listId + '-edit-' + item.id} type="button" className="btn btn-ghost icon-button"
                aria-label={t('common.edit')} title={t('common.edit')} disabled={pending !== undefined || activeEdit}
                onClick={() => { setError(''); setEditing({ id: item.id, text: item.text }) }}>
                <Pencil size={15} aria-hidden="true" />
              </button>
            </div>
          </>}
      </li>)}
    </ul>
  </section>
}
