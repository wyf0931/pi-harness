import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const nodeVersion = '22.23.5'
const nodeDigest = 'e7131995759b61a0170b646010d2ad35a5d37b4cb0d471f3e8317eac6f742f3d'
const packageJson = JSON.parse(await readFile('package.json', 'utf8'))
const version = process.env.OHMYAGENT_BUILD_VERSION || packageJson.version
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a numeric release version.')
if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('Build on macOS arm64.')

const temporary = await mkdtemp(join(tmpdir(), 'ohmyagent-build-'))
const bundle = join(temporary, 'ohmyagent')
const runtime = join(bundle, 'runtime')
const run = (file, args, options = {}) => execFileSync(file, args, { stdio: 'inherit', ...options })
try {
  await mkdir(runtime, { recursive: true })
  const nodeName = `node-v${nodeVersion}-darwin-arm64`
  const nodeArchive = join(temporary, `${nodeName}.tar.gz`)
  run('/usr/bin/curl', ['--fail', '--silent', '--show-error', '--location', '--retry', '2',
    '--output', nodeArchive, `https://nodejs.org/dist/v${nodeVersion}/${nodeName}.tar.gz`])
  const digest = createHash('sha256').update(await readFile(nodeArchive)).digest('hex')
  if (digest !== nodeDigest) throw new Error('Bundled Node.js checksum did not match.')
  run('/usr/bin/tar', ['-xzf', nodeArchive, '-C', temporary, `${nodeName}/bin/node`, `${nodeName}/LICENSE`])
  await copyFile(join(temporary, nodeName, 'bin/node'), join(runtime, 'node'))
  await copyFile(join(temporary, nodeName, 'LICENSE'), join(runtime, 'LICENSE'))

  const lock = JSON.parse(await readFile('package-lock.json', 'utf8'))
  const dependencyNames = Object.keys(packageJson.dependencies).filter(name =>
    name.startsWith('@earendil-works/') ||
    ['@fastify/static', 'content-disposition', 'csv-parse', 'fastify', 'yaml', 'zod'].includes(name))
  const dependencies = Object.fromEntries(dependencyNames.map(name => [name, packageJson.dependencies[name]]))
  const metadata = { name: 'ohmyagent', private: true, type: 'module', version, dependencies }
  lock.name = metadata.name
  lock.version = version
  lock.packages[''] = { name: metadata.name, version, dependencies }
  await writeFile(join(bundle, 'package.json'), JSON.stringify(metadata, null, 2))
  await writeFile(join(bundle, 'package-lock.json'), JSON.stringify(lock))
  run('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: bundle })
  run('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: bundle })
  await rm(join(bundle, 'package-lock.json'))
  await rm(join(bundle, 'node_modules', '.package-lock.json'), { force: true })

  const sources = execFileSync('git', ['ls-files', '-z', '--', 'apps/server', 'packages', 'licenses'], { encoding: 'utf8' }).split('\0').filter(Boolean)
  for (const [source, destination] of [
    ...sources.map(path => [path, path]), ['LICENSE.md', 'LICENSE.md'],
    ['node_modules/@mermaid-js/tiny/LICENSE', 'licenses/mermaid-tiny.txt'],
    ['node_modules/@mermaid-js/tiny/THIRD_PARTY_NOTICES', 'licenses/mermaid-tiny-notices.txt'],
    ['release/cli.mjs', 'cli.mjs'], ['release/ohmyagent', 'ohmyagent'],
  ]) {
    const target = join(bundle, destination)
    await mkdir(dirname(target), { recursive: true })
    await copyFile(source, target)
  }

  run('npm', ['run', 'build'])
  await mkdir(join(bundle, 'dist'))
  run('/bin/cp', ['-R', 'dist/web', join(bundle, 'dist', 'web')])
  await mkdir('dist/release', { recursive: true })
  const artifact = `dist/release/ohmyagent-${version}-darwin-arm64.tar.gz`
  run('/usr/bin/tar', ['-czf', artifact, '-C', temporary, 'ohmyagent'], {
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  })
  console.log(artifact)
} finally {
  await rm(temporary, { recursive: true, force: true })
}
