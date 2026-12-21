import { useEffect, useState } from 'react'
import type { FileRevealTarget } from '../../../packages/protocol/index.ts'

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

export async function revealInFinder(target: FileRevealTarget) {
  const invoke = internals()?.invoke
  if (typeof invoke !== 'function') throw new Error('Opening folders is only available in the Omatelier desktop app.')
  await invoke('reveal_path', { root: target.root, path: target.path })
}
