import { z } from 'zod'
import type { CommandInfo, CustomCommand } from '../../packages/protocol/index.ts'
import type { RunnableExtensionCommand } from '../../packages/pi-adapter/pi-extension-bridge.ts'
import type { PreferenceStore } from '../../packages/pi-adapter/preferences.ts'
import type { manageSkillDiscovery } from './skills.ts'

type CommandExecutionOutcome = { prompt: string; handled?: boolean }
type RegisteredCommand = {
  info: CommandInfo
  expand: (args: string, workspacePath?: string) => string | Promise<string>
  execute?: (args: string, workspacePath?: string) => Promise<CommandExecutionOutcome>
}

const HANDBOOK_PROMPT = [
  'Bootstrap or refresh `HANDBOOK.md` (and `PROGRESS.md` if missing) through a fast, low-friction workflow — do not ask the user to write docs manually.',
  '',
  'Steps:',
  '1. **Scan the workspace first**: Use `list_workspace_files` and read existing project files (`README.md`, `AGENTS.md`, `package.json`, `pyproject.toml`, `docs/`, and existing `HANDBOOK.md` / `PROGRESS.md` if present). Do NOT ask the user for stack, commands, or directory facts already visible in the repo.',
  '2. **Ask at most 1 concise `ask_user` round (<= 5 structured questions, each with a recommended default)** ONLY for unresolved high-value business decisions that cannot be inferred from the repo or user prompt (for example: primary goal/user, MVP boundary & Non-Goals, data/RAG/privacy constraint, target delivery tier). If `ask_user` is unavailable or the user skips a question, adopt the recommended default and label it `[Assumption]`.',
  '3. **Write or incrementally update `HANDBOOK.md`** (link existing `AGENTS.md` / `DESIGN.md` / `ARCHITECTURE.md` instead of duplicating them):',
  '   - Project goal, target users, MVP scope & explicit Non-Goals',
  '   - Tech stack, directory/module layout & architecture summary',
  '   - Design system / theme-token reuse rules (if frontend exists)',
  '   - Exact dev, test, lint, and build commands (plus Python `uv` conventions if applicable)',
  '   - Environment variable **names only** (never secret values or credentials)',
  '   - Artifact index table (stage -> file path -> owner)',
  '4. **Create `PROGRESS.md` if missing** (single-writer status ledger: current stage, `On Track | At Risk | Blocked`, verified deliverables, active `[Assumption]`s, risks, next step). Preserve existing progress entries when updating.',
  '5. **Security**: Never write API keys, tokens, cookies, credentials, or private local paths into either file.',
  '6. **Reply concisely (<= 200 words)**: summarize what was auto-detected vs confirmed vs assumed, list written file paths, and suggest the next step (e.g., ready to hand off to `Engineering & RAG Squad`).',
].join('\n')

const builtins: RegisteredCommand[] = [
  {
    info: {
      name: 'handbook',
      source: 'built-in',
      description: 'Auto-scan the workspace and draft HANDBOOK.md & PROGRESS.md via a quick Q&A.',
      argumentHint: '[project goal or focus]',
    },
    expand: args => joinPrompt(
      HANDBOOK_PROMPT,
      args.trim() ? `User goal / focus:\n${args.trim()}` : '',
    ),
  },
]
export const commandName = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'Use 1–64 letters, digits, hyphens or underscores, starting with a letter or digit.')
const fields = {
  name: commandName,
  description: z.string().trim().min(1).max(240),
  argumentHint: z.string().trim().max(120).optional(),
}
export const customCommand = z.discriminatedUnion('source', [
  z.object({ ...fields, source: z.literal('prompt'), body: z.string().trim().min(1).max(50_000) }),
  z.object({ ...fields, source: z.literal('skill'), skillId: z.string().min(1).max(64) }),
])

export function manageCommands(store: PreferenceStore, skills: ReturnType<typeof manageSkillDiscovery>) {
  const plugins = new Map<string, RegisteredCommand>()
  let extensionProvider: ((workspace?: string) => Promise<RunnableExtensionCommand[]>) | undefined
  const custom = () => store.read().commands ?? []

  async function registry(workspace?: string) {
    const [discovered, extensionCommands] = await Promise.all([
      skills.list(workspace),
      extensionProvider ? extensionProvider(workspace).catch(() => []) : Promise.resolve([]),
    ])
    const byId = new Map(discovered.map(skill => [skill.id, skill]))
    const items = new Map<string, RegisteredCommand>()
    for (const item of builtins) items.set(item.info.name, item)
    for (const item of plugins.values()) items.set(item.info.name, item)
    for (const extCmd of extensionCommands) {
      const parsedName = commandName.safeParse(extCmd.name)
      if (!parsedName.success || items.has(parsedName.data)) continue
      const name = parsedName.data
      items.set(name, {
        info: {
          name,
          source: 'plugin',
          description: extCmd.description,
          ...(extCmd.argumentHint ? { argumentHint: extCmd.argumentHint } : {}),
          contributor: extCmd.contributor,
        },
        expand: async (args, workspacePath) => (await extCmd.execute(args, workspacePath ?? workspace)).prompt,
        execute: (args, workspacePath) => extCmd.execute(args, workspacePath ?? workspace),
      })
    }
    for (const item of custom()) {
      const { name, description, argumentHint, source } = item
      items.set(name, { info: { name, description, argumentHint, source },
        expand: args => item.source === 'prompt'
          ? (item.body.includes('{{args}}') ? item.body.replaceAll('{{args}}', () => args) : joinPrompt(item.body, args))
          : joinPrompt(byId.get(item.skillId)?.content ?? '', args, byId.has(item.skillId)),
      })
    }
    for (const skill of discovered) {
      const suffix = commandName.safeParse(skill.name)
      if (!suffix.success) continue
      const name = 'skill:' + suffix.data
      if (!items.has(name)) items.set(name, { info: { name, source: 'skill', description: skill.description,
        contributor: skill.source }, expand: args => joinPrompt(skill.content, args) })
    }
    return { items, discovered }
  }

  return {
    custom,
    setExtensionProvider(provider: (workspace?: string) => Promise<RunnableExtensionCommand[]>) {
      extensionProvider = provider
    },
    register(info: Omit<CommandInfo, 'source'>, expand: (args: string) => string | Promise<string>) {
      const name = commandName.parse(info.name)
      if (builtins.some(item => item.info.name === name) || plugins.has(name) || custom().some(item => item.name === name)) {
        throw new Error('This command name is already in use.')
      }
      plugins.set(name, { info: { ...info, name, source: 'plugin' }, expand })
      return () => { plugins.delete(name) }
    },
    async list(workspace?: string) { return [...(await registry(workspace)).items.values()].map(item => item.info) },
    async catalog(workspace: string) {
      const { items, discovered } = await registry(workspace)
      return { commands: [...items.values()].map(item => item.info), custom: custom(),
        skills: discovered.map(({ id, name, description, source }) => ({ id, name, description, source })) }
    },
    async resolve(name: string, workspace?: string) { return (await registry(workspace)).items.get(name) },
    async save(item: CustomCommand, previous?: string) {
      return store.update(draft => {
        const all = draft.commands ?? []
        if (previous && !all.some(command => command.name === previous)) return 'missing'
        if (builtins.some(command => command.info.name === item.name) || plugins.has(item.name) ||
          all.some(command => command.name === item.name && command.name !== previous)) return 'conflict'
        draft.commands = previous ? all.map(command => command.name === previous ? item : command) : [...all, item]
        return 'saved'
      })
    },
    async remove(name: string) {
      return store.update(draft => {
        const current = draft.commands ?? []
        const next = current.filter(item => item.name !== name)
        if (next.length === current.length) return false
        draft.commands = next
        return true
      })
    },
  }
}

function joinPrompt(body: string, args: string, available = true) {
  if (!available) throw new Error('This skill is unavailable in the current workspace.')
  return args ? body + '\n\n' + args : body
}
