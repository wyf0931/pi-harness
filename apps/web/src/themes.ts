export type ThemeDefinition = {
  id: string
  label: string
}

/**
 * Pluggable color-token theme registry.
 * Each theme maps to a `:root[data-palette="<id>"]` token block in `styles.css`
 * and only overrides color tokens, keeping DeepSeek Harness typography and dimensions intact.
 */
export const themes = [
  { id: 'deepseek', label: 'DeepSeek Harness' },
  { id: 'warm', label: 'Warm canvas' },
  { id: 'meta', label: 'Meta' },
  { id: 'pinterest', label: 'Pinterest' },
] as const satisfies readonly ThemeDefinition[]

export type ThemeId = (typeof themes)[number]['id']

export const DEFAULT_THEME_ID: ThemeId = 'deepseek'

export function resolveTheme(value: unknown): ThemeId {
  return themes.some(theme => theme.id === value) ? (value as ThemeId) : DEFAULT_THEME_ID
}
