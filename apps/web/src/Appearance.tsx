import { Monitor, Moon, Sun } from 'lucide-react'
import { useState } from 'react'

const colorModes = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
] as const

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
    <div className="control-form appearance-controls">
      <fieldset className="appearance-modes">
        <legend>Color mode</legend>
        <div className="appearance-mode-grid">
          {colorModes.map(({ value, label, Icon }) => <button key={value} className="btn btn-ghost appearance-mode"
            type="button" aria-pressed={settings.appearance === value} onClick={() => update({ ...settings, appearance: value })}>
            <Icon size={22} aria-hidden="true" />
            <span>{label}</span>
          </button>)}
        </div>
      </fieldset>
      <label className="appearance-palette">Theme<select className="select" value={settings.theme} onChange={event => update({ ...settings, theme: event.target.value })}>
        <option value="deepseek">DeepSeek Harness</option><option value="warm">Warm canvas</option>
      </select></label>
    </div>
  </section>
}
