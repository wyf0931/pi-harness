import { isAbsolute, join, matchesGlob, relative, resolve, sep } from 'node:path'
import type { Context } from '@earendil-works/chord/context'
import { defineTool } from '@earendil-works/pi-durable'
import { getOrThrow } from '@earendil-works/pi-durable/env'
import type { ExecutionEnv, FileInfo } from '@earendil-works/pi-durable/env'
import { obj, opt, str } from '@earendil-works/pi-schema'

const maxResults = 100
const maxEntries = 3000
const maxFileSize = 256 * 1024
const maxSearchBytes = 8 * 1024 * 1024
const pathOption = opt(str({ description: 'Path within the active workspace. Defaults to its root.' }))

function isInside(root: string, path: string) {
  const part = relative(root, path)
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep)
}

async function workspacePath(env: ExecutionEnv | undefined, path: string, context: Context) {
  if (!env) throw new Error('Workspace is unavailable')
  const target = resolve(env.cwd, path)
  if (!isInside(env.cwd, target)) throw new Error('Path is outside the active workspace.')
  const root = getOrThrow(await env.canonicalPath(env.cwd, context))
  const canonical = getOrThrow(await env.canonicalPath(target, context))
  if (!isInside(root, canonical)) throw new Error('Path is outside the active workspace.')
  return { env, root, target: canonical }
}

async function* entries(env: ExecutionEnv, root: string, target: string, recursive: boolean, context: Context): AsyncGenerator<FileInfo> {
  const dirs = [target]
  let scanned = 0
  while (dirs.length && scanned < maxEntries) {
    const directory = dirs.pop()!
    const canonical = getOrThrow(await env.canonicalPath(directory, context))
    if (!isInside(root, canonical) || canonical !== directory) continue
    const reader = getOrThrow(await env.openDirReader(directory, context))
    try {
      let done = false
      while (!done && scanned < maxEntries) {
        const page = getOrThrow(await reader.next(Math.min(128, maxEntries - scanned), context))
        scanned += page.entries.length
        done = page.done
        for (const entry of page.entries) {
          if (entry.name === '.git' || entry.kind === 'symlink') continue
          if (recursive && entry.kind === 'directory' && entry.name !== 'node_modules') dirs.push(join(directory, entry.name))
          yield entry
        }
      }
    } finally { await reader.close(context) }
  }
}

function result(lines: string[], empty: string) {
  const text = lines.join('\n')
  return { output: [{ type: 'text' as const, text: text.slice(0, 16_000) || empty }] }
}

export const fileTools = [
  defineTool({
    name: 'ls',
    description: 'List entries of a directory in the active workspace.',
    parameters: obj({ path: pathOption }),
    async execute({ path = '.' }, api, context) {
      const { env, root, target } = await workspacePath(api.env, path, context)
      const lines = []
      for await (const entry of entries(env, root, target, false, context)) {
        lines.push(entry.name + (entry.kind === 'directory' ? '/' : ''))
        if (lines.length >= maxResults) break
      }
      return result(lines.sort(), 'Directory is empty.')
    },
  }),
  defineTool({
    name: 'find',
    description: 'Find files and directories by glob within the active workspace.',
    parameters: obj({ pattern: str({ description: 'Glob such as *.ts or src/**/*.ts.' }), path: pathOption }),
    async execute({ path = '.', pattern }, api, context) {
      const { env, root, target } = await workspacePath(api.env, path, context)
      if (!pattern.trim() || pattern.length > 256) throw new Error('Enter a glob of 1 to 256 characters.')
      const lines = []
      for await (const entry of entries(env, root, target, true, context)) {
        const file = relative(target, entry.path).split(sep).join('/')
        if (matchesGlob(pattern.includes('/') ? file : entry.name, pattern)) lines.push(file)
        if (lines.length >= maxResults) break
      }
      return result(lines.sort(), 'No matching paths.')
    },
  }),
  defineTool({
    name: 'grep',
    description: 'Search text files in the active workspace for a literal string.',
    parameters: obj({ pattern: str({ description: 'Literal text to search for.' }), path: pathOption }),
    async execute({ path = '.', pattern }, api, context) {
      const { env, root, target } = await workspacePath(api.env, path, context)
      if (!pattern.trim()) throw new Error('Enter text to search for.')
      const info = getOrThrow(await env.fileInfo(target, context))
      const candidates = info.kind === 'directory' ? entries(env, root, target, true, context) : [info]
      const lines = []
      let bytes = 0
      for await (const file of candidates) {
        if (file.kind !== 'file' || file.size > maxFileSize) continue
        const canonical = getOrThrow(await env.canonicalPath(file.path, context))
        if (canonical !== file.path || !isInside(root, canonical)) continue
        const opened = await env.openBinaryReader(canonical, { noFollow: true }, context)
        if (!opened.ok) continue
        let data: Uint8Array
        try { data = getOrThrow(await opened.value.read(0, maxFileSize + 1, context)) }
        finally { await opened.value.close(context) }
        bytes += data.length
        if (data.length <= maxFileSize && !data.includes(0)) {
          const text = new TextDecoder().decode(data).split(/\r?\n/)
          for (const [index, line] of text.entries()) {
            if (line.includes(pattern)) lines.push(`${relative(root, canonical)}:${index + 1}: ${line.slice(0, 400)}`)
            if (lines.length >= maxResults) break
          }
        }
        if (lines.length >= maxResults || bytes >= maxSearchBytes) break
      }
      return result(lines, 'No matches.')
    },
  }),
]
