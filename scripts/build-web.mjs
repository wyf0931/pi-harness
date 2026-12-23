import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const indexHtml = join(root, 'dist/web/index.html')

if (process.env.OMA_SKIP_BUILD === '1' && existsSync(indexHtml)) {
  process.exit(0)
}

const viteBin = join(root, 'node_modules/.bin/vite')
if (!existsSync(viteBin)) {
  console.error('Missing node_modules/.bin/vite. Run npm ci first.')
  process.exit(1)
}

const extraArgs = process.argv.slice(2)
const hasLogLevel = extraArgs.some(arg => arg === '--logLevel' || arg.startsWith('--logLevel=') || arg === '-l')
const args = ['build', ...(hasLogLevel ? [] : ['--logLevel', 'warn']), ...extraArgs]

execFileSync(viteBin, args, { cwd: root, stdio: 'inherit' })
