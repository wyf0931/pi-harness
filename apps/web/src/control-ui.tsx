import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { X } from 'lucide-react'

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export function useLoad<T>(load: () => Promise<T>, pollMs = 0) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setError('')
    setData(undefined)
    void load().then(result => { if (active) setData(result) }, cause => { if (active) setError(errorText(cause)) })
    return () => { active = false }
  }, [load])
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

export function Overlay({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return <dialog className="control-dialog" ref={dialog} aria-label={title} onCancel={event => { event.preventDefault(); close() }}>
    <header><h2>{title}</h2><button className="btn btn-ghost icon-button" aria-label="Close dialog" onClick={close}><X size={18} /></button></header>
    {children}
  </dialog>
}

export function fieldValue(form: FormData, name: string) {
  return String(form.get(name) ?? '')
}

export function capture(event: FormEvent<HTMLFormElement>) {
  event.preventDefault()
  return new FormData(event.currentTarget)
}
