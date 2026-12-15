import { isMap, parseDocument } from 'yaml'

export type FrontmatterEntry = {
  key: string
  value?: string
  tags?: string[]
}

export type ParsedMarkdown = {
  frontmatter?: {
    entries?: FrontmatterEntry[]
    raw: string
  }
  body: string
}

const FRONTMATTER_BLOCK = /^---[ \t]*\r?\n([\s\S]+?)\r?\n---[ \t]*(?:\r?\n|$)/

function formatScalar(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

function toEntry(key: string, value: unknown): FrontmatterEntry {
  if (Array.isArray(value) && value.length > 0 && value.every(item =>
    typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean')) {
    return { key, tags: value.map(item => String(item)) }
  }
  if (Array.isArray(value) && value.length === 0) return { key, value: '[]' }
  return { key, value: formatScalar(value) }
}

function looksLikeRawYaml(raw: string): boolean {
  const lines = raw.split(/\r?\n/).filter(line => line.trim() !== '' && !line.trimStart().startsWith('#'))
  if (lines.length === 0) return false
  return lines.every(line => /^[ \t]+/.test(line) || /^[A-Za-z0-9_.-]+[ \t]*:/.test(line))
}

export function parseMarkdownFrontmatter(text: string): ParsedMarkdown {
  const clean = text.replace(/^\uFEFF/, '')
  const match = FRONTMATTER_BLOCK.exec(clean)
  if (!match) return { body: clean }

  const raw = match[1]
  const body = clean.slice(match[0].length).replace(/^(?:[ \t]*\r?\n)+/, '')
  const document = parseDocument(raw)

  if (document.errors.length === 0 && isMap(document.contents)) {
    const object = document.toJSON() as Record<string, unknown> | null
    if (object && typeof object === 'object' && !Array.isArray(object)) {
      const entries = Object.entries(object).map(([key, value]) => toEntry(key, value))
      if (entries.length > 0) return { frontmatter: { entries, raw }, body }
    }
  }

  if (looksLikeRawYaml(raw)) {
    return { frontmatter: { raw }, body }
  }

  return { body: clean }
}
