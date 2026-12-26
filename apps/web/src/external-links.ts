import { isDesktopApp, openExternalUrl } from './desktop.ts'

export function parseExternalWebUrl(href: string | undefined): string | undefined {
  if (!href) return undefined
  try {
    const parsed = new URL(href, window.location.href)
    if (parsed.protocol === 'mailto:') return parsed.href
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined
    if (parsed.origin === window.location.origin) return undefined
    return parsed.href
  } catch {
    return undefined
  }
}

export function installExternalLinkHandler() {
  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0) return
    const target = event.target
    if (!(target instanceof Element)) return
    const anchor = target.closest('a[href]')
    if (!(anchor instanceof HTMLAnchorElement)) return
    if (anchor.hasAttribute('download')) return
    const externalUrl = parseExternalWebUrl(anchor.getAttribute('href') ?? anchor.href)
    if (!externalUrl) return

    if (isDesktopApp()) {
      event.preventDefault()
      event.stopPropagation()
      void openExternalUrl(externalUrl).catch(() => {})
      return
    }
    if (!anchor.target || anchor.target === '_self') {
      anchor.target = '_blank'
    }
    const relTokens = new Set((anchor.rel || '').split(/\s+/).filter(Boolean))
    relTokens.add('noopener')
    relTokens.add('noreferrer')
    anchor.rel = [...relTokens].join(' ')
  })
}
