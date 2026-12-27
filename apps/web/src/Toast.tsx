import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { AlertCircle, Check, Info, X } from 'lucide-react'
import { useI18n } from './i18n/index.ts'

export type ToastTone = 'success' | 'error' | 'info'

export type ToastItem = {
  id: number
  tone: ToastTone
  message: string
  closing?: boolean
}

export type ToastApi = {
  success: (message: string) => number
  error: (message: string) => number
  info: (message: string) => number
  dismiss: (id: number) => void
}

const DEFAULT_DURATION_MS = 3200
const EXIT_DURATION_MS = 160
const MAX_VISIBLE_TOASTS = 4

const noopToast: ToastApi = {
  success: () => 0,
  error: () => 0,
  info: () => 0,
  dismiss: () => {},
}

const ToastContext = createContext<ToastApi>(noopToast)

export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  const [items, setItems] = useState<ToastItem[]>([])
  const nextId = useRef(1)
  const timers = useRef(new Map<number, number>())
  const exitTimers = useRef(new Map<number, number>())

  const removeNow = useCallback((id: number) => {
    const timer = timers.current.get(id)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      timers.current.delete(id)
    }
    const exitTimer = exitTimers.current.get(id)
    if (exitTimer !== undefined) {
      window.clearTimeout(exitTimer)
      exitTimers.current.delete(id)
    }
    setItems(current => current.filter(item => item.id !== id))
  }, [])

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      timers.current.delete(id)
    }
    setItems(current => {
      if (!current.some(item => item.id === id && !item.closing)) return current
      return current.map(item => item.id === id ? { ...item, closing: true } : item)
    })
    if (!exitTimers.current.has(id)) {
      const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      const delay = reduced ? 0 : EXIT_DURATION_MS
      exitTimers.current.set(id, window.setTimeout(() => removeNow(id), delay))
    }
  }, [removeNow])

  const push = useCallback((tone: ToastTone, message: string) => {
    const text = message.trim()
    if (!text) return 0
    const id = nextId.current++
    setItems(current => {
      const next = [...current, { id, tone, message: text }]
      if (next.length > MAX_VISIBLE_TOASTS) {
        const overflow = next.slice(0, next.length - MAX_VISIBLE_TOASTS)
        for (const item of overflow) {
          const tmr = timers.current.get(item.id)
          if (tmr !== undefined) {
            window.clearTimeout(tmr)
            timers.current.delete(item.id)
          }
          const ext = exitTimers.current.get(item.id)
          if (ext !== undefined) {
            window.clearTimeout(ext)
            exitTimers.current.delete(item.id)
          }
        }
        return next.slice(-MAX_VISIBLE_TOASTS)
      }
      return next
    })
    timers.current.set(id, window.setTimeout(() => dismiss(id), DEFAULT_DURATION_MS))
    return id
  }, [dismiss])

  useEffect(() => () => {
    for (const timer of timers.current.values()) window.clearTimeout(timer)
    for (const timer of exitTimers.current.values()) window.clearTimeout(timer)
    timers.current.clear()
    exitTimers.current.clear()
  }, [])

  const api = useMemo<ToastApi>(() => ({
    success: message => push('success', message),
    error: message => push('error', message),
    info: message => push('info', message),
    dismiss,
  }), [push, dismiss])

  return <ToastContext.Provider value={api}>
    {children}
    <div className="toast-viewport" aria-live="polite" aria-relevant="additions text">
      {items.map(item => <div key={item.id} className="toast-item" role="status"
        data-tone={item.tone} data-state={item.closing ? 'closing' : 'open'}>
        <span className="toast-icon" aria-hidden="true">
          {item.tone === 'success' ? <Check size={14} /> : item.tone === 'error' ? <AlertCircle size={14} /> : <Info size={14} />}
        </span>
        <span className="toast-message">{item.message}</span>
        <button type="button" className="btn btn-ghost icon-button toast-dismiss"
          aria-label={t('toast.dismiss')} onClick={() => dismiss(item.id)}>
          <X size={14} aria-hidden="true" />
        </button>
      </div>)}
    </div>
  </ToastContext.Provider>
}

export function useToast() {
  return useContext(ToastContext)
}
