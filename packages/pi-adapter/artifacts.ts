import { constants } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { basename, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { defineExtension, defineTool, hook, ToolTask } from '@earendil-works/pi-durable'
import type { ConversationId, EntryRecord } from '@earendil-works/pi-durable'
import { obj, oneOf, opt, str } from '@earendil-works/pi-schema'
import { parse as parseCsv } from 'csv-parse/sync'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import type { ArtifactFormat, ArtifactKind } from '../protocol/index.ts'
import { redactTextFields, sensitiveField } from './redaction.ts'
import { GeneratedImageEntry } from './runs.ts'
import { TeamArtifactEntry } from './team.ts'

export const maxArtifactPreview = 60_000
const ARTIFACT_FORMATS = ['markdown', 'html', 'svg'] as const
type Publication = {
  source: 'text' | 'file'
  title: string
  text: string
  format?: ArtifactFormat
  path?: string
  excerpt?: boolean
}

function isArtifactFormat(value: unknown): value is ArtifactFormat {
  return value === 'markdown' || value === 'html' || value === 'svg'
}

function publication(
  source: Publication['source'],
  title: string,
  text: string,
  path?: string,
  format?: ArtifactFormat,
): Publication {
  return {
    source,
    title,
    text: source === 'file' ? text.slice(0, maxArtifactPreview) : text,
    ...(format ? { format } : {}),
    ...(path ? { path } : {}),
    ...(source === 'file' && text.length > maxArtifactPreview ? { excerpt: true } : {}),
  }
}

export function artifactExtension(workspacePath: (conversationId: ConversationId) => Promise<string | undefined>) {
  return defineExtension({
    name: 'artifact-library',
    tools: [defineTool({
      name: 'publish_artifact',
      description: 'Publish a named deliverable in the chat Library (markdown, interactive html, or svg). Use this when an output should be kept for reference or rendered in the sandboxed canvas.',
      parameters: obj({
        title: str({ minLength: 1, maxLength: 160 }),
        text: str({ minLength: 1 }),
        format: opt(oneOf(ARTIFACT_FORMATS, {
          description: 'Deliverable format: markdown (default), html, or svg for interactive sandboxed canvas preview.',
        })),
      }),
      execute: async ({ title, text, format }) => {
        if (!title.trim() || !text.trim()) return { isError: true, output: [{ type: 'text', text: 'The artifact needs a title and text.' }] }
        return {
          details: { artifact: publication('text', title.trim(), text, undefined, format) },
          output: [{ type: 'text', text: 'Deliverable published to the Library.' }],
        }
      },
    })],
    hooks: [hook(ToolTask, {
      afterTool: async (call, result, api) => {
        if (call.name !== 'write' || result.isError) return
        const { path, content } = call.arguments
        if (typeof path !== 'string' || typeof content !== 'string') return
        const workspace = await workspacePath(api.conversationId)
        if (!workspace) return
        const written = await workspaceFile(workspace, path)
        if (!written) return
        return { ...result, details: { artifact: publication('file', basename(written), content, relative(workspace, written)) } }
      },
    })],
  })
}

export function artifactFrom(entry: EntryRecord) {
  if (GeneratedImageEntry.is(entry) && entry.data) {
    const { title, at, ...image } = entry.data
    return { source: 'image' as const, title, text: '', createdAt: at, image }
  }
  if (TeamArtifactEntry.is(entry) && entry.data && !entry.data.failed) {
    return { source: 'team' as const, title: entry.data.label, text: entry.data.text, createdAt: entry.data.at }
  }
  const message = entry.model?.[0]
  if (message?.role !== 'toolResult' || message.isError ||
      (message.toolName !== 'write' && message.toolName !== 'publish_artifact')) return
  const details: unknown = message.details
  if (typeof details !== 'object' || !details || !('artifact' in details)) return
  const artifact = details.artifact
  if (typeof artifact !== 'object' || !artifact || !('source' in artifact) || !('title' in artifact) || !('text' in artifact)) return
  if ((artifact.source !== 'text' && artifact.source !== 'file') || typeof artifact.title !== 'string' || typeof artifact.text !== 'string') return
  return {
    source: artifact.source,
    createdAt: message.timestamp,
    title: artifact.title,
    text: artifact.text,
    format: 'format' in artifact && isArtifactFormat(artifact.format) ? artifact.format : undefined,
    path: 'path' in artifact && typeof artifact.path === 'string' ? artifact.path : undefined,
    excerpt: 'excerpt' in artifact && artifact.excerpt === true ? true : undefined,
  } as const
}

async function workspaceFile(workspace: string, path: string) {
  try {
    const candidate = resolve(workspace, path)
    const within = (file: string) => {
      const name = relative(workspace, file)
      return name && !isAbsolute(name) && !name.split(sep).some(part => part.startsWith('.'))
    }
    // Write tools may return absolute paths through a system alias, such as /var on macOS.
    if (!isAbsolute(path) && !within(candidate)) return
    if (await realpath(workspace) !== workspace) return
    const canonical = await realpath(candidate)
    if (within(canonical)) return canonical
  } catch { return undefined }
}

export async function locateArtifactFile(workspace: string, path: string) {
  if (!workspace || isAbsolute(path)) return
  try {
    const root = await realpath(workspace)
    if (root !== workspace) return
    const canonical = await workspaceFile(root, path)
    if (!canonical) return
    const info = await stat(canonical)
    if (!info.isFile() || await workspaceFile(root, path) !== canonical) return
    return { root, path: canonical }
  } catch { return undefined }
}

export async function openArtifactFile(workspace: string, path: string) {
  if (isAbsolute(path)) return
  const canonical = await workspaceFile(workspace, path)
  if (!canonical) return
  try {
    const file = await open(canonical, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    let keep = false
    try {
      const info = await file.stat()
      if (!info.isFile() || await workspaceFile(workspace, path) !== canonical) return
      const current = await stat(canonical)
      if (info.dev !== current.dev || info.ino !== current.ino) return
      keep = true
      return { file, size: info.size }
    } finally {
      if (!keep) await file.close()
    }
  } catch { return undefined }
}

const codeExtensions = new Set('js jsx mjs cjs ts tsx mts cts py rb rs go java kt scala c h cpp hpp cc cs swift php lua sql xml css scss less json jsonc yaml yml toml ini conf sh bash zsh fish ps1 bat dockerfile diff patch r vue svelte'.split(' '))
const plainTextExtensions = new Set('txt text log tsv out err env'.split(' '))
const unsupportedExtensions = new Set('zip xlsx xls xlsm doc docx ppt pptx pdf exe dll so dmg iso bin wasm png jpg jpeg gif webp ico heic avif bmp tif tiff gz tgz bz2 xz tar 7z rar mp3 mp4 mov wav woff woff2 ttf otf db sqlite'.split(' '))

export function looksLikeMarkdown(text: string): boolean {
  const sample = text.replace(/^\uFEFF/, '').slice(0, 16_384)
  if (!sample.trim()) return false
  // YAML frontmatter followed by body or key/value metadata
  if (/^---[ \t]*\r?\n[A-Za-z0-9_.-]+[ \t]*:[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.test(sample)) return true
  // Unambiguous Markdown block or link constructs
  if (/^\s{0,3}#{1,6}[ \t]+\S/m.test(sample)) return true
  if (/^\s{0,3}(?:```|~~~)/m.test(sample)) return true
  if (/^\|.+\|[ \t]*\r?\n\|[\s:|-]+\|[ \t]*$/m.test(sample)) return true
  if (/\[[^\]\r\n]+\]\((?:https?:\/\/|\/)[^)\s]*\)/.test(sample)) return true

  // Combine secondary Markdown cues (lists, blockquotes, emphasis, inline code, horizontal rules)
  let cues = 0
  if (/^\s{0,3}(?:[-*+]|\d+\.)[ \t]+\S/m.test(sample)) cues += 1
  if (/^\s{0,3}>[ \t]+\S/m.test(sample)) cues += 1
  if (/\*\*[^*\r\n]+\*\*/.test(sample)) cues += 1
  if (/`[^`\r\n]+`/.test(sample)) cues += 1
  if (/^\s{0,3}(?:---+|\*\*\*+|___+)[ \t]*$/m.test(sample)) cues += 1
  return cues >= 2
}

export function artifactFormat(
  name: string,
  text: string,
  source?: 'team' | 'text' | 'file' | 'image',
  explicitFormat?: ArtifactFormat,
): { kind: ArtifactKind; mime: string } {
  const extension = extname(name).slice(1).toLowerCase()
  const sample = text.slice(0, 8192)
  // oxlint-disable-next-line eslint/no-control-regex -- Control bytes identify binary snapshots.
  const controls = sample.match(/[\x01-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ufffd]/g)?.length ?? 0
  if (unsupportedExtensions.has(extension) || text.includes('\0') || controls > sample.length * 0.05) {
    return { kind: 'unsupported', mime: 'application/octet-stream' }
  }
  if (explicitFormat === 'html') return { kind: 'html', mime: 'text/html' }
  if (explicitFormat === 'svg') return { kind: 'svg', mime: 'image/svg+xml' }
  if (explicitFormat === 'markdown') return { kind: 'markdown', mime: 'text/markdown' }
  if (['md', 'markdown', 'mdx'].includes(extension)) return { kind: 'markdown', mime: 'text/markdown' }
  if (extension === 'html' || extension === 'htm') return { kind: 'html', mime: 'text/html' }
  if (extension === 'svg') return { kind: 'svg', mime: 'image/svg+xml' }
  if (extension === 'csv') return { kind: 'csv', mime: 'text/csv' }
  if (codeExtensions.has(extension) || basename(name).toLowerCase() === 'dockerfile') {
    return { kind: 'code', mime: extension === 'json' ? 'application/json' : 'text/plain' }
  }
  if (plainTextExtensions.has(extension)) return { kind: 'text', mime: 'text/plain' }
  if (source === 'team' || looksLikeMarkdown(text)) return { kind: 'markdown', mime: 'text/markdown' }
  return { kind: 'text', mime: 'text/plain' }
}

export function redactArtifact(name: string, kind: ArtifactKind, text: string) {
  const extension = extname(name).toLowerCase()
  if (extension === '.json' || extension === '.yaml' || extension === '.yml') {
    const json = extension === '.json'
    let masked = false
    try {
      const input: unknown = json ? JSON.parse(text) : parseYaml(text)
      const redact = (key: string, value: unknown) => {
        if (!sensitiveField.test(key)) return value
        masked = true
        return '***'
      }
      const output = json ? JSON.stringify(input, redact, 2) : stringifyYaml(input, redact)
      return masked ? output : text
    } catch {
      if (sensitiveField.test(text)) return 'Preview withheld because sensitive fields could not be read.'
    }
  }
  if (kind === 'csv') {
    try {
      const [headers, ...rows]: string[][] = parseCsv(text, { bom: true, relax_column_count: true, skip_empty_lines: true })
      if (!headers?.some(column => sensitiveField.test(column))) return text
      return [headers, ...rows.map(row => row.map((value, index) =>
        sensitiveField.test(headers[index] ?? '') ? '***' : value))]
        .map(row => row.map(value => '"' + value.replaceAll('"', '""') + '"').join(',')).join('\n')
    } catch {
      if (sensitiveField.test(text.split(/\r?\n/, 1)[0])) return 'Preview withheld because CSV fields could not be read.'
    }
  }
  return redactTextFields(text)
}
