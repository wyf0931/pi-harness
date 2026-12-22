const CONTROL_SELECTOR = 'button, a[href], input, select, textarea, summary, [role="button"], [role="tab"], [role="switch"], [tabindex]:not([tabindex="-1"])'

type InputModality = 'keyboard' | 'pointer'

let installed = false
let modality: InputModality = 'keyboard'
let pointerControl: HTMLElement | null = null

function markPointer(event: Event) {
  modality = 'pointer'
  document.documentElement.dataset.inputModality = 'pointer'
  const target = event.target
  pointerControl = target instanceof Element
    ? target.closest<HTMLElement>(CONTROL_SELECTOR)
    : null
}

function markKeyboard() {
  modality = 'keyboard'
  document.documentElement.dataset.inputModality = 'keyboard'
}

/** Track whether the latest user interaction came from a pointer or the keyboard. */
export function installInputModality() {
  if (installed || typeof document === 'undefined') return
  installed = true
  document.addEventListener('pointerdown', markPointer, true)
  document.addEventListener('keydown', markKeyboard, true)
}

/** Element to receive focus after a dialog closes, preferring the control activated by a pointer. */
export function dialogOpener(): HTMLElement | null {
  if (modality === 'pointer' && pointerControl?.isConnected) return pointerControl
  const active = document.activeElement
  if (active instanceof HTMLElement && active.isConnected &&
    active !== document.body && active !== document.documentElement &&
    !active.closest('dialog') && !active.matches('[role="tabpanel"]') &&
    active.matches(CONTROL_SELECTOR)) return active
  if (pointerControl?.isConnected) return pointerControl
  return null
}
