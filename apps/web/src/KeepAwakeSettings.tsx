import { useEffect, useId, useState } from 'react'
import type { KeepAwakeSettings } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { errorText, FieldHelp } from './control-ui.tsx'
import { getKeepAwakeStatus, setKeepAwake, useDesktopApp } from './desktop.ts'
import type { KeepAwakeStatus } from './desktop.ts'
import { useI18n } from './i18n/index.ts'
import { useToast } from './Toast.tsx'

export function KeepAwakeSettingsSection({
  settings,
  hostPlatform,
  onChange,
}: {
  settings: KeepAwakeSettings
  hostPlatform: string
  onChange: (next: KeepAwakeSettings) => void
}) {
  const { t } = useI18n()
  const toast = useToast()
  const desktop = useDesktopApp()
  const headingId = useId()
  const hintId = useId()
  const [draft, setDraft] = useState<KeepAwakeSettings>(settings)
  const [runtimeStatus, setRuntimeStatus] = useState<KeepAwakeStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setDraft(settings)
  }, [settings])

  useEffect(() => {
    if (hostPlatform !== 'darwin' || !desktop) {
      setRuntimeStatus(null)
      return
    }
    let active = true
    void getKeepAwakeStatus()
      .then(status => { if (active) setRuntimeStatus(status) })
      .catch(() => {})
    return () => { active = false }
  }, [desktop, hostPlatform])

  if (hostPlatform !== 'darwin') return null

  async function toggle(nextEnabled: boolean) {
    const previous = draft
    const previousRuntime = runtimeStatus
    const next: KeepAwakeSettings = { enabled: nextEnabled }
    setDraft(next)
    setBusy(true)
    setError('')
    try {
      const saved = await api.setKeepAwakeSettings(next)
      setDraft(saved)
      if (desktop) {
        const applied = await setKeepAwake(saved.enabled)
        setRuntimeStatus(applied)
      }
      onChange(saved)
      toast.success(t('toast.settingsSaved'))
    } catch (cause) {
      setDraft(previous)
      setRuntimeStatus(previousRuntime)
      const msg = errorText(cause)
      setError(msg)
      toast.error(msg)
    } finally {
      setBusy(false)
    }
  }

  const isActive = desktop && runtimeStatus?.active === true
  const hintText = !draft.enabled
    ? t('settings.keepAwake.hintOff')
    : desktop
      ? t('settings.keepAwake.hintActive')
      : t('settings.keepAwake.hintBrowserFallback')

  return <section className="control-form keep-awake-section" aria-labelledby={headingId}>
    <div className="field-label-with-help">
      <h3 id={headingId}>{t('settings.keepAwake.title')}</h3>
      <FieldHelp label={t('settings.keepAwake.helpAria')}>
        <span className="field-help-tooltip-desc">{t('settings.keepAwake.helpDetail')}</span>
      </FieldHelp>
    </div>
    <div className="keep-awake-toggle-bar">
      <label className="aux-toggle-label settings-toggle-row">
        <input
          className="toggle toggle-sm"
          type="checkbox"
          role="switch"
          aria-describedby={hintId}
          checked={draft.enabled}
          disabled={busy}
          onChange={event => void toggle(event.target.checked)}
        />
        <span>{t('settings.keepAwake.toggleLabel')}</span>
      </label>
      {isActive && (
        <span className="keep-awake-status-badge" role="status">
          <span className="keep-awake-status-dot" aria-hidden="true" />
          {t('settings.keepAwake.statusActive')}
        </span>
      )}
    </div>
    <p id={hintId} className="control-muted keep-awake-hint">{hintText}</p>
    {error && <p role="alert">{error}</p>}
  </section>
}
