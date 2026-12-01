import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import fastify from 'fastify'
import serveStatic from '@fastify/static'
import { z } from 'zod'
import { openPi } from '../../packages/pi-adapter/index.ts'
import { configureModels } from '../../packages/pi-adapter/models.ts'
import { openPreferences } from '../../packages/pi-adapter/preferences.ts'
import { manageAutomations } from './automations.ts'
import { registerControl } from './control.ts'
import { manageWorkspaces } from './workspaces.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const port = z.coerce.number().int().min(0).max(65535).parse(process.env.PORT ?? 4317)
const data = resolve(root, process.env.PI_DATA_DIR ?? '.pi-harness')
await mkdir(data, { recursive: true, mode: 0o700 })
const preferences = await openPreferences(resolve(data, 'preferences.json'))
const workspaces = await manageWorkspaces(preferences)
const models = await configureModels(preferences)
const pi = await openPi(resolve(data, 'sessions.sqlite'), workspaces.list, process.env.PI_ENABLE_CODING === '1', models, preferences)
const automations = manageAutomations(preferences, async item => {
  const workspace = workspaces.list().find(entry => entry.id === item.workspace)
  if (!workspace) throw new Error('Workspace not found')
  const session = await pi.create(workspace)
  const conversation = await pi.find(session.id)
  if (!conversation) throw new Error('Session not found')
  await pi.send(conversation, item.prompt, randomUUID())
  return session.id
})
const server = fastify({ logger: true })
const streams = new Set<() => void>()
const dev = process.argv.includes('--dev')

server.addHook('onRequest', async (request, reply) => {
  const host = request.headers.host ?? ''
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return reply.code(403).send({ error: 'Local host required' })
  const origin = request.headers.origin
  if (origin && origin !== `http://${host}`) return reply.code(403).send({ error: 'Origin rejected' })
  if (request.method === 'POST' && request.url.startsWith('/api/') &&
      request.headers['content-type']?.split(';')[0] !== 'application/json') {
    return reply.code(415).send({ error: 'JSON required' })
  }
})
server.setErrorHandler((error, request, reply) => {
  if (error instanceof z.ZodError) return reply.code(400).send({ error: error.issues[0]?.message ?? 'Invalid request' })
  const code = typeof error === 'object' && error !== null && 'statusCode' in error ? Number(error.statusCode) : 500
  if (code >= 400 && code < 500) return reply.code(code).send({ error: 'Invalid request' })
  request.log.error(error)
  return reply.code(500).send({ error: 'The workspace host could not complete the request' })
})
server.get('/api/settings', async () => pi.settings())
registerControl(server, { workspaces, models, mcp: pi.mcp, automations })
server.get('/api/sessions', async () => pi.list())
server.post('/api/sessions', async (request, reply) => {
  const body = z.object({ workspace: z.string() }).parse(request.body)
  const workspace = workspaces.list().find(item => item.id === body.workspace)
  if (!workspace) return reply.code(404).send({ error: 'Workspace not found' })
  return reply.code(201).send(await pi.create(workspace))
})

const id = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const params = z.object({ id })
const input = z.object({ text: z.string().trim().min(1).max(64_000), requestId: z.uuid() })

server.post('/api/sessions/:id/messages', async (request, reply) => {
  const body = input.parse(request.body)
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  await pi.send(conversation, body.text, body.requestId)
  return reply.code(202).send({ accepted: true })
})
server.post('/api/sessions/:id/stop', async (request, reply) => {
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  await pi.stop(conversation)
  return { stopped: true }
})
server.get('/api/sessions/:id/history', async (request, reply) => {
  const before = z.object({ before: id }).parse(request.query).before
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  return pi.history(conversation, before)
})
server.get('/api/sessions/:id/events', async (request, reply) => {
  const conversation = await pi.find(params.parse(request.params).id)
  if (!conversation) return reply.code(404).send({ error: 'Session not found' })
  if (reply.raw.destroyed) return
  reply.hijack()
  const response = reply.raw
  response.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
  })
  response.flushHeaders()

  let unwatch: (() => Promise<void>) | undefined
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    clearInterval(heartbeat)
    streams.delete(close)
    response.destroy()
    void unwatch?.().catch(error => request.log.error(error))
  }
  let blocked = false
  let pending: string | undefined
  response.on('drain', () => {
    blocked = false
    const next = pending
    pending = undefined
    if (next) write(next)
  })
  const write = (data: string) => {
    if (closed) return
    if (blocked) {
      if (data.startsWith('data:')) pending = data
      return
    }
    blocked = !response.write(data)
  }
  const heartbeat = setInterval(() => write(': heartbeat\n\n'), 15_000)
  streams.add(close)
  response.on('close', close)
  try {
    const unsubscribe = await pi.watch(conversation, snapshot => write(`data: ${JSON.stringify(snapshot)}\n\n`), close)
    if (closed) await unsubscribe()
    else unwatch = unsubscribe
  } catch (error) {
    request.log.error(error)
    close()
  }
})

if (dev) {
  const { createServer } = await import('vite')
  const vite = await createServer({
    configFile: resolve(root, 'vite.config.ts'),
    server: {
      middlewareMode: true,
      hmr: { server: server.server },
      fs: { allow: [root], deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/*.sqlite*', '**/.pi-harness/**', '**/preferences.json*', '**/mcp.json', '**/auth.json', '**/models.json'] },
    },
  })
  server.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/')) return reply.code(404).send()
    reply.hijack()
    vite.middlewares(request.raw, reply.raw, () => {
      reply.raw.statusCode = 404
      reply.raw.end()
    })
  })
  server.addHook('onClose', () => vite.close())
} else {
  await server.register(serveStatic, { root: resolve(root, 'dist/web') })
}

server.addHook('onClose', async () => { await automations.close(); await pi.close() })
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    for (const close of streams) close()
    void server.close().catch(error => {
      server.log.error(error)
      process.exitCode = 1
    })
  })
}
await server.listen({ host: '127.0.0.1', port })
