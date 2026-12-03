import { useEffect, useRef, useState } from 'react'

const copyConfirmationMs = 3_000

export function useClipboardFeedback() {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle')
  const attempt = useRef(0)
  const reset = useRef<number | undefined>(undefined)

  useEffect(() => () => {
    attempt.current++
    window.clearTimeout(reset.current)
  }, [])

  async function copy(text: string) {
    const current = ++attempt.current
    try {
      await navigator.clipboard.writeText(text)
      if (current !== attempt.current) return
      window.clearTimeout(reset.current)
      setStatus('copied')
      reset.current = window.setTimeout(() => setStatus('idle'), copyConfirmationMs)
    } catch {
      if (current !== attempt.current) return
      window.clearTimeout(reset.current)
      setStatus('failed')
    }
  }

  return { copy, status }
}
