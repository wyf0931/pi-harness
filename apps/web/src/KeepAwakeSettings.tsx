import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { KeepAwakeSettings } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { FieldHelp } from './control-ui.tsx'
import { getKeepAwakeStatus, setKeepAwake, useDesktopApp } from './desktop.ts'
import type { KeepAwakeStatus } from './desktop.ts'
import { useI18n } from './i18n/index.ts'
import { useOptimisticSetting } from './useOptimisticSetting.ts'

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
  const desktop = useDesktopApp()
  const headingId = useId()
  const hintId = useId()
  const [runtimeStatus, setRuntimeStatus] = useState<KeepAwakeStatus | null>(null)
  const [statusError, setStatusError] = useState(false)
  const previousRuntimeRef = useRef<KeepAwakeStatus | null>(null)

  const refreshStatus = useCallback(async () => {
    if (hostPlatform !== 'darwin' || !desktop) {
      setRuntimeStatus(null)
      setStatusError(false)
      return
    }
    setStatusError(false)
    try {
      setRuntimeStatus(await getKeepAwakeStatus())
    } catch {
      setStatusError(true)
    }
  }, [desktop, hostPlatform])

  useEffect(() => {
    void refreshStatus()
  }, [refreshStatus])

  const { draft, saving: busy, error, update } = useOptimisticSetting<KeepAwakeSettings>({
    value: settings,
    persist: async next => {
      previousRuntimeRef.current = runtimeStatus
      const saved = await api.setKeepAwakeSettings(next)
      if (desktop) {
        const applied = await setKeepAwake(saved.enabled)
        setRuntimeStatus(applied)
        setStatusError(false)
      }
      return saved
    },
    onSaved: onChange,
    onRollback: () => setRuntimeStatus(previousRuntimeRef.current),
  })

  if (hostPlatform !== 'darwin') return null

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
          onChange={event => void update({ enabled: event.target.checked })}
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
    {statusError && (
      <div className="keep-awake-toggle-bar" role="status">
        <span className="control-muted">{t('settings.keepAwake.statusLoadError')}</span>
        <button className="btn btn-ghost btn-xs" type="button" onClick={() => void refreshStatus()}>
          {t('common.retry')}
        </button>
      </div>
    )}
    {error && <p role="alert">{error}</p>}
  </section>
}
