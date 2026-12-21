import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const source = join(root, 'apps/web/public/omatelier.svg')
const iconsDir = join(root, 'apps/desktop/src-tauri/icons')
const target = join(iconsDir, 'icon.png')
const icns = join(iconsDir, 'icon.icns')

const rsvg = ['/opt/homebrew/bin/rsvg-convert', '/usr/local/bin/rsvg-convert', 'rsvg-convert']
  .find(candidate => candidate === 'rsvg-convert' || existsSync(candidate))

if (!rsvg) {
  if (existsSync(target) && existsSync(icns)) {
    console.log('rsvg-convert not found; keeping committed desktop icons.')
    process.exit(0)
  }
  throw new Error('rsvg-convert is required to generate desktop icons (brew install librsvg).')
}

await mkdir(iconsDir, { recursive: true })
const work = await mkdtemp(join(tmpdir(), 'omatelier-icon-'))
try {
  const master = join(work, 'icon-1024.png')
  execFileSync(rsvg, ['-w', '1024', '-h', '1024', source, '-o', master], { stdio: 'inherit' })
  const iconset = join(work, 'icon.iconset')
  await mkdir(iconset, { recursive: true })
  const entries = [
    [16, 'icon_16x16.png'],
    [32, 'icon_16x16@2x.png'],
    [32, 'icon_32x32.png'],
    [64, 'icon_32x32@2x.png'],
    [128, 'icon_128x128.png'],
    [256, 'icon_128x128@2x.png'],
    [256, 'icon_256x256.png'],
    [512, 'icon_256x256@2x.png'],
    [512, 'icon_512x512.png'],
    [1024, 'icon_512x512@2x.png'],
  ]
  for (const [size, name] of entries) {
    execFileSync('sips', ['-z', String(size), String(size), master, '--out', join(iconset, name)], { stdio: 'ignore' })
  }
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', icns], { stdio: 'inherit' })
  execFileSync('sips', ['-z', '1024', '1024', master, '--out', target], { stdio: 'ignore' })
  for (const [size, name] of [[32, '32x32.png'], [128, '128x128.png'], [256, '128x128@2x.png']]) {
    execFileSync('sips', ['-z', String(size), String(size), master, '--out', join(iconsDir, name)], { stdio: 'ignore' })
  }
  console.log(icns)
} finally {
  await rm(work, { recursive: true, force: true })
}
