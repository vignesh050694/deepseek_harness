/**
 * One opened PostgreSQL KV unit: single-statement primitives over the
 * `u_<unit>_<table>` record tables plus this unit's row in the shared
 * `unit_globals` table. Each primitive is one statement, so atomicity comes
 * from the server — no explicit transactions, and no write queue (write
 * ordering is the caller's responsibility per the KV contract).
 * @module @deepseek-ai/dsh-storage-postgres/unit
 */

import type { Sql } from 'postgres'
import { StorageError } from '@deepseek-ai/dsh-storage'
import type { KvUnit, KvUnitDescriptor } from '@deepseek-ai/dsh-storage'
import { qualified, recordTableName } from './schema.ts'

function unpackJson(val: unknown): unknown {
  if (typeof val === 'string') {
    try {
      return JSON.parse(val)
    } catch {
      return val
    }
  }
  return val
}

/**
 * The PostgreSQL {@link KvUnit}. Constructed by the backend AFTER the unit's
 * record tables exist. Values live in `jsonb` columns: writes bind the
 * serialized text and cast it, reads come back already parsed by the driver.
 */
export class PostgresKvUnit implements KvUnit {
  private closed = false

  /**
   * @param sql - Pool owned by the backend (never closed here).
   * @param schema - Validated schema name owning this unit's tables.
   * @param descriptor - Validated descriptor whose record tables already exist.
   * @param onClose - Backend callback releasing this unit's open-name slot.
   */
  constructor(
    private readonly sql: Sql,
    private readonly schema: string,
    private readonly descriptor: KvUnitDescriptor,
    private readonly onClose: () => void,
  ) {}

  async loadAll(): Promise<{ tables: Record<string, Record<string, unknown>>; global: unknown }> {
    this.ensureOpen()
    const tables: Record<string, Record<string, unknown>> = {}
    for (const table of this.descriptor.tables) {
      // Null prototype: record keys are arbitrary strings, so '__proto__'
      // must land as an own property instead of mutating the prototype.
      const records: Record<string, unknown> = Object.create(null) as Record<string, unknown>
      const rows = await this.sql.unsafe(`SELECT key, value FROM ${this.tableOf(table)}`)
      for (const row of rows) records[row['key'] as string] = unpackJson(row['value'])
      tables[table] = records
    }
    let global: unknown = null
    if (this.descriptor.hasGlobal) {
      const rows = await this.sql.unsafe(
        `SELECT value FROM ${qualified(this.schema, 'unit_globals')} WHERE unit = $1`,
        [this.descriptor.name],
      )
      const row = rows[0]
      if (row !== undefined) global = unpackJson(row['value'])
    }
    return { tables, global }
  }

  async putRecord(table: string, key: string, value: unknown): Promise<void> {
    this.ensureOpen()
    const serialized = typeof value === 'string' ? value : JSON.stringify(value)
    await this.sql.unsafe(
      `INSERT INTO ${this.tableOf(table)} (key, value) VALUES ($1, $2::jsonb)`
      + ' ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
      [key, serialized],
    )
  }

  async deleteRecord(table: string, key: string): Promise<void> {
    this.ensureOpen()
    await this.sql.unsafe(`DELETE FROM ${this.tableOf(table)} WHERE key = $1`, [key])
  }

  async setGlobal(value: unknown): Promise<void> {
    this.ensureOpen()
    if (!this.descriptor.hasGlobal) {
      throw new Error(`kv unit '${this.descriptor.name}' declared no global slot`)
    }
    const serialized = typeof value === 'string' ? value : JSON.stringify(value)
    await this.sql.unsafe(
      `INSERT INTO ${qualified(this.schema, 'unit_globals')} (unit, value) VALUES ($1, $2::jsonb)`
      + ' ON CONFLICT (unit) DO UPDATE SET value = EXCLUDED.value',
      [this.descriptor.name, serialized],
    )
  }

  close(): Promise<void> {
    if (!this.closed) {
      this.closed = true
      this.onClose()
    }
    return Promise.resolve()
  }

  private ensureOpen(): void {
    if (this.closed) {
      throw new StorageError('closed', `kv unit '${this.descriptor.name}' is closed`)
    }
  }

  /** Qualified physical name of one declared table, rejecting an undeclared one. */
  private tableOf(table: string): string {
    if (!this.descriptor.tables.includes(table)) {
      throw new Error(`kv unit '${this.descriptor.name}' declared no table '${table}'`)
    }
    return qualified(this.schema, recordTableName(this.descriptor.name, table))
  }
}
