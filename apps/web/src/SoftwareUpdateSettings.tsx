import { useEffect, useId, useRef, useState } from 'react'
import { ArrowDownToLine, CheckCircle2, Copy, ExternalLink, RefreshCw, RotateCw, ShieldCheck, TriangleAlert } from 'lucide-react'
import {
  cancelUpdateDownload,
  checkForUpdates,
  downloadUpdate,
  installUpdate,
  openUpdateUrl,
  setUpdateChannel,
  useDesktopApp,
  useDesktopUpdates,
} from './desktop.ts'
import type { UpdateChannel, UpdateStateSnapshot } from './desktop.ts'
import { useI18n } from './i18n/index.ts'
import { Select } from './SelectMenu.tsx'
import { errorText } from './control-ui.tsx'

function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx += 1
  }
  return `${value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`
}

function formatCheckedAt(timestamp: number | null, locale: string) {
  if (!timestamp) return ''
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    month: 'short',
    day: 'numeric',
  }).format(new Date(timestamp * 1000))
}

function formatRetryTime(timestamp: number | null | undefined, locale: string) {
  if (!timestamp) return ''
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestamp * 1000))
}

function formatPublishedDate(value: string | null, locale: string) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date)
}

export function SoftwareUpdateSettings({
  activeSessionsCount = 0,
  focusNonce = 0,
}: {
  activeSessionsCount?: number
  focusNonce?: number
}) {
  const desktop = useDesktopApp()
  const { t, locale } = useI18n()
  const [state, setState] = useDesktopUpdates(desktop)
  const [busyAction, setBusyAction] = useState(false)
  const [actionError, setActionError] = useState('')
  const [copiedBrew, setCopiedBrew] = useState(false)
  const [confirmRestart, setConfirmRestart] = useState(false)
  const sectionRef = useRef<HTMLElement>(null)
  const headingId = useId()
  const hintId = useId()

  useEffect(() => {
    if (!focusNonce) return
    sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [focusNonce])

  useEffect(() => {
    if (state?.phase !== 'ready') setConfirmRestart(false)
  }, [state?.phase])

  if (!desktop) return null

  const current: UpdateStateSnapshot | null = state
  const phase = current?.phase ?? 'idle'
  const release = current?.release ?? null
  const isChecking = phase === 'checking'
  const isDownloading = phase === 'downloading'
  const isVerifying = phase === 'verifying'
  const isInstalling = phase === 'installing'
  const isBusy = busyAction || isChecking || isDownloading || isVerifying || isInstalling

  const downloaded = current?.downloadedBytes ?? 0
  const total = current?.totalBytes || release?.assetSize || 0
  const progress = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 0
  const lastCheckedText = formatCheckedAt(current?.checkedAt ?? null, locale)
  const publishedText = formatPublishedDate(release?.publishedAt ?? null, locale)

  async function handleCheck() {
    setActionError('')
    setBusyAction(true)
    try {
      setState(await checkForUpdates())
    } catch (cause) {
      setActionError(errorText(cause))
    } finally {
      setBusyAction(false)
    }
  }

  async function handleChannel(next: string) {
    const channel: UpdateChannel = next === 'beta' ? 'beta' : 'stable'
    setActionError('')
    try {
      setState(await setUpdateChannel(channel))
    } catch (cause) {
      setActionError(errorText(cause))
    }
  }

  async function handleDownload() {
    setActionError('')
    setBusyAction(true)
    try {
      setState(await downloadUpdate())
    } catch (cause) {
      setActionError(errorText(cause))
    } finally {
      setBusyAction(false)
    }
  }

  async function handleCancelDownload() {
    setActionError('')
    try {
      setState(await cancelUpdateDownload())
    } catch (cause) {
      setActionError(errorText(cause))
    }
  }

  async function handleInstall(preferOpenDmg = false) {
    if (!preferOpenDmg && activeSessionsCount > 0 && !confirmRestart) {
      setConfirmRestart(true)
      return
    }
    setActionError('')
    setConfirmRestart(false)
    setBusyAction(true)
    try {
      await installUpdate(preferOpenDmg)
    } catch (cause) {
      setActionError(errorText(cause))
    } finally {
      setBusyAction(false)
    }
  }

  async function handleOpenUrl(url: string) {
    setActionError('')
    try {
      await openUpdateUrl(url)
    } catch (cause) {
      setActionError(errorText(cause))
    }
  }

  async function handleCopyBrew() {
    try {
      await navigator.clipboard.writeText('brew upgrade --cask omatelier')
      setCopiedBrew(true)
      window.setTimeout(() => setCopiedBrew(false), 1800)
    } catch {
      setActionError(t('update.copyFailed'))
    }
  }

  const [nowSecs, setNowSecs] = useState(() => Math.floor(Date.now() / 1000))
  const retryAfterAt = current?.retryAfterAt ?? null
  const isRateLimitCooldown = phase === 'error' && current?.errorCode === 'rate_limit' && retryAfterAt !== null && retryAfterAt > nowSecs

  useEffect(() => {
    if (!isRateLimitCooldown || !retryAfterAt) return
    const delayMs = Math.max(1000, Math.min(60_000, (retryAfterAt - Math.floor(Date.now() / 1000)) * 1000 + 250))
    const timer = window.setTimeout(() => setNowSecs(Math.floor(Date.now() / 1000)), delayMs)
    return () => window.clearTimeout(timer)
  }, [isRateLimitCooldown, retryAfterAt])

  const localizedError = phase === 'error'
    ? current?.errorCode === 'rate_limit'
      ? (retryAfterAt
        ? t('update.errorRateLimitedAt', { time: formatRetryTime(retryAfterAt, locale) })
        : t('update.errorRateLimited'))
      : current?.errorCode === 'timeout'
        ? t('update.errorTimeout')
        : current?.errorCode === 'network'
          ? t('update.errorNetwork')
          : current?.errorCode === 'http'
            ? t('update.errorServer')
            : current?.errorCode === 'parse'
              ? t('update.errorParse')
              : (current?.error ?? '')
    : ''
  const displayError = actionError || localizedError

  return <section className="control-form software-update-section" ref={sectionRef} aria-labelledby={headingId}
    data-update-phase={phase}>
    <div className="software-update-heading">
      <div>
        <h3 id={headingId}>{t('update.title')}</h3>
        <p className="control-muted" id={hintId}>{t('update.description')}</p>
      </div>
      <div className="software-update-channel">
        <span className="control-form-label">{t('update.channel')}</span>
        <Select size="sm" ariaLabel={t('update.channel')} value={current?.channel ?? 'stable'}
          disabled={isDownloading || isVerifying || isInstalling}
          onChange={value => void handleChannel(value)}>
          <option value="stable">{t('update.channelStable')}</option>
          <option value="beta">{t('update.channelBeta')}</option>
        </Select>
      </div>
    </div>

    <div className="control-card surface-card software-update-card">
      <div className="software-update-row">
        <div className="software-update-meta">
          <div className="software-update-status-line">
            {phase === 'upToDate' && <CheckCircle2 size={16} className="software-update-icon is-ok" aria-hidden="true" />}
            {phase === 'ready' && <ShieldCheck size={16} className="software-update-icon is-ok" aria-hidden="true" />}
            {phase === 'error' && <TriangleAlert size={16} className="software-update-icon is-warn" aria-hidden="true" />}
            {(isChecking || isVerifying || isInstalling) && <span className="loading loading-spinner loading-xs" aria-hidden="true" />}
            <strong className="software-update-state-title">
              {phase === 'checking' ? t('update.checking')
                : phase === 'upToDate' ? t('update.upToDate')
                  : phase === 'available' ? t('update.availableTitle', { version: release?.version ?? '' })
                    : phase === 'downloading' ? t('update.downloadingTitle', { version: release?.version ?? '' })
                      : phase === 'verifying' ? t('update.verifying')
                        : phase === 'ready' ? t('update.readyTitle', { version: release?.version ?? '' })
                          : phase === 'installing' ? t('update.installing')
                            : phase === 'error' ? t('update.errorTitle')
                              : t('update.currentVersionLabel', { version: current?.currentVersion ?? '' })}
            </strong>
            {current?.currentVersion && <span className="software-update-version-pill">
              v{current.currentVersion}
            </span>}
          </div>
          <p className="control-muted software-update-subtext">
            {phase === 'upToDate' && lastCheckedText
              ? t('update.lastChecked', { time: lastCheckedText })
              : phase === 'available' && release
                ? [
                  t('update.currentToNext', { current: current?.currentVersion ?? '', next: release.version }),
                  publishedText,
                  release.assetSize ? formatBytes(release.assetSize) : '',
                ].filter(Boolean).join(' · ')
                : phase === 'downloading'
                  ? (total > 0
                    ? `${formatBytes(downloaded)} / ${formatBytes(total)} (${progress}%)`
                    : formatBytes(downloaded))
                  : phase === 'ready' && current?.verifiedSha256
                    ? t('update.verifiedSha', { sha: current.verifiedSha256.slice(0, 12) })
                    : lastCheckedText
                      ? t('update.lastChecked', { time: lastCheckedText })
                      : t('update.readyToCheck')}
          </p>
        </div>

        <div className="software-update-actions">
          {(phase === 'idle' || phase === 'upToDate' || phase === 'error') && (
            <button className="btn btn-primary btn-sm" type="button" disabled={isBusy || isRateLimitCooldown} onClick={() => void handleCheck()}>
              <RefreshCw size={14} aria-hidden="true" />
              {phase === 'error' ? t('common.retry') : t('update.checkNow')}
            </button>
          )}
          {phase === 'error' && current?.releasesUrl && (
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => void handleOpenUrl(current.releasesUrl)}>
              <ExternalLink size={14} aria-hidden="true" />
              {t('update.openReleases')}
            </button>
          )}
          {phase === 'checking' && (
            <button className="btn btn-sm" type="button" disabled>{t('update.checking')}</button>
          )}
          {phase === 'available' && !current?.homebrewManaged && release?.assetUrl && (
            <button className="btn btn-primary btn-sm" type="button" disabled={isBusy} onClick={() => void handleDownload()}>
              <ArrowDownToLine size={14} aria-hidden="true" />
              {t('update.download')}
            </button>
          )}
          {phase === 'downloading' && (
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => void handleCancelDownload()}>
              {t('common.cancel')}
            </button>
          )}
          {phase === 'ready' && (
            <>
              <button className="btn btn-primary btn-sm" type="button" disabled={isBusy} onClick={() => void handleInstall(false)}>
                <RotateCw size={14} aria-hidden="true" />
                {current?.canAutoInstall ? t('update.installAndRestart') : t('update.openInstaller')}
              </button>
              {current?.canAutoInstall && (
                <button className="btn btn-ghost btn-sm" type="button" disabled={isBusy} onClick={() => void handleInstall(true)}>
                  {t('update.openDmg')}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {phase === 'downloading' && (
        <div className="software-update-progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
          <div className="software-update-progress-bar" style={{ width: `${total > 0 ? progress : 35}%` }} />
        </div>
      )}

      {current?.homebrewManaged && phase === 'available' && (
        <div className="software-update-brew-box">
          <p className="control-muted">{t('update.homebrewHint')}</p>
          <div className="software-update-brew-cmd">
            <code>brew upgrade --cask omatelier</code>
            <button className="btn btn-ghost btn-xs" type="button" onClick={() => void handleCopyBrew()}>
              <Copy size={13} aria-hidden="true" />
              {copiedBrew ? t('common.copied') : t('common.copy')}
            </button>
          </div>
        </div>
      )}

      {confirmRestart && phase === 'ready' && (
        <div className="software-update-warning" role="alert">
          <p>{t('update.activeSessionsWarning', { count: activeSessionsCount })}</p>
          <div className="software-update-warning-actions">
            <button className="btn btn-ghost btn-xs" type="button" onClick={() => setConfirmRestart(false)}>
              {t('common.cancel')}
            </button>
            <button className="btn btn-primary btn-xs" type="button" onClick={() => void handleInstall(false)}>
              {t('update.confirmRestart')}
            </button>
          </div>
        </div>
      )}

      {displayError && <p className="software-update-error" role="alert">{displayError}</p>}

      {release && (release.body.trim() || release.htmlUrl) && phase !== 'upToDate' && (
        <div className="software-update-notes-footer">
          {release.body.trim() && (
            <details className="software-update-notes">
              <summary>{t('update.releaseNotes')}</summary>
              <pre>{release.body.trim()}</pre>
            </details>
          )}
          <button className="btn btn-ghost btn-xs software-update-link" type="button"
            onClick={() => void handleOpenUrl(release.htmlUrl || current?.releasesUrl || '')}>
            <ExternalLink size={13} aria-hidden="true" />
            {t('update.viewOnGitHub')}
          </button>
        </div>
      )}
    </div>
  </section>
}
