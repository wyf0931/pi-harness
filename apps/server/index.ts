import { startHost } from './host.ts'

await startHost({
  dev: process.argv.includes('--dev'),
  logger: true,
  installSignalHandlers: true,
})
