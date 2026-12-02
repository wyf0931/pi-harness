import { useEffect, useRef, useState } from 'react'
import type { ComponentPropsWithoutRef, FormEvent, ReactNode } from 'react'
import { Plus, X } from 'lucide-react'

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export function useLoad<T>(load: () => Promise<T>, pollMs = 0, keepPrevious = false) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setError('')
    if (!keepPrevious) setData(undefined)
    void load().then(result => { if (active) setData(result) }, cause => { if (active) setError(errorText(cause)) })
    return () => { active = false }
  }, [load, keepPrevious])
  useEffect(() => {
    if (!pollMs) return
    let active = true
    let pending = false
    const timer = window.setInterval(async () => {
      if (pending || document.hidden) return
      pending = true
      try {
        const result = await load()
        if (active) setData(result)
      } catch {
        // A transient refresh failure leaves the latest successful result visible.
      } finally { pending = false }
    }, pollMs)
    return () => { active = false; window.clearInterval(timer) }
  }, [load, pollMs])
  return { data, setData, error, setError }
}

export function CollectionAction({ action = 'New', item, onClick }: {
  action?: 'New' | 'Add'; item: string; onClick: () => void
}) {
  return <button className="btn btn-primary" type="button" aria-label={`${action} ${item}`} onClick={onClick}>
    <Plus size={16} aria-hidden="true" />{action}
  </button>
}

export function IconAction({ label, tip = label, children, ...props }: Pick<ComponentPropsWithoutRef<'button'>, 'onClick' | 'aria-expanded' | 'disabled'> & {
  label: string; tip?: string; children: ReactNode
}) {
  const [dismissed, setDismissed] = useState(false)
  return <span className="tooltip tooltip-end icon-action" data-tip={dismissed ? undefined : tip}
    onPointerEnter={() => setDismissed(false)}>
    <button {...props} className="btn btn-ghost icon-button" type="button" aria-label={label}
      onBlur={() => setDismissed(false)} onKeyDown={event => {
        if (event.key === 'Escape' && !dismissed) {
          event.preventDefault()
          setDismissed(true)
        }
      }}>{children}</button>
  </span>
}

const pendingAction = { Add: 'Adding…', Create: 'Creating…', Save: 'Saving…' }

export function DialogActions({ action, close, busy, disabled, form }: {
  action: keyof typeof pendingAction; close: () => void; busy?: boolean; disabled?: boolean; form?: string
}) {
  return <div className="control-actions dialog-actions">
    <button className="btn btn-ghost" type="button" disabled={busy} onClick={close}>Cancel</button>
    <button className="btn btn-primary" type="submit" form={form} disabled={busy || disabled}>{busy ? pendingAction[action] : action}</button>
  </div>
}

export function Overlay({ title, close, children, className = '', busy = false }: {
  title: string; close: () => void; children: ReactNode; className?: string; busy?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    const opener = document.activeElement
    element?.showModal()
    return () => {
      element?.close()
      if (document.activeElement === document.body && opener instanceof HTMLElement && opener.isConnected) {
        opener.focus({ preventScroll: true })
      }
    }
  }, [])
  return <dialog className={'control-dialog ' + className} ref={dialog} aria-label={title}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!busy) close() }}>
    <header><h2>{title}</h2><button className="btn btn-ghost icon-button" type="button" aria-label="Close dialog" disabled={busy}
      onClick={close}><X size={18} aria-hidden="true" /></button></header>
    {children}
  </dialog>
}

export function DeleteDialog({ title, description, action = 'Delete', close, remove }: {
  title: string; description: ReactNode; action?: 'Delete' | 'Remove'; close: () => void; remove: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <Overlay title={title} close={close} busy={busy}>
    <p className="control-muted delete-dialog-summary">{description}</p>
    {error && <p role="alert">{error}</p>}
    <div className="control-actions dialog-actions">
      <button className="btn btn-ghost" autoFocus type="button" disabled={busy} onClick={close}>Cancel</button>
      <button className="btn btn-primary delete-dialog-confirm" type="button" disabled={busy} onClick={async () => {
        setBusy(true)
        setError('')
        try { await remove(); close() }
        catch (cause) { setError(errorText(cause)); setBusy(false) }
      }}>{busy ? (action === 'Delete' ? 'Deleting…' : 'Removing…') : action}</button>
    </div>
  </Overlay>
}

export function fieldValue(form: FormData, name: string) {
  return String(form.get(name) ?? '')
}

export function capture(event: FormEvent<HTMLFormElement>) {
  event.preventDefault()
  return new FormData(event.currentTarget)
}
