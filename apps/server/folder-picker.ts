import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { promisify } from 'node:util'

export const canChooseWorkspaceFolder = process.platform === 'darwin'

const run = promisify(execFile)
const openPanel = `
ObjC.import('AppKit')
const app = $.NSApplication.sharedApplication
if (!app.setActivationPolicy($.NSApplicationActivationPolicyAccessory)) {
  throw new Error('The macOS desktop is unavailable.')
}
const panel = $.NSOpenPanel.openPanel
panel.title = 'Choose workspace folder'
panel.prompt = 'Choose'
panel.canChooseFiles = false
panel.canChooseDirectories = true
panel.canCreateDirectories = true
if (app.respondsToSelector('activate')) app.activate
else app.activateIgnoringOtherApps(true)
JSON.stringify(Number(panel.runModal) === Number($.NSModalResponseOK) ? ObjC.unwrap(panel.URL.path) : null)
`

export async function chooseWorkspaceFolder(signal: AbortSignal): Promise<string | null> {
  const { stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', openPanel], { signal })
  const path: unknown = JSON.parse(stdout)
  if (path === null) return null
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('The folder picker returned an invalid path.')
  return path
}
