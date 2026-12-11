import { homedir } from 'node:os'
import { extname, join } from 'node:path'

export const DEFAULT_MAX_LINES = 2000
export const DEFAULT_MAX_BYTES = 51_200

export function getAgentDir(): string {
  return process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.pi', 'agent')
}

export function defineTool<T>(tool: T): T {
  return tool
}

export function convertToLlm<T>(messages: T): T {
  return messages
}

export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

export function truncateHead(text: string, options: { maxLines?: number; maxBytes?: number } = {}) {
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const lines = String(text ?? '').split(/\r?\n/)
  const kept: string[] = []
  let bytes = 0
  let truncatedBy: 'lines' | 'bytes' | null = null
  for (const line of lines) {
    const lineBytes = Buffer.byteLength(line) + (kept.length ? 1 : 0)
    if (kept.length >= maxLines) { truncatedBy = 'lines'; break }
    if (bytes + lineBytes > maxBytes) { truncatedBy = 'bytes'; break }
    kept.push(line)
    bytes += lineBytes
  }
  return {
    content: kept.join('\n'),
    truncated: truncatedBy !== null,
    truncatedBy,
    totalLines: lines.length,
    totalBytes: Buffer.byteLength(String(text ?? '')),
    outputLines: kept.length,
    outputBytes: bytes,
    firstLineExceedsLimit: kept.length === 0 && lines.length > 0 && truncatedBy === 'bytes',
    maxLines,
    maxBytes,
  }
}

export function truncateTail(text: string, options: { maxLines?: number; maxBytes?: number } = {}) {
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const lines = String(text ?? '').split(/\r?\n/)
  const kept: string[] = []
  let bytes = 0
  let truncatedBy: 'lines' | 'bytes' | null = null
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]
    const lineBytes = Buffer.byteLength(line) + (kept.length ? 1 : 0)
    if (kept.length >= maxLines) { truncatedBy = 'lines'; break }
    if (bytes + lineBytes > maxBytes) { truncatedBy = 'bytes'; break }
    kept.unshift(line)
    bytes += lineBytes
  }
  return {
    content: kept.join('\n'),
    truncated: truncatedBy !== null,
    truncatedBy,
    totalLines: lines.length,
    totalBytes: Buffer.byteLength(String(text ?? '')),
    outputLines: kept.length,
    outputBytes: bytes,
    lastLinePartial: false,
    maxLines,
    maxBytes,
  }
}

export function keyText(key: string): string {
  return String(key ?? '')
}

export function keyHint(key: string, description: string): string {
  return `${key} ${description}`.trim()
}

export function rawKeyHint(key: string, description: string): string {
  return `${key} ${description}`.trim()
}

export function getLanguageFromPath(filePath: string): string | undefined {
  const ext = extname(filePath).toLowerCase().slice(1)
  return ext || undefined
}

export function highlightCode(code: string): string[] {
  return String(code ?? '').split(/\r?\n/)
}

export function getMarkdownTheme(): Record<string, (text: string) => string> {
  const id = (text: string) => text
  return new Proxy({}, { get: () => id })
}

export function notifyTerminal(_message: string): void {}

export function createReadOnlyTools(): unknown[] {
  return []
}

export class SessionManager {
  static inMemory() {
    return { getEntries: () => [], getBranch: () => [], getSessionId: () => 'in-memory', getLeafId: () => null }
  }
}

export class AgentSession {
  sessionManager = SessionManager.inMemory()
  async compact(..._args: unknown[]): Promise<unknown> {
    return undefined
  }
}
