import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import {
  BarChart3,
  Blocks,
  BookOpen,
  Brain,
  CalendarClock,
  Compass,
  Cpu,
  FlaskConical,
  Folder,
  Globe,
  Keyboard,
  LibraryBig,
  MessageSquare,
  MessageSquareText,
  Monitor,
  Moon,
  Palette,
  Plus,
  Search,
  Settings2,
  Shield,
  Sun,
  UserRound,
  UsersRound,
  X,
} from 'lucide-react'
import type { AgentProfile, AgentTeam, Session, Workspace } from '../../../packages/protocol/index.ts'
import { useAppearance } from './Appearance.tsx'
import type { ColorMode } from './Appearance.tsx'
import { fuzzyMatchScore } from './command-search.ts'
import { Overlay } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { isImeComposing } from './keyboard.ts'
import { setUiPlugin, useHarnessLab } from './plugins.tsx'
import type { ControlPage, SettingsSection } from './plugins.tsx'
import { formatShortcut, matchesShortcut, useShortcutState } from './shortcuts.ts'

export type CommandGroupId =
  | 'quickActions'
  | 'navigate'
  | 'agentsAndTeams'
  | 'workspaces'
  | 'recentChats'
  | 'settings'

type CommandItem = {
  id: string
  group: CommandGroupId
  label: string
  subtitle?: string
  badge?: string
  shortcut?: string
  keywords?: string
  icon: ReactNode
  run: () => void | Promise<void>
}

const GROUP_ORDER: readonly { id: CommandGroupId; labelKey: MessageKey }[] = [
  { id: 'quickActions', labelKey: 'commandPalette.group.quickActions' },
  { id: 'navigate', labelKey: 'commandPalette.group.navigate' },
  { id: 'agentsAndTeams', labelKey: 'commandPalette.group.agentsAndTeams' },
  { id: 'workspaces', labelKey: 'commandPalette.group.workspaces' },
  { id: 'recentChats', labelKey: 'commandPalette.group.recentChats' },
  { id: 'settings', labelKey: 'commandPalette.group.settings' },
]

const NEXT_COLOR_MODE: Record<ColorMode, ColorMode> = {
  light: 'dark',
  dark: 'system',
  system: 'light',
}

export function CommandPalette({
  close,
  workspaces,
  currentWorkspaceId,
  profiles,
  teams,
  sessions,
  onNewChat,
  onOpenPage,
  onOpenDiscover,
  onOpenSettings,
  onSelectWorkspace,
  onSelectSession,
  onStartWithTarget,
}: {
  close: () => void
  workspaces: Workspace[]
  currentWorkspaceId: string
  profiles: AgentProfile[]
  teams: AgentTeam[]
  sessions: Session[]
  onNewChat: () => void
  onOpenPage: (page: ControlPage) => void
  onOpenDiscover: () => void
  onOpenSettings: (section?: SettingsSection) => void
  onSelectWorkspace: (id: string) => void
  onSelectSession: (session: Session) => void
  onStartWithTarget: (selection: string) => void
}) {
  const { locale, setLocale, t } = useI18n()
  const [appearance, updateAppearance] = useAppearance()
  const developerTools = useHarnessLab()
  const shortcutState = useShortcutState()
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const id = useId()
  const listboxId = `${id}-listbox`

  const nextColorMode = NEXT_COLOR_MODE[appearance.appearance]
  const currentModeLabel = appearance.appearance === 'dark'
    ? t('appearance.dark')
    : appearance.appearance === 'light'
      ? t('appearance.light')
      : t('appearance.system')
  const nextModeLabel = nextColorMode === 'dark'
    ? t('appearance.dark')
    : nextColorMode === 'light'
      ? t('appearance.light')
      : t('appearance.system')
  const ColorIcon = appearance.appearance === 'dark' ? Moon : appearance.appearance === 'light' ? Sun : Monitor

  const allItems = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [
      // 1. Quick actions
      {
        id: 'quick:new-chat',
        group: 'quickActions',
        label: t('nav.newChat'),
        subtitle: t('commandPalette.action.newChatDesc'),
        shortcut: formatShortcut(shortcutState.bindings['session.new']),
        keywords: 'new chat session draft start conversation 新建 对话',
        icon: <Plus size={15} aria-hidden="true" />,
        run: () => { onNewChat() },
      },
      {
        id: 'quick:toggle-lab',
        group: 'quickActions',
        label: t('commandPalette.action.toggleHarnessLab'),
        subtitle: developerTools ? t('commandPalette.action.switchToStudioDesc') : t('commandPalette.action.switchToLabDesc'),
        badge: developerTools ? t('commandPalette.badge.on') : t('commandPalette.badge.off'),
        keywords: 'harness lab studio developer mode trace evals worktree otlp 实验室 开发者 工作室',
        icon: <FlaskConical size={15} aria-hidden="true" />,
        run: () => setUiPlugin('developer-tools', !developerTools),
      },
      {
        id: 'quick:toggle-appearance',
        group: 'quickActions',
        label: t('commandPalette.action.toggleAppearance'),
        subtitle: t('commandPalette.action.appearanceCycle', { current: currentModeLabel, next: nextModeLabel }),
        keywords: 'theme appearance light dark system color mode 外观 浅色 深色 跟随系统',
        icon: <ColorIcon size={15} aria-hidden="true" />,
        run: () => { updateAppearance({ appearance: nextColorMode }) },
      },
      {
        id: 'quick:switch-language',
        group: 'quickActions',
        label: t('commandPalette.action.switchLanguage'),
        subtitle: locale === 'en' ? 'English → 简体中文' : '简体中文 → English',
        keywords: 'language locale i18n english chinese zh en 语言 中文 英文',
        icon: <Globe size={15} aria-hidden="true" />,
        run: () => { setLocale(locale === 'en' ? 'zh-CN' : 'en') },
      },
      {
        id: 'quick:open-settings',
        group: 'quickActions',
        label: t('commandPalette.action.openSettings'),
        shortcut: formatShortcut(shortcutState.bindings['settings.open']),
        keywords: 'settings preferences config 设置 偏好',
        icon: <Settings2 size={15} aria-hidden="true" />,
        run: () => { onOpenSettings() },
      },
      {
        id: 'quick:open-discover',
        group: 'quickActions',
        label: t('commandPalette.action.openDiscover'),
        subtitle: t('commandPalette.action.openDiscoverDesc'),
        keywords: 'discover catalog registry marketplace install plugins agents teams skills mcp extensions commands 发现 目录 安装',
        icon: <Compass size={15} aria-hidden="true" />,
        run: () => { onOpenDiscover() },
      },

      // 2. Navigate
      {
        id: 'nav:profiles',
        group: 'navigate',
        label: t('nav.profiles'),
        keywords: 'agents profiles 智能体',
        icon: <UserRound size={15} aria-hidden="true" />,
        run: () => { onOpenPage('profiles') },
      },
      {
        id: 'nav:teams',
        group: 'navigate',
        label: t('nav.teams'),
        keywords: 'teams multi-agent orchestration 团队',
        icon: <UsersRound size={15} aria-hidden="true" />,
        run: () => { onOpenPage('teams') },
      },
      {
        id: 'nav:library',
        group: 'navigate',
        label: t('nav.library'),
        keywords: 'library artifacts deliverables files 文件库 产出',
        icon: <LibraryBig size={15} aria-hidden="true" />,
        run: () => { onOpenPage('library') },
      },
      {
        id: 'nav:plugins',
        group: 'navigate',
        label: t('nav.plugins'),
        keywords: 'plugins extensions skills mcp commands 插件 扩展 技能 命令',
        icon: <Blocks size={15} aria-hidden="true" />,
        run: () => { onOpenPage('plugins') },
      },
      {
        id: 'nav:automations',
        group: 'navigate',
        label: t('nav.automations'),
        keywords: 'automations schedule cron tasks 定时任务 自动化',
        icon: <CalendarClock size={15} aria-hidden="true" />,
        run: () => { onOpenPage('automations') },
      },
      {
        id: 'nav:evaluations',
        group: 'navigate',
        label: t('nav.evaluations'),
        badge: !developerTools ? t('settings.harnessLab') : undefined,
        keywords: 'evaluations evals datasets benchmarks graders harness lab 评测 数据集',
        icon: <FlaskConical size={15} aria-hidden="true" />,
        run: () => { onOpenPage('evaluations') },
      },

      // 3. Start chat with Agent / Team
      ...profiles.map(profile => ({
        id: `agent:${profile.id}`,
        group: 'agentsAndTeams' as const,
        label: profile.name,
        subtitle: profile.description || t('commandPalette.startChatWithAgent'),
        badge: t('registry.kindAgent'),
        keywords: `agent chat start ${profile.name} ${profile.description ?? ''} 智能体 对话`,
        icon: <UserRound size={15} aria-hidden="true" />,
        run: () => { onStartWithTarget(profile.id) },
      })),
      ...teams.map(team => ({
        id: `team:${team.id}`,
        group: 'agentsAndTeams' as const,
        label: team.name,
        subtitle: team.workflow || t('commandPalette.startChatWithTeam'),
        badge: t('registry.kindTeam'),
        keywords: `team chat start ${team.name} ${team.workflow ?? ''} 团队 对话`,
        icon: <UsersRound size={15} aria-hidden="true" />,
        run: () => { onStartWithTarget(`team:${team.id}`) },
      })),

      // 4. Workspaces
      ...workspaces.map(ws => ({
        id: `workspace:${ws.id}`,
        group: 'workspaces' as const,
        label: ws.label,
        subtitle: ws.id === currentWorkspaceId ? t('commandPalette.activeWorkspace') : t('commandPalette.switchWorkspace'),
        badge: ws.id === currentWorkspaceId ? t('commandPalette.badge.active') : undefined,
        keywords: `workspace folder switch ${ws.label} 工作区 切换`,
        icon: <Folder size={15} aria-hidden="true" />,
        run: () => { onSelectWorkspace(ws.id) },
      })),

      // 5. Recent chats
      ...[...sessions]
        .sort((left, right) => (right.pinnedAt ?? 0) - (left.pinnedAt ?? 0))
        .map(session => {
          const wsLabel = workspaces.find(ws => ws.id === session.workspace)?.label
          return {
            id: `session:${session.id}`,
            group: 'recentChats' as const,
            label: session.title,
            subtitle: wsLabel,
            keywords: `chat session history ${session.title} ${wsLabel ?? ''} 对话 会话`,
            icon: session.team ? <UsersRound size={15} aria-hidden="true" /> : <MessageSquareText size={15} aria-hidden="true" />,
            run: () => { onSelectSession(session) },
          }
        }),

      // 6. Settings
      {
        id: 'settings:general',
        group: 'settings',
        label: `${t('nav.settings')} → ${t('settings.general')}`,
        keywords: 'settings general appearance language workspace update harness lab 通用 设置',
        icon: <Palette size={15} aria-hidden="true" />,
        run: () => { onOpenSettings('general') },
      },
      {
        id: 'settings:models',
        group: 'settings',
        label: `${t('nav.settings')} → ${t('settings.models')}`,
        keywords: 'settings models providers api key 模型 服务商 设置',
        icon: <Cpu size={15} aria-hidden="true" />,
        run: () => { onOpenSettings('models') },
      },
      {
        id: 'settings:conversation',
        group: 'settings',
        label: `${t('nav.settings')} → ${t('settings.conversation')}`,
        keywords: 'settings conversation delivery guardrails approval retries limits 对话 护栏 审批 设置',
        icon: <MessageSquare size={15} aria-hidden="true" />,
        run: () => { onOpenSettings('conversation') },
      },
      {
        id: 'settings:sandbox',
        group: 'settings',
        label: `${t('nav.settings')} → ${t('settings.sandbox')}`,
        keywords: 'settings sandbox seatbelt isolation network filesystem 沙箱 隔离 设置',
        icon: <Shield size={15} aria-hidden="true" />,
        run: () => { onOpenSettings('sandbox') },
      },
      {
        id: 'settings:skills',
        group: 'settings',
        label: `${t('nav.settings')} → ${t('settings.skills')}`,
        keywords: 'settings skills discovery folders 技能 发现 设置',
        icon: <BookOpen size={15} aria-hidden="true" />,
        run: () => { onOpenSettings('skills') },
      },
      {
        id: 'settings:memory',
        group: 'settings',
        label: `${t('nav.settings')} → ${t('settings.memory')}`,
        keywords: 'settings memory local markdown sqlite 记忆 设置',
        icon: <Brain size={15} aria-hidden="true" />,
        run: () => { onOpenSettings('memory') },
      },
      {
        id: 'settings:usage',
        group: 'settings',
        label: `${t('nav.settings')} → ${t('settings.usage')}`,
        keywords: 'settings usage tokens cost stats chart agent workspace team model 用量 统计 成本',
        icon: <BarChart3 size={15} aria-hidden="true" />,
        run: () => { onOpenSettings('usage') },
      },
      {
        id: 'settings:shortcuts',
        group: 'settings',
        label: `${t('nav.settings')} → ${t('settings.shortcuts')}`,
        shortcut: formatShortcut(shortcutState.bindings['shortcuts.cheatsheet']),
        keywords: 'settings shortcuts keyboard hotkeys 快捷键 设置',
        icon: <Keyboard size={15} aria-hidden="true" />,
        run: () => { onOpenSettings('shortcuts') },
      },
      ...(developerTools ? [{
        id: 'settings:lab',
        group: 'settings' as const,
        label: `${t('nav.settings')} → ${t('settings.harnessLab')}`,
        keywords: 'settings harness lab observability otlp opentelemetry trace 实验室 可观测性 设置',
        icon: <FlaskConical size={15} aria-hidden="true" />,
        run: () => { onOpenSettings('lab') },
      }] : []),
    ]
    return items
  }, [
    ColorIcon,
    currentModeLabel,
    currentWorkspaceId,
    developerTools,
    locale,
    nextColorMode,
    nextModeLabel,
    onNewChat,
    onOpenDiscover,
    onOpenPage,
    onOpenSettings,
    onSelectSession,
    onSelectWorkspace,
    onStartWithTarget,
    profiles,
    sessions,
    setLocale,
    shortcutState.bindings,
    t,
    teams,
    updateAppearance,
    workspaces,
  ])

  const grouped = useMemo(() => {
    const trimmed = query.trim()
    const rawSections: { id: CommandGroupId; label: string; topScore: number; items: CommandItem[] }[] = []
    for (const group of GROUP_ORDER) {
      let candidates = allItems.filter(item => item.group === group.id)
      if (!trimmed && group.id === 'recentChats') {
        candidates = candidates.slice(0, 8)
      }
      if (!trimmed) {
        if (candidates.length > 0) {
          rawSections.push({ id: group.id, label: t(group.labelKey), topScore: 0, items: candidates })
        }
        continue
      }
      const scored = candidates
        .map(item => {
          const combined = fuzzyMatchScore(trimmed, `${item.label} ${item.subtitle ?? ''} ${item.badge ?? ''} ${item.keywords ?? ''}`)
          if (combined <= 0) return { item, score: 0 }
          const labelBonus = fuzzyMatchScore(trimmed, item.label) * 4
          return { item, score: combined + labelBonus }
        })
        .filter(entry => entry.score > 0)
        .sort((a, b) => b.score - a.score)
      if (scored.length === 0) continue
      rawSections.push({
        id: group.id,
        label: t(group.labelKey),
        topScore: scored[0]!.score,
        items: scored.map(entry => entry.item),
      })
    }
    if (trimmed) {
      rawSections.sort((a, b) => b.topScore - a.topScore)
    }
    let flatIndex = 0
    return rawSections.map(section => ({
      id: section.id,
      label: section.label,
      items: section.items.map(item => {
        const entry = { ...item, domId: `${id}-opt-${flatIndex}`, flatIndex }
        flatIndex += 1
        return entry
      }),
    }))
  }, [allItems, id, query, t])

  const flatItems = useMemo(() => grouped.flatMap(section => section.items), [grouped])
  const clampedIndex = flatItems.length === 0 ? -1 : Math.min(activeIndex, flatItems.length - 1)
  const activeItem = clampedIndex >= 0 ? flatItems[clampedIndex] : undefined

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  useEffect(() => {
    if (!activeItem) return
    const el = listRef.current?.querySelector<HTMLElement>(`#${CSS.escape(activeItem.domId)}`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [activeItem?.domId])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (isImeComposing(event)) return
      if (matchesShortcut(event, shortcutState.bindings['command.palette'])) {
        event.preventDefault()
        close()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [close, shortcutState.bindings])

  function execute(item: CommandItem) {
    close()
    void item.run()
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (isImeComposing(event)) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (flatItems.length > 0) setActiveIndex(current => (current + 1) % flatItems.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (flatItems.length > 0) setActiveIndex(current => (current - 1 + flatItems.length) % flatItems.length)
    } else if (event.key === 'Home') {
      if (flatItems.length > 0) {
        event.preventDefault()
        setActiveIndex(0)
      }
    } else if (event.key === 'End') {
      if (flatItems.length > 0) {
        event.preventDefault()
        setActiveIndex(flatItems.length - 1)
      }
    } else if (event.key === 'Enter') {
      if (activeItem) {
        event.preventDefault()
        execute(activeItem)
      }
    } else if (event.key === 'Escape') {
      event.preventDefault()
      close()
    }
  }

  return (
    <Overlay title={t('commandPalette.title')} close={close} hideHeader className="command-palette-dialog">
      <div className="command-palette">
        <div className="command-palette-search">
          <Search size={16} className="command-palette-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            className="command-palette-input"
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={listboxId}
            aria-activedescendant={activeItem?.domId}
            aria-autocomplete="list"
            aria-label={t('commandPalette.searchAria')}
            placeholder={t('commandPalette.searchPlaceholder')}
            autoFocus
            value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
          />
          {query && (
            <button
              type="button"
              className="btn btn-ghost icon-button command-palette-clear"
              aria-label={t('commandPalette.clearSearch')}
              onClick={() => { setQuery(''); inputRef.current?.focus() }}
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost icon-button command-palette-close"
            aria-label={t('common.closeDialog')}
            onClick={close}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label={t('commandPalette.resultsAria')}
          className="command-palette-list"
        >
          {grouped.length === 0 ? (
            <p className="command-palette-empty" role="status">{t('commandPalette.empty')}</p>
          ) : (
            grouped.map(section => (
              <div key={section.id} className="command-palette-group" role="group" aria-labelledby={`${id}-grp-${section.id}`}>
                <div id={`${id}-grp-${section.id}`} className="command-palette-group-label">{section.label}</div>
                {section.items.map(item => {
                  const selected = item.flatIndex === clampedIndex
                  return (
                    <button
                      key={item.id}
                      id={item.domId}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-active={selected ? 'true' : undefined}
                      className="command-palette-item"
                      onMouseEnter={() => setActiveIndex(item.flatIndex)}
                      onClick={() => execute(item)}
                    >
                      <span className="command-palette-item-icon">{item.icon}</span>
                      <span className="command-palette-item-body">
                        <span className="command-palette-item-label">{item.label}</span>
                        {item.subtitle && <span className="command-palette-item-sub">{item.subtitle}</span>}
                      </span>
                      {item.badge && <span className="command-palette-badge">{item.badge}</span>}
                      {item.shortcut && <kbd className="command-palette-kbd">{item.shortcut}</kbd>}
                    </button>
                  )
                })}
              </div>
            ))
          )}
        </div>

        <footer className="command-palette-footer" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd> {t('commandPalette.hintNavigate')}</span>
          <span><kbd>Enter</kbd> {t('commandPalette.hintSelect')}</span>
          <span><kbd>Esc</kbd> {t('commandPalette.hintClose')}</span>
        </footer>
      </div>
    </Overlay>
  )
}
