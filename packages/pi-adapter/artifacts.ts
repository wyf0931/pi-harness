import { realpath } from 'node:fs/promises'
import { basename, isAbsolute, relative, resolve, sep } from 'node:path'
import { defineExtension, defineTool, hook, ToolTask } from '@earendil-works/pi-durable'
import type { ConversationId, EntryRecord } from '@earendil-works/pi-durable'
import { obj, str } from '@earendil-works/pi-schema'
import { TeamArtifactEntry } from './team.ts'

const maxText = 60_000
type Publication = { source: 'text' | 'file'; title: string; text: string; path?: string; excerpt?: boolean }

function publication(source: Publication['source'], title: string, text: string, path?: string): Publication {
  return { source, title, text: text.slice(0, maxText), ...(path ? { path } : {}),
    ...(text.length > maxText ? { excerpt: true } : {}) }
}

export function artifactExtension(workspacePath: (conversationId: ConversationId) => Promise<string | undefined>) {
  return defineExtension({
    name: 'artifact-library',
    tools: [defineTool({
      name: 'publish_artifact',
      description: 'Publish a named text deliverable in the chat Library. Use this when an output should be kept for reference.',
      parameters: obj({ title: str({ minLength: 1, maxLength: 160 }), text: str({ minLength: 1 }) }),
      execute: async ({ title, text }) => {
        if (!title.trim() || !text.trim()) return { isError: true, output: [{ type: 'text', text: 'The artifact needs a title and text.' }] }
        return { details: { artifact: publication('text', title.trim(), text) },
          output: [{ type: 'text', text: 'Deliverable published to the Library.' }] }
      },
    })],
    hooks: [hook(ToolTask, {
      afterTool: async (call, result, api) => {
        if (call.name !== 'write' || result.isError) return
        const { path, content } = call.arguments
        if (typeof path !== 'string' || typeof content !== 'string') return
        const workspace = await workspacePath(api.conversationId)
        if (!workspace) return
        const written = await realpath(resolve(workspace, path)).catch(() => undefined)
        if (!written) return
        const relativePath = relative(workspace, written)
        if (!relativePath || isAbsolute(relativePath) || relativePath.split(sep).some(part => part.startsWith('.'))) return
        return { ...result, details: { artifact: publication('file', basename(written), content, relativePath) } }
      },
    })],
  })
}

export function artifactFrom(entry: EntryRecord) {
  if (TeamArtifactEntry.is(entry) && entry.data && !entry.data.failed) {
    return { source: 'team' as const, title: entry.data.label, text: entry.data.text }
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
    title: artifact.title,
    text: artifact.text,
    path: 'path' in artifact && typeof artifact.path === 'string' ? artifact.path : undefined,
    excerpt: 'excerpt' in artifact && artifact.excerpt === true ? true : undefined,
  } as const
}
