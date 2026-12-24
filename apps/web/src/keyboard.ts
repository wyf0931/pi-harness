import type { KeyboardEvent as ReactKeyboardEvent } from 'react'

type KeyboardEventInput = KeyboardEvent | ReactKeyboardEvent<Element>

const composingTargets = new WeakSet<EventTarget>()
const recentCompositionTargets = new WeakSet<EventTarget>()
let installed = false
let guardTimer: number | undefined
let imeSubmitPending = false

function nativeKeyboardEvent(event: KeyboardEventInput): KeyboardEvent {
  const native = (event as { nativeEvent?: KeyboardEvent }).nativeEvent
  return native ?? event as KeyboardEvent
}

type LegacyKeyboardFields = { isComposing?: boolean; keyCode?: number }

function legacyFields(event: KeyboardEventInput): LegacyKeyboardFields {
  // SAFETY: keyCode and isComposing are legacy fields present on native and React keyboard events at runtime.
  return event as unknown as LegacyKeyboardFields
}

function legacyKeyCode(event: KeyboardEventInput): number | undefined {
  const value = legacyFields(event).keyCode
  return typeof value === 'number' ? value : undefined
}

/** Whether a keyboard event belongs to an IME composition session. */
export function isImeComposing(event: KeyboardEventInput): boolean {
  const native = nativeKeyboardEvent(event)
  if (native.isComposing || legacyFields(event).isComposing === true) return true
  // keyCode 229 is the legacy IME-composition signal engines emit without isComposing.
  if (legacyKeyCode(native) === 229 || legacyKeyCode(event) === 229) return true
  if (native.key === 'Process' || event.key === 'Process') return true
  const target = native.target ?? (event as { target?: EventTarget | null }).target
  if (target && typeof target === 'object') {
    if (composingTargets.has(target)) return true
    // Only real browser events can be the WebKit confirming-Enter-after-compositionend case;
    // synthetic events with an explicit normal Enter should still be allowed through.
    if (recentCompositionTargets.has(target) && native.isTrusted) return true
  }
  return false
}

/**
 * Track compositionstart/compositionend on inputs and suppress the implicit form submit
 * some WebKit engines perform for an IME confirmation Enter.
 */
export function installImeCompositionTracking() {
  if (installed || typeof document === 'undefined') return
  installed = true
  document.addEventListener('compositionstart', event => {
    if (event.target) composingTargets.add(event.target)
  }, true)
  document.addEventListener('compositionend', event => {
    const target = event.target
    if (!target) return
    composingTargets.delete(target)
    // WebKit can still deliver the confirming Enter right after compositionend.
    recentCompositionTargets.add(target)
    window.setTimeout(() => recentCompositionTargets.delete(target), 0)
  }, true)
  document.addEventListener('focusout', event => {
    const target = event.target
    if (!target) return
    composingTargets.delete(target)
    recentCompositionTargets.delete(target)
  }, true)
  document.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || !isImeComposing(event)) return
    imeSubmitPending = true
    if (guardTimer !== undefined) window.clearTimeout(guardTimer)
    guardTimer = window.setTimeout(() => {
      imeSubmitPending = false
      guardTimer = undefined
    }, 0)
  }, true)
  document.addEventListener('submit', event => {
    if (!imeSubmitPending) return
    imeSubmitPending = false
    event.preventDefault()
    event.stopPropagation()
  }, true)
}
