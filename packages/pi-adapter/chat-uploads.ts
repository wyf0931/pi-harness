import { createHash } from 'node:crypto'
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { EntryRecord } from '@earendil-works/pi-durable'
import type { ChatUpload } from '../protocol/index.ts'
import { artifactFormat } from './artifacts.ts'
import { ChatUploadEntry } from './runs.ts'

export const imageExtensions = new Map([['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/gif', 'gif'], ['image/webp', 'webp']])
const decoder = new TextDecoder('utf-8', { fatal: true })
const maxModelFileText = 8_000
const maxSafeNameLength = 120

const mimeByExtension = new Map<string, string>([
  ['.pdf', 'application/pdf'],
  ['.doc', 'application/msword'],
  ['.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['.xls', 'application/vnd.ms-excel'],
  ['.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['.ppt', 'application/vnd.ms-powerpoint'],
  ['.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ['.zip', 'application/zip'],
  ['.json', 'application/json'],
  ['.csv', 'text/csv'],
  ['.md', 'text/markdown'],
  ['.txt', 'text/plain'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
])

export function imageMime(bytes: Buffer) {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png'
  if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg'
  if (/^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))) return 'image/gif'
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
}

export function uploadMime(name: string, bytes: Buffer, detectedImageMime?: string): string {
  if (detectedImageMime) return detectedImageMime
  if (bytes.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf'
  return mimeByExtension.get(extname(name).toLowerCase()) ?? 'application/octet-stream'
}

export function sanitizeUploadFilename(rawName: string): string {
  const leaf = basename(rawName.replace(/\\/g, '/'))
  const rawExt = extname(leaf)
  const ext = rawExt.length > 1 ? rawExt.replace(/[^a-zA-Z0-9.]/g, '').slice(0, 16) : ''
  const stemRaw = ext ? leaf.slice(0, -rawExt.length) : leaf
  const withoutControls = Array.from(stemRaw, ch => {
    const code = ch.charCodeAt(0)
    return code <= 0x1f || code === 0x7f ? '_' : ch
  }).join('')
  const stem = withoutControls
    .replace(/[<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^[._-]+/, '')
    .replace(/_+/g, '_')
    .slice(0, Math.max(1, maxSafeNameLength - ext.length))
  return (stem || 'attachment') + ext
}

export function uploadedFiles(entry: EntryRecord) {
  if (ChatUploadEntry.is(entry)) return entry.data?.files ?? []
  // Older Durable user messages can carry image bytes without a filename.
  const message = entry.model?.[0]
  if (message?.role !== 'user' || typeof message.content === 'string') return []
  return message.content.flatMap(block => {
    if (block.type !== 'image') return []
    const extension = imageExtensions.get(block.mimeType)
    return extension ? [{ name: 'Attached image.' + extension, data: block.data }] : []
  })
}

export function describeUpload(file: ChatUpload) {
  const bytes = Buffer.from(file.data, 'base64')
  const mime = imageMime(bytes)
  if (mime) return { bytes, kind: 'image' as const, mime }
  let text: string
  try { text = decoder.decode(bytes) }
  catch { return { bytes, kind: 'unsupported' as const } }
  const { kind } = artifactFormat(file.name, text)
  return { bytes, kind, text: kind === 'unsupported' ? undefined : text }
}

export function uploadKey(file: ChatUpload) {
  return JSON.stringify([file.name, createHash('sha256').update(file.data, 'base64').digest('hex')])
}

export function uploadDiskPath(uploadsRoot: string, conversationId: number, file: ChatUpload): string {
  const hash = createHash('sha256').update(file.data, 'base64').digest('hex').slice(0, 8)
  const safeName = sanitizeUploadFilename(file.name)
  return join(uploadsRoot, String(conversationId), `${hash}-${safeName}`)
}

export async function materializeUploads(uploadsRoot: string, conversationId: number, files: ChatUpload[]): Promise<Map<string, string>> {
  const saved = new Map<string, string>()
  if (files.length === 0) return saved
  const dir = join(uploadsRoot, String(conversationId))
  await mkdir(dir, { recursive: true, mode: 0o700 })
  for (const file of files) {
    const key = uploadKey(file)
    const target = uploadDiskPath(uploadsRoot, conversationId, file)
    saved.set(key, target)
    const exists = await stat(target).then(info => info.isFile(), () => false)
    if (exists) continue
    const bytes = Buffer.from(file.data, 'base64')
    const temporary = `${target}.${process.pid}.${Date.now()}.tmp`
    try {
      await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 })
      await rename(temporary, target)
    } finally {
      await rm(temporary, { force: true })
    }
  }
  return saved
}

function formatBinaryNotice(file: ChatUpload, bytes: Buffer, savedPath: string | undefined, mime: string): string {
  const header = `Attached file ${JSON.stringify(file.name)} (${mime}, ${bytes.length} bytes)`
  if (!savedPath) {
    return `${header} (content unavailable to the model).`
  }
  const isPdf = mime === 'application/pdf'
  const toolHint = isPdf
    ? 'Use the exact path above with a document/PDF skill, local PDF parser (via bash), or an authorized OCR tool (note: external cloud OCR sends file content off-device).'
    : 'Use the exact path above with an appropriate document tool, script, or authorized OCR tool.'
  return `${header} saved at: ${savedPath}\nBinary/non-text attachment content is not inlined. ${toolHint} Do not guess other directories or filenames.`
}

export type UploadContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }

export function uploadBlocks(files: ChatUpload[], savedPaths?: ReadonlyMap<string, string>): UploadContentBlock[] {
  return files.flatMap<UploadContentBlock>(file => {
    const described = describeUpload(file)
    const savedPath = savedPaths?.get(uploadKey(file))
    if (described.kind === 'image' && described.mime) {
      const location = savedPath ? ` (${described.mime}, ${described.bytes.length} bytes) saved at: ${savedPath}` : ''
      return [
        { type: 'text', text: `Attached image ${JSON.stringify(file.name)}${location}.` },
        { type: 'image', data: file.data, mimeType: described.mime },
      ]
    }
    if (described.text === undefined) {
      const mime = uploadMime(file.name, described.bytes, described.mime)
      return [{ type: 'text' as const, text: formatBinaryNotice(file, described.bytes, savedPath, mime) }]
    }
    const mime = uploadMime(file.name, described.bytes)
    const location = savedPath ? ` (${mime}, ${described.bytes.length} bytes, saved at: ${savedPath})` : ''
    const excerpt = described.text.slice(0, maxModelFileText)
    const truncated = described.text.length > maxModelFileText
    return [{
      type: 'text' as const,
      text: `Attached file ${JSON.stringify(file.name)}${location}${truncated ? ' (excerpt; read saved path for full file):\n' : ':\n'}${excerpt}`,
    }]
  })
}

export function uploadContext(files: ChatUpload[], savedPaths?: ReadonlyMap<string, string>) {
  return files.map(file => {
    const described = describeUpload(file)
    const savedPath = savedPaths?.get(uploadKey(file))
    const mime = uploadMime(file.name, described.bytes, described.mime)
    if (described.text === undefined) {
      return formatBinaryNotice(file, described.bytes, savedPath, mime)
    }
    const location = savedPath ? ` (${mime}, ${described.bytes.length} bytes, saved at: ${savedPath})` : ''
    const excerpt = described.text.slice(0, maxModelFileText)
    const truncated = described.text.length > maxModelFileText
    return `Attached file ${JSON.stringify(file.name)}${location}${truncated ? ' (excerpt; read saved path for full file):\n' : ':\n'}${excerpt}`
  })
}
