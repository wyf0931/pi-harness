import { TurnProcess, fileSource, isProcess, transcriptTurns } from './TurnProcess.tsx'
import { DelegationProgressTree, TeamProgressTree } from './TeamProgressTree.tsx'
import { budgetsEqual, TeamBudgetPicker } from './TeamBudgetPicker.tsx'
import { UserQuestionCard } from './UserQuestionCard.tsx'
import { ToolApprovalCard } from './ToolApprovalCard.tsx'
import { AssistantMarkdown } from './AssistantMarkdown.tsx'
import { MarkdownContent } from './MarkdownContent.tsx'
import { QueueDock } from './QueueDock.tsx'
import { useSlashMenu } from './SlashMenu.tsx'
import { useMentionMenu } from './ComposerMentions.tsx'
import { OnboardingCard, StarterChips } from './OnboardingCard.tsx'
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ClipboardEvent, CSSProperties, DragEvent, FormEvent, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { ArrowUp, Check, Folder, GitBranch, Menu, PanelLeftClose, PanelLeftOpen, PanelRight, Paperclip, Pencil, Plus, Search, Shield, Square, UserRound, UsersRound, X } from 'lucide-react'
import { DEFAULT_PROFILE_ID, MAX_CHAT_FILE_BYTES, MAX_CHAT_FILES } from '../../../packages/protocol/index.ts'
import type { AgentProfile, AgentTeam, BusyInputMode, CreateSessionWorktreeInput, LiveRetry, Message, RegistryResourceKind, SessionModelChoice, Session, SessionActivity, Settings, Snapshot, StageAction, TeamBudget } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { CommandPalette } from './CommandPalette.tsx'
import { controls } from './control-api.ts'
import { ChatFiles } from './ChatFiles.tsx'
import { SelectMenu } from './SelectMenu.tsx'
import { errorText } from './control-ui.tsx'
import { resolveClientEffectiveSandbox } from './SandboxSettings.tsx'
import type { ContentPage, ControlPage, PluginTab, SettingsSection } from './plugins.tsx'
import { Slot, useHarnessLab } from './plugins.tsx'

import { draftRoute, useNavigation } from './navigation.ts'
import { isImeComposing } from './keyboard.ts'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { resolveStageRoutingClient } from './StageRoutingFields.tsx'
import { useAppearance } from './Appearance.tsx'
import { emitShortcutAction, formatShortcut, matchCustomShortcut, matchesShortcut, SHORTCUT_ACTION_EVENT, useShortcutState } from './shortcuts.ts'
import type { ModelPickerStageRouting } from './ModelPicker.tsx'
import { CHECK_FOR_UPDATES_EVENT, setKeepAwake, useDesktopApp, useDesktopUpdates } from './desktop.ts'
import { useDesktopNotifications } from './notifications.ts'
import { useToast } from './Toast.tsx'

const stageActionLabelKeys: Record<StageAction, MessageKey> = {
  enter: 'stage.action.enter', plan: 'stage.action.plan', replan: 'stage.action.replan',
  verify: 'stage.action.verify', fix: 'stage.action.fix', approve: 'stage.action.approve',
}

type SavedDraft = { text: string; attachments: File[]; error?: string }
const savedDrafts = new Map<string, SavedDraft>()

const SIDEBAR_WIDTH_KEY = 'ohmyagent.sidebar-width'
const SIDEBAR_DEFAULT_WIDTH = 280
const SIDEBAR_MIN_WIDTH = 220
const SIDEBAR_MAX_WIDTH = 400

function clampSidebarWidth(value: number) {
  return Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.round(value)))
}

function readSidebarWidth() {
  try {
    const parsed = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY))
    return Number.isFinite(parsed) && parsed > 0 ? clampSidebarWidth(parsed) : SIDEBAR_DEFAULT_WIDTH
  } catch {
    return SIDEBAR_DEFAULT_WIDTH
  }
}

function draftKey(sessionId?: number) {
  return sessionId !== undefined ? String(sessionId) : 'draft'
}

export function App() {
  const { t } = useI18n()
  const toast = useToast()
  const [settings, setSettings] = useState<Settings>()
  const [sessions, setSessions] = useState<Session[]>([])
  const [activityRunning, setActivityRunning] = useState<ReadonlySet<number> | null>(null)
  const [activityWaiting, setActivityWaiting] = useState<ReadonlySet<number>>(() => new Set())
  const [completedSessions, setCompletedSessions] = useState<ReadonlySet<number>>(() => new Set())
  const [teams, setTeams] = useState<AgentTeam[]>([])
  const [profiles, setProfiles] = useState<AgentProfile[]>([])
  const developerTools = useHarnessLab()
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false)
  const [draftWorkspace, setWorkspace] = useState('')
  const [drawer, setDrawer] = useState(false)
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('ohmyagent.sidebar-collapsed') === 'true')
  const [sidebarWidth, setSidebarWidth] = useState(readSidebarWidth)
  const [resizingSidebar, setResizingSidebar] = useState(false)
  const [skillDiscoveryRevision, setSkillDiscoveryRevision] = useState(0)
  const [prefill, setPrefill] = useState<{ text: string; id: string; profileId?: string }>({ text: '', id: '' })
  const [error, setError] = useState('')
  const [settingsSection, setSettingsSection] = useState<SettingsSection>()
  const [updateFocusNonce, setUpdateFocusNonce] = useState(0)
  const desktopApp = useDesktopApp()
  const [updateState] = useDesktopUpdates(desktopApp)
  const updateAvailable = Boolean(updateState && (updateState.phase === 'available' || updateState.phase === 'ready'))
  const [appearance, updateAppearance] = useAppearance()
  const shortcutState = useShortcutState()

  const onPop = useCallback(() => { setDrawer(false); setError('') }, [])
  const navigation = useNavigation(onPop)
  const { route, navigate } = navigation
  const showSettings = route.kind === 'settings'
  const control = route.kind === 'control' ? route : showSettings ? navigation.settingsFrom : undefined
  const page = control?.page ?? null
  const chat = route.kind === 'chat' ? route : navigation.chat ?? draftRoute
  const selected = chat.session ?? null
  const trace = chat.trace
  const session = sessions.find(item => item.id === selected)
  const activeDraft = settings?.workspaces.find(item => item.id === draftWorkspace)
  const workspace = session?.workspace ?? activeDraft?.id ?? settings?.defaultWorkspace ?? ''
  const currentWorkspace = settings?.workspaces.find(item => item.id === workspace)
  const viewing = page === null ? selected : null
  const viewingRef = useRef<number | null>(viewing)
  viewingRef.current = viewing
  const sessionsRef = useRef(sessions)
  sessionsRef.current = sessions
  const sessionsLoadedRef = useRef(false)
  const prevRunningRef = useRef<ReadonlySet<number> | null>(null)
  const runningSessions = useMemo<ReadonlySet<number>>(
    () => activityRunning ?? new Set(sessions.filter(item => item.busy).map(item => item.id)),
    [activityRunning, sessions],
  )
  const backgroundRunningCount = sessions.reduce(
    (count, item) => count + (runningSessions.has(item.id) && (page !== null || item.id !== selected) ? 1 : 0),
    0,
  )
  const backgroundCompletedCount = sessions.reduce(
    (count, item) => count + (!runningSessions.has(item.id) && completedSessions.has(item.id) ? 1 : 0),
    0,
  )
  const sidebarActivity = backgroundRunningCount > 0 ? 'running' : backgroundCompletedCount > 0 ? 'completed' : undefined
  const sidebarActivityNote = backgroundRunningCount > 0
    ? t('sidebar.chatsRunning', { count: backgroundRunningCount })
    : backgroundCompletedCount > 0
      ? t('sidebar.chatsCompleted', { count: backgroundCompletedCount })
      : undefined

  function load() {
    setError('')
    void Promise.all([api.settings(), api.sessions(), controls.profiles(), controls.teams()]).then(([config, existing, availableProfiles, availableTeams]) => {
      sessionsLoadedRef.current = true
      setSettings(config)
      setSessions(existing)
      setProfiles(availableProfiles)
      setTeams(availableTeams)
    }).catch(error => setError(errorText(error)))
  }

  useEffect(load, [])

  const handleNotificationClick = useCallback((payload: { sessionId?: number; targetPage?: 'automations'; traceRunId?: string }) => {
    setError('')
    setDrawer(false)
    if (typeof payload.sessionId === 'number') {
      void api.sessions().then(items => {
        setSessions(items)
        const target = items.find(item => item.id === payload.sessionId)
        if (target) {
          navigate({ kind: 'chat', session: target.id, ...(payload.traceRunId ? { trace: payload.traceRunId } : {}) })
        } else if (payload.targetPage === 'automations') {
          navigate({ kind: 'control', page: 'automations' })
        }
      }).catch(() => {
        navigate({ kind: 'chat', session: payload.sessionId, ...(payload.traceRunId ? { trace: payload.traceRunId } : {}) })
      })
      return
    }
    if (payload.targetPage === 'automations') {
      navigate({ kind: 'control', page: 'automations' })
    }
  }, [navigate])

  useDesktopNotifications({
    settings: settings?.notifications,
    desktop: desktopApp,
    viewingSessionId: viewing,
    toast,
    t,
    onNavigate: handleNotificationClick,
  })

  useEffect(() => {
    if (!desktopApp || !settings || settings.hostPlatform !== 'darwin') return
    void setKeepAwake(settings.keepAwake.enabled).catch(() => {})
  }, [desktopApp, settings?.hostPlatform, settings?.keepAwake.enabled])

  useEffect(() => {
    if (viewing === null) return
    setCompletedSessions(current => {
      if (!current.has(viewing)) return current
      const next = new Set(current)
      next.delete(viewing)
      return next
    })
  }, [viewing])

  useEffect(() => {
    const stream = api.sessionEvents()
    stream.onmessage = event => {
      let payload: Partial<SessionActivity>
      try { payload = JSON.parse(event.data) as Partial<SessionActivity> }
      catch { return }
      if (!Array.isArray(payload?.running)) return
      const next = new Set(payload.running.filter((id): id is number => typeof id === 'number'))
      const nextWaiting = new Set(Array.isArray(payload.waiting) ? payload.waiting.filter((id): id is number => typeof id === 'number') : [])
      const previous = prevRunningRef.current
      prevRunningRef.current = next
      setActivityRunning(next)
      setActivityWaiting(nextWaiting)
      setCompletedSessions(current => {
        let updated: Set<number> | undefined
        for (const id of next) {
          if (current.has(id)) {
            updated ??= new Set(current)
            updated.delete(id)
          }
        }
        if (previous) {
          for (const id of previous) {
            if (!next.has(id) && id !== viewingRef.current && sessionsRef.current.some(item => item.id === id)) {
              updated ??= new Set(current)
              updated.add(id)
            }
          }
        }
        return updated ?? current
      })
      if (sessionsLoadedRef.current && [...next].some(id => {
        const existing = sessionsRef.current.find(item => item.id === id)
        return !existing || existing.title === 'New session'
      })) {
        void api.sessions().then(setSessions).catch(() => {})
      }
    }
    return () => stream.close()
  }, [])

  useEffect(() => {
    localStorage.setItem('ohmyagent.sidebar-collapsed', String(collapsed))
  }, [collapsed])

  useEffect(() => {
    function onShortcut(event: KeyboardEvent) {
      if (event.repeat || event.defaultPrevented || isImeComposing(event) || document.querySelector('dialog[open]:modal')) return
      if (matchesShortcut(event, 'Mod+=') || matchesShortcut(event, 'Shift+Mod+=')) {
        event.preventDefault()
        updateAppearance({
          contentFontSize: Math.min(22, appearance.contentFontSize + 1),
          codeFontSize: Math.min(16, appearance.codeFontSize + 1),
        })
        return
      }
      if (matchesShortcut(event, 'Mod+-')) {
        event.preventDefault()
        updateAppearance({
          contentFontSize: Math.max(10, appearance.contentFontSize - 1),
          codeFontSize: Math.max(10, appearance.codeFontSize - 1),
        })
        return
      }
      const action = matchCustomShortcut(event, shortcutState.bindings)
      if (!action) return
      let handled = true
      if (action === 'command.palette') {
        setCommandPaletteOpen(true)
      } else if (action === 'session.new') {
        if (!settings || !workspace) handled = false
        else startDraft()
      } else if (action === 'sidebar.toggle') {
        if (matchMedia('(max-width: 710px)').matches) setDrawer(value => !value)
        else setCollapsed(value => !value)
      } else if (action === 'settings.open') {
        openSettingsSection()
      } else if (action === 'shortcuts.cheatsheet') {
        openSettingsSection('shortcuts')
      } else if (action === 'files.toggle') {
        if (page !== null) handled = false
        else emitShortcutAction(action)
      } else {
        emitShortcutAction(action)
      }
      if (handled) event.preventDefault()
    }
    window.addEventListener('keydown', onShortcut)
    return () => window.removeEventListener('keydown', onShortcut)
  }, [shortcutState.bindings, settings, workspace, page, appearance.contentFontSize, appearance.codeFontSize])

  useEffect(() => {
    function onCheckUpdates() {
      openSettingsSection('general')
      setUpdateFocusNonce(value => value + 1)
    }
    window.addEventListener(CHECK_FOR_UPDATES_EVENT, onCheckUpdates)
    return () => window.removeEventListener(CHECK_FOR_UPDATES_EVENT, onCheckUpdates)
  }, [chat, control])

  function select(session: Session | null, run?: string) {
    setPrefill({ text: '', id: '' })
    navigate(session ? { kind: 'chat', session: session.id, trace: run } : draftRoute)
    setError('')
    setDrawer(false)
  }

  function diagnoseSession(sessionId: number, runId?: string, targetWorkspaceId?: string) {
    const targetSession = sessions.find(item => item.id === sessionId)
    const diagnosticAgent = profiles.find(item => item.tools?.includes('inspect_session_trace') && item.tools?.includes('get_project_cost_report'))
      ?? profiles.find(item => item.tools?.includes('inspect_session_trace'))
      ?? (targetSession?.profile?.id ? profiles.find(item => item.id === targetSession.profile?.id) : undefined)
      ?? profiles.find(item => item.id === DEFAULT_PROFILE_ID)
    const targetWorkspace = targetWorkspaceId
      ?? targetSession?.workspace
      ?? workspace
    const id = String(sessionId)
    const prompt = runId
      ? t('trace.diagnosePromptWithRun', { sessionId: id, runId })
      : t('trace.diagnosePrompt', { sessionId: id })
    startDraft(prompt, targetWorkspace, diagnosticAgent?.id)
  }

  function chooseTrace(run?: string) {
    if (session) navigate({ kind: 'chat', session: session.id, trace: run })
  }

  async function create(choice?: SessionModelChoice, selection = DEFAULT_PROFILE_ID, worktree?: CreateSessionWorktreeInput, stageRouting?: { enabled: boolean }, teamBudget?: TeamBudget | null) {
    const team = selection.startsWith('team:') ? selection.slice(5) : undefined
    const session = await api.create(
      workspace,
      choice,
      team ? undefined : selection,
      team,
      worktree && worktree.mode !== 'main' ? worktree : undefined,
      team ? undefined : stageRouting,
      team ? teamBudget : undefined,
    )
    setSessions(current => [session, ...current])
    return session
  }

  async function deleteSession(id: number, options?: { removeWorktree?: boolean; forceRemoveWorktree?: boolean }) {
    await api.deleteSession(id, options)
    setSessions(items => items.filter(item => item.id !== id))
    setCompletedSessions(current => {
      if (!current.has(id)) return current
      const next = new Set(current)
      next.delete(id)
      return next
    })
    setActivityRunning(current => {
      if (!current?.has(id)) return current
      const next = new Set(current)
      next.delete(id)
      return next
    })
    if (new URLSearchParams(location.search).get('session') === String(id)) {
      navigate(draftRoute, {}, true)
    }
  }

  async function pinSession(id: number, pinned: boolean) {
    try {
      const { pinnedAt } = await api.setPinned(id, { pinned })
      setSessions(items => items.map(item => item.id === id ? { ...item, pinnedAt } : item))
      setError('')
    } catch (cause) { setError(errorText(cause)) }
  }

  async function renameSession(id: number, title: string) {
    const updated = await api.renameSession(id, { title })
    setSessions(items => items.map(item => item.id === id ? updated : item))
    setError('')
  }

  function sessionForked(child: Session) {
    setSessions(current => {
      const filtered = current.filter(item => item.id !== child.id)
      const parentId = child.forkedFrom?.sessionId
      const parentIndex = parentId === undefined ? -1 : filtered.findIndex(item => item.id === parentId)
      if (parentIndex === -1) return [child, ...filtered]
      return [...filtered.slice(0, parentIndex), child, ...filtered.slice(parentIndex)]
    })
    select(child)
  }

  function startDraft(text = '', workspaceId = '', profileId?: string) {
    setWorkspace(workspaceId)
    select(null)
    setPrefill({ text, id: crypto.randomUUID(), profileId })
  }

  async function refresh() {
    const [config, existing, availableProfiles, availableTeams] = await Promise.all([
      api.settings(), api.sessions(), controls.profiles(), controls.teams(),
    ])
    setSettings(config)
    setSessions(existing)
    setProfiles(availableProfiles)
    setTeams(availableTeams)
  }

  function reload() {
    void refresh().catch(cause => setError(errorText(cause)))
  }

  function selectWorkspace(id: string) { setWorkspace(id); select(null) }
  function openPage(target: ControlPage) {
    if (target === 'settings') {
      setSettingsSection(undefined)
      navigate({ kind: 'settings' }, { chat, settingsFrom: control })
    } else if (target !== page) navigate({ kind: 'control', page: target }, { chat })
    setDrawer(false)
  }

  function openSettingsSection(section?: SettingsSection) {
    setSettingsSection(section)
    navigate({ kind: 'settings', ...(section ? { section } : {}) }, { chat, settingsFrom: control })
    setDrawer(false)
  }

  function choosePluginTab(tab: PluginTab, kind?: RegistryResourceKind) {
    navigate({
      kind: 'control',
      page: 'plugins',
      tab,
      ...(tab === 'discover' && kind ? { discoverKind: kind } : {}),
    }, { chat })
  }

  function openDiscover(kind?: RegistryResourceKind) {
    choosePluginTab('discover', kind)
  }

  function openControlPage(target: ContentPage, tab?: PluginTab) {
    navigate({
      kind: 'control',
      page: target,
      ...(target === 'plugins' && tab ? { tab } : {}),
    }, { chat })
  }

  function closeSettings() {
    if (navigation.chat) history.back()
    else navigate(draftRoute, {}, true)
  }

  function saveSidebarWidth(width: number) {
    const clamped = clampSidebarWidth(width)
    setSidebarWidth(clamped)
    try { localStorage.setItem(SIDEBAR_WIDTH_KEY, String(clamped)) } catch { /* ignore */ }
  }

  function resetSidebarWidth() {
    setSidebarWidth(SIDEBAR_DEFAULT_WIDTH)
    try { localStorage.removeItem(SIDEBAR_WIDTH_KEY) } catch { /* ignore */ }
  }

  function startSidebarResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || window.innerWidth <= 768) return
    event.preventDefault()
    const startX = event.clientX
    const startWidth = sidebarWidth
    setResizingSidebar(true)
    const onMove = (moveEvent: PointerEvent) => {
      saveSidebarWidth(startWidth + (moveEvent.clientX - startX))
    }
    const onEnd = () => {
      setResizingSidebar(false)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
  }

  function handleSidebarResizeKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ArrowRight') { event.preventDefault(); saveSidebarWidth(sidebarWidth + 10) }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); saveSidebarWidth(sidebarWidth - 10) }
    else if (event.key === 'Home') { event.preventDefault(); saveSidebarWidth(SIDEBAR_MIN_WIDTH) }
    else if (event.key === 'End') { event.preventDefault(); saveSidebarWidth(SIDEBAR_MAX_WIDTH) }
    else if (event.key === 'Enter' || event.key === '0') { event.preventDefault(); resetSidebarWidth() }
  }

  return <div className="app-shell" data-sidebar-collapsed={collapsed}
    style={{ '--sidebar-width': `${sidebarWidth}px` } as CSSProperties}
    data-resizing={resizingSidebar ? 'true' : undefined}>
    {drawer && <button className="mobile-backdrop" aria-label={t('nav.closeSidebar')} onClick={() => setDrawer(false)} />}
    <aside id="navigation" className={drawer ? 'sidebar open' : 'sidebar'}>
      <div className="brand"><BrandMark /> <span>Omatelier</span>
        <button className="btn btn-ghost icon-button collapse-sidebar" type="button" aria-label={t('nav.collapseSidebar')}
          title={t('nav.collapseSidebar')} aria-controls="navigation" aria-expanded={true} onClick={() => setCollapsed(true)}><PanelLeftClose size={18} /></button>
        <button className="btn btn-ghost icon-button mobile-only" aria-label={t('nav.closeSidebar')} onClick={() => setDrawer(false)}><X size={19} /></button>
      </div>
      <button className="btn new-session" onClick={() => startDraft()} disabled={!settings || !workspace}><Plus size={18} /> {t('nav.newChat')}</button>
      <button
        type="button"
        className="btn btn-ghost sidebar-command-trigger"
        aria-label={t('commandPalette.openAria')}
        title={t('commandPalette.openAria')}
        onClick={() => { setDrawer(false); setCommandPaletteOpen(true) }}
      >
        <Search size={14} aria-hidden="true" />
        <span className="sidebar-command-label">{t('commandPalette.triggerLabel')}</span>
        <kbd>{formatShortcut(shortcutState.bindings['command.palette'])}</kbd>
      </button>
      <Slot name="sidebar.panels" props={{ page, open: openPage }} />
      <Slot name="sidebar.workspaces" props={{
        workspaces: settings?.workspaces ?? [], defaultWorkspace: settings?.defaultWorkspace, sessions, runningSessions, waitingSessions: activityWaiting, completedSessions, workspace, selected,
        canChooseWorkspaceFolder: settings?.canChooseWorkspaceFolder,
        selectWorkspace, newChat: id => startDraft('', id), selectSession: select, deleteSession, pinSession, renameSession,
        added: id => { selectWorkspace(id); reload() },
        workspaceChanged: async removed => {
          await refresh()
          if (removed) setWorkspace(current => current === removed ? '' : current)
        },
      }} />
      <Slot name="sidebar.footer" props={{ page: showSettings ? 'settings' : page, open: openPage, updateAvailable }} />
      <div
        className="resize-handle sidebar-resize-handle"
        role="separator"
        aria-orientation="vertical"
        aria-label={t('layout.resizeSidebar')}
        aria-valuenow={sidebarWidth}
        aria-valuemin={SIDEBAR_MIN_WIDTH}
        aria-valuemax={SIDEBAR_MAX_WIDTH}
        tabIndex={0}
        title={t('layout.resizeSidebar')}
        data-active={resizingSidebar ? 'true' : undefined}
        onPointerDown={startSidebarResize}
        onDoubleClick={resetSidebarWidth}
        onKeyDown={handleSidebarResizeKey}
      />
    </aside>

    <main className="main-pane">
      <div className="shell-actions">
        <button className="btn btn-ghost icon-button mobile-only sidebar-activity-anchor" aria-label={t('nav.openSidebar')}
          title={sidebarActivityNote ? t('nav.openNavigationWithActivity', { activity: sidebarActivityNote }) : t('nav.openSidebar')}
          aria-description={sidebarActivityNote} data-sidebar-activity={sidebarActivity}
          aria-controls="navigation" aria-expanded={drawer} onClick={() => setDrawer(true)}>
          <Menu size={20} />
          {sidebarActivity && <span className="sidebar-activity-pip" data-state={sidebarActivity} aria-hidden="true" />}
        </button>
        <div className="collapsed-actions">
          <button className="btn btn-ghost icon-button sidebar-activity-anchor" type="button" aria-label={t('nav.expandSidebar')}
            title={sidebarActivityNote ? t('nav.expandSidebarWithActivity', { activity: sidebarActivityNote }) : t('nav.expandSidebar')}
            aria-description={sidebarActivityNote} data-sidebar-activity={sidebarActivity}
            aria-controls="navigation" aria-expanded={false} onClick={() => setCollapsed(false)}>
            <PanelLeftOpen size={18} />
            {sidebarActivity && <span className="sidebar-activity-pip" data-state={sidebarActivity} aria-hidden="true" />}
          </button>
          <button className="btn btn-ghost icon-button" type="button" aria-label={t('nav.newChat')} title={t('nav.newChat')}
            onClick={() => startDraft()} disabled={!settings || !workspace}><Plus size={18} /></button>
        </div>
      </div>
      {error && <div role="alert" className="alert app-error">{error}{!settings && <button className="btn btn-sm" onClick={load}>{t('common.retry')}</button>}</div>}
      {settings && page && <Slot name="control.page" props={{ page, pluginTab: control?.tab ?? 'extensions', discoverKind: control?.discoverKind, choosePluginTab, openDiscover, openControlPage, workspace, workspaces: settings?.workspaces ?? [], profiles, teams, skillDiscoveryRevision, close: () => navigate(session ? chat : draftRoute),
        teamAdded: team => setTeams(current => current.some(item => item.id === team.id)
          ? current.map(item => item.id === team.id ? team : item)
          : [...current, team]),
        teamRemoved: id => setTeams(current => current.filter(item => item.id !== id)),
        profileAdded: profile => {
          setProfiles(current => current.some(item => item.id === profile.id)
            ? current.map(item => item.id === profile.id ? profile : item)
            : [...current, profile])
        },
        changed: reload, openSession: (id, run) => {
          void api.sessions().then(items => {
            setSessions(items)
            const target = items.find(item => item.id === id)
            if (target) select(target, run)
          }).catch(cause => setError(errorText(cause)))
        },
        useSkill: content => startDraft(content, workspace),
        useProfile: selection => startDraft('', workspace, selection),
        startChat: () => startDraft('', workspace),
        diagnoseSession,
      }} />}
      {settings && <div className="conversation-host" hidden={Boolean(page)}><Conversation key={session?.id ?? 'draft'}
        session={session} sessions={sessions} workspaceName={session?.originalWorkspace?.label ?? currentWorkspace?.label ?? t('sidebar.unavailableWorkspace')} settings={settings} prefill={prefill} enabled={Boolean(currentWorkspace)}
        trace={developerTools ? trace : undefined} developerTools={developerTools} chooseTrace={chooseTrace} diagnoseSession={diagnoseSession} visible={!page}
        profiles={profiles}
        teams={teams}
        openModelSettings={() => openSettingsSection('models')}
        create={create} select={select} renameSession={renameSession} onForked={sessionForked} modelChanged={updated => setSessions(items => items.map(item => item.id === updated.id ? updated : item))}
        workspacePicker={!session && <Slot name="workspace.picker" props={{
          workspaces: settings.workspaces, selected: workspace,
          onSelect: selectWorkspace,
        }} />}
        refresh={reload} workspace={session?.workspace ?? workspace} /></div>}
    </main>
    {settings && showSettings && <Slot name="settings.dialog" props={{ profiles, workspaces: settings.workspaces, busyEnter: settings.busyEnter, turnLimits: settings.turnLimits, retryPolicy: settings.retryPolicy, guardrailPolicy: settings.guardrailPolicy, sandboxPolicy: settings.sandboxPolicy, sandboxStatus: settings.sandboxStatus, telemetry: settings.telemetry,
      notifications: settings.notifications,
      notificationsChanged: next => setSettings(current => current && { ...current, notifications: next }),
      keepAwake: settings.keepAwake,
      keepAwakeChanged: next => setSettings(current => current && { ...current, keepAwake: next }),
      hostPlatform: settings.hostPlatform,
      canChooseWorkspaceFolder: settings.canChooseWorkspaceFolder, initialSection: settingsSection ?? (route.kind === 'settings' ? route.section : undefined),
      activeSessionsCount: runningSessions.size, updateFocusNonce,
      busyEnterChanged: mode => setSettings(current => current && { ...current, busyEnter: mode }), close: closeSettings, changed: reload, skillDiscoveryChanged: () => setSkillDiscoveryRevision(current => current + 1) }} />}
    {settings && commandPaletteOpen && (
      <CommandPalette
        close={() => setCommandPaletteOpen(false)}
        workspaces={settings.workspaces}
        currentWorkspaceId={workspace}
        profiles={profiles}
        teams={teams}
        sessions={sessions}
        onNewChat={() => startDraft()}
        onOpenPage={openPage}
        onOpenDiscover={() => choosePluginTab('discover')}
        onOpenSettings={openSettingsSection}
        onSelectWorkspace={selectWorkspace}
        onSelectSession={target => select(target)}
        onStartWithTarget={selection => startDraft('', workspace, selection)}
      />
    )}
  </div>
}

function BrandMark({ size = 24 }: { size?: number }) {
  return <img className="brand-mark" src="/omatelier.svg" width={size} height={size} alt="" />
}

function RetryNotice({ retry }: { retry: LiveRetry }) {
  const { t } = useI18n()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [retry.at, retry.attempt])
  const remaining = Math.max(0, Math.ceil((retry.at - now) / 1000))
  const text = remaining > 0
    ? t('chat.retrying', { attempt: retry.attempt, max: retry.maxRetries, seconds: remaining })
    : t('chat.retryingNow', { attempt: retry.attempt, max: retry.maxRetries })
  return <p role="status" className="run-state">
    <span className="loading loading-dots loading-xs" />
    {` ${text}${retry.error ? ' · ' + retry.error : ''}`}
  </p>
}

function messageEntryId(messageId: string): number | undefined {
  const match = /^(?:output-)?(\d+)(?::|$)/.exec(messageId)
  if (!match) return undefined
  const value = Number(match[1])
  return Number.isSafeInteger(value) ? value : undefined
}

function Conversation({ session, sessions, settings, enabled, profiles, teams, create, select, renameSession, onForked, refresh, workspacePicker, workspaceName, prefill, openModelSettings, modelChanged,
  trace, developerTools, chooseTrace, diagnoseSession, visible, workspace }: {
  workspace: string
  session?: Session; sessions: Session[]; settings: Settings; enabled: boolean; profiles: AgentProfile[]; teams: AgentTeam[]
  create: (choice?: SessionModelChoice, profile?: string, worktree?: CreateSessionWorktreeInput, stageRouting?: { enabled: boolean }, teamBudget?: TeamBudget | null) => Promise<Session>; select: (session: Session) => void; renameSession: (id: number, title: string) => Promise<void>; onForked: (session: Session) => void; refresh: () => void; workspacePicker: ReactNode; workspaceName: string; prefill: { text: string; id: string; profileId?: string }; openModelSettings: () => void; modelChanged: (session: Session) => void
  trace?: string; developerTools: boolean; chooseTrace: (run?: string) => void; diagnoseSession: (sessionId: number, runId?: string, workspaceId?: string) => void; visible: boolean
}) {
  const { t } = useI18n()
  const key = draftKey(session?.id)
  const initialSaved = savedDrafts.get(key)
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [older, setOlder] = useState<{ messages: Message[]; before?: number; anchor: number }>({ messages: [], anchor: 0 })
  const [draft, setDraft] = useState(() => (!session && prefill.id ? prefill.text : '') || initialSaved?.text || '')
  const slash = useSlashMenu(workspace, draft, setDraft, visible, session?.originalWorkspace ? session.id : undefined)
  const mention = useMentionMenu({
    workspace,
    draft,
    setDraft,
    input: slash.input,
    visible,
    disabled: slash.open,
    session: session?.originalWorkspace ? session.id : undefined,
  })
  const [dragging, setDragging] = useState(false)
  const dragDepth = useRef(0)
  const [escStopHint, setEscStopHint] = useState(false)
  const [editingMessage, setEditingMessage] = useState<{ id: string; text: string }>()
  const [resendingMessage, setResendingMessage] = useState(false)
  const [profileId, setProfileId] = useState(() => (!session && prefill.profileId) || DEFAULT_PROFILE_ID)
  const [worktreeChoice, setWorktreeChoice] = useState<CreateSessionWorktreeInput>({ mode: 'main' })
  const [drawerTab, setDrawerTab] = useState<'files' | 'git'>('files')
  const [requestedFile, setRequestedFile] = useState<{ artifactId?: number; path?: string; title?: string; nonce: number }>()
  const [error, setError] = useState(() => initialSaved?.error ?? '')
  const [posting, setPosting] = useState(false)
  const [draftModel, setDraftModel] = useState<{ choice: SessionModelChoice; label: string }>()
  const [draftStageOverride, setDraftStageOverride] = useState<boolean>()
  const [draftTeamBudgetOverride, setDraftTeamBudgetOverride] = useState<TeamBudget | null | undefined>(undefined)
  const [changingModel, setChangingModel] = useState(false)
  const [changingBudget, setChangingBudget] = useState(false)
  const [paging, setPaging] = useState(false)
  const [connected, setConnected] = useState(false)
  const [filesOpen, setFilesOpen] = useState(false)
  const [source, setSource] = useState<string>()
  const [attachments, setAttachments] = useState<File[]>(() => initialSaved?.attachments ?? [])
  const [appliedPrefillId, setAppliedPrefillId] = useState(prefill.id)
  const prevWorkspaceRef = useRef(workspace)

  if (!session && prefill.id && prefill.id !== appliedPrefillId) {
    setAppliedPrefillId(prefill.id)
    setDraft(prefill.text)
    if (prefill.profileId) {
      setProfileId(prefill.profileId)
      setDraftStageOverride(undefined)
      setDraftTeamBudgetOverride(undefined)
    }
    setAttachments([])
    setError('')
  }

  useEffect(() => {
    if (!session && appliedPrefillId) createdSession.current = null
  }, [session, appliedPrefillId])

  useEffect(() => {
    if (draft || attachments.length) {
      savedDrafts.set(key, { text: draft, attachments })
    } else {
      savedDrafts.delete(key)
    }
  }, [key, draft, attachments])

  useEffect(() => {
    if (session || prevWorkspaceRef.current === workspace) return
    prevWorkspaceRef.current = workspace
    setWorktreeChoice({ mode: 'main' })
    setError('')
  }, [session, workspace])
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const [savingTitle, setSavingTitle] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const filesToggle = useRef<HTMLButtonElement>(null)
  const createdSession = useRef<Session | null>(null)
  const mounted = useRef(false)
  const retry = useRef<{ text: string; files: File[]; id: string } | null>(null)
  const timeline = useRef<HTMLDivElement>(null)
  const composerBackdrop = useRef<HTMLDivElement>(null)
  const transcript = useRef<HTMLDivElement>(null)
  const tabsId = useId()
  const tracing = Boolean(session && trace)
  const follow = useRef(true)
  const scrollAdjustment = useRef<{ top: number; height: number } | null>(null)
  const filesRevision = snapshot?.messages.flatMap(message =>
    message.kind === 'generated-image' || message.kind === 'team-artifact' || (message.kind === 'user' && message.files?.length) ||
      (message.kind === 'tool' && message.artifactId) ? [fileSource(message)] : []).join(',')
    + ':' + snapshot?.busy
    + ':' + (snapshot?.teamProgress?.nodes.map(node => `${node.status}/${node.artifacts?.length ?? 0}`).join(',') ?? '')
    + ':' + (snapshot?.delegationProgress?.nodes.map(node => `${node.status}/${node.artifacts?.length ?? 0}`).join(',') ?? '')

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    function onShortcut(event: Event) {
      if ((event as CustomEvent<string>).detail !== 'files.toggle' || !visible || tracing || !session) return
      if (filesOpen) closeFiles()
      else {
        setDrawerTab('files')
        setFilesOpen(true)
      }
    }
    window.addEventListener(SHORTCUT_ACTION_EVENT, onShortcut)
    return () => window.removeEventListener(SHORTCUT_ACTION_EVENT, onShortcut)
  }, [visible, tracing, session, filesOpen])

  useEffect(() => {
    if (!session) return
    const stream = api.events(session.id)
    stream.onmessage = event => {
      setSnapshot(JSON.parse(event.data) as Snapshot)
      setConnected(true)
    }
    stream.onerror = () => setConnected(false)
    return () => stream.close()
  }, [session?.id])

  useEffect(() => {
    const element = timeline.current
    if (!element) return
    if (scrollAdjustment.current) {
      const { top, height } = scrollAdjustment.current
      element.scrollTop = top + element.scrollHeight - height
      scrollAdjustment.current = null
    } else if (follow.current) {
      element.scrollTop = element.scrollHeight
    }
  }, [snapshot, older, tracing])

  const previous = older.anchor === snapshot?.before ? older.before : snapshot?.before
  const messages = [...(older.anchor === snapshot?.before ? older.messages : []), ...(snapshot?.messages ?? [])]
  const turns = transcriptTurns(messages)
  const recentIds = new Set(snapshot?.messages.map(message => message.id))
  const latestReply = messages.findLast(message => message.kind === 'assistant')
  const latestTurn = latestReply ? turns.find(turn => turn.some(item => item.id === latestReply.id)) : undefined
  const latestTurnUser = latestTurn?.findLast((item): item is Extract<Message, { kind: 'user' }> => item.kind === 'user')
  const forkSource = session?.forkedFrom
  const sourceSession = forkSource ? sessions.find(item => item.id === forkSource.sessionId) : undefined
  const forkBoundaryIndex = forkSource
    ? turns.findLastIndex(turn => turn.some(message => {
      const entryId = messageEntryId(message.id)
      return entryId !== undefined && entryId <= forkSource.atEntryId
    }))
    : -1
  function forkDisabledFor(reply: Extract<Message, { kind: 'assistant' }>) {
    if (session?.team) return t('chat.forkReplyTeamUnavailable')
    if (reply.interrupted || reply.final === false) return t('chat.forkReplyUnavailable')
    return undefined
  }
  const forkDisabledReason = latestReply ? forkDisabledFor(latestReply) : (session?.team ? t('chat.forkReplyTeamUnavailable') : undefined)
  const busy = Boolean(snapshot?.busy)
  const busyPreference: BusyInputMode = session?.team ? 'steer' : settings.busyEnter
  const whenBusy = busy ? busyPreference : undefined
  const deliveryLabel = whenBusy === 'steer' ? t('chat.steer') : t('chat.queue')
  const deliveryHint = whenBusy === 'steer' ? t('chat.composerSteerHint') : t('chat.composerQueueHint')
  const active = messages.length > 0 || busy || Boolean(snapshot?.failure || (!snapshot && session && session.title !== 'New session'))

  useEffect(() => {
    const body = transcript.current
    const element = timeline.current
    if (!body || !element) return
    const observer = new ResizeObserver(() => {
      if (follow.current && !scrollAdjustment.current) element.scrollTop = element.scrollHeight
    })
    observer.observe(body)
    return () => observer.disconnect()
  }, [active])

  const canSend = enabled && (Boolean(session || draftModel) || settings.configured) && !changingModel
  const draftProfile = profiles.find(item => item.id === profileId)
  const draftStage = resolveStageRoutingClient(settings.stageRouting, draftProfile)
  const draftStageEnabled = draftStage.ready && (draftStageOverride ?? draftStage.enabled)
  const draftProfileModel = !session && !draftModel && !profileId.startsWith('team:') ? draftProfile?.defaultModel : undefined
  const draftProfileModelLabel = draftProfileModel
    ? settings.stageRouting.options.find(option => option.provider === draftProfileModel.provider && option.modelId === draftProfileModel.modelId)?.name ?? draftProfileModel.modelId
    : undefined
  const sessionProfile = session?.profile ? profiles.find(item => item.id === session.profile?.id) : undefined
  const sessionStageFallback = resolveStageRoutingClient(settings.stageRouting, sessionProfile)
  const activeStage = session?.stageRouting
    ? snapshot?.stageRouting
      ? { ...session.stageRouting, stage: snapshot.stageRouting.stage, replans: snapshot.stageRouting.replans }
      : session.stageRouting
    : snapshot?.stageRouting
  const isTeamTarget = Boolean(session?.team || createdSession.current?.team || (!session && profileId.startsWith('team:')))
  const activeTeamId = session?.team?.id ?? createdSession.current?.team?.id ?? (profileId.startsWith('team:') ? profileId.slice(5) : undefined)
  const activeTeamConfig = activeTeamId ? teams.find(item => item.id === activeTeamId) : undefined
  const activeTeamSession = session ?? createdSession.current
  const effectiveTeamBudget = activeTeamSession
    ? activeTeamSession.teamBudget
    : (draftTeamBudgetOverride === undefined ? activeTeamConfig?.budget : (draftTeamBudgetOverride ?? undefined))
  const stageRoutingPicker: ModelPickerStageRouting | undefined = isTeamTarget ? undefined : (session || createdSession.current
    ? {
      enabled: Boolean(activeStage?.enabled),
      ready: activeStage ? true : sessionStageFallback.ready,
      stage: activeStage?.stage ?? 'plan',
      plan: activeStage?.plan ?? sessionStageFallback.plan,
      execute: activeStage?.execute ?? sessionStageFallback.execute,
      verify: activeStage?.verify ?? sessionStageFallback.verify,
      onToggle: enabled => void toggleStageRouting(enabled),
    }
    : {
      enabled: draftStageEnabled, ready: draftStage.ready, stage: 'plan',
      plan: draftStage.plan, execute: draftStage.execute, verify: draftStage.verify,
      onToggle: enabled => setDraftStageOverride(enabled),
    })
  const hasMessage = Boolean(draft.trim() || attachments.length)
  const pendingQuestion = useMemo(
    () => messages.findLast((item): item is Extract<Message, { kind: 'user-question' }> =>
      item.kind === 'user-question' && item.status === 'pending'),
    [messages],
  )
  const pendingApproval = useMemo(
    () => messages.findLast((item): item is Extract<Message, { kind: 'tool-approval' }> =>
      item.kind === 'tool-approval' && item.status === 'pending'),
    [messages],
  )
  const showStop = busy && (!whenBusy || !hasMessage)

  function closeFiles() {
    setFilesOpen(false)
    requestAnimationFrame(() => filesToggle.current?.focus())
  }

  useLayoutEffect(() => {
    if (!source) return
    const frame = requestAnimationFrame(() => {
      const target = transcript.current?.querySelector<HTMLElement>(`[data-file-source="${CSS.escape(source)}"]`)
      target?.scrollIntoView({ block: 'center' })
      target?.focus({ preventScroll: true })
      setSource(undefined)
    })
    return () => cancelAnimationFrame(frame)
  }, [source])

  async function showFileSource(target: string) {
    if (!session) return
    let found = turns.some(turn => turn.some(message => fileSource(message) === target))
    let before = previous
    let earlier: Message[] = []
    if (!found && before && snapshot?.before) {
      while (before && !found) {
        const page = await api.history(session.id, before)
        earlier = [...page.messages, ...earlier]
        before = page.before
        found = page.messages.some(message => fileSource(message) === target)
      }
      if (found) {
        const anchor = snapshot.before
        setOlder(current => ({ anchor, before, messages: [...earlier, ...(current.anchor === anchor ? current.messages : [])] }))
      }
    }
    if (!found) throw new Error(t('chat.sourceUnavailable'))
    follow.current = false
    setFilesOpen(false)
    setSource(target)
  }

  function addFiles(selected: File[]) {
    if (attachments.length + selected.length > MAX_CHAT_FILES ||
      [...attachments, ...selected].reduce((size, file) => size + file.size, 0) > MAX_CHAT_FILE_BYTES) {
      setError(t('chat.attachFilesLimitError'))
      return
    }
    setError('')
    setAttachments([...attachments, ...selected])
  }

  function handleDragEnter(event: DragEvent<HTMLFormElement>) {
    if (!Array.from(event.dataTransfer?.types ?? []).includes('Files')) return
    event.preventDefault()
    dragDepth.current += 1
    setDragging(true)
  }

  function handleDragOver(event: DragEvent<HTMLFormElement>) {
    if (!Array.from(event.dataTransfer?.types ?? []).includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }

  function handleDragLeave(event: DragEvent<HTMLFormElement>) {
    if (!Array.from(event.dataTransfer?.types ?? []).includes('Files')) return
    event.preventDefault()
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDragging(false)
  }

  function handleDrop(event: DragEvent<HTMLFormElement>) {
    if (!Array.from(event.dataTransfer?.types ?? []).includes('Files') && !(event.dataTransfer?.files?.length)) return
    event.preventDefault()
    dragDepth.current = 0
    setDragging(false)
    const dropped = Array.from(event.dataTransfer?.files ?? [])
    if (dropped.length) addFiles(dropped)
  }

  function handleComposerPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const items = Array.from(event.clipboardData?.items ?? [])
    const fromItems = items
      .filter(item => item.kind === 'file')
      .map(item => item.getAsFile())
      .filter((file): file is File => Boolean(file))
    const rawFiles = fromItems.length ? fromItems : Array.from(event.clipboardData?.files ?? [])
    if (!rawFiles.length) return
    const stamp = Date.now()
    const normalized = rawFiles.map((file, index) => {
      const genericImage = file.type.startsWith('image/')
        && (!file.name || /^image\.(png|jpe?g|webp|gif)$/i.test(file.name) || file.name === 'blob')
      if (!genericImage) return file
      const ext = pasteImageExtension(file.type)
      const suffix = rawFiles.length > 1 ? `-${index + 1}` : ''
      return new File([file], `pasted-image-${stamp}${suffix}.${ext}`, { type: file.type })
    })
    addFiles(normalized)
    if (!event.clipboardData?.getData('text/plain')) {
      event.preventDefault()
    }
  }

  const canRegenerate = Boolean(
    !busy && !posting && !resendingMessage && session && !session.team && latestReply && latestTurnUser
    && !latestReply.interrupted && latestReply.final !== false,
  )

  async function regenerateLatest() {
    if (!session || !latestTurnUser || busy || posting || resendingMessage) return
    setPosting(true)
    setError('')
    try {
      const child = await api.branchAndSend(session.id, {
        beforeMessageId: latestTurnUser.id,
        text: latestTurnUser.text,
        requestId: crypto.randomUUID(),
        preserveFiles: true,
      })
      onForked(child)
      refresh()
    } finally {
      setPosting(false)
    }
  }

  async function submitEditedMessage(messageId: string, text: string) {
    const trimmed = text.trim()
    if (!session || !trimmed || busy || posting || resendingMessage) return
    setResendingMessage(true)
    setError('')
    try {
      const child = await api.branchAndSend(session.id, {
        beforeMessageId: messageId,
        text: trimmed,
        requestId: crypto.randomUUID(),
        preserveFiles: true,
      })
      setEditingMessage(undefined)
      onForked(child)
      refresh()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setResendingMessage(false)
    }
  }

  async function chooseModel(choice: SessionModelChoice, label: string) {
    setError('')
    const target = session ?? createdSession.current
    if (!target) {
      setDraftModel({ choice, label })
      setDraftStageOverride(false)
      return
    }
    setChangingModel(true)
    try {
      const updated = await api.setModel(target.id, choice)
      if (!session) { createdSession.current = updated; setDraftModel({ choice: { ...choice, thinkingLevel: updated.thinkingLevel }, label }) }
      modelChanged(updated)
    } catch (cause) { setError(errorText(cause)) }
    finally { setChangingModel(false) }
  }

  async function updateTeamBudget(next: TeamBudget | undefined) {
    setError('')
    const target = session ?? createdSession.current
    if (!target) {
      if (budgetsEqual(next, activeTeamConfig?.budget)) {
        setDraftTeamBudgetOverride(undefined)
      } else {
        setDraftTeamBudgetOverride(next ?? null)
      }
      return
    }
    setChangingBudget(true)
    try {
      const updated = await api.setTeamBudget(target.id, next ?? null)
      if (!session) createdSession.current = updated
      modelChanged(updated)
    } catch (cause) { setError(errorText(cause)) }
    finally { setChangingBudget(false) }
  }

  async function toggleStageRouting(enabled: boolean) {
    setError('')
    const target = session ?? createdSession.current
    if (!target) {
      setDraftStageOverride(enabled)
      return
    }
    setChangingModel(true)
    try {
      const updated = await api.setStageRouting(target.id, enabled)
      if (!session) createdSession.current = updated
      modelChanged(updated)
    } catch (cause) { setError(errorText(cause)) }
    finally { setChangingModel(false) }
  }

  async function send(event?: FormEvent, deliveryOverride?: BusyInputMode) {
    event?.preventDefault()
    const draftText = draft.trim()
    if (!hasMessage || posting || (busy && !whenBusy) || !canSend || (session && !connected)) return
    const text = draftText || t('chat.reviewAttachedFiles')
    const execution = slash.execution
    const requestId = retry.current?.text === text && retry.current.files === attachments ? retry.current.id : crypto.randomUUID()
    retry.current = { text, files: attachments, id: requestId }
    setPosting(true)
    setError('')
    let target: Session | undefined = session ?? createdSession.current ?? undefined
    try {
      const requestedWorktree = developerTools && worktreeChoice.mode !== 'main' ? worktreeChoice : undefined
      if (!target) {
        target = await create(draftModel?.choice, profileId, requestedWorktree,
          draftStage.ready ? { enabled: draftStageEnabled } : undefined,
          draftTeamBudgetOverride)
      }
      if (!session) createdSession.current = target
      // The Host may have started a run before the corresponding SSE update reaches this tab.
      const mode = target.team ? 'steer' : (deliveryOverride ?? busyPreference)
      const files = attachments.length
        ? await Promise.all(attachments.map(async file => ({ name: file.name, data: await readAttachment(file) })))
        : undefined
      if (execution) await api.runCommand({ name: execution.command.name, args: execution.args, requestId, whenBusy: mode, files }, target.id)
      else await api.send(target.id, text, requestId, mode, files)
      retry.current = null
      savedDrafts.delete(key)
      setDraft(current => current.trim() === draftText ? '' : current)
      setAttachments([])
      follow.current = true
      if (!session && mounted.current) select(target)
      refresh()
    } catch (cause) {
      const message = errorText(cause)
      if (!session && target && mounted.current) {
        savedDrafts.delete(key)
        savedDrafts.set(draftKey(target.id), { text: draft, attachments, error: message })
        createdSession.current = null
        select(target)
        refresh()
      } else {
        setError(message)
      }
    }
    finally { setPosting(false) }
  }

  async function loadEarlier() {
    if (!session || !previous || paging || !snapshot?.before) return
    setPaging(true)
    setError('')
    const anchor = snapshot.before
    try {
      const page = await api.history(session.id, previous)
      const element = timeline.current
      if (element) scrollAdjustment.current = { top: element.scrollTop, height: element.scrollHeight }
      setOlder(current => ({ ...page, anchor, messages: [...page.messages, ...(current.anchor === anchor ? current.messages : [])] }))
    } catch (error) { setError(errorText(error)) }
    finally { setPaging(false) }
  }

  async function stop() {
    if (!session || posting) return
    setPosting(true)
    try { await api.stop(session.id) }
    catch (error) { setError(errorText(error)) }
    finally { setPosting(false) }
  }

  useEffect(() => {
    if (!visible || !busy) {
      setEscStopHint(false)
      return
    }
    let lastEscape = 0
    let hintTimer: number | undefined
    function clearHint() {
      if (hintTimer !== undefined) {
        window.clearTimeout(hintTimer)
        hintTimer = undefined
      }
      setEscStopHint(false)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.repeat || event.defaultPrevented || isImeComposing(event) || document.querySelector('dialog[open]:modal')) return
      if (event.target instanceof Element && event.target.closest('.uq-card, .ta-card')) return
      const now = performance.now()
      if (lastEscape > 0 && now - lastEscape <= 500) {
        lastEscape = 0
        clearHint()
        event.preventDefault()
        void stop()
      } else {
        lastEscape = now
        setEscStopHint(true)
        if (hintTimer !== undefined) window.clearTimeout(hintTimer)
        hintTimer = window.setTimeout(() => {
          lastEscape = 0
          hintTimer = undefined
          setEscStopHint(false)
        }, 550)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      if (hintTimer !== undefined) window.clearTimeout(hintTimer)
      setEscStopHint(false)
    }
  }, [visible, busy, session?.id, posting])

  useEffect(() => {
    setEditingTitle(false)
    setEditingMessage(undefined)
  }, [session?.id])

  useEffect(() => {
    if (busy) setEditingMessage(undefined)
  }, [busy])

  async function saveTitle(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    if (!session || savingTitle) return
    const next = titleDraft.trim()
    if (!next || next === session.title) {
      setEditingTitle(false)
      return
    }
    setSavingTitle(true)
    setError('')
    try {
      await renameSession(session.id, next)
      setEditingTitle(false)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setSavingTitle(false)
    }
  }

  const profileName = session?.team?.name ?? session?.profile?.name ?? (session ? t('chat.defaultProfile') : undefined)
  const slashHint = slash.execution?.command.argumentHint &&
    !(slash.execution.command.source === 'skill' && slash.execution.command.argumentHint === 'Task')
    ? slash.execution.command.argumentHint : undefined

  return <section className={active ? 'conversation' : 'conversation blank'} aria-label={t('chat.conversationAria')}>
    <header className={session ? 'topbar' : 'topbar topbar-blank'}>
      {session && <><div className="topbar-title-group">
        {editingTitle ? <form className="topbar-title-form" onSubmit={event => void saveTitle(event)}>
          <input className="input topbar-title-input" aria-label={t('chat.chatTitleAria')} maxLength={120} autoFocus
            value={titleDraft} disabled={savingTitle}
            onChange={event => setTitleDraft(event.target.value)}
            onKeyDown={event => { if (event.key === 'Escape' && !isImeComposing(event)) { event.preventDefault(); setEditingTitle(false) } }}
            onBlur={() => { if (!savingTitle) setEditingTitle(false) }} />
          <button className="btn btn-ghost icon-button topbar-title-confirm" type="submit" aria-label={t('chat.saveChatTitleAria')}
            title={t('common.save')} disabled={savingTitle} onMouseDown={event => event.preventDefault()}>
            <Check size={15} aria-hidden="true" />
          </button>
        </form> : <>
          <div className="topbar-title" title={session.title}>{session.title}</div>
          <button className="btn btn-ghost icon-button topbar-title-edit" type="button" aria-label={t('chat.editChatTitleAria')}
            title={t('chat.renameTitle')} onClick={() => { setTitleDraft(session.title); setEditingTitle(true) }}>
            <Pencil size={14} aria-hidden="true" />
          </button>
        </>}
      </div>
        {profileName && <span className="topbar-meta topbar-profile" title={profileName}>
          {session.team ? <UsersRound size={16} aria-hidden="true" /> : <UserRound size={16} aria-hidden="true" />}<span>{profileName}</span>
        </span>}
        <span className="topbar-meta topbar-workspace" title={workspaceName}>
          <Folder size={16} aria-hidden="true" /><span>{workspaceName}</span>
        </span>
        <Slot name="conversation.git-badge" props={{
          session,
          onOpenGit: () => {
            setDrawerTab('git')
            setFilesOpen(true)
          },
        }} />
        {(() => {
          const teamConfig = session.team ? teams.find(item => item.id === session.team?.id) : undefined
          const effective = resolveClientEffectiveSandbox(settings.sandboxPolicy, {
            workspaceId: session.workspace,
            profileId: session.profile?.id ?? teamConfig?.leaderProfileId ?? DEFAULT_PROFILE_ID,
          })
          if (!effective?.enabled) return null
          const fs = effective.filesystemMode === 'workspace-strict' ? t('sandbox.fsShortStrict') : t('sandbox.fsShortWrite')
          const net = effective.networkMode === 'on' ? t('sandbox.baselineNetworkOn') : t('sandbox.baselineNetworkOff')
          const unavailable = !settings.sandboxStatus.available
          const tip = unavailable
            ? t('sandbox.chatUnavailableTooltip')
            : t('sandbox.chatActiveTooltip', { fs, net })
          return <span className="topbar-meta topbar-sandbox" data-unavailable={unavailable ? 'true' : undefined}
            title={tip} aria-label={tip}>
            <Shield size={15} aria-hidden="true" />
          </span>
        })()}
        {session && developerTools && <div className="app-tabs conversation-tabs" role="tablist" aria-label={t('chat.conversationViews')}
          onKeyDown={event => {
            if (isImeComposing(event)) return
            const key = event.key
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return
            event.preventDefault()
            const next = key === 'Home' ? false : key === 'End' ? true : !tracing
            chooseTrace(next ? trace ?? 'latest' : undefined)
            event.currentTarget.querySelectorAll('button')[next ? 1 : 0]?.focus()
          }}>
          <button type="button" role="tab" id={tabsId + '-chat'} aria-controls={tabsId + '-chat-content'}
            aria-selected={!tracing} tabIndex={tracing ? -1 : 0}
            onClick={() => chooseTrace()}>{t('chat.chatMode')}</button>
          <button type="button" role="tab" id={tabsId + '-trace'} aria-controls={tabsId + '-trace-content'}
            aria-selected={tracing} tabIndex={tracing ? 0 : -1}
            onClick={() => chooseTrace(trace ?? 'latest')}>{t('chat.trace')}</button>
        </div>}
        {!tracing && <button ref={filesToggle} className="btn btn-ghost icon-button chat-files-toggle" type="button"
          aria-label={t('chat.files')} title={t('chat.files')} aria-expanded={filesOpen} aria-controls={filesOpen ? tabsId + '-files' : undefined}
          onClick={() => {
            if (filesOpen) closeFiles()
            else { setDrawerTab('files'); setFilesOpen(true) }
          }}><PanelRight size={18} aria-hidden="true" /></button>}
      </>}
    </header>
    <div className="chat-detail" hidden={tracing}>
    <div className="conversation-body" id={tabsId + '-chat-content'} hidden={tracing}
      role={session && developerTools ? 'tabpanel' : undefined} aria-labelledby={session && developerTools ? tabsId + '-chat' : undefined}>
    <div ref={timeline} className="timeline" onScroll={event => {
      const element = event.currentTarget
      follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 100
    }}>
      {active && <div ref={transcript} className="transcript">
        {previous && <button className="btn btn-ghost earlier" onClick={() => void loadEarlier()} disabled={paging}>{paging ? t('common.loading') : t('chat.loadEarlier')}</button>}
        {turns.map((turn, index) => {
          const current = index === turns.length - 1
          const anchor = turn.find(message => recentIds.has(message.id)) ?? turn[0]
          return <Fragment key={anchor.id}>
            <TurnProcess messages={turn} busy={current && busy}
              failure={current ? snapshot?.failure?.reason : undefined} thinking={current ? snapshot?.thinking : undefined}
              pauseFollow={() => { follow.current = false }} reveal={source}
              renderMessage={message => (
                <TranscriptMessage
                  message={message}
                  sessionId={session?.id}
                  canEditUser={Boolean(!busy && !posting && session && !session.team)}
                  editingMessage={editingMessage}
                  resendingMessage={resendingMessage}
                  onStartEdit={(id, text) => setEditingMessage({ id, text })}
                  onChangeEdit={text => setEditingMessage(currentEdit => currentEdit ? { ...currentEdit, text } : undefined)}
                  onCancelEdit={() => setEditingMessage(undefined)}
                  onSubmitEdit={submitEditedMessage}
                  earlierReplyActions={
                    session && message.kind === 'assistant' && message.id !== latestReply?.id && message.final !== false
                      ? <Slot key={message.id} name="transcript.reply-actions" props={{
                        sessionId: session.id,
                        message,
                        forkDisabledReason: busy ? t('chat.forkReplyUnavailable') : forkDisabledFor(message),
                        onForked,
                        variant: 'earlier',
                      }} />
                      : undefined
                  }
                />
              )} />
            {forkSource && index === forkBoundaryIndex && (
              <div className="fork-divider" role="separator" aria-label={t('chat.inheritedHistoryAbove')}>
                <span className="fork-divider-line" aria-hidden="true" />
                <span className="fork-divider-label">
                  <GitBranch size={13} aria-hidden="true" />
                  <span>{t('chat.inheritedHistoryAbove')}</span>
                  {sourceSession ? (
                    <button type="button" className="fork-divider-source"
                      title={t('chat.forkedFromTooltip', { title: forkSource.title })}
                      onClick={() => select(sourceSession)}>
                      {t('chat.forkedFromTitle', { title: forkSource.title })}
                    </button>
                  ) : (
                    <span className="fork-divider-source" title={t('chat.forkedFromTitle', { title: forkSource.title })}>
                      {t('chat.forkedFromTitle', { title: forkSource.title })}
                    </span>
                  )}
                </span>
                <span className="fork-divider-line" aria-hidden="true" />
              </div>
            )}
          </Fragment>
        })}
        {snapshot?.teamProgress && (
          <TeamProgressTree
            progress={snapshot.teamProgress}
            onOpenFiles={artifact => {
              setDrawerTab('files')
              if (artifact) {
                setRequestedFile({
                  artifactId: artifact.id,
                  path: artifact.path,
                  title: artifact.title,
                  nonce: Date.now(),
                })
              }
              setFilesOpen(true)
            }}
            onOpenTrace={developerTools ? (runId => chooseTrace(runId ?? 'latest')) : undefined}
          />
        )}
        {!snapshot?.teamProgress && snapshot?.delegationProgress && (
          <DelegationProgressTree
            progress={snapshot.delegationProgress}
            onOpenFiles={artifact => {
              setDrawerTab('files')
              if (artifact) {
                setRequestedFile({
                  artifactId: artifact.id,
                  path: artifact.path,
                  title: artifact.title,
                  nonce: Date.now(),
                })
              }
              setFilesOpen(true)
            }}
            onOpenTrace={developerTools ? (runId => chooseTrace(runId ?? 'latest')) : undefined}
          />
        )}
        {snapshot?.partial && <AssistantMarkdown text={snapshot.partial} generation={busy ? 'streaming' : 'interrupted'} />}
        {busy && snapshot?.retry && <RetryNotice retry={snapshot.retry} />}
        {busy && !snapshot?.teamProgress && !snapshot?.delegationProgress && !snapshot?.retry && !snapshot?.partial && !(snapshot?.thinking && turns.length) && !turns.at(-1)?.some(isProcess) && <p className="run-state"><span className="loading loading-dots loading-xs" />
          {' '}{session?.team ? t('chat.teamWorking', { name: session.team.name }) : t('chat.piWorking')}</p>}
        {snapshot?.failure && <p role="status" className="run-state">{snapshot.failure.reason === 'aborted'
          ? t('chat.generationStopped')
          : `${t('chat.runEnded', { reason: snapshot.failure.reason.replaceAll('_', ' ') })}${snapshot.failure.detail ? ' ' + snapshot.failure.detail : ''}`}</p>}
        {!busy && session && latestReply && <Slot key={latestReply.id} name="transcript.reply-actions"
          props={{
            sessionId: session.id,
            message: latestReply,
            forkDisabledReason,
            onForked,
            onRegenerate: canRegenerate ? regenerateLatest : undefined,
            variant: 'latest',
          }} />}
      </div>}
    </div>
    <div className="composer-area">
      {!active && <>
        <h1 className="welcome"><BrandMark size={32} />{t('chat.heroTitle')}</h1>
        {settings.configured && <p className="hero-subtitle">{t('chat.heroSubtitle')}</p>}
        <div className="hero-workspace">
          <SelectMenu className="profile-picker" ariaLabel={t('chat.agentProfile')}
            icon={(session?.team || profileId.startsWith('team:')) ? <UsersRound size={16} aria-hidden="true" /> : <UserRound size={16} aria-hidden="true" />}
            value={session?.team ? 'team:' + session.team.id : session?.profile?.id ?? profileId}
            disabled={Boolean(session || createdSession.current || posting)}
            groups={[
              { label: t('nav.profiles'), options: profiles.map(profile => ({ value: profile.id, label: profile.name })) },
              ...(teams.length > 0 ? [{ label: t('nav.teams'), options: teams.map(team => ({ value: 'team:' + team.id, label: team.name })) }] : []),
            ]}
            onSelect={value => { setProfileId(value); setDraftStageOverride(undefined); setDraftTeamBudgetOverride(undefined) }} />
          {workspacePicker}
          {!session && <Slot name="workspace.worktree-picker" props={{
            workspace,
            disabled: Boolean(session || createdSession.current || posting),
            value: worktreeChoice,
            onChange: setWorktreeChoice,
            defaultNew: !profileId.startsWith('team:') && profiles.find(item => item.id === profileId)?.worktreeDefault === 'new',
          }} />}
        </div>
      </>}
      {session && !connected && <div role="status" className="composer-status">{t('chat.connectingSession')}</div>}
      {!canSend && !settings.configured && !session && !draftModel && (
        <OnboardingCard
          openModelSettings={openModelSettings}
          onConfigured={() => {
            refresh()
            requestAnimationFrame(() => slash.input.current?.focus())
          }}
        />
      )}
      {pendingApproval && <div role="status" className="composer-status composer-status-action approval-pending-banner">
        <span>{t('approval.pendingBanner')}</span>
        <button className="btn btn-xs btn-ghost" type="button" onClick={() => {
          const card = transcript.current?.querySelector<HTMLElement>(`[data-tool-approval="${CSS.escape(pendingApproval.approvalId)}"]`)
          card?.scrollIntoView({ behavior: 'smooth', block: 'center' })
          card?.querySelector<HTMLElement>('button.btn-primary, button')?.focus({ preventScroll: true })
        }}>{t('approval.jumpToApproval')}</button>
      </div>}
      {pendingQuestion && <div role="status" className="composer-status composer-status-action question-pending-banner">
        <span>{t('hitl.pendingBanner')}</span>
        <button className="btn btn-xs btn-ghost" type="button" onClick={() => {
          const card = transcript.current?.querySelector<HTMLElement>(`[data-user-question="${CSS.escape(pendingQuestion.questionId)}"]`)
          card?.scrollIntoView({ behavior: 'smooth', block: 'center' })
          card?.querySelector<HTMLElement>('input, textarea, button')?.focus({ preventScroll: true })
        }}>{t('hitl.jumpToQuestion')}</button>
      </div>}
      {error && <div role="alert" className="composer-status">{error}</div>}
      {session && Boolean(snapshot?.queue?.length) && <QueueDock session={session.id} items={snapshot?.queue ?? []} busy={busy} />}
      {escStopHint && busy && <div className="esc-stop-hint" role="status" aria-live="polite">
        <span className="esc-stop-pill">{t('chat.pressEscAgainToStop')}</span>
      </div>}
      <form
        className="composer"
        data-dragging={dragging ? 'true' : undefined}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onSubmit={event => void send(event)}
      >
        {slash.menu}
        {mention.menu}
        {dragging && <div className="composer-drop-hint" aria-live="polite">{t('chat.dropFilesHint')}</div>}
        <div className="composer-editor" data-highlighted={Boolean(slash.highlight)}>
          {slash.highlight && <div ref={composerBackdrop} className="composer-backdrop" aria-hidden="true">
            {slash.highlight.leading}
            <mark className="slash-token" data-source={slash.highlight.source}>{slash.highlight.token}</mark>
            {slash.highlight.rest}
            {draft.endsWith('\n') ? ' ' : ''}
          </div>}
          <textarea ref={slash.input} className="textarea" value={draft}
            onScroll={event => { if (composerBackdrop.current) composerBackdrop.current.scrollTop = event.currentTarget.scrollTop }}
          onChange={event => {
            slash.update(event.target.value, event.target.selectionStart)
            mention.syncDraft(event.target.selectionStart)
          }}
          onSelect={event => {
            slash.setCursor(event.currentTarget.selectionStart)
            mention.setCursor(event.currentTarget.selectionStart)
          }}
          onFocus={event => {
            slash.setCursor(event.target.selectionStart)
            slash.setFocused(true)
            mention.setCursor(event.target.selectionStart)
            mention.setFocused(true)
          }}
          onBlur={() => {
            slash.setFocused(false)
            mention.setFocused(false)
          }}
          onPaste={handleComposerPaste}
          aria-controls={slash.open ? slash.id : mention.open ? mention.id : undefined}
          aria-autocomplete="list"
          aria-activedescendant={slash.open ? slash.activeId : mention.open ? mention.activeId : undefined}
          aria-label={t('chat.messageAria')} aria-describedby={slashHint ? tabsId + '-command-hint composer-keys' : 'composer-keys'} placeholder={pendingApproval ? t('approval.composerPendingPlaceholder') : pendingQuestion ? t('hitl.composerPendingPlaceholder') : whenBusy ? deliveryHint : !canSend && !settings.configured ? t('chat.composerNoModelPlaceholder') : t('chat.composerPlaceholder')} rows={2} maxLength={64000}
          onKeyDown={event => {
            if (isImeComposing(event)) return
            if (slash.keyDown(event)) return
            if (mention.keyDown(event)) return
            if (event.key === 'Enter' && !event.shiftKey) {
              const complementary = busy && busyPreference && !session?.team
                ? (busyPreference === 'steer' ? 'followUp' : 'steer')
                : undefined
              event.preventDefault()
              void send(undefined, event.metaKey || event.ctrlKey ? complementary : undefined)
            }
          }} />
        </div>
        {slashHint && <small id={tabsId + '-command-hint'} className="slash-hint">
          <span className="slash-hint-label">{t('chat.arguments')}</span>
          <span>{slashHint}</span>
        </small>}
        {attachments.length > 0 && <div className="composer-attachments" aria-label={t('chat.messageAttachments')}>
          {attachments.map((file, index) => <div className="composer-attachment" key={index}>
            <Paperclip size={13} aria-hidden="true" /><span>{file.name}</span>
            <button className="btn btn-ghost icon-button" type="button" title={t('chat.removeAttachmentTitle')}
              aria-label={t('chat.removeAttachmentAria', { name: file.name })} disabled={posting}
              onClick={() => setAttachments(current => current.filter((_, item) => index !== item))}>
              <X size={14} aria-hidden="true" />
            </button>
          </div>)}
        </div>}
        <input ref={picker} type="file" hidden multiple onChange={event => {
          addFiles(Array.from(event.currentTarget.files ?? []))
          event.currentTarget.value = ''
        }} />
        <div className="composer-toolbar">
          <button className="btn btn-ghost icon-button composer-attach" type="button" aria-label={t('chat.attachFiles')}
            title={t('chat.attachFilesTitle')}
            disabled={posting} onClick={() => picker.current?.click()}><Paperclip size={17} aria-hidden="true" /></button>
          {isTeamTarget && (
            <TeamBudgetPicker
              budget={effectiveTeamBudget}
              defaultBudget={activeTeamConfig?.budget}
              busy={busy}
              disabled={posting}
              saving={changingBudget}
              onChange={next => void updateTeamBudget(next)}
            />
          )}
          <Slot name="composer.context" props={{
            label: session?.model ?? draftModel?.label ?? draftProfileModelLabel ?? settings.model,
            choice: session ? session.modelChoice : draftModel?.choice ?? draftProfileModel ?? settings.modelChoice,
            thinkingLevel: session ? session.thinkingLevel : draftModel?.choice.thinkingLevel ?? draftProfileModel?.thinkingLevel ?? settings.thinkingLevel,
            disabled: busy || posting,
            saving: changingModel,
            catalogRevision: settings,
            stageRouting: stageRoutingPicker,
            onSelect: chooseModel,
            onOpenSettings: openModelSettings,
          }} />
          {busy && !showStop && <button className="btn btn-ghost icon-button stop-secondary" type="button"
            title={t('chat.stop')} aria-label={t('chat.stopGenerationAria')} disabled={posting}
            onClick={() => void stop()}>
            <Square size={14} fill="currentColor" aria-hidden="true" />
          </button>}
          <button className="btn btn-primary icon-button send" type={showStop ? 'button' : 'submit'}
            title={showStop ? t('chat.stop') : whenBusy ? deliveryHint : t('chat.send')}
            aria-label={showStop ? t('chat.stopGenerationAria') : t('chat.sendMessageAria')}
            disabled={posting || (!showStop && (!hasMessage || !canSend || (Boolean(session) && !connected)))}
            onClick={showStop ? () => void stop() : undefined}>
            {showStop ? <Square size={15} fill="currentColor" aria-hidden="true" /> : <ArrowUp size={19} aria-hidden="true" />}
          </button>
        </div>
      </form>
      {!active && settings.configured && (
        <StarterChips onPick={prompt => {
          slash.update(prompt, prompt.length)
          mention.syncDraft(prompt.length)
          requestAnimationFrame(() => {
            slash.input.current?.focus()
            slash.input.current?.setSelectionRange(prompt.length, prompt.length)
          })
        }} />
      )}
      <div className="chat-stats">
        <Slot name="composer.stats" props={{
          usage: snapshot?.usage,
          contextUsage: snapshot?.contextUsage,
          stats: snapshot?.stats,
          choice: session ? session.modelChoice : draftModel?.choice ?? settings.modelChoice,
          catalogRevision: settings,
        }} />
      </div>
      <span id="composer-keys" className="sr-only">{t('chat.composerKeysHint', { action: whenBusy ? deliveryLabel.toLowerCase() : t('chat.send').toLowerCase() })}</span>
    </div>
    </div>
    {session && visible && !tracing && filesOpen && <ChatFiles id={tabsId + '-files'} session={session.id}
      revision={filesRevision} close={() => { setRequestedFile(undefined); closeFiles() }} showSource={showFileSource}
      developerTools={developerTools} sessionWorktree={session.worktree} workspaceId={session.workspace}
      onMentionFile={relPath => {
        const token = `@${relPath} `
        const textarea = slash.input.current
        const current = draft
        const start = textarea?.selectionStart ?? current.length
        const end = textarea?.selectionEnd ?? current.length
        const needsLeadingSpace = start > 0 && !/\s/.test(current[start - 1] ?? '')
        const inserted = (needsLeadingSpace ? ' ' : '') + token
        const next = current.slice(0, start) + inserted + current.slice(end)
        const caret = start + inserted.length
        slash.update(next, caret)
        mention.syncDraft(caret)
        requestAnimationFrame(() => {
          slash.input.current?.focus()
          slash.input.current?.setSelectionRange(caret, caret)
        })
      }}
      initialTab={drawerTab}
      requestedFile={requestedFile}
      onWorktreeChanged={refresh} />}
    </div>
    {session && developerTools && <div className="trace-host" id={tabsId + '-trace-content'} role="tabpanel" tabIndex={0}
      aria-labelledby={tabsId + '-trace'} hidden={!tracing}>
      {tracing && visible && <Slot name="conversation.trace" props={{
        sessionId: session.id, target: trace === 'latest' ? undefined : trace, choose: chooseTrace, onDiagnose: diagnoseSession,
      }} />}
    </div>}
  </section>
}

function pasteImageExtension(mime: string) {
  if (mime === 'image/jpeg') return 'jpg'
  if (mime === 'image/webp') return 'webp'
  if (mime === 'image/gif') return 'gif'
  return 'png'
}

function readAttachment(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1] ?? '')
    reader.onerror = () => reject(new Error('Could not read ' + file.name + '.'))
    reader.readAsDataURL(file)
  })
}

function TranscriptMessage({
  message,
  sessionId,
  canEditUser,
  editingMessage,
  resendingMessage,
  onStartEdit,
  onChangeEdit,
  onCancelEdit,
  onSubmitEdit,
  earlierReplyActions,
}: {
  message: Exclude<Message, { kind: 'thinking' }>
  sessionId?: number
  canEditUser?: boolean
  editingMessage?: { id: string; text: string }
  resendingMessage?: boolean
  onStartEdit?: (id: string, text: string) => void
  onChangeEdit?: (text: string) => void
  onCancelEdit?: () => void
  onSubmitEdit?: (id: string, text: string) => Promise<void>
  earlierReplyActions?: ReactNode
}) {
  const { t } = useI18n()
  if (message.kind === 'generated-image') {
    const url = '/api/artifacts/' + message.artifactId
    return <figure>
      <img className="max-h-96 max-w-full rounded-box object-contain" src={url + '/image'} alt={message.title} loading="lazy" />
      <figcaption><a className="btn btn-ghost btn-sm" href={url + '/download'} download>{t('chat.downloadArtifact', { title: message.title })}</a></figcaption>
    </figure>
  }
  if (message.kind === 'stage') {
    return <div className="stage-message" data-stage={message.stage} data-action={message.action}>
      <div className="stage-message-head">
        <span className="stage-message-badge">{t(`stage.${message.stage}` as MessageKey)}</span>
        <span className="stage-message-action">{t(stageActionLabelKeys[message.action])}</span>
        <span className="stage-message-model">{message.model}</span>
      </div>
      {message.summary && <p className="stage-message-summary">{message.summary}</p>}
      {message.reason && <p className="stage-message-reason"><strong>{t('stage.reason')}:</strong> {message.reason}</p>}
      {message.plan && <details className="stage-message-plan">
        <summary>{message.plan.goal}</summary>
        <p className="stage-plan-label">{t('stage.planSteps')}</p>
        <ol>{message.plan.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
        <p className="stage-plan-label">{t('stage.planAcceptance')}</p>
        <ul>{message.plan.acceptance.map((item, index) => <li key={index}>{item}</li>)}</ul>
      </details>}
    </div>
  }
  if (message.kind === 'team-artifact') return <details className="control-card team-artifact">
    <summary>{message.label} <span className="control-muted">{message.role}{message.failed ? ` · ${t('common.failed')}` : ''}</span></summary>
    {Boolean(message.upstream?.length) && <p className="control-muted">{t('chat.handoffFrom', { names: message.upstream?.join(', ') ?? '' })}</p>}
    <div className="markdown"><MarkdownContent text={message.text} /></div>
  </details>
  if (message.kind === 'tool') return <Slot name="transcript.tool" props={{ message }} />
  if (message.kind === 'tool-approval') {
    if (sessionId === undefined) return null
    return <ToolApprovalCard
      message={message}
      onDecide={async (approvalId, input) => {
        await api.decideToolApproval(sessionId, approvalId, input)
      }}
    />
  }
  if (message.kind === 'user-question') {
    if (sessionId === undefined) return null
    return <UserQuestionCard
      sessionId={sessionId}
      message={message}
      onReply={async (questionId, input) => {
        await api.replyUserQuestion(sessionId, questionId, input)
      }}
    />
  }
  if (message.kind === 'command') return <p className="control-muted slash-record">
    /{message.name}{message.args ? ' ' + message.args : ''} · {t('chat.commandAccepted')}
  </p>
  if (message.kind === 'user') {
    if (editingMessage?.id === message.id) {
      return <form className="user-message-edit-form" onSubmit={event => {
        event.preventDefault()
        if (!editingMessage.text.trim() || resendingMessage) return
        void onSubmitEdit?.(message.id, editingMessage.text)
      }}>
        <textarea
          className="textarea user-message-edit-input"
          aria-label={t('chat.editMessageAria')}
          rows={3}
          maxLength={64000}
          autoFocus
          value={editingMessage.text}
          disabled={resendingMessage}
          onChange={event => onChangeEdit?.(event.target.value)}
          onKeyDown={event => {
            if (isImeComposing(event) || resendingMessage) return
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              onCancelEdit?.()
            } else if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              event.currentTarget.form?.requestSubmit()
            }
          }}
        />
        <div className="user-message-edit-actions">
          <button className="btn btn-ghost btn-xs" type="button" disabled={resendingMessage} onClick={onCancelEdit}>
            {t('common.cancel')}
          </button>
          <button className="btn btn-primary btn-xs" type="submit" disabled={resendingMessage || !editingMessage.text.trim()}>
            {resendingMessage ? t('chat.resending') : t('chat.saveAndResend')}
          </button>
        </div>
      </form>
    }
    const commandMatch = message.command
      ? [`/${message.command.name}`, message.command.args ? ' ' + message.command.args : '']
      : /^(\/skill:[a-z0-9_:-]+)([\s\S]*)$/i.exec(message.text)?.slice(1)
    return <div className="user-message-shell">
      {canEditUser && onStartEdit && (
        <button
          className="btn btn-ghost icon-button user-message-edit"
          type="button"
          aria-label={t('chat.editMessage')}
          title={t('chat.editMessage')}
          onClick={() => onStartEdit(message.id, message.text)}
        >
          <Pencil size={14} aria-hidden="true" />
        </button>
      )}
      <div className="user-message">{message.delivery && <span className="badge badge-sm badge-ghost mr-2">
        {message.delivery === 'steer' ? t('chat.steerBadge') : t('chat.followUp')}
      </span>}{commandMatch ? <><span className="slash-token" data-source={message.command?.name.startsWith('skill:') || !message.command ? 'skill' : 'prompt'}>{commandMatch[0]}</span>{commandMatch[1]}</> : message.text}{message.files && <span className="user-attachments">{message.files.join(' · ')}</span>}</div>
    </div>
  }
  const markdown = <AssistantMarkdown text={message.text} generation={message.interrupted ? 'interrupted' : 'complete'} />
  if (!earlierReplyActions) return markdown
  return <div className="assistant-turn-block">
    {markdown}
    {earlierReplyActions}
  </div>
}
