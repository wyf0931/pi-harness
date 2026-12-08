import { toolStatus } from './TurnProcess.tsx'
import { lazy, Suspense } from 'react'
import { ModelPicker } from './ModelPicker.tsx'
import { AutomationsPage, SkillsPage } from './LibraryPages.tsx'
import { McpPage } from './McpPage.tsx'
import type { UiPluginDefinition } from './plugins.tsx'
import { ControlFrame, SettingsDialog } from './ControlPage.tsx'
import { FooterLinks, PanelLinks, WorkspaceSidebar } from './SidebarPanels.tsx'
import { ChevronDown, Folder } from 'lucide-react'
import type { ToolMessage, Workspace } from '../../../packages/protocol/index.ts'
import type { Context } from '@deepseek-ai/cordis'

const ProfilesPage = lazy(() => import('./ProfilesPage.tsx').then(module => ({ default: module.ProfilesPage })))
const TeamsPage = lazy(() => import('./TeamsPage.tsx').then(module => ({ default: module.TeamsPage })))
const ArtifactsPage = lazy(() => import('./ArtifactsPage.tsx').then(module => ({ default: module.ArtifactsPage })))
const ReplyActions = lazy(() => import('./ReplyActions.tsx').then(module => ({ default: module.ReplyActions })))
const TracePanel = lazy(() => import('./TracePanel.tsx').then(module => ({ default: module.TracePanel })))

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

function ToolCard({ message }: { message: ToolMessage }) {
  const status = toolStatus[message.status]
  return <details className="tool-card">
    <summary>
      <span className="tool-label">{message.summary ?? message.name}</span>
      {message.status !== 'done' && <span className="tool-status" data-status={message.status}>· {status}</span>}
      <ChevronDown size={13} aria-hidden="true" />
    </summary>
    <div className="tool-detail">
      {message.summary && <code>{message.name}</code>}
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
  ctx.effect(() => ctx.uiSlots.register('composer.context', 'Model context', ModelPicker))
}

function toolPlugin(ctx: Context) {
  ctx.effect(() => ctx.uiSlots.register('transcript.tool', 'Tool results', ToolCard))
}

function controlsPlugin(ctx: Context) {
  ctx.effect(() => ctx.uiSlots.register('sidebar.panels', 'Management navigation', PanelLinks))
  ctx.effect(() => ctx.uiSlots.register('sidebar.footer', 'Management navigation', FooterLinks))
  ctx.effect(() => ctx.uiSlots.register('sidebar.workspaces', 'Workspaces', WorkspaceSidebar))
  ctx.effect(() => ctx.uiSlots.register('control.page', 'Management pages', ControlFrame))
  ctx.effect(() => ctx.uiSlots.register('settings.dialog', 'Management pages', SettingsDialog))
}

export const builtins: UiPluginDefinition[] = [
  { id: 'developer-tools', name: 'Developer tools', description: 'Inspect model requests, tools, and team handoffs in chat Trace.',
    optional: true, defaultInstalled: false, apply(ctx) {
      ctx.effect(() => ctx.uiSlots.register('conversation.trace', 'Trace', props =>
        <Suspense fallback={<p className="control-muted">Loading trace…</p>}><TracePanel {...props} /></Suspense>))
    } },
  { id: 'management', name: 'Management pages', description: 'Settings, plugin management, and sidebar navigation.', apply: controlsPlugin },
  { id: 'workspaces', name: 'Workspaces', description: 'Create workspaces and browse their sessions.', apply: workspacePlugin },
  { id: 'model', name: 'Model context', description: 'Choose the model for your conversation.', apply: modelPlugin },
  { id: 'tool-results', name: 'Tool results', description: 'Show tool calls and output in the conversation.', apply: toolPlugin },
  { id: 'reply-actions', name: 'Reply actions', description: 'Copy replies, leave feedback, and inspect token usage.', optional: true, apply(ctx) {
    ctx.effect(() => ctx.uiSlots.register('transcript.reply-actions', 'Reply actions', props =>
      <Suspense fallback={null}><ReplyActions {...props} /></Suspense>))
  } },
  { id: 'profiles', name: 'Profiles', description: 'Create and manage reusable agent profiles.', apply(ctx) {
    ctx.effect(() => ctx.uiSlots.register('control.section', 'profiles', props => props.page === 'profiles'
      ? <ProfilesPage profiles={props.profiles} workspace={props.workspace} workspaces={props.workspaces} added={props.profileAdded} /> : null))
  } },
  { id: 'teams', name: 'Teams', description: 'Configure agents, handoffs, and team workflows.', apply(ctx) {
    ctx.effect(() => ctx.uiSlots.register('control.section', 'teams', props => props.page === 'teams'
      ? <TeamsPage teams={props.teams} profiles={props.profiles} added={props.teamAdded} /> : null))
  } },
  { id: 'library', name: 'Library', description: 'Browse deliverables from all chats.', apply(ctx) {
    ctx.effect(() => ctx.uiSlots.register('control.section', 'library', props => props.page === 'library'
      ? <ArtifactsPage openSession={props.openSession} /> : null))
  } },
  { id: 'skills', name: 'Skills', description: 'Browse and load installed Pi and workspace skills.', optional: true, apply(ctx) {
    ctx.effect(() => ctx.uiSlots.register('plugins.section', 'skills', props =>
      props.tab === 'skills' ? <SkillsPage workspace={props.workspace} revision={props.skillDiscoveryRevision} useSkill={props.useSkill} /> : null))
  } },
  { id: 'automations', name: 'Automation panel', description: 'Manage scheduled tasks. Uninstalling the panel keeps existing schedules.', optional: true, apply(ctx) {
    ctx.effect(() => ctx.uiSlots.register('control.section', 'automations', props =>
      props.page === 'automations' ? <AutomationsPage workspace={props.workspace} workspaces={props.workspaces} openSession={props.openSession} changed={props.changed} /> : null))
  } },
  { id: 'integrations', name: 'Integrations panel', description: 'Manage MCP connections. Uninstalling the panel keeps existing connections.', optional: true, apply(ctx) {
    ctx.effect(() => ctx.uiSlots.register('plugins.section', 'integrations', props => props.tab === 'integrations' ? <McpPage /> : null))
  } },
]
