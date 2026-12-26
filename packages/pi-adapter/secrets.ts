import { randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Credential } from '@earendil-works/pi-ai'
import { sensitiveField } from './redaction.ts'

export const SECRETS_SCHEMA_VERSION = 1

export type StoredSecrets = {
  schemaVersion: number
  credentials: Record<string, Credential>
  telemetryHeaders?: Record<string, string>
  hfToken?: string
}

export function secretsPathFor(preferencesPath: string): string {
  return join(dirname(preferencesPath), 'secrets.json')
}

export function isSensitiveHeaderKey(key: string): boolean {
  return sensitiveField.test(key) || /^cookie$/i.test(key)
}

export function emptySecrets(): StoredSecrets {
  return {
    schemaVersion: SECRETS_SCHEMA_VERSION,
    credentials: {},
  }
}

export function hasAnySecrets(secrets: StoredSecrets): boolean {
  if (Object.keys(secrets.credentials).length > 0) return true
  if (secrets.hfToken && secrets.hfToken.trim().length > 0) return true
  if (secrets.telemetryHeaders && Object.keys(secrets.telemetryHeaders).length > 0) return true
  return false
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sanitizeCredentials(raw: unknown): Record<string, Credential> {
  if (!isPlainObject(raw)) return {}
  const result: Record<string, Credential> = {}
  for (const [providerId, cred] of Object.entries(raw)) {
    if (isPlainObject(cred) && typeof cred.type === 'string') {
      result[providerId] = structuredClone(cred) as Credential
    }
  }
  return result
}

function sanitizeHeaders(raw: unknown): Record<string, string> | undefined {
  if (!isPlainObject(raw)) return undefined
  const headers: Record<string, string> = {}
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val === 'string' && val.length > 0) headers[key] = val
  }
  return Object.keys(headers).length > 0 ? headers : undefined
}

export async function readSecretsFile(filePath: string): Promise<{ exists: boolean; secrets: StoredSecrets }> {
  try {
    const raw: unknown = JSON.parse(await readFile(filePath, 'utf8'))
    if (!isPlainObject(raw)) {
      return { exists: true, secrets: emptySecrets() }
    }
    const telemetryHeaders = sanitizeHeaders(raw.telemetryHeaders)
    const hfToken = typeof raw.hfToken === 'string' && raw.hfToken.trim().length > 0 ? raw.hfToken : undefined
    return {
      exists: true,
      secrets: {
        schemaVersion: typeof raw.schemaVersion === 'number' ? raw.schemaVersion : SECRETS_SCHEMA_VERSION,
        credentials: sanitizeCredentials(raw.credentials),
        ...(telemetryHeaders ? { telemetryHeaders } : {}),
        ...(hfToken ? { hfToken } : {}),
      },
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { exists: false, secrets: emptySecrets() }
    }
    throw error
  }
}

export async function writeSecretsFile(filePath: string, secrets: StoredSecrets): Promise<void> {
  const dir = dirname(filePath)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const payload: StoredSecrets = {
    schemaVersion: SECRETS_SCHEMA_VERSION,
    credentials: secrets.credentials,
    ...(secrets.telemetryHeaders && Object.keys(secrets.telemetryHeaders).length > 0
      ? { telemetryHeaders: secrets.telemetryHeaders }
      : {}),
    ...(secrets.hfToken && secrets.hfToken.trim().length > 0 ? { hfToken: secrets.hfToken } : {}),
  }
  const temporary = `${filePath}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, JSON.stringify(payload, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true })
    await chmod(temporary, 0o600)
    await rename(temporary, filePath)
  } finally {
    await rm(temporary, { force: true })
  }
}
