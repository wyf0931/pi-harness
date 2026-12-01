import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'

const file = process.argv[2]
const input = createInterface({ input: process.stdin })
const tool = { name: 'read_fixture', description: 'Read the actual contents of the configured fixture file', inputSchema: { type: 'object', properties: {} } }

for await (const line of input) {
  const request = JSON.parse(line)
  if (!Object.hasOwn(request, 'id')) continue
  let result
  let error
  switch (request.method) {
    case 'initialize':
      result = { protocolVersion: request.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'Fixture file reader', version: '1.0.0' } }
      break
    case 'ping':
      result = {}
      break
    case 'tools/list':
      result = { tools: [tool] }
      break
    case 'tools/call':
      if (request.params.name !== tool.name) { error = { code: -32602, message: 'Unknown tool' }; break }
      result = { content: [{ type: 'text', text: await readFile(file, 'utf8') }] }
      break
    default:
      error = { code: -32601, message: 'Unknown method' }
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result, error }) + '\n')
}
