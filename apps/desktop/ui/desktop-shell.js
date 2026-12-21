(function () {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(location.origin)) return
  const STYLE_ID = 'omatelier-desktop-shell-style'
  const FULLSCREEN_CLASS = 'omatelier-desktop-fullscreen'
  const CSS = `
    html.omatelier-desktop .sidebar { padding-top: 46px; }
    html.omatelier-desktop .brand { position: relative; }
    html.omatelier-desktop .brand .collapse-sidebar {
      position: absolute; top: -37px; right: 4px; margin-left: 0;
    }
    @media (min-width: 711px) {
      html.omatelier-desktop .brand .collapse-sidebar {
        left: 80px; right: auto;
      }
      html.omatelier-desktop .app-shell[data-sidebar-collapsed="true"] .shell-actions {
        left: 88px; top: 9px;
      }
      html.omatelier-desktop .app-shell[data-sidebar-collapsed="true"] :is(.topbar, .control-header) {
        padding-left: 172px;
      }
      /* In native fullscreen macOS hides the traffic lights, so drop the reserved gap
         and align both sidebar controls with the left content edge. */
      html.omatelier-desktop.${FULLSCREEN_CLASS} .brand .collapse-sidebar {
        left: 5px;
      }
      html.omatelier-desktop.${FULLSCREEN_CLASS} .app-shell[data-sidebar-collapsed="true"] .shell-actions {
        left: 13px; top: 8px;
      }
      html.omatelier-desktop.${FULLSCREEN_CLASS} .app-shell[data-sidebar-collapsed="true"] :is(.topbar, .control-header) {
        padding-left: 90px;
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
  function setFullscreen(value) {
    const root = document.documentElement
    if (!root) return
    if (root.classList.contains(FULLSCREEN_CLASS) !== Boolean(value)) {
      root.classList.toggle(FULLSCREEN_CLASS, Boolean(value))
    }
  }
  async function syncFullscreen() {
    const internals = window.__TAURI_INTERNALS__
    if (!internals || typeof internals.invoke !== 'function') {
      setFullscreen(false)
      return
    }
    const label = internals.metadata?.currentWindow?.label ?? 'main'
    try {
      setFullscreen(await internals.invoke('plugin:window|is_fullscreen', { label }))
    } catch {
      setFullscreen(false)
    }
  }
  function watchFullscreen() {
    let frame = 0
    const schedule = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        void syncFullscreen()
      })
    }
    window.addEventListener('resize', schedule)
    document.addEventListener('visibilitychange', schedule)
    void syncFullscreen()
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
    watchFullscreen()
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
