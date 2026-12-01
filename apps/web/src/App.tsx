import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ArrowUp, Menu, MessageSquare, Plus, Square, X } from 'lucide-react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Message, Session, Settings, Snapshot } from '../../../packages/protocol/index.ts'
import { api } from './api.ts'
import { Slot } from './plugins.tsx'

const initialSelection = () => Number(new URLSearchParams(location.search).get('session')) || null
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)

export function App() {
  const [settings, setSettings] = useState<Settings>()
  const [sessions, setSessions] = useState<Session[]>([])
  const [selected, setSelected] = useState(initialSelection)
  const [workspace, setWorkspace] = useState('')
  const [drawer, setDrawer] = useState(false)
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)

  function load() {
    setError('')
    void Promise.all([api.settings(), api.sessions()]).then(([config, existing]) => {
      setSettings(config)
      setSessions(existing)
      const previous = existing.find(session => session.id === initialSelection())
      setSelected(previous?.id ?? null)
      setWorkspace(previous?.workspace ?? config.workspaces[0]?.id ?? '')
    }).catch(error => setError(errorText(error)))
  }

  useEffect(load, [])

  function select(session: Session | null) {
    setSelected(session?.id ?? null)
    if (session) setWorkspace(session.workspace)
    const url = new URL(location.href)
    if (session) url.searchParams.set('session', String(session.id))
    else url.searchParams.delete('session')
    history.replaceState(null, '', url)
    setError('')
    setDrawer(false)
  }

  async function create() {
    const session = await api.create(workspace)
    setSessions(current => [session, ...current])
    return session
  }

  async function newSession() {
    if (creating || !workspace) return
    setCreating(true)
    try { select(await create()) } catch (error) { setError(errorText(error)) }
    finally { setCreating(false) }
  }

  const session = sessions.find(item => item.id === selected)
  const currentWorkspace = settings?.workspaces.find(item => item.id === (session?.workspace ?? workspace))

  return <div className="app-shell">
    {drawer && <button className="mobile-backdrop" aria-label="Close navigation" onClick={() => setDrawer(false)} />}
    <aside id="navigation" className={drawer ? 'sidebar open' : 'sidebar'}>
      <div className="brand"><PiMark /> <span>Pi Harness</span>
        <button className="btn btn-ghost icon-button mobile-only" aria-label="Close navigation" onClick={() => setDrawer(false)}><X size={19} /></button>
      </div>
      <button className="btn new-session" onClick={() => void newSession()} disabled={!settings || !workspace || creating}><Plus size={18} /> New session</button>
      <nav aria-label="Sessions" className="sessions">
        <h2>Sessions</h2>
        {sessions.length === 0 && <p className="none">No sessions yet</p>}
        {sessions.map(item =>
          <button key={item.id} className={'btn btn-ghost session-item' + (item.id === selected ? ' active' : '')}
            aria-current={item.id === selected ? 'page' : undefined} title={item.title} onClick={() => select(item)}>
            <MessageSquare size={15} /><span>{item.title}</span>
          </button>)}
      </nav>
      <div className="host-status"><span />{settings ? 'Local host' : 'Connecting to host'}</div>
    </aside>

    <main className="main-pane">
      {error && <div role="alert" className="alert app-error">{error}{!settings && <button className="btn btn-sm" onClick={load}>Retry</button>}</div>}
      {settings && <Conversation key={session?.id ?? ('draft-' + workspace)} session={session} settings={settings} enabled={Boolean(currentWorkspace)}
        create={create} select={select}
        workspacePicker={<Slot name="workspace.picker" props={{
          workspaces: settings.workspaces, selected: session?.workspace ?? workspace,
          onSelect: id => { setWorkspace(id); select(null) },
        }} />}
        navigation={<button className="btn btn-ghost icon-button mobile-only" aria-label="Open navigation" aria-controls="navigation"
          aria-expanded={drawer} onClick={() => setDrawer(true)}><Menu size={20} /></button>}
        refresh={() => { void api.sessions().then(setSessions).catch(error => setError(errorText(error))) }} />}
    </main>
  </div>
}

function PiMark({ large = false }: { large?: boolean }) {
  return <span className={large ? 'pi-mark large' : 'pi-mark'} aria-hidden="true">π</span>
}

function Conversation({ session, settings, enabled, create, select, refresh, navigation, workspacePicker }: {
  session?: Session; settings: Settings; enabled: boolean; create: () => Promise<Session>; select: (session: Session) => void; refresh: () => void; navigation: ReactNode; workspacePicker: ReactNode
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [older, setOlder] = useState<{ messages: Message[]; before?: number; anchor: number }>({ messages: [], anchor: 0 })
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [posting, setPosting] = useState(false)
  const [paging, setPaging] = useState(false)
  const [connected, setConnected] = useState(false)
  const createdSession = useRef<Session | null>(null)
  const retry = useRef<{ text: string; id: string } | null>(null)
  const timeline = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const scrollAdjustment = useRef<{ top: number; height: number } | null>(null)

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
  }, [snapshot, older])

  const previous = older.anchor === snapshot?.before ? older.before : snapshot?.before
  const messages = [...(older.anchor === snapshot?.before ? older.messages : []), ...(snapshot?.messages ?? [])]
  const busy = Boolean(snapshot?.busy)
  const active = messages.length > 0 || busy || Boolean(snapshot?.failure || (!snapshot && session && session.title !== 'New session'))

  async function send(event?: FormEvent) {
    event?.preventDefault()
    const text = draft.trim()
    if (!text || posting || busy || !enabled || (session && !connected)) return
    const requestId = retry.current?.text === text ? retry.current.id : crypto.randomUUID()
    retry.current = { text, id: requestId }
    setPosting(true)
    setError('')
    try {
      const target = session ?? createdSession.current ?? await create()
      if (!session) createdSession.current = target
      await api.send(target.id, text, requestId)
      retry.current = null
      setDraft(current => current.trim() === text ? '' : current)
      follow.current = true
      if (!session) select(target)
      refresh()
    } catch (error) { setError(errorText(error)) }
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

  return <section className={active ? 'conversation' : 'conversation blank'} aria-label="Conversation">
    <header className={active ? 'topbar' : 'topbar topbar-blank'}>
      {navigation}
      {active && <><div className="topbar-title">{session?.title}</div>{workspacePicker}</>}
    </header>
    <div ref={timeline} className="timeline" onScroll={event => {
      const element = event.currentTarget
      follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 100
    }}>
      {active && <div className="transcript">
        {previous && <button className="btn btn-ghost earlier" onClick={() => void loadEarlier()} disabled={paging}>{paging ? 'Loading…' : 'Load earlier messages'}</button>}
        {messages.map(message => <TranscriptMessage key={message.id} message={message} />)}
        {snapshot?.partial && <TranscriptMessage message={{ id: 'live', kind: 'assistant', text: snapshot.partial }} />}
        {busy && !snapshot?.partial && <p className="run-state"><span className="loading loading-dots loading-xs" /> Pi is working</p>}
        {snapshot?.failure && <p role="status" className="run-state">{snapshot.failure.reason === 'aborted' ? 'Generation stopped.' : `Run ended (${snapshot.failure.reason.replaceAll('_', ' ')}).${snapshot.failure.detail ? ' ' + snapshot.failure.detail : ''}`}</p>}
      </div>}
    </div>
    <div className="composer-area">
      {!active && <>
        <h1 className="welcome"><PiMark large />New session</h1>
        <div className="hero-workspace">{workspacePicker}</div>
      </>}
      {session && !connected && <div role="status" className="composer-status">Connecting to session…</div>}
      {error && <div role="alert" className="composer-status">{error}</div>}
      <form className="composer" onSubmit={event => void send(event)}>
        <textarea className="textarea" value={draft} onChange={event => setDraft(event.target.value)}
          aria-label="Message" aria-describedby="composer-keys" placeholder="Message Pi…" rows={2} maxLength={64000}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              void send()
            }
          }} />
        <div className="composer-toolbar">
          <Slot name="composer.context" props={{ model: session?.model ?? settings.model, demo: session?.demo ?? settings.demo }} />
          {busy
            ? <button className="btn btn-primary icon-button send" type="button" title="Stop" aria-label="Stop generation" disabled={posting} onClick={() => void stop()}><Square size={15} fill="currentColor" /></button>
            : <button className="btn btn-primary icon-button send" type="submit" title="Send" aria-label="Send message" disabled={!draft.trim() || posting || !enabled || (Boolean(session) && !connected)}><ArrowUp size={19} /></button>}
        </div>
      </form>
      <span id="composer-keys" className="sr-only">Enter to send. Shift + Enter for a new line.</span>
    </div>
  </section>
}

function TranscriptMessage({ message }: { message: Message }) {
  if (message.kind === 'tool') return <Slot name="transcript.tool" props={{ message }} />
  if (message.kind === 'user') return <div className="user-message">{message.text}</div>
  return <article className="assistant-message"><div className="markdown"><Markdown remarkPlugins={[remarkGfm]} disallowedElements={['img']}>{message.text}</Markdown></div></article>
}
