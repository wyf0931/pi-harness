import { useEffect, useState } from 'react'
import type { RegistryResourceKind } from '../../../packages/protocol/index.ts'
import type { ContentPage, PluginTab, SettingsSection } from './plugins.tsx'

const contentPages: readonly ContentPage[] = ['plugins', 'profiles', 'teams', 'evaluations', 'library', 'automations']
const pluginTabs: readonly PluginTab[] = ['extensions', 'skills', 'integrations', 'commands', 'discover']
const discoverKinds: readonly RegistryResourceKind[] = ['agent', 'team', 'skill', 'mcp', 'extension', 'command']
const settingsSections: readonly SettingsSection[] = ['general', 'notifications', 'conversation', 'sandbox', 'models', 'skills', 'memory', 'usage', 'shortcuts', 'lab']
const navigationParams = ['page', 'tab', 'kind', 'section', 'session', 'trace'] as const

type ChatRoute = { kind: 'chat'; session?: number; trace?: string }
type ContentRoute = { kind: 'control'; page: ContentPage; tab?: PluginTab; discoverKind?: RegistryResourceKind }
type Route = ChatRoute | ContentRoute | { kind: 'settings'; section?: SettingsSection }
type NavigationContext = { chat?: ChatRoute; settingsFrom?: ContentRoute }

export const draftRoute: ChatRoute = { kind: 'chat' }

function readRoute(query: URLSearchParams): Route {
  const page = contentPages.find(value => value === query.get('page'))
  if (page === 'plugins') {
    const tab = pluginTabs.find(value => value === query.get('tab')) ?? 'extensions'
    const discoverKind = tab === 'discover' ? discoverKinds.find(value => value === query.get('kind')) : undefined
    return { kind: 'control', page, tab, ...(discoverKind ? { discoverKind } : {}) }
  }
  if (page) return { kind: 'control', page }
  if (query.get('page') === 'settings') {
    const section = settingsSections.find(value => value === query.get('section'))
    return { kind: 'settings', ...(section ? { section } : {}) }
  }

  const rawSession = query.get('session')
  if (rawSession && /^\d+$/.test(rawSession)) {
    const session = Number(rawSession)
    if (Number.isSafeInteger(session) && session > 0) {
      return { kind: 'chat', session, trace: query.get('trace') || undefined }
    }
  }
  return draftRoute
}

function routeUrl(route: Route) {
  const url = new URL(location.href)
  const values = {
    page: route.kind === 'control' ? route.page : route.kind === 'settings' ? 'settings' : undefined,
    tab: route.kind === 'control' && route.page === 'plugins' ? route.tab ?? 'extensions' : undefined,
    kind: route.kind === 'control' && route.page === 'plugins' && route.tab === 'discover' ? route.discoverKind : undefined,
    section: route.kind === 'settings' ? route.section : undefined,
    session: route.kind === 'chat' && route.session ? String(route.session) : undefined,
    trace: route.kind === 'chat' && route.session ? route.trace : undefined,
  }
  for (const key of navigationParams) {
    const value = values[key]
    if (value === undefined) url.searchParams.delete(key)
    else url.searchParams.set(key, value)
  }
  if (route.kind !== 'control' || route.page !== 'library') {
    for (const key of ['workspace', 'libraryPage', 'libraryQuery']) url.searchParams.delete(key)
  }
  return url
}

function readNavigation() {
  const route = readRoute(new URLSearchParams(location.search))
  const context: NavigationContext = history.state?.ohmyagentNavigation ?? {}
  return { route, ...context }
}

export function useNavigation(onPop: () => void) {
  const [entry, setEntry] = useState(readNavigation)
  useEffect(() => {
    function sync() {
      const next = readNavigation()
      const url = routeUrl(next.route)
      if (url.href !== location.href) history.replaceState(history.state, '', url)
      setEntry(next)
    }
    function pop() {
      sync()
      onPop()
    }
    sync()
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [onPop])

  function navigate(route: Route, context: NavigationContext = {}, replace = false) {
    const url = routeUrl(route)
    if (url.href === location.href) return
    if (replace) history.replaceState({ ohmyagentNavigation: context }, '', url)
    else history.pushState({ ohmyagentNavigation: context }, '', url)
    setEntry({ route, ...context })
  }

  return { ...entry, navigate }
}
