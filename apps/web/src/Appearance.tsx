import { Monitor, Moon, Sun } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { LOCALES, useI18n } from './i18n/index.ts'
import type { Locale } from './i18n/index.ts'
import { DEFAULT_THEME_ID, resolveTheme, themes } from './themes.ts'
import type { ThemeId } from './themes.ts'
import { Select } from './SelectMenu.tsx'

export type ColorMode = 'light' | 'dark' | 'system'

export const colorModes = [
  { value: 'light', labelKey: 'appearance.light', Icon: Sun },
  { value: 'dark', labelKey: 'appearance.dark', Icon: Moon },
  { value: 'system', labelKey: 'appearance.system', Icon: Monitor },
] as const

const fontSizes = {
  contentFontSize: { labelKey: 'appearance.contentFontSize', min: 10, max: 22, default: 14, property: '--content-font-size' },
  codeFontSize: { labelKey: 'appearance.codeFontSize', min: 10, max: 16, default: 11, property: '--code-font-size' },
} as const
const fontRoles = ['contentFontSize', 'codeFontSize'] as const

export type AppearanceSettings = {
  theme: ThemeId
  appearance: ColorMode
  contentFontSize: number
  codeFontSize: number
}

const APPEARANCE_STORAGE_KEY = 'ohmyagent.appearance'

const defaults: AppearanceSettings = {
  theme: DEFAULT_THEME_ID,
  appearance: 'system',
  contentFontSize: fontSizes.contentFontSize.default,
  codeFontSize: fontSizes.codeFontSize.default,
}

function fontSize(role: (typeof fontRoles)[number], value: unknown) {
  const { min, max, default: fallback } = fontSizes[role]
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : fallback
}

function readPreferences(): AppearanceSettings {
  try {
    const stored = JSON.parse(localStorage.getItem(APPEARANCE_STORAGE_KEY) ?? '{}')
    return {
      theme: resolveTheme(stored?.theme),
      appearance: stored?.appearance === 'light' || stored?.appearance === 'dark' ? stored.appearance : 'system',
      contentFontSize: fontSize('contentFontSize', stored?.contentFontSize),
      codeFontSize: fontSize('codeFontSize', stored?.codeFontSize),
    }
  } catch {
    return defaults
  }
}

const appearanceListeners = new Set<() => void>()
let cachedAppearance: AppearanceSettings | undefined

function getAppearanceSnapshot(): AppearanceSettings {
  if (cachedAppearance === undefined) cachedAppearance = readPreferences()
  return cachedAppearance
}

function subscribeAppearance(listener: () => void) {
  appearanceListeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== APPEARANCE_STORAGE_KEY) return
    const next = readPreferences()
    cachedAppearance = next
    applyAppearance(next)
    listener()
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage)
  }
  return () => {
    appearanceListeners.delete(listener)
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage)
    }
  }
}

export function applyAppearance(settings = getAppearanceSnapshot()) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.dataset.palette = settings.theme
  root.dataset.appearance = settings.appearance
  for (const role of fontRoles) root.style.setProperty(fontSizes[role].property, settings[role] + 'px')
}

export function updateAppearance(patch: Partial<AppearanceSettings>) {
  const current = getAppearanceSnapshot()
  const next: AppearanceSettings = {
    theme: patch.theme !== undefined ? resolveTheme(patch.theme) : current.theme,
    appearance: patch.appearance !== undefined ? patch.appearance : current.appearance,
    contentFontSize: patch.contentFontSize !== undefined ? fontSize('contentFontSize', patch.contentFontSize) : current.contentFontSize,
    codeFontSize: patch.codeFontSize !== undefined ? fontSize('codeFontSize', patch.codeFontSize) : current.codeFontSize,
  }
  cachedAppearance = next
  applyAppearance(next)
  try {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage write failures in restricted browsing modes.
  }
  for (const listener of appearanceListeners) listener()
}

export function useAppearance() {
  const settings = useSyncExternalStore(subscribeAppearance, getAppearanceSnapshot, () => defaults)
  return [settings, updateAppearance] as const
}

const darkSchemeMedia = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-color-scheme: dark)')
  : undefined

function getSystemColorScheme(): 'light' | 'dark' {
  return darkSchemeMedia?.matches ? 'dark' : 'light'
}

function subscribeSystemColorScheme(listener: () => void) {
  if (!darkSchemeMedia) return () => {}
  darkSchemeMedia.addEventListener('change', listener)
  return () => darkSchemeMedia.removeEventListener('change', listener)
}

export function useSystemColorScheme(): 'light' | 'dark' {
  return useSyncExternalStore(subscribeSystemColorScheme, getSystemColorScheme, () => 'light')
}

export function ColorModeQuickSwitch() {
  const [settings, update] = useAppearance()
  const systemScheme = useSystemColorScheme()
  const { t } = useI18n()

  function modeLabel(value: ColorMode) {
    if (value === 'system') {
      const resolved = systemScheme === 'dark' ? t('appearance.dark') : t('appearance.light')
      return t('appearance.systemResolved', { mode: resolved })
    }
    return value === 'dark' ? t('appearance.dark') : t('appearance.light')
  }

  return <div className="sidebar-color-modes" role="group" aria-label={t('appearance.quickSwitchGroup')} data-system-resolved={systemScheme}>
    {colorModes.map(({ value, Icon }) => {
      const active = settings.appearance === value
      const label = modeLabel(value)
      const tip = active ? t('appearance.quickSwitchCurrent', { mode: label }) : t('appearance.quickSwitchTo', { mode: label })
      return <button key={value} className="btn btn-ghost icon-button sidebar-color-mode" type="button"
        data-mode={value} aria-pressed={active} aria-label={tip} title={tip}
        onClick={() => update({ appearance: value })}>
        <Icon size={14} aria-hidden="true" />
      </button>
    })}
  </div>
}

export function LanguagePreference() {
  const { locale, setLocale, t } = useI18n()
  return <section className="control-list">
    <div className="control-heading"><h2>{t('appearance.language')}</h2></div>
    <div className="control-form appearance-controls">
      <p className="control-muted">{t('appearance.languageDescription')}</p>
      <div className="control-form-field appearance-palette">
        <span className="control-form-label">{t('appearance.language')}</span>
        <Select ariaLabel={t('appearance.language')} value={locale} onChange={value => setLocale(value as Locale)}>
          {LOCALES.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
        </Select>
      </div>
    </div>
  </section>
}

export function Appearance() {
  const [settings, update] = useAppearance()
  const systemScheme = useSystemColorScheme()
  const { t } = useI18n()
  return <section className="control-list">
    <div className="control-heading"><h2>{t('appearance.title')}</h2></div>
    <div className="control-form appearance-controls">
      <fieldset className="appearance-modes">
        <legend>{t('appearance.colorMode')}</legend>
        <div className="appearance-mode-grid">
          {colorModes.map(({ value, labelKey, Icon }) => {
            const label = t(labelKey)
            const systemTip = value === 'system'
              ? t('appearance.systemResolved', { mode: systemScheme === 'dark' ? t('appearance.dark') : t('appearance.light') })
              : undefined
            return <button key={value} className="btn btn-ghost appearance-mode"
              type="button" aria-pressed={settings.appearance === value} title={systemTip}
              onClick={() => update({ appearance: value })}>
              <Icon size={22} aria-hidden="true" />
              <span>{label}</span>
            </button>
          })}
        </div>
      </fieldset>
      <div className="control-form-field appearance-palette">
        <span className="control-form-label">{t('appearance.theme')}</span>
        <Select ariaLabel={t('appearance.theme')} value={settings.theme} onChange={value => update({ theme: resolveTheme(value) })}>
          {themes.map(theme => <option key={theme.id} value={theme.id}>{theme.label}</option>)}
        </Select>
      </div>
      <fieldset className="appearance-fonts">
        <legend>{t('appearance.fontSizes')}</legend>
        <div className="appearance-font-sliders">
          {fontRoles.map(role => {
            const { labelKey, min, max } = fontSizes[role]
            const value = settings[role]
            return <label key={role}>
              <span className="appearance-font-caption">
                <span>{t(labelKey)}</span>
                <span className="appearance-font-value" aria-hidden="true">{t('appearance.pixelsValue', { value })}</span>
              </span>
              <input className="range range-sm" type="range" min={min} max={max} step={1}
                value={value} aria-valuetext={t('appearance.pixelsAria', { value })}
                onChange={event => update({ [role]: fontSize(role, event.currentTarget.valueAsNumber) })} />
            </label>
          })}
        </div>
      </fieldset>
    </div>
  </section>
}
