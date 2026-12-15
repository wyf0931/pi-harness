import { Monitor, Moon, Sun } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { DEFAULT_THEME_ID, resolveTheme, themes } from './themes.ts'
import type { ThemeId } from './themes.ts'

export const colorModes = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
] as const

export type ColorMode = (typeof colorModes)[number]['value']

const fontSizes = {
  contentFontSize: { label: 'Content font size', min: 10, max: 22, default: 14, property: '--content-font-size' },
  codeFontSize: { label: 'Code font size', min: 10, max: 16, default: 11, property: '--code-font-size' },
} as const
const fontRoles = ['contentFontSize', 'codeFontSize'] as const

const STORAGE_KEY = 'ohmyagent.appearance'

type AppearanceSettings = {
  theme: ThemeId
  appearance: ColorMode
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
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    return {
      theme: resolveTheme(stored?.theme),
      appearance: stored?.appearance === 'light' || stored?.appearance === 'dark' ? stored.appearance : 'system',
      contentFontSize: fontSize('contentFontSize', stored?.contentFontSize),
      codeFontSize: fontSize('codeFontSize', stored?.codeFontSize),
    }
  } catch { return defaults }
}

let currentSettings: AppearanceSettings | undefined
const appearanceListeners = new Set<() => void>()

function getAppearance(): AppearanceSettings {
  return currentSettings ??= preferences()
}

function subscribeAppearance(listener: () => void) {
  appearanceListeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return
    currentSettings = preferences()
    applyAppearance(currentSettings)
    for (const notify of appearanceListeners) notify()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    appearanceListeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function applyAppearance(settings = getAppearance()) {
  const root = document.documentElement
  root.dataset.palette = settings.theme
  root.dataset.appearance = settings.appearance
  for (const role of fontRoles) root.style.setProperty(fontSizes[role].property, settings[role] + 'px')
}

export function updateAppearance(patch: Partial<AppearanceSettings>) {
  const next = { ...getAppearance(), ...patch }
  currentSettings = next
  applyAppearance(next)
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  for (const listener of appearanceListeners) listener()
}

export function useAppearanceSettings(): AppearanceSettings {
  return useSyncExternalStore(subscribeAppearance, getAppearance)
}

function getSystemColorScheme(): 'light' | 'dark' {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function subscribeSystemColorScheme(listener: () => void) {
  const query = window.matchMedia?.('(prefers-color-scheme: dark)')
  if (!query) return () => {}
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}

function useSystemColorScheme(): 'light' | 'dark' {
  return useSyncExternalStore(subscribeSystemColorScheme, getSystemColorScheme)
}

export function ColorModeSwitch() {
  const settings = useAppearanceSettings()
  const systemScheme = useSystemColorScheme()
  const systemLabel = systemScheme === 'dark' ? 'Dark' : 'Light'
  return <div className="sidebar-color-mode" role="group" aria-label="Color mode">
    {colorModes.map(({ value, label, Icon }) => {
      const active = settings.appearance === value
      const detail = value === 'system' ? `${label} (${systemLabel})` : label
      const tip = active ? `Color mode: ${detail}` : `Switch to ${detail} mode`
      return <button key={value} className="btn btn-ghost sidebar-color-mode-btn" type="button"
        aria-pressed={active} aria-label={tip} title={tip}
        onClick={() => updateAppearance({ appearance: value })}>
        <Icon size={15} aria-hidden="true" />
      </button>
    })}
  </div>
}

export function Appearance() {
  const settings = useAppearanceSettings()
  return <section className="control-list">
    <div className="control-heading"><h2>Appearance</h2></div>
    <div className="control-form appearance-controls">
      <fieldset className="appearance-modes">
        <legend>Color mode</legend>
        <div className="appearance-mode-grid">
          {colorModes.map(({ value, label, Icon }) => <button key={value} className="btn btn-ghost appearance-mode"
            type="button" aria-pressed={settings.appearance === value} onClick={() => updateAppearance({ appearance: value })}>
            <Icon size={22} aria-hidden="true" />
            <span>{label}</span>
          </button>)}
        </div>
      </fieldset>
      <label className="appearance-palette">Theme<select className="select" value={settings.theme} onChange={event => updateAppearance({ theme: resolveTheme(event.target.value) })}>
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
                onChange={event => updateAppearance({ [role]: fontSize(role, event.currentTarget.valueAsNumber) })} />
            </label>
          })}
        </div>
      </fieldset>
    </div>
  </section>
}
