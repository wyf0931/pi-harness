import { randomUUID } from 'node:crypto'
import { appendFile, mkdir, readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type {
  AgentProfile,
  AgentTeam,
  GovernanceEvent,
  GovernanceEventInput,
  GovernanceEventKind,
  GovernanceTargetSnapshot,
  GovernanceVerificationStatus,
} from '../protocol/index.ts'

const SECRET_PATTERNS: readonly RegExp[] = [
  /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})\b/g,
  /(Bearer\s+)[A-Za-z0-9._-]{16,}/gi,
  /((?:api[_-]?key|token|secret|password)\s*[:=]\s*["']?)[^\s"';,]{12,}/gi,
]

export function redactGovernanceText(value: string): string {
  let out = value
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (match, prefix?: string) => (prefix ? `${prefix}[REDACTED]` : '[REDACTED]'))
  }
  return out
}

function redactOpt(value: string | undefined, maxLen = 4_000): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  return redactGovernanceText(trimmed).slice(0, maxLen)
}

function redactSnapshot(snapshot: GovernanceTargetSnapshot | undefined): GovernanceTargetSnapshot | undefined {
  if (!snapshot) return undefined
  return {
    ...snapshot,
    name: redactGovernanceText(snapshot.name).slice(0, 120),
    ...(snapshot.description !== undefined ? { description: redactGovernanceText(snapshot.description).slice(0, 500) } : {}),
    ...(snapshot.instructions !== undefined ? { instructions: redactGovernanceText(snapshot.instructions).slice(0, 20_000) } : {}),
    ...(snapshot.workflow !== undefined ? { workflow: redactGovernanceText(snapshot.workflow).slice(0, 8_000) } : {}),
    ...(snapshot.tools ? { tools: [...snapshot.tools] } : {}),
    ...(snapshot.skillIds ? { skillIds: [...snapshot.skillIds] } : {}),
    ...(snapshot.extensionIds ? { extensionIds: [...snapshot.extensionIds] } : {}),
    ...(snapshot.mcpServers ? { mcpServers: [...snapshot.mcpServers] } : {}),
    ...(snapshot.memory ? { memory: { ...snapshot.memory } } : {}),
    ...(snapshot.members ? { members: snapshot.members.map(m => ({ ...m, handoff: redactGovernanceText(m.handoff).slice(0, 2_000) })) } : {}),
    ...(snapshot.budget ? { budget: { ...snapshot.budget } } : {}),
  }
}

export function snapshotProfile(profile: AgentProfile): GovernanceTargetSnapshot {
  return {
    kind: 'profile',
    name: profile.name,
    description: profile.description,
    instructions: profile.instructions,
    ...(profile.tools ? { tools: [...profile.tools] } : {}),
    skillIds: [...profile.skillIds],
    extensionIds: [...(profile.extensionIds ?? [])],
    mcpServers: [...profile.mcpServers],
    ...(profile.memory ? { memory: { ...profile.memory } } : {}),
    ...(profile.worktreeDefault ? { worktreeDefault: profile.worktreeDefault } : {}),
  }
}

export function snapshotTeam(team: AgentTeam): GovernanceTargetSnapshot {
  return {
    kind: 'team',
    name: team.name,
    workflow: team.workflow,
    mode: team.mode,
    leaderProfileId: team.leaderProfileId,
    members: team.members.map(member => ({ ...member })),
    ...(team.budget ? { budget: { ...team.budget } } : {}),
  }
}

export type GovernanceListFilter = {
  targetKind?: 'profile' | 'team' | 'platform'
  targetId?: string
  targetName?: string
  kind?: GovernanceEventKind
  status?: GovernanceVerificationStatus
  limit?: number
}

type FileSignature = {
  exists: boolean
  size: bigint
  mtimeNs: bigint
  ctimeNs: bigint
  ino: bigint
}

function sameSignature(a: FileSignature | undefined, b: FileSignature): boolean {
  return a !== undefined
    && a.exists === b.exists
    && a.size === b.size
    && a.mtimeNs === b.mtimeNs
    && a.ctimeNs === b.ctimeNs
    && a.ino === b.ino
}

function targetVersionKey(targetKind: string, targetId: string): string {
  return `${targetKind}:${targetId}`
}

export function createGovernanceLog(dataDir: string) {
  const filePath = join(dataDir, 'governance', 'events.jsonl')
  let writeChain = Promise.resolve()

  let hydrated = false
  let hydrationCount = 0
  let cachedFileSig: FileSignature | undefined
  let cachedEvents: GovernanceEvent[] = []
  const eventsById = new Map<string, GovernanceEvent>()
  const latestVersions = new Map<string, number>()

  async function readFileSig(): Promise<FileSignature> {
    try {
      const info = await stat(filePath, { bigint: true })
      return { exists: true, size: info.size, mtimeNs: info.mtimeNs, ctimeNs: info.ctimeNs, ino: info.ino }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { exists: false, size: 0n, mtimeNs: 0n, ctimeNs: 0n, ino: 0n }
      }
      throw error
    }
  }

  function indexEvent(event: GovernanceEvent) {
    cachedEvents.push(event)
    eventsById.set(event.id, event)
    if (event.kind === 'version_rolled_back' && event.rollbackOfEventId) {
      const target = eventsById.get(event.rollbackOfEventId)
      if (target) {
        target.rolledBackByEventId = event.id
      }
    }
    if (typeof event.target.toVersion === 'number') {
      const key = targetVersionKey(event.target.kind, event.target.id)
      const prev = latestVersions.get(key)
      latestVersions.set(key, prev === undefined ? event.target.toVersion : Math.max(prev, event.target.toVersion))
    }
  }

  async function readAllRaw(): Promise<GovernanceEvent[]> {
    let raw: string
    try {
      raw = await readFile(filePath, 'utf8')
    } catch {
      return []
    }
    const items: GovernanceEvent[] = []
    for (const line of raw.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      try {
        const parsed = JSON.parse(trimmed) as GovernanceEvent
        if (parsed && typeof parsed.id === 'string' && typeof parsed.kind === 'string') {
          items.push(parsed)
        }
      } catch {
        // Ignore malformed trailing lines
      }
    }
    return items
  }

  async function ensureHydrated(): Promise<void> {
    const sig = await readFileSig()
    if (hydrated && sameSignature(cachedFileSig, sig)) return
    const items = sig.exists ? await readAllRaw() : []
    cachedEvents = []
    eventsById.clear()
    latestVersions.clear()
    for (const item of items) {
      indexEvent(item)
    }
    // Re-link rollbacks that may have appeared before their target (defensive).
    for (const item of cachedEvents) {
      if (item.kind === 'version_rolled_back' && item.rollbackOfEventId) {
        const target = eventsById.get(item.rollbackOfEventId)
        if (target) target.rolledBackByEventId = item.id
      }
    }
    cachedFileSig = sig
    hydrated = true
    hydrationCount += 1
  }

  async function append(input: GovernanceEventInput): Promise<GovernanceEvent> {
    let saved!: GovernanceEvent
    writeChain = writeChain.then(async () => {
      await ensureHydrated()
      const isVersionedMutation = (input.kind === 'version_applied' || input.kind === 'version_rolled_back')
        && (input.target.kind === 'profile' || input.target.kind === 'team')
      let fromVersion = input.target.fromVersion
      let toVersion = input.target.toVersion
      if (isVersionedMutation && toVersion === undefined) {
        const latest = latestVersions.get(targetVersionKey(input.target.kind, input.target.id))
        if (input.beforeSnapshot) {
          fromVersion = fromVersion ?? latest ?? 1
          toVersion = fromVersion + 1
        } else {
          fromVersion = fromVersion ?? latest ?? 0
          toVersion = fromVersion + 1
        }
      }

      const event: GovernanceEvent = {
        id: randomUUID(),
        createdAt: input.createdAt ?? Date.now(),
        kind: input.kind,
        actor: {
          kind: input.actor.kind,
          name: redactGovernanceText(input.actor.name).slice(0, 120),
          ...(input.actor.sessionId !== undefined ? { sessionId: input.actor.sessionId } : {}),
        },
        target: {
          kind: input.target.kind,
          id: input.target.id,
          name: redactGovernanceText(input.target.name).slice(0, 120),
          ...(fromVersion !== undefined ? { fromVersion } : {}),
          ...(toVersion !== undefined ? { toVersion } : {}),
        },
        title: redactGovernanceText(input.title).slice(0, 240),
        ...(redactOpt(input.background) ? { background: redactOpt(input.background) } : {}),
        ...(redactOpt(input.problem) ? { problem: redactOpt(input.problem) } : {}),
        ...(redactOpt(input.change) ? { change: redactOpt(input.change) } : {}),
        ...(redactOpt(input.expectedImpact) ? { expectedImpact: redactOpt(input.expectedImpact) } : {}),
        ...(input.verification ? {
          verification: {
            ...(input.verification.tier ? { tier: input.verification.tier } : {}),
            status: input.verification.status,
            ...(redactOpt(input.verification.summary, 2000) ? { summary: redactOpt(input.verification.summary, 2000) } : {}),
            ...(redactOpt(input.verification.beforeSummary, 1000) ? { beforeSummary: redactOpt(input.verification.beforeSummary, 1000) } : {}),
            ...(redactOpt(input.verification.afterSummary, 1000) ? { afterSummary: redactOpt(input.verification.afterSummary, 1000) } : {}),
            ...(input.verification.paretoStatus ? { paretoStatus: input.verification.paretoStatus } : {}),
            ...(input.verification.runId ? { runId: input.verification.runId } : {}),
            ...(input.verification.proposalId ? { proposalId: input.verification.proposalId } : {}),
          },
        } : {}),
        ...(redactOpt(input.risksAndSideEffects, 2000) ? { risksAndSideEffects: redactOpt(input.risksAndSideEffects, 2000) } : {}),
        ...(redactOpt(input.nextSteps, 2000) ? { nextSteps: redactOpt(input.nextSteps, 2000) } : {}),
        ...(input.sourceSessionIds?.length ? { sourceSessionIds: [...new Set(input.sourceSessionIds.filter(n => Number.isInteger(n) && n > 0))] } : {}),
        ...(redactOpt(input.issueUrl, 500) ? { issueUrl: redactOpt(input.issueUrl, 500) } : {}),
        ...(input.beforeSnapshot ? { beforeSnapshot: redactSnapshot(input.beforeSnapshot) } : {}),
        ...(input.afterSnapshot ? { afterSnapshot: redactSnapshot(input.afterSnapshot) } : {}),
        ...(input.rollbackOfEventId ? { rollbackOfEventId: input.rollbackOfEventId } : {}),
      }

      await mkdir(dirname(filePath), { recursive: true })
      await appendFile(filePath, `${JSON.stringify(event)}\n`, 'utf8')
      indexEvent(event)
      cachedFileSig = await readFileSig()
      saved = event
    })
    await writeChain
    return structuredClone(saved)
  }

  async function list(filter?: GovernanceListFilter): Promise<GovernanceEvent[]> {
    await writeChain
    await ensureHydrated()
    const filtered = cachedEvents.filter(item => {
      if (filter?.targetKind && item.target.kind !== filter.targetKind) return false
      if (filter?.targetId && item.target.id !== filter.targetId) return false
      if (filter?.targetName && item.target.name.toLowerCase() !== filter.targetName.toLowerCase()) return false
      if (filter?.kind && item.kind !== filter.kind) return false
      if (filter?.status && item.verification?.status !== filter.status) return false
      return true
    })
    filtered.sort((a, b) => b.createdAt - a.createdAt)
    const limit = Math.max(1, Math.min(200, filter?.limit ?? 50))
    return filtered.slice(0, limit).map(item => structuredClone(item))
  }

  async function get(id: string): Promise<GovernanceEvent | undefined> {
    await writeChain
    await ensureHydrated()
    const found = eventsById.get(id)
    return found ? structuredClone(found) : undefined
  }

  function cacheStats() {
    return {
      hydrated,
      hydrationCount,
      cachedEvents: cachedEvents.length,
      trackedTargets: latestVersions.size,
    }
  }

  return {
    filePath,
    append,
    list,
    get,
    cacheStats,
  }
}

export type GovernanceLog = ReturnType<typeof createGovernanceLog>
