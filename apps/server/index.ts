import { createHash } from 'node:crypto'
import { mkdir, realpath, stat } from 'node:fs/promises'
import { basename, delimiter, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import fastify from 'fastify'
import serveStatic from '@fastify/static'
import { z } from 'zod'
import { openPi } from '../../packages/pi-adapter/index.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const port = z.coerce.number().int().min(0).max(65535).parse(process.env.PORT ?? 4317)
const data = resolve(root, process.env.PI_DATA_DIR ?? '.pi-harness')
const workspacePaths = process.env.PI_WORKSPACES?.split(delimiter).filter(Boolean) ?? [process.cwd()]
const directories = [...new Set(await Promise.all(workspacePaths.map(path => realpath(path))))]
const workspaces = await Promise.all(directories.map(async path => {
  if (!(await stat(path)).isDirectory()) throw new Error(`Workspace must be a directory: ${path}`)
  return { id: createHash('sha256').update(path).digest('hex').slice(0, 24), label: basename(path) || path, path }
}))
await mkdir(data, { recursive: true })
const pi = await openPi(resolve(data, 'sessions.sqlite'), workspaces, process.env.PI_ENABLE_CODING === '1')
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
server.get('/api/settings', async () => pi.settings)
server.get('/api/sessions', async () => pi.list())
server.post('/api/sessions', async (request, reply) => {
  const body = z.object({ workspace: z.string() }).parse(request.body)
  const workspace = workspaces.find(item => item.id === body.workspace)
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
      fs: { allow: [root], deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/*.sqlite*', '**/.pi-harness/**'] },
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

server.addHook('onClose', () => pi.close())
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
