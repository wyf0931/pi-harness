import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import {
  materializeUploads,
  sanitizeUploadFilename,
  uploadBlocks,
  uploadContext,
  uploadKey,
} from '../packages/pi-adapter/chat-uploads.ts'
import { SandboxManager } from '../packages/pi-adapter/sandbox.ts'
import { DEFAULT_SANDBOX_POLICY } from '../packages/protocol/index.ts'

test('sanitizeUploadFilename strips traversal, control chars, and preserves extension', () => {
  assert.equal(sanitizeUploadFilename('../../etc/passwd'), 'passwd')
  assert.equal(sanitizeUploadFilename('..\\..\\resume final?.pdf'), 'resume_final_.pdf')
  assert.equal(sanitizeUploadFilename('...'), 'attachment')
  const long = sanitizeUploadFilename('a'.repeat(200) + '.pdf')
  assert.ok(long.endsWith('.pdf'))
  assert.ok(long.length <= 120)
})

test('materializeUploads saves files idempotently and uploadBlocks/uploadContext expose exact paths', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oma-uploads-test-'))
  try {
    const pdfBytes = Buffer.from('%PDF-1.4\n%fake resume content\n%%EOF\n', 'utf8')
    const pdfFile = { name: '../../My Resume.pdf', data: pdfBytes.toString('base64') }
    const textBytes = Buffer.from('hello world\n', 'utf8')
    const textFile = { name: 'notes.txt', data: textBytes.toString('base64') }
    const pngBytes = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
    const pngFile = { name: 'shot.png', data: pngBytes.toString('base64') }

    const saved = await materializeUploads(dir, 42, [pdfFile, textFile, pngFile])
    const pdfPath = saved.get(uploadKey(pdfFile))
    const textPath = saved.get(uploadKey(textFile))
    const pngPath = saved.get(uploadKey(pngFile))
    assert.ok(pdfPath && pdfPath.startsWith(join(dir, '42')) && pdfPath.endsWith('My_Resume.pdf'))
    assert.deepEqual(await readFile(pdfPath), pdfBytes)
    assert.deepEqual(await readFile(textPath), textBytes)
    assert.deepEqual(await readFile(pngPath), pngBytes)

    // Idempotent second call returns identical paths.
    const savedAgain = await materializeUploads(dir, 42, [pdfFile])
    assert.equal(savedAgain.get(uploadKey(pdfFile)), pdfPath)

    const blocks = uploadBlocks([pdfFile, textFile, pngFile], saved)
    assert.equal(blocks[0].type, 'text')
    assert.match(blocks[0].text, /application\/pdf/)
    assert.ok(blocks[0].text.includes(`saved at: ${pdfPath}`))
    assert.ok(!blocks[0].text.includes('content unavailable to the model'))
    assert.match(blocks[0].text, /external cloud OCR/i)

    assert.equal(blocks[1].type, 'text')
    assert.ok(blocks[1].text.includes(`saved at: ${textPath}`))
    assert.ok(blocks[1].text.includes('hello world'))

    assert.equal(blocks[2].type, 'text')
    assert.ok(blocks[2].text.includes(`saved at: ${pngPath}`))
    assert.equal(blocks[3].type, 'image')
    assert.equal(blocks[3].mimeType, 'image/png')

    const ctx = uploadContext([pdfFile], saved)
    assert.ok(ctx[0].includes(`saved at: ${pdfPath}`))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('OS sandbox allows read-only access only to the active conversation upload dir', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oma-upload-sandbox-'))
  const dataDir = join(root, 'data')
  const workspaceDir = join(root, 'workspace')
  const convA = join(dataDir, 'uploads', '100')
  const convB = join(dataDir, 'uploads', '200')
  try {
    await mkdir(workspaceDir, { recursive: true })
    await mkdir(convA, { recursive: true })
    await mkdir(convB, { recursive: true })
    const secretPrefs = join(dataDir, 'preferences.json')
    const fileA = join(convA, 'abcd1234-resume.pdf')
    const fileB = join(convB, 'efgh5678-other.pdf')
    await writeFile(secretPrefs, '{"secret":"top-secret"}')
    await writeFile(fileA, 'CONV-A-PDF-DATA')
    await writeFile(fileB, 'CONV-B-PDF-DATA')

    const manager = new SandboxManager(dataDir)
    const env = await manager.createExecutionEnv({
      cwd: workspaceDir,
      policy: { ...DEFAULT_SANDBOX_POLICY, enabled: true, backend: 'macos-seatbelt' },
      otherWorkspaces: [],
      uploadDir: convA,
    })

    // Conversation A upload is readable via ExecutionEnv and shell exec.
    const readA = await env.readTextFile(fileA, BACKGROUND_CONTEXT)
    assert.equal(readA.ok, true, JSON.stringify(readA))
    let okOut = ''
    const execA = await env.exec(`cat "${fileA}"`, { onOutput: text => { okOut += text }, timeout: 10 }, BACKGROUND_CONTEXT)
    assert.equal(execA.ok, true)
    assert.equal(execA.value.exitCode, 0, okOut)
    assert.equal(okOut.trim(), 'CONV-A-PDF-DATA')

    // Writing to conversation A upload dir is denied via ExecutionEnv and Seatbelt.
    const writeA = await env.writeFile(fileA, 'tampered', BACKGROUND_CONTEXT)
    assert.equal(writeA.ok, false)
    const writeExec = await env.exec(`echo nope > "${join(convA, 'nope.txt')}"`, { timeout: 10 }, BACKGROUND_CONTEXT)
    assert.equal(writeExec.ok, true)
    assert.notEqual(writeExec.value.exitCode, 0)

    // Conversation B upload dir and Host preferences.json remain blocked via ExecutionEnv and Seatbelt.
    const readB = await env.readTextFile(fileB, BACKGROUND_CONTEXT)
    assert.equal(readB.ok, false)
    const readBExec = await env.exec(`cat "${fileB}"`, { timeout: 10 }, BACKGROUND_CONTEXT)
    assert.equal(readBExec.ok, true)
    assert.notEqual(readBExec.value.exitCode, 0)
    const readPrefs = await env.readTextFile(secretPrefs, BACKGROUND_CONTEXT)
    assert.equal(readPrefs.ok, false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
