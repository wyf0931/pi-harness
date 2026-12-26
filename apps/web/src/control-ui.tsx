import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentPropsWithoutRef, FormEvent, ReactNode } from 'react'
import { HelpCircle, Plus, X } from 'lucide-react'
import { useI18n } from './i18n/index.ts'
import { dialogOpener } from './input-modality.ts'
import type { MessageKey } from './i18n/index.ts'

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

export function CollectionAction({ action = 'New', item, ariaLabel, onClick }: {
  action?: 'New' | 'Add'; item: string; ariaLabel?: string; onClick: () => void
}) {
  const { t } = useI18n()
  const label = action === 'Add' ? t('common.add') : t('common.new')
  return <button className="btn btn-primary" type="button" aria-label={ariaLabel ?? `${label} ${item}`} onClick={onClick}>
    <Plus size={16} aria-hidden="true" />{label}
  </button>
}

export function FieldHelp({ label, children, className }: {
  label: string; children: ReactNode; className?: string
}) {
  const tipId = useId()
  const wrapRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const tipRef = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [position, setPosition] = useState<{ left: number; top: number }>()

  useLayoutEffect(() => {
    if (!open) {
      setPosition(undefined)
      return
    }
    function update() {
      const button = buttonRef.current
      const tip = tipRef.current
      if (!button || !tip) return
      const margin = 8
      const gap = 6
      const rect = button.getBoundingClientRect()
      const width = tip.offsetWidth
      const height = tip.offsetHeight
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth
      const viewportHeight = document.documentElement.clientHeight || window.innerHeight
      const left = Math.max(margin, Math.min(rect.left, viewportWidth - width - margin))
      let top = rect.bottom + gap
      if (top + height > viewportHeight - margin) {
        const above = rect.top - gap - height
        top = above >= margin ? above : Math.max(margin, viewportHeight - height - margin)
      }
      setPosition(current => current && Math.abs(current.left - left) < 0.5 && Math.abs(current.top - top) < 0.5
        ? current
        : { left, top })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update)
    if (tipRef.current) observer?.observe(tipRef.current)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
      observer?.disconnect()
    }
  }, [open, children])

  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && wrapRef.current?.contains(event.target)) return
      setPinned(false)
      setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  return <span ref={wrapRef} className={className ? `field-help ${className}` : 'field-help'}
    onMouseEnter={() => setOpen(true)}
    onMouseLeave={() => { if (!pinned) setOpen(false) }}>
    <button ref={buttonRef} type="button" className="btn btn-ghost icon-button field-help-button"
      aria-label={label} aria-describedby={open ? tipId : undefined}
      onFocus={() => setOpen(true)}
      onBlur={() => { setPinned(false); setOpen(false) }}
      onKeyDown={event => {
        if (event.key === 'Escape' && open) {
          event.preventDefault()
          event.stopPropagation()
          setPinned(false)
          setOpen(false)
        }
      }}
      onClick={() => {
        if (pinned) {
          setPinned(false)
          setOpen(false)
        } else {
          setPinned(true)
          setOpen(true)
        }
      }}>
      <HelpCircle size={14} aria-hidden="true" />
    </button>
    {open && <span ref={tipRef} id={tipId} role="tooltip" className="field-help-tooltip"
      style={position ? { left: `${position.left}px`, top: `${position.top}px` } : { left: -9999, top: 0 }}>
      {children}
    </span>}
  </span>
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

const actionLabelKey: Record<'Add' | 'Create' | 'Save', MessageKey> = {
  Add: 'common.add',
  Create: 'common.create',
  Save: 'common.save',
}

const pendingActionKey: Record<'Add' | 'Create' | 'Save', MessageKey> = {
  Add: 'common.adding',
  Create: 'common.creating',
  Save: 'common.saving',
}

export function DialogActions({ action, close, busy, disabled, form }: {
  action: keyof typeof pendingActionKey; close: () => void; busy?: boolean; disabled?: boolean; form?: string
}) {
  const { t } = useI18n()
  return <div className="control-actions dialog-actions">
    <button className="btn btn-ghost" type="button" disabled={busy} onClick={close}>{t('common.cancel')}</button>
    <button className="btn btn-primary" type="submit" form={form} disabled={busy || disabled}>
      {busy ? t(pendingActionKey[action]) : t(actionLabelKey[action])}
    </button>
  </div>
}

export function Overlay({ title, close, children, className = '', busy = false, hideHeader = false }: {
  title: string; close: () => void; children: ReactNode; className?: string; busy?: boolean; hideHeader?: boolean
}) {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    const opener = dialogOpener()
    element?.showModal()
    // Pointer-opened dialogs should not land focus (and a ring) on the header close icon.
    // Keyboard-opened dialogs keep the natural focus target so keyboard users see the ring.
    if (document.documentElement.dataset.inputModality === 'pointer' &&
      element && !element.querySelector('[autofocus]')) element.focus({ preventScroll: true })
    return () => {
      element?.close()
      const active = document.activeElement
      const keptElsewhere = active instanceof HTMLElement && active.isConnected &&
        active !== document.body && active !== element && active !== opener &&
        !element?.contains(active) && !active.matches('[role="tabpanel"]')
      if (!keptElsewhere && opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])
  return <dialog className={'control-dialog ' + className} ref={dialog} aria-label={title} tabIndex={-1}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!busy) close() }}>
    {!hideHeader && <header><h2>{title}</h2><button className="btn btn-ghost icon-button dialog-close" type="button" aria-label={t('common.closeDialog')} disabled={busy}
      onClick={close}><X size={18} aria-hidden="true" /></button></header>}
    {children}
  </dialog>
}

export function DeleteDialog({ title, description, action = 'Delete', close, remove }: {
  title: string; description: ReactNode; action?: 'Delete' | 'Remove'; close: () => void; remove: () => Promise<void>
}) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const confirmLabel = action === 'Delete' ? t('common.delete') : t('common.remove')
  const busyLabel = action === 'Delete' ? t('common.deleting') : t('common.removing')
  return <Overlay title={title} close={close} busy={busy}>
    <p className="control-muted delete-dialog-summary">{description}</p>
    {error && <p role="alert">{error}</p>}
    <div className="control-actions dialog-actions">
      <button className="btn btn-ghost" autoFocus type="button" disabled={busy} onClick={close}>{t('common.cancel')}</button>
      <button className="btn btn-primary delete-dialog-confirm" type="button" disabled={busy} onClick={async () => {
        setBusy(true)
        setError('')
        try { await remove(); close() }
        catch (cause) { setError(errorText(cause)); setBusy(false) }
      }}>{busy ? busyLabel : confirmLabel}</button>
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
