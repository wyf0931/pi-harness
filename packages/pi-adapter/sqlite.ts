import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { SqliteDatabase, SqliteExecutor, SqliteValue } from '@earendil-works/chord/sqlite'
import { SqliteStorage } from '@earendil-works/pi-durable/storage/sqlite'

const DEFAULT_WAL_AUTO_CHECKPOINT_PAGES = 1_000
const DEFAULT_BUSY_TIMEOUT_MS = 5_000
const STATEMENT_CACHE_LIMIT = 256
const ignore = () => {}

interface BunStatement {
  run(...params: unknown[]): { changes: number | bigint }
  get(...params: unknown[]): unknown
  all(...params: unknown[]): unknown[]
}

interface BunDatabaseInstance {
  exec(sql: string): void
  query(sql: string): BunStatement
  close(): void
}

interface BunSqliteModule {
  Database: new (filename: string, options?: { create?: boolean; readonly?: boolean; strict?: boolean }) => BunDatabaseInstance
}

class SerialOperationQueue {
  private tail: Promise<void> = Promise.resolve()
  private pending = 0

  run<T>(operation: () => T): Promise<T> {
    if (this.pending > 0) return this.enqueue(operation)
    try {
      return Promise.resolve(operation())
    } catch (error) {
      return Promise.reject(error)
    }
  }

  runAsync<T>(operation: () => Promise<T>): Promise<T> {
    if (this.pending > 0) return this.enqueue(operation)
    this.pending++
    let releaseBarrier!: () => void
    const barrier = new Promise<void>(resolve => { releaseBarrier = resolve })
    this.tail = barrier
    let started: Promise<T>
    try {
      started = operation()
    } catch (error) {
      started = Promise.reject(error)
    }
    return started.finally(() => {
      this.pending--
      releaseBarrier()
    })
  }

  private enqueue<T>(operation: () => T | Promise<T>): Promise<T> {
    this.pending++
    const settled = this.tail.then(operation).finally(() => {
      this.pending--
    })
    this.tail = settled.then(ignore, ignore)
    return settled
  }
}

abstract class BunSqliteExecutor implements SqliteExecutor {
  protected readonly database: BunDatabaseInstance
  protected readonly statements: Map<string, BunStatement>

  constructor(database: BunDatabaseInstance, statements: Map<string, BunStatement>) {
    this.database = database
    this.statements = statements
  }

  protected abstract runOperation<T>(operation: () => T): Promise<T>

  exec(sql: string): Promise<void> {
    return this.runOperation(() => {
      this.database.exec(sql)
    })
  }

  run(sql: string, ...params: SqliteValue[]): Promise<void> {
    return this.runOperation(() => {
      this.statement(sql).run(...params)
    })
  }

  runCounted(sql: string, ...params: SqliteValue[]): Promise<number> {
    return this.runOperation(() => Number(this.statement(sql).run(...params).changes))
  }

  get<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T | undefined> {
    return this.runOperation(() => {
      const row = this.statement(sql).get(...params)
      return (row ?? undefined) as T | undefined
    })
  }

  all<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T[]> {
    return this.runOperation(() => this.statement(sql).all(...params) as T[])
  }

  private statement(sql: string): BunStatement {
    let statement = this.statements.get(sql)
    if (statement !== undefined) {
      if (this.statements.size > STATEMENT_CACHE_LIMIT / 2) {
        this.statements.delete(sql)
        this.statements.set(sql, statement)
      }
      return statement
    }
    statement = this.database.query(sql)
    this.statements.set(sql, statement)
    if (this.statements.size > STATEMENT_CACHE_LIMIT) {
      const oldest = this.statements.keys().next().value
      if (oldest !== undefined) this.statements.delete(oldest)
    }
    return statement
  }
}

class BunSqliteTransaction extends BunSqliteExecutor {
  private readonly scope: { active: boolean }

  constructor(database: BunDatabaseInstance, statements: Map<string, BunStatement>, scope: { active: boolean }) {
    super(database, statements)
    this.scope = scope
  }

  protected async runOperation<T>(operation: () => T): Promise<T> {
    if (!this.scope.active) throw new Error('SQLite transaction handle is no longer active')
    return operation()
  }
}

class BunSqliteDatabase extends BunSqliteExecutor implements SqliteDatabase {
  private readonly access = new SerialOperationQueue()
  private closed = false

  constructor(database: BunDatabaseInstance) {
    super(database, new Map())
  }

  protected runOperation<T>(operation: () => T): Promise<T> {
    return this.access.run(operation)
  }

  transaction<T>(callback: (transaction: SqliteExecutor) => Promise<T>): Promise<T> {
    return this.access.runAsync(async () => {
      this.database.exec('BEGIN IMMEDIATE')
      const scope = { active: true }
      try {
        const result = await callback(new BunSqliteTransaction(this.database, this.statements, scope))
        scope.active = false
        this.database.exec('COMMIT')
        return result
      } catch (error) {
        scope.active = false
        try {
          this.database.exec('ROLLBACK')
        } catch (rollbackError) {
          throw new AggregateError([error, rollbackError], 'SQLite transaction failed and rollback failed')
        }
        throw error
      }
    })
  }

  close(): Promise<void> {
    return this.access.run(() => {
      if (this.closed) return
      this.closed = true
      this.statements.clear()
      try {
        this.database.exec('PRAGMA wal_checkpoint(TRUNCATE)')
      } finally {
        this.database.close()
      }
    })
  }
}

export const isBunRuntime = typeof (process.versions as Record<string, string | undefined>).bun === 'string'

async function openBunSqliteStorage(file: string) {
  if (file !== ':memory:') await mkdir(dirname(file), { recursive: true })
  const moduleName = 'bun:sqlite'
  const { Database } = await import(moduleName) as BunSqliteModule
  const database = new Database(file, { create: true, strict: false })
  const adapter = new BunSqliteDatabase(database)
  try {
    await adapter.exec(`PRAGMA busy_timeout = ${DEFAULT_BUSY_TIMEOUT_MS}`)
    await adapter.exec('PRAGMA journal_mode = WAL')
    await adapter.exec('PRAGMA synchronous = NORMAL')
    await adapter.exec(`PRAGMA wal_autocheckpoint = ${DEFAULT_WAL_AUTO_CHECKPOINT_PAGES}`)
    return await SqliteStorage.open(adapter)
  } catch (error) {
    try {
      await adapter.close()
    } catch {
      // Preserve the original configuration failure.
    }
    throw error
  }
}

export async function openSqliteStorage(file: string) {
  if (isBunRuntime) return openBunSqliteStorage(file)
  const moduleName = '@earendil-works/pi-durable/storage/sqlite/node'
  const { openNodeSqliteStorage } = await import(moduleName) as {
    openNodeSqliteStorage: (path: string) => Promise<SqliteStorage>
  }
  return openNodeSqliteStorage(file)
}
