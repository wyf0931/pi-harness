import { spawn } from 'node:child_process'
import { readFile, rename, writeFile, mkdir, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const root = fileURLToPath(new URL('../', import.meta.url))
const ledger = join(root, 'docs/features.md')
const lock = join(root, 'docs/.feature-verification')
const checks = new Map([
  ['F01', ['test']],
  ['F02', ['run', 'test:browser']],
  ['F04', ['run', 'test:control']],
  ['F05', ['run', 'test:profiles']],
  ['F06', ['run', 'test:teams']],
  ['F07', ['run', 'test:artifacts']],
  ['F08', ['run', 'test:skill-discovery']],
  ['F09', ['run', 'test:automation-runs']],
  ['F10', ['run', 'test:trace']],
  ['F17', ['run', 'test:codemode']],
  ['F18', ['run', 'test:file-tools']],
  ['F19', ['run', 'test:tool-search']],
  ['F20', ['run', 'test:reply-actions']],
  ['F21', ['run', 'test:slash']],
  ['F26', ['run', 'test:typography']],
  ['F27', ['run', 'test:workspace-actions']],
  ['F29', ['run', 'test:distribution']],
  ['F31', ['run', 'test:turn-process']],
  ['F33', ['run', 'test:image-model']],
  ['F34', ['run', 'test:decision-model']],
  ['F35', ['run', 'test:turn-limits']],
  ['F32', ['run', 'test:session-files']],
  ['F30', ['run', 'test:mermaid']],
  ['F28', ['run', 'test:workspace-folder-picker']],
  ['F25', ['run', 'test:queue-dock']],
  ['F24', ['run', 'test:busy-input']],
  ['F23', ['run', 'test:default-workspace']],
  ['F22', ['run', 'test:command-management']],
  ['F36', ['run', 'test:profile-workspace']],
  ['F37', ['run', 'test:mcp-edit-delete']],
  ['F38', ['run', 'test:session-rename-actions']],
  ['F39', ['run', 'test:themes']],
  ['F40', ['run', 'test:retry-policy']],
  ['F41', ['run', 'test:pi-extensions']],
  ['F42', ['run', 'test:catalog-visibility']],
  ['F43', ['run', 'test:cli']],
  ['F44', ['run', 'test:release-system']],
  ['F45', ['run', 'test:profile-memory']],
  ['F46', ['run', 'test:evaluations']],
  ['F47', ['run', 'test:evaluations-lifecycle']],
  ['F48', ['run', 'test:os-sandbox']],
  ['F49', ['run', 'test:custom-provider-models']],
  ['F50', ['run', 'test:git-worktree']],
  ['F51', ['run', 'test:runtime-time-context']],
  ['F52', ['run', 'test:resource-registry']],
  ['F53', ['run', 'test:thinking-level']],
  ['F54', ['run', 'test:desktop']],
  ['F55', ['run', 'test:ops']],
  ['F56', ['run', 'test:context-usage']],
  ['F57', ['run', 'test:session-stats']],
  ['F58', ['run', 'test:homebrew']],
  ['F59', ['run', 'test:stage-routing']],
  ['F60', ['run', 'test:automation-edit']],
  ['F61', ['run', 'test:surface-cards']],
  ['F62', ['run', 'test:plugins-layout']],
  ['F63', ['run', 'test:plugins-layout']],
  ['F64', ['run', 'test:shortcuts']],
])

const [, , id, ...extra] = process.argv
const args = checks.get(id)
if (!args || extra.length > 0) {
  console.error('Submit one registered feature ID: ' + [...checks.keys()].join(', '))
  process.exit(2)
}
try {
  await mkdir(lock)
} catch (error) {
  if (error.code !== 'EEXIST') throw error
  console.error('A feature verification is already active.')
  process.exit(2)
}

try {
  const text = await readFile(ledger, 'utf8')
  const block = text.match(/^\x60{3}json\n([\s\S]+?)\n\x60{3}$/m)
  if (!block) throw new Error('The feature list needs a fenced JSON array')
  const features = JSON.parse(block[1])
  const matches = features.filter(item => item.id === id)
  if (matches.length !== 1) throw new Error('Expected a unique feature ID in the ledger')
  const feature = matches[0]
  const command = ['npm', ...args].join(' ')
  if (feature.verification !== command) throw new Error('The ledger command differs from the registered check')

  const child = spawn('npm', args, { cwd: root, stdio: ['inherit', 'pipe', 'inherit'], shell: false })
  const counts = {}
  const output = createInterface({ input: child.stdout })
  output.on('line', line => {
    console.log(line)
    const match = line.match(/^# (tests|pass|fail) ([0-9]+)$/)
    if (match) counts[match[1]] = Number(match[2])
  })
  const result = await new Promise(resolve => {
    child.once('error', error => resolve({ status: null, error: error.message }))
    child.once('close', (status, signal) => resolve({ status, error: signal }))
  })
  const passed = result.status === 0 && !result.error
  feature.state = passed ? 'passing' : 'failing'
  feature.evidence = { command, verifiedAt: new Date().toISOString(), exitCode: result.status, ...counts }
  if (result.error) feature.evidence.error = result.error

  if (await readFile(ledger, 'utf8') !== text) throw new Error('The feature ledger changed during verification')
  const offset = block.index + block[0].indexOf('\n') + 1
  const next = join(lock, 'features.md')
  await writeFile(next, text.slice(0, offset) + JSON.stringify(features, null, 2) + text.slice(offset + block[1].length))
  await rename(next, ledger)
  console.log(`${id} ${feature.state}`)
  process.exitCode = passed ? 0 : 1
} finally {
  await rm(lock, { recursive: true, force: true })
}
