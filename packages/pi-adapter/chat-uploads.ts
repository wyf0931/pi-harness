import { createHash } from 'node:crypto'
import type { EntryRecord } from '@earendil-works/pi-durable'
import type { ChatUpload } from '../protocol/index.ts'
import { artifactFormat } from './artifacts.ts'
import { ChatUploadEntry } from './runs.ts'

export const imageExtensions = new Map([['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/gif', 'gif'], ['image/webp', 'webp']])
const decoder = new TextDecoder('utf-8', { fatal: true })
const maxModelFileText = 8_000

export function imageMime(bytes: Buffer) {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png'
  if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg'
  if (/^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))) return 'image/gif'
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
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

export type UploadContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }

export function uploadBlocks(files: ChatUpload[]): UploadContentBlock[] {
  return files.flatMap<UploadContentBlock>(file => {
    const described = describeUpload(file)
    if (described.kind === 'image' && described.mime) {
      return [
        { type: 'text', text: 'Attached image ' + JSON.stringify(file.name) + '.' },
        { type: 'image', data: file.data, mimeType: described.mime },
      ]
    }
    const excerpt = described.text?.slice(0, maxModelFileText)
    return [{
      type: 'text' as const,
      text: 'Attached file ' + JSON.stringify(file.name) +
        (described.text === undefined ? ' (content unavailable to the model).' :
          (described.text.length > maxModelFileText ? ' (excerpt):\n' : ':\n') + excerpt),
    }]
  })
}

export function uploadContext(files: ChatUpload[]) {
  return files.map(file => {
    const { text } = describeUpload(file)
    const excerpt = text?.slice(0, maxModelFileText)
    return 'Attached file ' + JSON.stringify(file.name) +
      (text === undefined ? ' (content unavailable to the model).' :
        (text.length > maxModelFileText ? ' (excerpt):\n' : ':\n') + excerpt)
  })
}
