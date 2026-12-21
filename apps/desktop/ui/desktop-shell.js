(function () {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(location.origin)) return
  const STYLE_ID = 'omatelier-desktop-shell-style'
  const CSS = `
    html.omatelier-desktop .sidebar { padding-top: 46px; }
    html.omatelier-desktop .brand { position: relative; }
    html.omatelier-desktop .brand .collapse-sidebar {
      position: absolute; top: -37px; right: 4px; margin-left: 0;
    }
    @media (min-width: 711px) {
      html.omatelier-desktop .app-shell[data-sidebar-collapsed="true"] .shell-actions {
        left: 88px; top: 9px;
      }
      html.omatelier-desktop .app-shell[data-sidebar-collapsed="true"] :is(.topbar, .control-header) {
        padding-left: 172px;
      }
    }
  `
  function mark(selector, value) {
    for (const el of document.querySelectorAll(selector)) {
      if (el.getAttribute('data-tauri-drag-region') !== value) {
        el.setAttribute('data-tauri-drag-region', value)
      }
    }
  }
  function decorate() {
    const root = document.documentElement
    if (!root) return
    if (!root.classList.contains('omatelier-desktop')) root.classList.add('omatelier-desktop')
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = CSS
      ;(document.head || root).appendChild(style)
    }
    mark('.sidebar', '')
    mark('.brand', 'deep')
    mark('.topbar', 'deep')
    mark('.control-header', 'deep')
  }
  function boot() {
    decorate()
    new MutationObserver(decorate).observe(document.documentElement, {
      childList: true,
      subtree: true,
    })
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true })
  } else {
    boot()
  }
})();
