import { useEffect, useState } from 'react'
import type { FileRevealTarget, NotificationPermissionState } from '../../../packages/protocol/index.ts'

export type UpdateChannel = 'stable' | 'beta'
export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'upToDate'
  | 'available'
  | 'downloading'
  | 'verifying'
  | 'ready'
  | 'installing'
  | 'error'

export type UpdateReleaseInfo = {
  version: string
  tagName: string
  name: string
  body: string
  htmlUrl: string
  publishedAt: string | null
  prerelease: boolean
  assetName: string | null
  assetUrl: string | null
  assetSize: number | null
  checksumUrl: string | null
  checksumSource: string | null
}

export type UpdateStateSnapshot = {
  phase: UpdatePhase
  currentVersion: string
  channel: UpdateChannel
  homebrewManaged: boolean
  checkedAt: number | null
  release: UpdateReleaseInfo | null
  downloadedBytes: number
  totalBytes: number
  downloadPath: string | null
  verifiedSha256: string | null
  error: string | null
  errorCode?: string | null
  retryAfterAt?: number | null
  canAutoInstall: boolean
  releasesUrl: string
}

export const UPDATE_STATE_EVENT = 'omatelier:update-state'
export const CHECK_FOR_UPDATES_EVENT = 'omatelier:check-for-updates'
export const NOTIFICATION_CLICK_EVENT = 'omatelier:notification-click'

export type NotificationClickPayload = {
  id: string
  sessionId?: number
  targetPage?: 'automations'
  traceRunId?: string
}

export type DesktopNotificationRequest = {
  id: string
  title: string
  body: string
  sound: boolean
  autoRequestPermission?: boolean
  sessionId?: number
  targetPage?: 'automations'
  traceRunId?: string
}

export type DesktopNotificationSendResult =
  | 'sent'
  | 'denied'
  | 'notDetermined'
  | 'timeout'
  | 'unsupported'
  | 'skipped'

type TauriInternals = {
  invoke?: (command: string, args?: Record<string, unknown>) => Promise<unknown>
}

function internals() {
  return (window as Window & { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__
}

export function isDesktopApp() {
  return document.documentElement.classList.contains('omatelier-desktop') ||
    typeof internals()?.invoke === 'function'
}

export function useDesktopApp() {
  const [desktop, setDesktop] = useState(isDesktopApp)
  useEffect(() => {
    if (desktop) return
    const observer = new MutationObserver(() => {
      if (isDesktopApp()) setDesktop(true)
    })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    if (isDesktopApp()) setDesktop(true)
    return () => observer.disconnect()
  }, [desktop])
  return desktop
}

async function invokeDesktop<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const invoke = internals()?.invoke
  if (typeof invoke !== 'function') {
    throw new Error('This action is only available in the Omatelier desktop app.')
  }
  return await invoke(command, args) as T
}

export async function revealInFinder(target: FileRevealTarget) {
  await invokeDesktop<void>('reveal_path', { root: target.root, path: target.path })
}

export async function getUpdateStatus() {
  return await invokeDesktop<UpdateStateSnapshot>('update_status')
}

export async function checkForUpdates() {
  return await invokeDesktop<UpdateStateSnapshot>('check_for_updates')
}

export async function downloadUpdate() {
  return await invokeDesktop<UpdateStateSnapshot>('download_update')
}

export async function cancelUpdateDownload() {
  return await invokeDesktop<UpdateStateSnapshot>('cancel_update_download')
}

export async function setUpdateChannel(channel: UpdateChannel) {
  return await invokeDesktop<UpdateStateSnapshot>('set_update_channel', { channel })
}

export async function installUpdate(preferOpenDmg = false) {
  return await invokeDesktop<string>('install_update', { preferOpenDmg })
}

export async function openUpdateUrl(url: string) {
  await invokeDesktop<void>('open_update_url', { url })
}

export async function openExternalUrl(url: string) {
  await invokeDesktop<void>('open_external_url', { url })
}

export async function getNotificationPermissionStatus(): Promise<NotificationPermissionState> {
  if (!isDesktopApp()) return 'unsupported'
  try {
    return await invokeDesktop<NotificationPermissionState>('notification_permission_status')
  } catch {
    return 'unsupported'
  }
}

export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  if (!isDesktopApp()) return 'unsupported'
  return await invokeDesktop<NotificationPermissionState>('request_notification_permission')
}

export async function sendDesktopNotification(
  payload: DesktopNotificationRequest,
): Promise<DesktopNotificationSendResult> {
  if (!isDesktopApp()) return 'unsupported'
  return await invokeDesktop<DesktopNotificationSendResult>(
    'send_desktop_notification',
    { payload },
  )
}

export async function openNotificationSettings(): Promise<void> {
  await invokeDesktop<void>('open_notification_settings')
}

export type KeepAwakeStatus = {
  supported: boolean
  enabled: boolean
  active: boolean
}

export async function getKeepAwakeStatus(): Promise<KeepAwakeStatus> {
  if (!isDesktopApp()) return { supported: false, enabled: false, active: false }
  try {
    return await invokeDesktop<KeepAwakeStatus>('keep_awake_status')
  } catch {
    return { supported: false, enabled: false, active: false }
  }
}

export async function setKeepAwake(enabled: boolean): Promise<KeepAwakeStatus> {
  if (!isDesktopApp()) return { supported: false, enabled, active: false }
  return await invokeDesktop<KeepAwakeStatus>('set_keep_awake', { enabled })
}

export function useDesktopUpdates(desktop: boolean) {
  const [state, setState] = useState<UpdateStateSnapshot | null>(null)

  useEffect(() => {
    if (!desktop) return
    let active = true
    void getUpdateStatus()
      .then(snapshot => {
        if (active) setState(snapshot)
      })
      .catch(() => {})

    function onUpdateState(event: Event) {
      const detail = (event as CustomEvent<UpdateStateSnapshot>).detail
      if (detail && active) setState(detail)
    }

    window.addEventListener(UPDATE_STATE_EVENT, onUpdateState)
    return () => {
      active = false
      window.removeEventListener(UPDATE_STATE_EVENT, onUpdateState)
    }
  }, [desktop])

  return [state, setState] as const
}
