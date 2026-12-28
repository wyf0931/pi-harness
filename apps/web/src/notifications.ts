import { useEffect, useRef } from 'react'
import { DEFAULT_NOTIFICATION_SETTINGS } from '../../../packages/protocol/index.ts'
import type { DesktopNotificationEvent, NotificationSettings } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import {
  NOTIFICATION_CLICK_EVENT,
  sendDesktopNotification,
} from './desktop.ts'
import type { NotificationClickPayload } from './desktop.ts'
import type { MessageKey } from './i18n/index.ts'
import type { ToastApi } from './Toast.tsx'

export type NotificationVisibilityState = {
  appFocused: boolean
  viewingSessionId: number | null
}

const MAX_CLIENT_DEDUPE = 500

export function formatNotificationDuration(durationMs?: number): string {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 1_000) return ''
  const totalSeconds = Math.round(durationMs / 1_000)
  if (totalSeconds < 60) return `${totalSeconds}s`
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes < 60) return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const remMinutes = minutes % 60
  return remMinutes > 0 ? `${hours}h ${remMinutes}m` : `${hours}h`
}

export function isCategoryEnabled(
  settings: NotificationSettings,
  event: DesktopNotificationEvent,
): boolean {
  if (!settings.enabled) return false
  if (event.category === 'taskCompletion') return settings.taskCompletion
  if (event.category === 'needsAttention') return settings.needsAttention
  if (event.category === 'automation') return settings.automation
  return false
}

/**
 * Determines whether to dispatch a native macOS system notification.
 * When the app window is actively focused on the same session, OS banners are
 * suppressed by default (unless `notifyWhenForeground` is enabled) so users
 * are not interrupted by duplicate notifications.
 */
export function shouldDeliverSystemNotification(
  settings: NotificationSettings,
  event: DesktopNotificationEvent,
  visibility: NotificationVisibilityState,
  desktop: boolean,
): boolean {
  if (!desktop) return false
  if (!isCategoryEnabled(settings, event)) return false
  if (settings.notifyWhenForeground) return true
  const viewingSameSession = event.sessionId !== undefined && visibility.viewingSessionId === event.sessionId
  if (visibility.appFocused && viewingSameSession) return false
  return true
}

export function shouldShowInAppToast(
  settings: NotificationSettings,
  event: DesktopNotificationEvent,
  visibility: NotificationVisibilityState,
  systemDelivered: boolean,
): boolean {
  if (systemDelivered) return false
  if (!isCategoryEnabled(settings, event)) return false
  const viewingSameSession = event.sessionId !== undefined && visibility.viewingSessionId === event.sessionId
  // Avoid noisy toast when the user is already watching a normal chat reply finish in real time.
  if (
    visibility.appFocused
    && viewingSameSession
    && (event.kind === 'chat_succeeded' || event.kind === 'chat_stopped' || event.kind === 'team_succeeded' || event.kind === 'team_stopped')
  ) {
    return false
  }
  return true
}

export function notificationTitleKey(kind: DesktopNotificationEvent['kind']): MessageKey {
  switch (kind) {
    case 'chat_succeeded': return 'notification.chatSucceeded'
    case 'chat_failed': return 'notification.chatFailed'
    case 'chat_stopped': return 'notification.chatStopped'
    case 'chat_interrupted': return 'notification.chatInterrupted'
    case 'chat_turn_limit': return 'notification.chatTurnLimit'
    case 'team_succeeded': return 'notification.teamSucceeded'
    case 'team_failed': return 'notification.teamFailed'
    case 'team_stopped': return 'notification.teamStopped'
    case 'team_interrupted': return 'notification.teamInterrupted'
    case 'team_turn_limit': return 'notification.teamTurnLimit'
    case 'approval_pending': return 'notification.approvalPending'
    case 'question_pending': return 'notification.questionPending'
    case 'automation_succeeded': return 'notification.automationSucceeded'
    case 'automation_failed': return 'notification.automationFailed'
    case 'automation_interrupted': return 'notification.automationInterrupted'
  }
}

export function notificationReasonKey(reason?: string): MessageKey | undefined {
  switch (reason) {
    case 'workspace-unavailable': return 'notification.reason.workspaceUnavailable'
    case 'profile-unavailable': return 'notification.reason.profileUnavailable'
    case 'dispatch-failed': return 'notification.reason.dispatchFailed'
    case 'model-unavailable': return 'notification.reason.modelUnavailable'
    case 'model-failed': return 'notification.reason.modelFailed'
    case 'turn-limit': return 'notification.reason.turnLimit'
    case 'context-reset': return 'notification.reason.contextReset'
    case 'runtime-failed': return 'notification.reason.runtimeFailed'
    case 'restart': return 'notification.reason.restart'
    case 'no-answer': return 'notification.reason.noAnswer'
    case 'not-admitted': return 'notification.reason.notAdmitted'
    default: return undefined
  }
}

export function formatNotificationText(
  event: DesktopNotificationEvent,
  t: (key: MessageKey, params?: Record<string, string | number>) => string,
): { title: string; body: string; tone: 'success' | 'error' | 'info' } {
  const title = t(notificationTitleKey(event.kind))
  const subject = event.summary || event.title || t('notification.defaultSubject')
  const duration = formatNotificationDuration(event.durationMs)
  const parts = [subject]
  if (event.reason && event.kind !== 'chat_succeeded' && event.kind !== 'team_succeeded' && event.kind !== 'automation_succeeded') {
    const reasonKey = notificationReasonKey(event.reason)
    parts.push(reasonKey ? t(reasonKey) : event.reason)
  }
  if (duration) {
    parts.push(duration)
  }
  const tone: 'success' | 'error' | 'info' =
    event.kind.endsWith('_failed') || event.kind.endsWith('_turn_limit')
      ? 'error'
      : event.kind.endsWith('_succeeded')
        ? 'success'
        : 'info'
  return { title, body: parts.join(' · '), tone }
}

export function useDesktopNotifications({
  settings,
  desktop,
  viewingSessionId,
  toast,
  t,
  onNavigate,
}: {
  settings: NotificationSettings | undefined
  desktop: boolean
  viewingSessionId: number | null
  toast: ToastApi
  t: (key: MessageKey, params?: Record<string, string | number>) => string
  onNavigate: (payload: NotificationClickPayload) => void
}) {
  const settingsRef = useRef<NotificationSettings>(settings ?? DEFAULT_NOTIFICATION_SETTINGS)
  settingsRef.current = settings ?? DEFAULT_NOTIFICATION_SETTINGS

  const viewingRef = useRef<number | null>(viewingSessionId)
  viewingRef.current = viewingSessionId

  const desktopRef = useRef(desktop)
  desktopRef.current = desktop

  const toastRef = useRef(toast)
  toastRef.current = toast

  const tRef = useRef(t)
  tRef.current = t

  const navigateRef = useRef(onNavigate)
  navigateRef.current = onNavigate

  const seenRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    function handleClick(event: Event) {
      const detail = (event as CustomEvent<NotificationClickPayload>).detail
      if (!detail || typeof detail !== 'object') return
      navigateRef.current(detail)
    }
    window.addEventListener(NOTIFICATION_CLICK_EVENT, handleClick)
    return () => window.removeEventListener(NOTIFICATION_CLICK_EVENT, handleClick)
  }, [])

  useEffect(() => {
    const stream = api.notificationEvents()
    stream.onmessage = message => {
      let event: DesktopNotificationEvent
      try {
        event = JSON.parse(message.data) as DesktopNotificationEvent
      } catch {
        return
      }
      if (!event || typeof event.kind !== 'string' || typeof event.dedupeKey !== 'string') return
      const seen = seenRef.current
      if (seen.has(event.dedupeKey)) return
      seen.add(event.dedupeKey)
      if (seen.size > MAX_CLIENT_DEDUPE) {
        const oldest = seen.values().next().value
        if (oldest !== undefined) seen.delete(oldest)
      }

      const activeSettings = settingsRef.current
      const visibility: NotificationVisibilityState = {
        appFocused: document.visibilityState === 'visible' && document.hasFocus(),
        viewingSessionId: viewingRef.current,
      }
      const { title, body, tone } = formatNotificationText(event, tRef.current)
      const trySystem = shouldDeliverSystemNotification(activeSettings, event, visibility, desktopRef.current)

      const fallbackToast = () => {
        if (shouldShowInAppToast(activeSettings, event, visibility, false)) {
          const text = body ? `${title}: ${body}` : title
          if (tone === 'error') toastRef.current.error(text)
          else if (tone === 'success') toastRef.current.success(text)
          else toastRef.current.info(text)
        }
      }

      if (!trySystem) {
        fallbackToast()
        return
      }

      void sendDesktopNotification({
        id: event.dedupeKey,
        title,
        body,
        sound: activeSettings.sound,
        autoRequestPermission: true,
        ...(event.sessionId !== undefined ? { sessionId: event.sessionId } : {}),
        ...(event.targetPage ? { targetPage: event.targetPage } : {}),
        ...(event.traceRunId ? { traceRunId: event.traceRunId } : {}),
      }).then(result => {
        if (result !== 'sent') fallbackToast()
      }).catch(() => {
        fallbackToast()
      })
    }
    return () => stream.close()
  }, [])
}
