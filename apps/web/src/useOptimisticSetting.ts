import { useEffect, useRef, useState } from 'react'
import { errorText } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import { useToast } from './Toast.tsx'

export function useOptimisticSetting<T>({
  value,
  persist,
  onSaved,
  onRollback,
  toastOnSuccess = true,
}: {
  value: T
  persist: (next: T) => Promise<T>
  onSaved?: (saved: T) => void
  onRollback?: () => void
  toastOnSuccess?: boolean
}) {
  const { t } = useI18n()
  const toast = useToast()
  const [draft, setDraft] = useState<T>(value)
  const draftRef = useRef<T>(value)
  const versionRef = useRef(0)
  const [saving, setSaving] = useState(false)
  const [savedNotice, setSavedNotice] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    draftRef.current = value
    setDraft(value)
  }, [value])

  async function update(next: T): Promise<T | undefined> {
    const previous = draftRef.current
    const version = ++versionRef.current
    draftRef.current = next
    setDraft(next)
    setSaving(true)
    setSavedNotice(false)
    setError('')
    try {
      const saved = await persist(next)
      if (version === versionRef.current) {
        draftRef.current = saved
        setDraft(saved)
        setSavedNotice(true)
      }
      onSaved?.(saved)
      if (toastOnSuccess) toast.success(t('toast.settingsSaved'))
      return saved
    } catch (cause) {
      if (version === versionRef.current) {
        draftRef.current = previous
        setDraft(previous)
        onRollback?.()
      }
      const msg = errorText(cause)
      setError(msg)
      toast.error(msg)
      return undefined
    } finally {
      if (version === versionRef.current) {
        setSaving(false)
      }
    }
  }

  return { draft, saving, savedNotice, setSavedNotice, error, setError, update }
}
