import { ControlFrame } from './ControlPage.tsx'
import { FooterLinks, PanelLinks, WorkspaceSidebar } from './SidebarPanels.tsx'
import { ChevronDown, Cpu, Folder, Terminal } from 'lucide-react'
import type { ToolMessage, Workspace } from '../../../packages/protocol/index.ts'
import type { Context } from '@deepseek-ai/cordis'

function WorkspacePicker({ workspaces, selected, onSelect }: { workspaces: Workspace[]; selected: string; onSelect: (id: string) => void }) {
  return <label className="workspace-switch">
    <Folder size={16} />
    <select className="select" aria-label="Workspace" value={selected} onChange={event => onSelect(event.target.value)}>
      {!workspaces.some(item => item.id === selected) && <option value={selected}>Unavailable workspace</option>}
      {workspaces.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select>
    <ChevronDown size={14} className="workspace-chevron" />
  </label>
}

function ModelContext({ model, configured }: { model: string; configured: boolean }) {
  return <span className="model-context"><Cpu size={15} />{model}{!configured && <span className="model-mode">Configure a provider in Settings</span>}</span>
}

function ToolCard({ message }: { message: ToolMessage }) {
  const status = { running: 'Running', done: 'Completed', error: 'Failed' }[message.status]
  return <details className="tool-card">
    <summary>
      <Terminal size={16} /><code>{message.name}</code><span data-status={message.status}>{status}</span><ChevronDown size={15} />
    </summary>
    <div className="tool-detail">
      {message.input && <><p>Parameters</p><pre>{message.input}</pre></>}
      {message.text && <><p>Output</p><pre>{message.text}</pre></>}
      {!message.text && <p>{message.status === 'running' ? 'Waiting for output…' : 'No output.'}</p>}
    </div>
  </details>
}

function workspacePlugin(ctx: Context) {
  ctx.effect(() => ctx.uiSlots.register('workspace.picker', 'Workspaces', WorkspacePicker))
}

function modelPlugin(ctx: Context) {
  ctx.effect(() => ctx.uiSlots.register('composer.context', 'Model context', ModelContext))
}

function toolPlugin(ctx: Context) {
  ctx.effect(() => ctx.uiSlots.register('transcript.tool', 'Tool results', ToolCard))
}

function controlsPlugin(ctx: Context) {
  ctx.effect(() => ctx.uiSlots.register('sidebar.panels', 'Management navigation', PanelLinks))
  ctx.effect(() => ctx.uiSlots.register('sidebar.footer', 'Management navigation', FooterLinks))
  ctx.effect(() => ctx.uiSlots.register('sidebar.workspaces', 'Workspaces', WorkspaceSidebar))
  ctx.effect(() => ctx.uiSlots.register('control.page', 'Management pages', ControlFrame))
}

export const builtins = [workspacePlugin, modelPlugin, toolPlugin, controlsPlugin]
