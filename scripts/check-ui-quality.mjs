import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'

const DIALOG_ALLOWLIST = new Set([
  'apps/web/src/control-ui.tsx',
  'apps/web/src/ChatFiles.tsx',
])

function walkFiles(dir, extension, results = []) {
  if (!existsSync(dir)) return results
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name)
    if (entry.isDirectory()) walkFiles(full, extension, results)
    else if (entry.isFile() && entry.name.endsWith(extension)) results.push(full)
  }
  return results
}

function stripTsxComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, match => ' '.repeat(match.length))
}

function stripCssComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, ' '))
}

/**
 * Masks the bodies of `:root { ... }`, `:root[data-palette="..."] { ... }`,
 * and `@plugin "daisyui/theme" { ... }` blocks while preserving line numbers.
 */
function maskAllowedCssTokenBlocks(css) {
  const allowedHeader = /(?::root(?:\[data-palette="[^"]+"\])?|@plugin\s+["']daisyui\/theme["'])\s*\{/g
  const chars = [...css]
  let match
  while ((match = allowedHeader.exec(css)) !== null) {
    let i = match.index + match[0].length
    let depth = 1
    while (i < chars.length && depth > 0) {
      if (chars[i] === '{') depth += 1
      else if (chars[i] === '}') depth -= 1
      if (depth > 0 && chars[i] !== '\n') chars[i] = ' '
      i += 1
    }
    allowedHeader.lastIndex = i
  }
  return chars.join('')
}

function lineNumberAt(text, index) {
  let line = 1
  for (let i = 0; i < index; i += 1) {
    if (text[i] === '\n') line += 1
  }
  return line
}

export function checkUiQuality(rootDir = resolve(import.meta.dirname, '..')) {
  const violations = []
  const webSrc = resolve(rootDir, 'apps/web/src')

  // 1 & 2: Raw <select and <dialog in apps/web/src/**/*.tsx
  const tsxFiles = walkFiles(webSrc, '.tsx')
  for (const file of tsxFiles) {
    const rel = relative(rootDir, file).replaceAll('\\', '/')
    const cleaned = stripTsxComments(readFileSync(file, 'utf8'))

    for (const match of cleaned.matchAll(/<select(?:\s|>|\/)/g)) {
      const line = lineNumberAt(cleaned, match.index)
      violations.push(`${rel}:${line}: Raw <select> is forbidden; use shared Select / SelectMenu`)
    }

    if (!DIALOG_ALLOWLIST.has(rel)) {
      for (const match of cleaned.matchAll(/<dialog(?:\s|>|\/)/g)) {
        const line = lineNumberAt(cleaned, match.index)
        violations.push(`${rel}:${line}: Raw <dialog> is forbidden outside Overlay (control-ui.tsx)`)
      }
    }
  }

  // 3: Raw hex color literals in styles.css and styles/*.css outside token blocks
  const cssFiles = []
  const entryCss = resolve(webSrc, 'styles.css')
  if (existsSync(entryCss)) cssFiles.push(entryCss)
  cssFiles.push(...walkFiles(resolve(webSrc, 'styles'), '.css'))

  for (const file of cssFiles) {
    const rel = relative(rootDir, file).replaceAll('\\', '/')
    const stripped = stripCssComments(readFileSync(file, 'utf8'))
    const masked = maskAllowedCssTokenBlocks(stripped)

    for (const match of masked.matchAll(/#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g)) {
      const line = lineNumberAt(masked, match.index)
      violations.push(`${rel}:${line}: Raw hex color literal "${match[0]}" outside :root / palette / daisyui theme block`)
    }
  }

  return violations
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)
if (isMain) {
  const rootFlagIndex = process.argv.indexOf('--root')
  const targetRoot = rootFlagIndex !== -1 && process.argv[rootFlagIndex + 1]
    ? resolve(process.argv[rootFlagIndex + 1])
    : resolve(import.meta.dirname, '..')
  const violations = checkUiQuality(targetRoot)
  if (violations.length > 0) {
    console.error(`UI quality check failed with ${violations.length} violation(s):`)
    for (const v of violations) console.error(`  - ${v}`)
    process.exit(1)
  }
  console.log('UI quality check passed: 0 raw <select>, 0 unauthorized <dialog>, 0 raw hex literals outside token blocks.')
}
