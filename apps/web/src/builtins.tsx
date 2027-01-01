import { lazy, Suspense } from 'react'
import { ModelPicker } from './ModelPicker.tsx'
import { SelectMenu } from './SelectMenu.tsx'
import { AutomationsPage, SkillsPage } from './LibraryPages.tsx'
import { McpPage } from './McpPage.tsx'
import type { UiPluginDefinition } from './plugins.tsx'
import { ControlFrame, SettingsDialog } from './ControlPage.tsx'
import { FooterLinks, PanelLinks, WorkspaceSidebar } from './SidebarPanels.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { formatToolSummary } from './TurnProcess.tsx'
import { ChevronDown, Folder } from 'lucide-react'
import type { ToolMessage, Workspace } from '../../../packages/protocol/index.ts'
import type { Context } from '@deepseek-ai/cordis'

const ProfilesPage = lazy(() => import('./ProfilesPage.tsx').then(module => ({ default: module.ProfilesPage })))
const TeamsPage = lazy(() => import('./TeamsPage.tsx').then(module => ({ default: module.TeamsPage })))
const EvaluationsPage = lazy(() => import('./EvaluationsPage.tsx').then(module => ({ default: module.EvaluationsPage })))
const ArtifactsPage = lazy(() => import('./ArtifactsPage.tsx').then(module => ({ default: module.ArtifactsPage })))
const ReplyActions = lazy(() => import('./ReplyActions.tsx').then(module => ({ default: module.ReplyActions })))
const ChatTokenUsage = lazy(() => import('./ChatTokenUsage.tsx').then(module => ({ default: module.ChatTokenUsage })))
const ChatContextUsage = lazy(() => import('./ChatContextUsage.tsx').then(module => ({ default: module.ChatContextUsage })))
const ChatSessionStats = lazy(() => import('./ChatSessionStats.tsx').then(module => ({ default: module.ChatSessionStats })))
const TracePanel = lazy(() => import('./TracePanel.tsx').then(module => ({ default: module.TracePanel })))
const WorktreePicker = lazy(() => import('./GitPanel.tsx').then(module => ({ default: module.WorktreePicker })))
const TopbarGitBadge = lazy(() => import('./GitPanel.tsx').then(module => ({ default: module.TopbarGitBadge })))
const GitPanel = lazy(() => import('./GitPanel.tsx').then(module => ({ default: module.GitPanel })))

const toolStatusKey: Record<ToolMessage['status'], MessageKey> = {
  queued: 'chat.toolQueued',
  running: 'chat.toolRunning',
  waiting: 'chat.toolWaiting',
  done: 'chat.toolDone',
  error: 'chat.toolError',
  stopped: 'chat.toolStopped',
  unknown: 'chat.toolUnknown',
}

function WorkspacePicker({ workspaces, selected, onSelect }: { workspaces: Workspace[]; selected: string; onSelect: (id: string) => void }) {
  const { t } = useI18n()
  const unavailable = t('sidebar.unavailableWorkspace')
  const options = workspaces.map(item => ({ value: item.id, label: item.label }))
  if (!workspaces.some(item => item.id === selected)) {
    options.unshift({ value: selected, label: unavailable })
  }
  return <SelectMenu ariaLabel={t('sidebar.workspaceLabel')} icon={<Folder size={16} aria-hidden="true" />}
    value={selected} fallbackLabel={unavailable} groups={[{ options }]} onSelect={onSelect} />
}

function DelegationToolCard({ message }: { message: ToolMessage }) {
  const { t } = useI18n()
  const status = t(toolStatusKey[message.status])
  const delegation = message.delegation
  const titleLabel = formatToolSummary(message, t)
  return <details className="tool-card delegation-tool-card">
    <summary>
      <span className="tool-label">{titleLabel}</span>
      {delegation?.role && (
        <span className="badge badge-xs badge-soft delegation-role-badge">{delegation.role}</span>
      )}
      {delegation?.external && (
        <span className="badge badge-xs badge-soft team-progress-ext-badge">{t('externalAgents.cliBadge')}</span>
      )}
      {message.status !== 'done' && <span className="tool-status" data-status={message.status}>· {status}</span>}
      <ChevronDown size={13} aria-hidden="true" />
    </summary>
    <div className="tool-detail delegation-tool-detail">
      {delegation?.taskSummary && (
        <p className="delegation-detail-line">
          <span className="delegation-detail-label">{t('delegation.taskLabel')}</span>
          <span>{delegation.taskSummary}</span>
        </p>
      )}
      {delegation?.resultSummary && (
        <p className="delegation-detail-line">
          <span className="delegation-detail-label">{t('delegation.resultLabel')}</span>
          <span>{delegation.resultSummary}</span>
        </p>
      )}
      {!delegation?.resultSummary && message.status === 'running' && (
        <p className="delegation-detail-hint">{t('delegation.runningInProgressHint')}</p>
      )}
      {!delegation?.resultSummary && message.status !== 'running' && !message.text && (
        <p className="delegation-detail-hint">{t('chat.noOutput')}</p>
      )}
      <div className="delegation-raw-group">
        {message.input && (
          <details className="delegation-raw-disclosure">
            <summary>{t('delegation.viewParameters')}</summary>
            <pre>{message.input}</pre>
          </details>
        )}
        {message.text && (
          <details className="delegation-raw-disclosure">
            <summary>{t('delegation.viewOutput')}</summary>
            <pre>{message.text}</pre>
          </details>
        )}
      </div>
    </div>
  </details>
}

function ToolCard({ message }: { message: ToolMessage }) {
  const { t } = useI18n()
  if (message.name === 'delegate_agent') {
    return <DelegationToolCard message={message} />
  }
  const status = t(toolStatusKey[message.status])
  return <details className="tool-card">
    <summary>
      <span className="tool-label">{formatToolSummary(message, t)}</span>
      {message.status !== 'done' && <span className="tool-status" data-status={message.status}>· {status}</span>}
      <ChevronDown size={13} aria-hidden="true" />
    </summary>
    <div className="tool-detail">
      {message.summary && <code>{message.name}</code>}
      {message.input && <><p>{t('chat.parameters')}</p><pre>{message.input}</pre></>}
      {message.text && <><p>{t('chat.output')}</p><pre>{message.text}</pre></>}
      {!message.text && <p>{message.status === 'running' ? t('chat.waitingForOutput') : t('chat.noOutput')}</p>}
    </div>
  </details>
}

function TraceSlot(props: Parameters<typeof TracePanel>[0]) {
  const { t } = useI18n()
  return <Suspense fallback={<p className="control-muted">{t('plugins.loadingTrace')}</p>}><TracePanel {...props} /></Suspense>
}

function WorktreePickerSlot(props: Parameters<typeof WorktreePicker>[0]) {
  return <Suspense fallback={null}><WorktreePicker {...props} /></Suspense>
}

function TopbarGitBadgeSlot(props: Parameters<typeof TopbarGitBadge>[0]) {
  return <Suspense fallback={null}><TopbarGitBadge {...props} /></Suspense>
}

function GitPanelSlot(props: Parameters<typeof GitPanel>[0]) {
  const { t } = useI18n()
  return <Suspense fallback={<div className="chat-files-body"><p className="control-muted">{t('git.loading')}</p></div>}><GitPanel {...props} /></Suspense>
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
  { id: 'developer-tools', name: 'Harness Lab', description: 'Show Evaluations, Save to eval, chat Trace, Session stats (TTFT/TPS), Git worktree controls, and OpenTelemetry export.',
    optional: true, defaultInstalled: false, apply(ctx) {
      ctx.effect(() => ctx.uiSlots.register('conversation.trace', 'Trace', TraceSlot))
      ctx.effect(() => ctx.uiSlots.register('workspace.worktree-picker', 'Git worktree picker', WorktreePickerSlot))
      ctx.effect(() => ctx.uiSlots.register('conversation.git-badge', 'Git worktree badge', TopbarGitBadgeSlot))
      ctx.effect(() => ctx.uiSlots.register('conversation.git-panel', 'Git side panel', GitPanelSlot))
      ctx.effect(() => ctx.uiSlots.register('composer.stats', 'Session stats', props =>
        <Suspense fallback={null}><ChatSessionStats {...props} /></Suspense>))
    } },
  { id: 'management', name: 'Management pages', description: 'Settings, plugin management, and sidebar navigation.', apply: controlsPlugin },
  { id: 'workspaces', name: 'Workspaces', description: 'Create workspaces and browse their sessions.', apply: workspacePlugin },
  { id: 'model', name: 'Model context', description: 'Choose the model for your conversation.', apply: modelPlugin },
  { id: 'tool-results', name: 'Tool results', description: 'Show tool calls and output in the conversation.', apply: toolPlugin },
  { id: 'reply-actions', name: 'Reply actions', description: 'Copy replies, leave feedback, and inspect token and context usage.', apply(ctx) {
    ctx.effect(() => ctx.uiSlots.register('transcript.reply-actions', 'Reply actions', props =>
      <Suspense fallback={null}><ReplyActions {...props} /></Suspense>))
    ctx.effect(() => ctx.uiSlots.register('composer.stats', 'Token usage', props =>
      <Suspense fallback={null}><ChatTokenUsage {...props} /></Suspense>))
    ctx.effect(() => ctx.uiSlots.register('composer.stats', 'Context usage', props =>
      <Suspense fallback={null}><ChatContextUsage {...props} /></Suspense>))
  } },
  { id: 'profiles', name: 'Agents', description: 'Create and manage reusable custom agents.', apply(ctx) {
    ctx.effect(() => ctx.uiSlots.register('control.section', 'profiles', props => props.page === 'profiles'
      ? <ProfilesPage profiles={props.profiles} added={props.profileAdded} changed={props.changed} startChat={id => props.useProfile(id)} openDiscover={() => props.openDiscover('agent')} /> : null))
  } },
  { id: 'teams', name: 'Teams', description: 'Configure agents, handoffs, and team workflows.', apply(ctx) {
    ctx.effect(() => ctx.uiSlots.register('control.section', 'teams', props => props.page === 'teams'
      ? <TeamsPage teams={props.teams} profiles={props.profiles} added={props.teamAdded} removed={props.teamRemoved} startChat={id => props.useProfile('team:' + id)} openDiscover={() => props.openDiscover('team')} /> : null))
  } },
  { id: 'evaluations', name: 'Evaluations', description: 'Manage evaluation datasets, graders, and persistent batch runs.', apply(ctx) {
    ctx.effect(() => ctx.uiSlots.register('control.section', 'evaluations', props => props.page === 'evaluations'
      ? <EvaluationsPage workspace={props.workspace} workspaces={props.workspaces} profiles={props.profiles} teams={props.teams} openSession={props.openSession} diagnoseSession={props.diagnoseSession} /> : null))
  } },
  { id: 'library', name: 'Library', description: 'Browse deliverables from all chats.', apply(ctx) {
    ctx.effect(() => ctx.uiSlots.register('control.section', 'library', props => props.page === 'library'
      ? <ArtifactsPage openSession={props.openSession} workspaces={props.workspaces} startChat={props.startChat ?? props.close} /> : null))
  } },
  { id: 'skills', name: 'Skills', description: 'Browse and load installed Pi and workspace skills.', apply(ctx) {
    ctx.effect(() => ctx.uiSlots.register('plugins.section', 'skills', props =>
      props.tab === 'skills' ? <SkillsPage workspace={props.workspace} revision={props.skillDiscoveryRevision} useSkill={props.useSkill} openDiscover={() => props.openDiscover('skill')} /> : null))
  } },
  { id: 'automations', name: 'Automation panel', description: 'Manage scheduled tasks.', apply(ctx) {
    ctx.effect(() => ctx.uiSlots.register('control.section', 'automations', props =>
      props.page === 'automations' ? <AutomationsPage workspace={props.workspace} workspaces={props.workspaces} profiles={props.profiles} openSession={props.openSession} changed={props.changed} /> : null))
  } },
  { id: 'integrations', name: 'Integrations panel', description: 'Manage MCP server configurations.', apply(ctx) {
    ctx.effect(() => ctx.uiSlots.register('plugins.section', 'integrations', props => props.tab === 'integrations' ? <McpPage openDiscover={() => props.openDiscover('mcp')} /> : null))
  } },
]
