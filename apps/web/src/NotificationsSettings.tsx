import { useCallback, useEffect, useId, useState } from 'react'
import { Bell, BellOff, ExternalLink, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react'
import type { NotificationPermissionState, NotificationSettings } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import {
  getNotificationPermissionStatus,
  openNotificationSettings,
  requestNotificationPermission,
  sendDesktopNotification,
  useDesktopApp,
} from './desktop.ts'
import { errorText } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import { useToast } from './Toast.tsx'

export function NotificationsSettingsSection({
  settings,
  onChange,
}: {
  settings: NotificationSettings
  onChange: (next: NotificationSettings) => void
}) {
  const { t } = useI18n()
  const toast = useToast()
  const desktop = useDesktopApp()
  const headingId = useId()
  const [draft, setDraft] = useState<NotificationSettings>(settings)
  const [permission, setPermission] = useState<NotificationPermissionState>(desktop ? 'notDetermined' : 'unsupported')
  const [saving, setSaving] = useState(false)
  const [permissionBusy, setPermissionBusy] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testStatus, setTestStatus] = useState('')
  const [error, setError] = useState('')
  const [savedNotice, setSavedNotice] = useState(false)

  useEffect(() => {
    setDraft(settings)
  }, [settings])

  const refreshPermission = useCallback(async () => {
    if (!desktop) {
      setPermission('unsupported')
      return
    }
    setPermission(await getNotificationPermissionStatus())
  }, [desktop])

  useEffect(() => {
    void refreshPermission()
    if (!desktop) return
    const onFocus = () => { void refreshPermission() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [desktop, refreshPermission])

  async function updateSettings(patch: Partial<NotificationSettings>) {
    const previous = draft
    const next: NotificationSettings = { ...draft, ...patch }
    setDraft(next)
    setSaving(true)
    setTestStatus('')
    setSavedNotice(false)
    setError('')
    try {
      const saved = await api.setNotificationSettings(next)
      setDraft(saved)
      onChange(saved)
      setSavedNotice(true)
      toast.success(t('toast.settingsSaved'))
      if (desktop && patch.enabled === true && permission === 'notDetermined') {
        const result = await requestNotificationPermission()
        setPermission(result)
      }
    } catch (cause) {
      setDraft(previous)
      const msg = errorText(cause)
      setError(msg)
      toast.error(msg)
    } finally {
      setSaving(false)
    }
  }

  async function handleRequestPermission() {
    setPermissionBusy(true)
    setError('')
    try {
      const result = await requestNotificationPermission()
      setPermission(result)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setPermissionBusy(false)
    }
  }

  async function handleOpenSystemSettings() {
    setError('')
    try {
      await openNotificationSettings()
    } catch (cause) {
      setError(errorText(cause))
    }
  }

  async function handleSendTest() {
    setTesting(true)
    setTestStatus('')
    setError('')
    try {
      const result = await sendDesktopNotification({
        id: `test:${Date.now()}`,
        title: t('settings.notifications.testTitle'),
        body: t('settings.notifications.testBody'),
        sound: draft.sound,
        autoRequestPermission: true,
      })
      await refreshPermission()
      if (result === 'sent') {
        setTestStatus(t('settings.notifications.testSent'))
        toast.success(t('settings.notifications.testSent'))
      } else if (result === 'denied') {
        setTestStatus(t('settings.notifications.permDenied'))
        toast.info(t('settings.notifications.permDenied'))
      } else if (result === 'notDetermined') {
        setTestStatus(t('settings.notifications.permNotDetermined'))
      } else if (result === 'timeout') {
        setError(t('settings.notifications.permTimeout'))
      } else {
        setTestStatus(t('settings.notifications.permUnsupported'))
      }
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setTesting(false)
    }
  }

  const permissionLabel = permission === 'authorized' || permission === 'provisional'
    ? t('settings.notifications.permAuthorized')
    : permission === 'denied'
      ? t('settings.notifications.permDenied')
      : permission === 'notDetermined'
        ? t('settings.notifications.permNotDetermined')
        : permission === 'timeout'
          ? t('settings.notifications.permTimeout')
          : t('settings.notifications.permUnsupported')

  const permissionIcon = permission === 'authorized' || permission === 'provisional'
    ? <ShieldCheck size={16} aria-hidden="true" />
    : permission === 'denied' || permission === 'timeout'
      ? <ShieldAlert size={16} aria-hidden="true" />
      : draft.enabled
        ? <Bell size={16} aria-hidden="true" />
        : <BellOff size={16} aria-hidden="true" />

  return <section className="general-settings notifications-settings" aria-labelledby={headingId}>
    <div className="control-form">
      <h2 id={headingId}>{t('settings.notifications.title')}</h2>
      <p className="control-muted">{t('settings.notifications.description')}</p>
    </div>

    <div className="control-card surface-card notifications-permission-card">
      <div className="control-row">
        <span className="notifications-permission-icon" data-state={permission}>{permissionIcon}</span>
        <div className="grow">
          <div className="notifications-permission-title">{t('settings.notifications.systemStatus')}</div>
          <p className="control-muted">{permissionLabel}</p>
        </div>
        <div className="control-card-actions control-row">
          {desktop && permission === 'notDetermined' && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={permissionBusy || testing}
              onClick={() => void handleRequestPermission()}
            >
              {t('settings.notifications.allowButton')}
            </button>
          )}
          {desktop && (permission === 'authorized' || permission === 'provisional' || permission === 'notDetermined') && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={testing || permissionBusy}
              onClick={() => void handleSendTest()}
            >
              {testing ? t('settings.notifications.testingButton') : t('settings.notifications.testButton')}
            </button>
          )}
          {desktop && (permission === 'denied' || permission === 'authorized' || permission === 'provisional' || permission === 'timeout') && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void handleOpenSystemSettings()}
            >
              <ExternalLink size={14} aria-hidden="true" />
              {t('settings.notifications.openSystemSettings')}
            </button>
          )}
          {desktop && (
            <button
              type="button"
              className="btn btn-ghost icon-button btn-sm"
              aria-label={t('settings.notifications.refreshStatus')}
              title={t('settings.notifications.refreshStatus')}
              onClick={() => void refreshPermission()}
            >
              <RefreshCw size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      {desktop && permission === 'denied' && (
        <p className="control-muted notifications-permission-hint">{t('settings.notifications.deniedFallbackHint')}</p>
      )}
    </div>

    <div className="settings-section-divider" aria-hidden="true" />

    <div className="control-form">
      <label className="aux-toggle-label settings-toggle-row">
        <input
          className="toggle toggle-sm"
          type="checkbox"
          role="switch"
          checked={draft.enabled}
          disabled={saving}
          onChange={event => void updateSettings({ enabled: event.target.checked })}
        />
        <span>{t('settings.notifications.enableAll')}</span>
      </label>
      <p className="control-muted">{t('settings.notifications.enableAllHint')}</p>
    </div>

    <div className="settings-section-divider" aria-hidden="true" />

    <fieldset className="control-form notifications-group" disabled={!draft.enabled || saving}>
      <legend className="notifications-group-legend">{t('settings.notifications.categoriesTitle')}</legend>

      <div className="notifications-option-row">
        <label className="aux-toggle-label settings-toggle-row">
          <input
            className="toggle toggle-sm"
            type="checkbox"
            role="switch"
            checked={draft.taskCompletion}
            onChange={event => void updateSettings({ taskCompletion: event.target.checked })}
          />
          <span>{t('settings.notifications.taskCompletion')}</span>
        </label>
        <p className="control-muted">{t('settings.notifications.taskCompletionHint')}</p>
      </div>

      <div className="notifications-option-row">
        <label className="aux-toggle-label settings-toggle-row">
          <input
            className="toggle toggle-sm"
            type="checkbox"
            role="switch"
            checked={draft.needsAttention}
            onChange={event => void updateSettings({ needsAttention: event.target.checked })}
          />
          <span>{t('settings.notifications.needsAttention')}</span>
        </label>
        <p className="control-muted">{t('settings.notifications.needsAttentionHint')}</p>
      </div>

      <div className="notifications-option-row">
        <label className="aux-toggle-label settings-toggle-row">
          <input
            className="toggle toggle-sm"
            type="checkbox"
            role="switch"
            checked={draft.automation}
            onChange={event => void updateSettings({ automation: event.target.checked })}
          />
          <span>{t('settings.notifications.automation')}</span>
        </label>
        <p className="control-muted">{t('settings.notifications.automationHint')}</p>
      </div>
    </fieldset>

    <div className="settings-section-divider" aria-hidden="true" />

    <fieldset className="control-form notifications-group" disabled={!draft.enabled || saving}>
      <legend className="notifications-group-legend">{t('settings.notifications.deliveryTitle')}</legend>

      <div className="notifications-option-row">
        <label className="aux-toggle-label settings-toggle-row">
          <input
            className="toggle toggle-sm"
            type="checkbox"
            role="switch"
            checked={draft.notifyWhenForeground}
            onChange={event => void updateSettings({ notifyWhenForeground: event.target.checked })}
          />
          <span>{t('settings.notifications.foreground')}</span>
        </label>
        <p className="control-muted">{t('settings.notifications.foregroundHint')}</p>
      </div>

      <div className="notifications-option-row">
        <label className="aux-toggle-label settings-toggle-row">
          <input
            className="toggle toggle-sm"
            type="checkbox"
            role="switch"
            checked={draft.sound}
            onChange={event => void updateSettings({ sound: event.target.checked })}
          />
          <span>{t('settings.notifications.sound')}</span>
        </label>
        <p className="control-muted">{t('settings.notifications.soundHint')}</p>
      </div>
    </fieldset>

    {error && <p role="alert">{error}</p>}
    <div className="control-actions">
      <span role="status">{testStatus || (saving ? t('common.saving') : savedNotice ? t('common.saved') : '')}</span>
    </div>
  </section>
}
