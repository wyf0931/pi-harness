import { useEffect, useRef } from 'react'
import type { FocusEvent } from 'react'

/**
 * WebKit does not move focus to a button when it is clicked, so clicking an option inside an open
 * popover blurs the focused element with a null `relatedTarget` before the option's click handler
 * runs. That unmounts the popover and the click is lost. Track the in-flight pointer gesture so the
 * caller keeps the popover mounted until the gesture ends and the option handles its own click.
 */
export function usePointerBlurGuard(open: boolean) {
  const pointerDownInside = useRef(false)
  useEffect(() => {
    if (!open) return
    function release() { pointerDownInside.current = false }
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    return () => {
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      pointerDownInside.current = false
    }
  }, [open])
  return {
    /** Attach to the popover root: a pointer press inside it suppresses the blur close. */
    press() { pointerDownInside.current = true },
    /** True when this blur should close the popover. */
    closes(event: FocusEvent<HTMLElement>) {
      if (event.currentTarget.contains(event.relatedTarget)) return false
      return !pointerDownInside.current
    },
  }
}
