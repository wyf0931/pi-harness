import { useState } from 'react'

const defaults = { theme: 'deepseek', appearance: 'system' }
function preferences() {
  try {
    const { theme, appearance } = { ...defaults, ...JSON.parse(localStorage.getItem('ohmyagent.appearance') ?? '{}') }
    return {
      theme: theme === 'warm' ? 'warm' : 'deepseek',
      appearance: appearance === 'light' || appearance === 'dark' ? appearance : 'system',
    }
  } catch { return defaults }
}
export function applyAppearance(settings = preferences()) {
  const root = document.documentElement
  root.dataset.palette = settings.theme
  root.dataset.appearance = settings.appearance
}
export function Appearance() {
  const [settings, setSettings] = useState(preferences)
  function update(next: typeof settings) {
    applyAppearance(next)
    setSettings(next)
    localStorage.setItem('ohmyagent.appearance', JSON.stringify(next))
  }
  return <section className="control-list">
    <div className="control-heading"><h2>Appearance</h2></div>
    <div className="control-card control-form">
      <label>Theme<select className="select" value={settings.theme} onChange={event => update({ ...settings, theme: event.target.value })}>
        <option value="deepseek">DeepSeek Harness</option><option value="warm">Warm canvas</option>
      </select></label>
      <label>Color mode<select className="select" value={settings.appearance} onChange={event => update({ ...settings, appearance: event.target.value })}>
        <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
      </select></label>
    </div>
  </section>
}
