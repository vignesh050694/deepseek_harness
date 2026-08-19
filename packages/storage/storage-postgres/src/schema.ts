/**
 * Medium setup for the PostgreSQL storage backend: the physical layout
 * version, the pool construction, and the shared metadata tables. Unit record
 * tables are created per descriptor by the backend in `index.ts`.
 * @module @deepseek-ai/dsh-storage-postgres/schema
 */

import postgres from 'postgres'
import type { Sql } from 'postgres'
import { StorageError } from '@deepseek-ai/dsh-storage'

/**
 * The physical layout version, stored in the single `storage_meta` row.
 * Orthogonal to each unit's own `version` (stamped per unit in the `units`
 * table). Bumped only on a breaking change to the table layout; any other
 * stamped version rejects — this unreleased format has no migrations.
 */
export const STORAGE_POSTGRES_SCHEMA_VERSION = 1

/**
 * Advisory-lock key serializing medium and unit materialization across
 * processes. `CREATE SCHEMA IF NOT EXISTS` and `CREATE TABLE IF NOT EXISTS`
 * are not race-free in PostgreSQL: two concurrent bootstraps can both pass
 * the existence check and one then fails with a duplicate-object error. A
 * fixed key is correct because the lock protects one medium, and the medium
 * is the database this pool is connected to.
 */
const MATERIALIZE_LOCK_KEY = 6_684_231_907_531_442

/** Schema and table names accepted for interpolation into DDL and statement text. */
export const IDENTIFIER_RE = /^[a-z][a-z0-9_]*$/

/** How the backend negotiates TLS with the server. */
export type SslMode = 'disable' | 'prefer' | 'require' | 'verify-full'

/** Everything the backend needs to reach one PostgreSQL database. */
export interface PostgresConnection {
  /** Server host name or address. */
  host: string
  /** Server port. */
  port: number
  /** Database to connect to; must already exist. */
  database: string
  /** Role to connect as. */
  user: string
  /** Schema owning every table this backend creates; validated against {@link IDENTIFIER_RE}. */
  schema: string
  /** TLS negotiation mode. */
  ssl: SslMode
  /** Maximum pooled connections. */
  poolMax: number
  /** Connection establishment budget. */
  connectTimeoutMs: number
  /** How long an idle pooled connection is retained; `0` retains it for the pool's lifetime. */
  idleTimeoutMs: number
  /**
   * Resolves the role's password immediately before each connection attempt,
   * so a rotated credential reaches the next connection without a reconnect
   * of the whole pool. Absent when the server authenticates without one.
   */
  password?: () => Promise<string>
  /** Sink for server notices, which are diagnostic only. */
  onNotice: (message: string) => void
}

/**
 * Quote one validated identifier pair as a schema-qualified name. Both
 * segments are checked against {@link IDENTIFIER_RE} before reaching here, so
 * the result is safe to interpolate into DDL and statement text.
 * @param schema - Validated schema name.
 * @param name - Validated table name.
 * @returns the `"schema"."name"` identifier.
 */
export function qualified(schema: string, name: string): string {
  return `"${schema}"."${name}"`
}

/**
 * Physical table name for one unit table. Both segments are validated against
 * `UNIT_NAME_RE` before reaching this.
 * @param unit - Validated unit name.
 * @param table - Validated table name.
 * @returns the `u_<unit>_<table>` identifier.
 */
export function recordTableName(unit: string, table: string): string {
  return `u_${unit}_${table}`
}

/**
 * Build the connection pool. Construction performs no I/O — the driver
 * connects lazily — so a server that is down surfaces on the first statement
 * rather than here.
 * @param connection - Validated connection settings.
 * @returns the pool handle.
 */
export function createPool(connection: PostgresConnection): Sql {
  return postgres({
    host: connection.host,
    port: connection.port,
    database: connection.database,
    username: connection.user,
    ...connection.password === undefined ? {} : { password: connection.password },
    ssl: connection.ssl === 'disable' ? false : connection.ssl,
    max: connection.poolMax,
    // The driver counts these in seconds; round up so a sub-second budget
    // still allows one attempt instead of collapsing to "no timeout".
    connect_timeout: Math.max(1, Math.ceil(connection.connectTimeoutMs / 1000)),
    idle_timeout: connection.idleTimeoutMs === 0 ? undefined : Math.max(1, Math.ceil(connection.idleTimeoutMs / 1000)),
    onnotice: (notice) => { connection.onNotice(notice.message ?? notice.code ?? 'unspecified') },
  })
}

/**
 * Create the schema and the metadata tables, then stamp the layout version.
 * A stamped version differing from {@link STORAGE_POSTGRES_SCHEMA_VERSION}
 * rejects rather than being migrated in place.
 * @param sql - The pool to run setup on.
 * @param schema - Validated schema name.
 * @returns resolution once the medium is ready for unit materialization.
 */
export async function ensureMedium(sql: Sql, schema: string): Promise<void> {
  await sql.begin(async (tx) => {
    await tx.unsafe('SELECT pg_advisory_xact_lock($1)', [MATERIALIZE_LOCK_KEY])
    await tx.unsafe(`CREATE SCHEMA IF NOT EXISTS "${schema}"`)
    await tx.unsafe(`
      CREATE TABLE IF NOT EXISTS ${qualified(schema, 'storage_meta')} (
        only_row BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (only_row),
        version  INTEGER NOT NULL
      )
    `)
    const stamped = await tx.unsafe(`SELECT version FROM ${qualified(schema, 'storage_meta')} WHERE only_row`)
    const onDisk = stamped[0]?.['version'] as number | undefined
    if (onDisk !== undefined && onDisk !== STORAGE_POSTGRES_SCHEMA_VERSION) {
      throw new StorageError(
        'version-mismatch',
        `storage schema "${schema}" has layout version ${onDisk}, incompatible with this build (${STORAGE_POSTGRES_SCHEMA_VERSION})`,
      )
    }
    await tx.unsafe(`
      CREATE TABLE IF NOT EXISTS ${qualified(schema, 'units')} (
        name    TEXT PRIMARY KEY,
        version INTEGER NOT NULL
      )
    `)
    await tx.unsafe(`
      CREATE TABLE IF NOT EXISTS ${qualified(schema, 'unit_globals')} (
        unit  TEXT PRIMARY KEY REFERENCES ${qualified(schema, 'units')}(name),
        value JSONB NOT NULL
      )
    `)
    if (onDisk === undefined) {
      // Stamp LAST: the stamp asserts the layout is complete, so a failure
      // above must leave the medium unstamped and the next open retries
      // materialization from scratch.
      await tx.unsafe(
        `INSERT INTO ${qualified(schema, 'storage_meta')} (version) VALUES ($1)`,
        [STORAGE_POSTGRES_SCHEMA_VERSION],
      )
    }
  })
}

/**
 * Materialize one unit: enforce its version stamp and create its record
 * tables. Runs under the same advisory lock as {@link ensureMedium} so
 * concurrent openers of one unit cannot both create its tables.
 * @param sql - The pool to run setup on.
 * @param schema - Validated schema name.
 * @param unit - Validated unit name.
 * @param version - Unit format version demanded by the descriptor.
 * @param tables - Validated table names to create.
 * @returns resolution once the unit's tables exist.
 */
export async function ensureUnit(
  sql: Sql, schema: string, unit: string, version: number, tables: readonly string[],
): Promise<void> {
  await sql.begin(async (tx) => {
    await tx.unsafe('SELECT pg_advisory_xact_lock($1)', [MATERIALIZE_LOCK_KEY])
    const stamped = await tx.unsafe(`SELECT version FROM ${qualified(schema, 'units')} WHERE name = $1`, [unit])
    const onDisk = stamped[0]?.['version'] as number | undefined
    if (onDisk === undefined) {
      await tx.unsafe(`INSERT INTO ${qualified(schema, 'units')} (name, version) VALUES ($1, $2)`, [unit, version])
    } else if (onDisk !== version) {
      throw new StorageError(
        'version-mismatch',
        `kv unit '${unit}' is stamped version ${onDisk} on the medium, incompatible with descriptor version ${version}`,
      )
    }
    for (const table of tables) {
      await tx.unsafe(`
        CREATE TABLE IF NOT EXISTS ${qualified(schema, recordTableName(unit, table))} (
          key   TEXT PRIMARY KEY,
          value JSONB NOT NULL
        )
      `)
    }
  })
}
