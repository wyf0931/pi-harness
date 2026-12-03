import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { access, cp, lstat, mkdir, mkdtemp, readFile, readlink, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version
const installRoot = join(homedir(), '.local', 'share', 'ohmyagent')
const bin = join(homedir(), '.local', 'bin', 'ohmyagent')
const shortBin = join(dirname(bin), 'oma')
const current = join(installRoot, 'current')
const launcher = join(current, 'ohmyagent')
const data = resolve(process.env.PI_DATA_DIR || join(homedir(), 'Library', 'Application Support', 'ohmyagent'))
const repository = 'wyf0931/pi-harness'
const versionPattern = /^\d+\.\d+\.\d+$/

const help = `ohmyagent ${version}

Usage: ohmyagent [--port PORT]
       ohmyagent install | update | uninstall
       ohmyagent --version | --help

The short command oma accepts the same arguments as ohmyagent.
Starts the local Web workspace on 127.0.0.1. Press Ctrl+C to stop.
Default port: 4317 (or PORT). Data: ${data}
Stop the Host before updating or uninstalling. Both preserve user data.
`

async function exists(path) {
  return lstat(path).then(() => true, error => {
    if (error.code === 'ENOENT') return false
    throw error
  })
}

async function ownsLauncher(path) {
  return await readlink(path).catch(() => '') === launcher
}

async function checkLauncher() {
  if (await exists(bin) && !await ownsLauncher(bin)) {
    throw new Error(`Another file exists at ${bin}. Move it before installing.`)
  }
}

async function canonical(path) {
  try { return await realpath(path) }
  catch (error) {
    if (error.code !== 'ENOENT' || dirname(path) === path) throw error
    return join(await canonical(dirname(path)), basename(path))
  }
}

async function checkDataLocation() {
  const [actualData, actualInstall] = await Promise.all([canonical(data), canonical(installRoot)])
  if (actualData === actualInstall || actualData.startsWith(actualInstall + '/')) {
    throw new Error('PI_DATA_DIR must be outside the installation directory.')
  }
}

async function maintain(action) {
  await checkDataLocation()
  await mkdir(installRoot, { recursive: true, mode: 0o700 })
  const lock = join(installRoot, '.maintenance')
  try { await mkdir(lock) }
  catch (error) {
    if (error.code !== 'EEXIST') throw error
    throw new Error(`Installation maintenance is locked at ${lock}. Retry when the other command finishes.`)
  }
  try {
    await checkLauncher()
    await action(lock)
  } finally {
    await rm(lock, { recursive: true, force: true })
  }
}

async function install(source, nextVersion, stage, unpacked = false) {
  if (!versionPattern.test(nextVersion)) throw new Error('Invalid package version.')
  await access(join(source, 'ohmyagent'), constants.X_OK)
  await access(join(source, 'runtime', 'node'), constants.X_OK)
  await access(join(source, 'dist', 'web', 'index.html'))
  const target = join(installRoot, 'versions', nextVersion)
  const active = await readlink(current).catch(() => '')
  if (active && active !== target && !newer(nextVersion, basename(active))) {
    throw new Error(`Version ${basename(active)} is already installed. This installer cannot downgrade it.`)
  }
  const pointer = join(stage, 'current')
  await symlink(target, pointer)
  await mkdir(dirname(bin), { recursive: true })
  const addLauncher = !await exists(bin)
  let copied = false
  const createdLinks = []
  try {
    if (!await exists(target)) {
      const candidate = unpacked ? source : join(stage, 'package')
      if (!unpacked) await cp(source, candidate, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE })
      await mkdir(dirname(target), { recursive: true })
      await rename(candidate, target)
      copied = true
    }
    if (addLauncher) {
      await symlink(launcher, bin)
      createdLinks.push(bin)
    }
    if (!await ownsLauncher(shortBin)) {
      try {
        await symlink(launcher, shortBin)
        createdLinks.push(shortBin)
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
        console.warn(`Kept existing ${shortBin}. Use ohmyagent to launch this installation.`)
      }
    }
    await rename(pointer, current)
  } catch (error) {
    for (const path of createdLinks) await rm(path)
    if (copied) await rm(target, { recursive: true, force: true })
    throw error
  }
  console.log(`Installed ohmyagent ${nextVersion}. Start it with ${bin}`)
}

function newer(next, previous) {
  const prior = previous.split('.').map(Number)
  const parts = next.split('.').map(Number)
  const changed = parts.findIndex((part, index) => part !== prior[index])
  return changed >= 0 && parts[changed] > prior[changed]
}

async function fetchRelease() {
  const response = await fetch(`https://api.github.com/repos/${repository}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) throw new Error(`GitHub release lookup returned HTTP ${response.status}.`)
  return response.json()
}

async function update(stage) {
  const active = await realpath(current).catch(() => '')
  if (active !== root) throw new Error('Run update from your installed ohmyagent command.')
  const release = await fetchRelease()
  const next = release.tag_name?.slice(1)
  if (!versionPattern.test(next) || release.tag_name !== `v${next}`) throw new Error('Invalid release version.')
  if (!newer(next, version)) {
    console.log(`ohmyagent ${version} is up to date.`)
    return
  }

  const name = `ohmyagent-${next}-darwin-arm64.tar.gz`
  const asset = release.assets.find(item => item.name === name)
  if (!asset || !/^sha256:[a-f0-9]{64}$/.test(asset.digest ?? '')) {
    throw new Error(`The release is missing a verified ${name} asset.`)
  }
  const url = `https://github.com/${repository}/releases/download/v${next}/${name}`
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok) throw new Error(`Download returned HTTP ${response.status}.`)
  const bytes = Buffer.from(await response.arrayBuffer())
  const digest = createHash('sha256').update(bytes).digest('hex')
  if (asset.digest !== `sha256:${digest}`) throw new Error('Download checksum did not match.')
  const unpack = await mkdtemp(join(stage, 'update-'))
  try {
    const archive = join(unpack, name)
    await writeFile(archive, bytes)
    const result = spawnSync('/usr/bin/tar', ['-xzf', archive, '-C', unpack], { stdio: 'ignore' })
    if (result.status !== 0) throw new Error('Could not unpack the update.')
    const source = join(unpack, 'ohmyagent')
    const metadata = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'))
    if (metadata.version !== next) throw new Error('Archive version does not match its release.')
    await install(source, next, stage, true)
    console.log(`Updated ohmyagent from ${version} to ${next}.`)
  } finally {
    await rm(unpack, { recursive: true, force: true })
  }
}

const args = process.argv.slice(2)
const [command, value] = args
try {
  if (args.length === 1 && ['--help', '-h'].includes(command)) console.log(help)
  else if (args.length === 1 && ['--version', '-v'].includes(command)) console.log(version)
  else if (args.length === 1 && command === 'install') await maintain(stage => install(root, version, stage))
  else if (args.length === 1 && command === 'update') await maintain(update)
  else if (args.length === 1 && command === 'uninstall') {
    await maintain(async () => {
      if (await ownsLauncher(shortBin)) await rm(shortBin)
      await rm(bin, { force: true })
      await rm(current, { force: true })
      await rm(join(installRoot, 'versions'), { recursive: true, force: true })
      console.log(`Uninstalled ohmyagent. User data is at ${data}`)
    })
  } else if (!args.length || (args.length === 2 && command === '--port' && /^\d+$/.test(value) && Number(value) <= 65535)) {
    await checkDataLocation()
    const port = value ?? process.env.PORT ?? '4317'
    process.env.PORT = port
    process.env.PI_DATA_DIR = data
    try { await import('./apps/server/index.ts') }
    catch (error) {
      if (error.code === 'EADDRINUSE') throw new Error(`Port ${port} is in use. Stop the other Host or pass --port with a free port.`)
      throw error
    }
  } else {
    throw new Error('Unknown arguments. Use ohmyagent --help.')
  }
} catch (error) {
  console.error(`ohmyagent: ${error.message}`)
  if (command === 'update') console.error('Retry after checking the error, or download the release and run its install command.')
  process.exit(1)
}
