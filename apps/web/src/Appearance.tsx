import { Monitor, Moon, Sun } from 'lucide-react'
import { useState } from 'react'
import { DEFAULT_THEME_ID, resolveTheme, themes } from './themes.ts'
import type { ThemeId } from './themes.ts'

const colorModes = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
] as const

const fontSizes = {
  contentFontSize: { label: 'Content font size', min: 10, max: 22, default: 14, property: '--content-font-size' },
  codeFontSize: { label: 'Code font size', min: 10, max: 16, default: 11, property: '--code-font-size' },
} as const
const fontRoles = ['contentFontSize', 'codeFontSize'] as const

type AppearanceSettings = {
  theme: ThemeId
  appearance: (typeof colorModes)[number]['value']
  contentFontSize: number
  codeFontSize: number
}

const defaults: AppearanceSettings = {
  theme: DEFAULT_THEME_ID, appearance: 'system',
  contentFontSize: fontSizes.contentFontSize.default, codeFontSize: fontSizes.codeFontSize.default,
}

function fontSize(role: (typeof fontRoles)[number], value: unknown) {
  const { min, max, default: fallback } = fontSizes[role]
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : fallback
}

function preferences(): AppearanceSettings {
  try {
    const stored = JSON.parse(localStorage.getItem('ohmyagent.appearance') ?? '{}')
    return {
      theme: resolveTheme(stored?.theme),
      appearance: stored?.appearance === 'light' || stored?.appearance === 'dark' ? stored.appearance : 'system',
      contentFontSize: fontSize('contentFontSize', stored?.contentFontSize),
      codeFontSize: fontSize('codeFontSize', stored?.codeFontSize),
    }
  } catch { return defaults }
}
export function applyAppearance(settings = preferences()) {
  const root = document.documentElement
  root.dataset.palette = settings.theme
  root.dataset.appearance = settings.appearance
  for (const role of fontRoles) root.style.setProperty(fontSizes[role].property, settings[role] + 'px')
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
      <label className="appearance-palette">Theme<select className="select" value={settings.theme} onChange={event => update({ ...settings, theme: resolveTheme(event.target.value) })}>
        {themes.map(theme => <option key={theme.id} value={theme.id}>{theme.label}</option>)}
      </select></label>
      <fieldset className="appearance-fonts">
        <legend>Font sizes</legend>
        <div className="appearance-font-sliders">
          {fontRoles.map(role => {
            const { label, min, max } = fontSizes[role]
            const value = settings[role]
            return <label key={role}>
              <span className="appearance-font-caption">
                <span>{label}</span>
                <span className="appearance-font-value" aria-hidden="true">{value} px</span>
              </span>
              <input className="range range-sm" type="range" min={min} max={max} step={1}
                value={value} aria-valuetext={value + ' pixels'}
                onChange={event => update({ ...settings, [role]: fontSize(role, event.currentTarget.valueAsNumber) })} />
            </label>
          })}
        </div>
      </fieldset>
    </div>
  </section>
}
