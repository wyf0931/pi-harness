import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const schema = JSON.parse(readFileSync(resolve(root, 'scripts/theme-schema.json'), 'utf8'))
const themesSource = readFileSync(resolve(root, 'apps/web/src/themes.ts'), 'utf8')
const stylesSource = readFileSync(resolve(root, 'apps/web/src/styles.css'), 'utf8')

const errors = []

function parseRegisteredThemes(source) {
  const arrayMatch = /export const themes = \[([\s\S]*?)\] as const/.exec(source)
  if (!arrayMatch) {
    errors.push('Could not locate `export const themes = [...] as const` in apps/web/src/themes.ts')
    return { items: [], defaultId: null }
  }
  const items = []
  for (const match of arrayMatch[1].matchAll(/\{\s*id:\s*'([^']+)',\s*label:\s*'([^']+)'\s*\}/g)) {
    items.push({ id: match[1], label: match[2] })
  }
  const defaultMatch = /export const DEFAULT_THEME_ID:\s*ThemeId\s*=\s*'([^']+)'/.exec(source)
  return { items, defaultId: defaultMatch?.[1] ?? null }
}

function parsePaletteBlocks(css) {
  const blocks = new Map()
  for (const match of css.matchAll(/:root\[data-palette="([^"]+)"\]\s*\{([\s\S]*?)\}/g)) {
    const [, id, body] = match
    if (blocks.has(id)) errors.push(`Duplicate CSS block for :root[data-palette="${id}"]`)
    const declarations = new Map()
    for (const rawLine of body.split(';')) {
      const line = rawLine.replace(/\/\*[\s\S]*?\*\//g, '').trim()
      if (!line) continue
      const colon = line.indexOf(':')
      if (colon === -1) {
        errors.push(`[${id}] Invalid CSS declaration: "${line}"`)
        continue
      }
      const prop = line.slice(0, colon).trim()
      const value = line.slice(colon + 1).trim()
      if (declarations.has(prop)) errors.push(`[${id}] Duplicate CSS property "${prop}"`)
      declarations.set(prop, value)
    }
    blocks.set(id, declarations)
  }
  return blocks
}

function splitLightDark(value) {
  const match = /^light-dark\((.+)\)$/.exec(value)
  if (!match) return { isLightDark: false, light: value, dark: value }
  const inner = match[1]
  let depth = 0
  let splitIndex = -1
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]
    if (ch === '(') depth += 1
    else if (ch === ')') depth -= 1
    else if (ch === ',' && depth === 0) {
      splitIndex = i
      break
    }
  }
  if (splitIndex === -1) return null
  return {
    isLightDark: true,
    light: inner.slice(0, splitIndex).trim(),
    dark: inner.slice(splitIndex + 1).trim(),
  }
}

function parseSolidColor(token) {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(token)
  if (hex) {
    const digits = hex[1]
    if (digits.length === 3) {
      return [
        parseInt(digits[0] + digits[0], 16),
        parseInt(digits[1] + digits[1], 16),
        parseInt(digits[2] + digits[2], 16),
      ]
    }
    return [
      parseInt(digits.slice(0, 2), 16),
      parseInt(digits.slice(2, 4), 16),
      parseInt(digits.slice(4, 6), 16),
    ]
  }
  const rgb = /^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\)$/.exec(token)
    ?? /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(token)
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
  return null
}

function luminance([r, g, b]) {
  const channel = v => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function contrastRatio(fg, bg) {
  const l1 = luminance(fg)
  const l2 = luminance(bg)
  const [bright, dark] = l1 >= l2 ? [l1, l2] : [l2, l1]
  return (bright + 0.05) / (dark + 0.05)
}

const idRegex = new RegExp(schema.idPattern)
const requiredNames = Object.keys(schema.requiredTokens)
const allowedSet = new Set(requiredNames)

const { items, defaultId } = parseRegisteredThemes(themesSource)
const cssBlocks = parsePaletteBlocks(stylesSource)

if (items.length === 0) errors.push('No themes registered in apps/web/src/themes.ts')

const seenIds = new Set()
const seenLabels = new Set()
for (const { id, label } of items) {
  if (!idRegex.test(id)) errors.push(`Invalid theme id "${id}" (must match ${schema.idPattern})`)
  if (seenIds.has(id)) errors.push(`Duplicate theme id "${id}" in themes.ts`)
  if (seenLabels.has(label)) errors.push(`Duplicate theme label "${label}" in themes.ts`)
  seenIds.add(id)
  seenLabels.add(label)
  if (!cssBlocks.has(id)) errors.push(`Registered theme "${id}" is missing :root[data-palette="${id}"] in apps/web/src/styles.css`)
}

if (!defaultId || !seenIds.has(defaultId)) {
  errors.push(`DEFAULT_THEME_ID ("${defaultId}") is not in registered themes`)
}

for (const id of cssBlocks.keys()) {
  if (!seenIds.has(id)) {
    errors.push(`Orphan CSS block :root[data-palette="${id}"] is not registered in apps/web/src/themes.ts`)
  }
}

for (const { id } of items) {
  const decls = cssBlocks.get(id)
  if (!decls) continue

  for (const prop of decls.keys()) {
    if (!allowedSet.has(prop)) {
      errors.push(`[${id}] Disallowed property "${prop}" inside :root[data-palette="${id}"] (only schema color tokens are permitted)`)
    }
  }

  const parsed = new Map()
  for (const token of requiredNames) {
    const value = decls.get(token)
    if (!value) {
      errors.push(`[${id}] Missing required token "${token}" (${schema.requiredTokens[token].description})`)
      continue
    }
    const split = splitLightDark(value)
    if (!split) {
      errors.push(`[${id}] Malformed light-dark() value for "${token}": ${value}`)
      continue
    }
    if (schema.requiredTokens[token].requireLightDark && !split.isLightDark) {
      errors.push(`[${id}] Token "${token}" must use light-dark(light, dark), got: ${value}`)
    }
    parsed.set(token, split)
  }

  for (const rule of schema.contrastRules) {
    const fg = parsed.get(rule.foreground)
    const bg = parsed.get(rule.background)
    if (!fg || !bg) continue
    for (const mode of ['light', 'dark']) {
      const fgRgb = parseSolidColor(fg[mode])
      const bgRgb = parseSolidColor(bg[mode])
      if (!fgRgb || !bgRgb) {
        errors.push(`[${id}] Could not parse solid color for contrast check ${rule.foreground} (${fg[mode]}) on ${rule.background} (${bg[mode]}) in ${mode} mode`)
        continue
      }
      const ratio = contrastRatio(fgRgb, bgRgb)
      if (ratio < rule.minRatio) {
        errors.push(`[${id}] ${mode} contrast ${rule.foreground} (${fg[mode]}) on ${rule.background} (${bg[mode]}) is ${ratio.toFixed(2)}:1, expected >= ${rule.minRatio}:1`)
      }
    }
  }
}

if (errors.length > 0) {
  console.error(`Theme schema validation failed with ${errors.length} error(s):`)
  for (const err of errors) console.error(`  - ${err}`)
  process.exit(1)
}

console.log(`Theme schema validation passed for ${items.length} theme(s): ${items.map(t => `${t.id} (${t.label})`).join(', ')} (${requiredNames.length} required tokens, ${schema.contrastRules.length} contrast rules each).`)
