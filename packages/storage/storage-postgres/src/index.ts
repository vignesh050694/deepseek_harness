/**
 * PostgreSQL storage backend for the storage hub: one database schema hosts
 * every routed unit, document-per-row (`key TEXT` / `value JSONB`). Registers
 * as backend `postgres`; the disposer unregisters first, then closes the pool.
 * @module @deepseek-ai/dsh-storage-postgres
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Sql } from 'postgres'
import { StorageError, UNIT_NAME_RE, storageBackendServiceKey } from '@deepseek-ai/dsh-storage'
import type { KvFacet, KvUnit, KvUnitDescriptor, StorageBackend } from '@deepseek-ai/dsh-storage'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment'
import { IDENTIFIER_RE, createPool, ensureMedium, ensureUnit } from './schema.ts'
import type { PostgresConnection, SslMode } from './schema.ts'
import { PostgresKvUnit } from './unit.ts'

export { STORAGE_POSTGRES_SCHEMA_VERSION, IDENTIFIER_RE, qualified, recordTableName } from './schema.ts'
export type { PostgresConnection, SslMode } from './schema.ts'

/** Cordis plugin name. */
export const name = 'storage-postgres'
/** The backend registers on the storage hub. */
export const inject = ['storage']

/** Plugin configuration. */
export interface Config {
  /** Server host name or address. */
  host?: string
  /** Server port. */
  port?: number
  /** Database to connect to. It must already exist: the backend creates its schema, never a database. */
  database: string
  /** Role to connect as. */
  user: string
  /**
   * Credential reference naming the role's password, resolved through
   * `ctx.credentials` (falling back to the launching environment) immediately
   * before each connection attempt. Omit when the server authenticates the
   * role without a password. The password itself never appears in
   * configuration.
   */
  passwordEnv?: string
  /**
   * Schema owning every table this backend creates. It is created when
   * absent, which needs `CREATE` on the database.
   */
  schema?: string
  /** TLS negotiation mode. `verify-full` additionally checks the server certificate chain and host name. */
  ssl?: SslMode
  /** Maximum pooled connections. */
  poolMax?: number
  /** Connection establishment budget; rounded up to whole seconds for the driver. */
  connectTimeoutMs?: number
  /** How long an idle pooled connection is retained; `0` retains it for the pool's lifetime. */
  idleTimeoutMs?: number
}

/** Schemastery validator for {@link Config}. */
export const Config: z<Config> = z.object({
  host: z.string().default('localhost'),
  port: z.number().step(1).min(1).max(65535).default(5432),
  database: z.string().required(),
  user: z.string().required(),
  passwordEnv: z.string(),
  schema: z.string().default('dsh'),
  ssl: z.union(['disable', 'prefer', 'require', 'verify-full'] as const).default('disable'),
  poolMax: z.number().step(1).min(1).default(4),
  connectTimeoutMs: z.number().step(1).min(1).default(10_000),
  idleTimeoutMs: z.number().step(1).min(0).default(0),
})

/**
 * The PostgreSQL {@link StorageBackend}. Owns one connection pool and the
 * open-unit table; `kv.open` validates names, enforces the per-unit version
 * stamp in `units`, and ensures the unit's record tables.
 */
export class PostgresStorageBackend implements StorageBackend {
  /** The key-value facet; the only shape this backend serves. */
  readonly kv: KvFacet = { open: descriptor => this.openUnit(descriptor) }

  private readonly sql: Sql
  private readonly ready: Promise<void>
  /** Open (or still-opening) units by name; presence is the double-open guard. */
  private readonly units = new Map<string, Promise<PostgresKvUnit>>()
  private closing: Promise<void> | undefined

  /**
   * @param connection - Resolved connection settings.
   */
  constructor(private readonly connection: PostgresConnection) {
    this.sql = createPool(connection)
    this.ready = ensureMedium(this.sql, connection.schema)
    // Mark the rejection handled: every primitive re-awaits `ready`, so a
    // setup failure still surfaces to each caller; this guard only prevents
    // an unhandled-rejection crash when the failure precedes the first use.
    this.ready.catch(() => {})
  }

  private openUnit(descriptor: KvUnitDescriptor): Promise<KvUnit> {
    if (this.closing !== undefined) {
      return Promise.reject(new StorageError('closed', 'postgres storage backend is closed'))
    }
    if (!UNIT_NAME_RE.test(descriptor.name)) {
      return Promise.reject(new Error(`kv unit name '${descriptor.name}' violates ${UNIT_NAME_RE}`))
    }
    for (const table of descriptor.tables) {
      if (!UNIT_NAME_RE.test(table)) {
        return Promise.reject(new Error(`kv table name '${table}' in unit '${descriptor.name}' violates ${UNIT_NAME_RE}`))
      }
    }
    if (this.units.has(descriptor.name)) {
      return Promise.reject(new Error(`kv unit '${descriptor.name}' is already open (double-open is a caller bug)`))
    }
    // Reserve the name synchronously so a concurrent second open of the same
    // name rejects instead of racing past the guard during the awaits below.
    const pending = this.materializeUnit(descriptor)
    this.units.set(descriptor.name, pending)
    pending.catch(() => this.units.delete(descriptor.name))
    return pending
  }

  private async materializeUnit(descriptor: KvUnitDescriptor): Promise<PostgresKvUnit> {
    await this.ready
    await ensureUnit(this.sql, this.connection.schema, descriptor.name, descriptor.version, descriptor.tables)
    return new PostgresKvUnit(this.sql, this.connection.schema, descriptor, () => {
      this.units.delete(descriptor.name)
    })
  }

  /**
   * Close every open unit and release the pool. Idempotent; concurrent and
   * repeated calls resolve once teardown finishes.
   * @returns resolution after the pool is released.
   */
  close(): Promise<void> {
    this.closing ??= this.doClose()
    return this.closing
  }

  private async doClose(): Promise<void> {
    for (const pending of [...this.units.values()]) {
      const unit = await pending.catch(() => undefined)
      await unit?.close()
    }
    // Setup may still be in flight; its outcome is irrelevant to teardown,
    // and every caller of a failed setup already received the rejection.
    await this.ready.catch(() => {})
    await this.sql.end()
  }
}

/**
 * Resolve the role's password for one connection attempt, preferring the
 * credential seam and falling back to the launching environment when no
 * provider is composed.
 * @param ctx - Plugin context.
 * @param ref - Validated credential reference.
 * @returns the password value.
 * @throws when neither layer supplies a non-empty value.
 */
async function resolvePassword(ctx: Context, ref: string): Promise<string> {
  const credentials = ctx.get('credentials')
  if (credentials !== undefined) {
    const hit = await credentials.resolve(credentialRef(ref))
    if (hit !== undefined) return hit.value
  }
  const ambient = launchEnvironmentOf(ctx).get(ref)
  if (ambient !== undefined && ambient.value.length > 0) return ambient.value
  throw new Error(
    `storage-postgres: no password for "${ref}"; store it through the credentials service or export ${ref}`,
  )
}

/**
 * Register the PostgreSQL backend as `postgres` on the storage hub. The
 * disposer unregisters the name first, then closes the pool.
 * @param ctx - Plugin context (must inject `storage`).
 * @param config - Validated plugin configuration.
 */
export function apply(ctx: Context, config: Config) {
  const resolved = config as Required<Omit<Config, 'passwordEnv'>> & Pick<Config, 'passwordEnv'>
  if (!IDENTIFIER_RE.test(resolved.schema)) {
    throw new Error(`storage-postgres schema '${resolved.schema}' violates ${IDENTIFIER_RE}`)
  }
  const connection: PostgresConnection = {
    host: resolved.host,
    port: resolved.port,
    database: resolved.database,
    user: resolved.user,
    schema: resolved.schema,
    ssl: resolved.ssl,
    poolMax: resolved.poolMax,
    connectTimeoutMs: resolved.connectTimeoutMs,
    idleTimeoutMs: resolved.idleTimeoutMs,
    ...resolved.passwordEnv === undefined
      ? {}
      : { password: () => resolvePassword(ctx, resolved.passwordEnv as string) },
    onNotice: (message) => { ctx.logger.debug('postgres notice: %s', message) },
  }
  const backend = new PostgresStorageBackend(connection)
  ctx.effect(() => {
    const dispose = ctx.storage.backend.register('postgres', backend)
    return async () => {
      dispose()
      await backend.close()
    }
  }, 'storage-postgres.registerBackend')
  ctx.provide(storageBackendServiceKey('postgres'), backend)
}
