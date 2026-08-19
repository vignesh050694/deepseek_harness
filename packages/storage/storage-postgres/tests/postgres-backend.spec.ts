import { afterAll, describe, expect, it } from 'vitest'
import postgres from 'postgres'
import { runKvBackendContract } from '../../storage/tests/contract.ts'
import type { KvUnitDescriptor } from '@deepseek-ai/dsh-storage'
import { Config, PostgresStorageBackend } from '../src/index.ts'
import type { PostgresConnection } from '../src/index.ts'

/**
 * Connection settings for the conformance run, parsed from
 * `POSTGRES_TEST_URL` (`postgres://user:password@host:port/database`).
 * Absent on a host with no database, which is what makes the suites skip.
 */
const testUrl = process.env['POSTGRES_TEST_URL']

const DESCRIPTOR: KvUnitDescriptor = {
  name: 'specimen',
  version: 1,
  tables: ['records'],
  hasGlobal: true,
}

/** Mirror the loader: resolve schemastery defaults before construction. */
function connectionFor(overrides: Partial<PostgresConnection> = {}): PostgresConnection {
  const config = new Config({ database: 'dsh_absent', user: 'dsh_absent', connectTimeoutMs: 1000 }) as Required<Config>
  return {
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    schema: config.schema,
    ssl: config.ssl,
    poolMax: config.poolMax,
    connectTimeoutMs: config.connectTimeoutMs,
    idleTimeoutMs: config.idleTimeoutMs,
    onNotice: () => {
      // Notices are diagnostic only and no test asserts on them; the sink
      // exists because the driver logs to the console without one.
    },
    ...overrides,
  }
}

describe('postgres backend name validation', () => {
  // These cases reject before the backend touches the medium, so they run on
  // a host with no database.
  it('rejects an invalid unit name, an invalid table name, and a double open', async () => {
    const backend = new PostgresStorageBackend(connectionFor())
    await expect(backend.kv.open({ ...DESCRIPTOR, name: 'Bad-Name' }))
      .rejects.toThrow(/violates/)
    await expect(backend.kv.open({ ...DESCRIPTOR, tables: ['Bad-Table'] }))
      .rejects.toThrow(/violates/)
    // The first open reserves the name synchronously even though its
    // materialization never completes without a server.
    const first = backend.kv.open(DESCRIPTOR)
    await expect(backend.kv.open(DESCRIPTOR)).rejects.toThrow(/already open/)
    await expect(first).rejects.toThrow()
    await backend.close()
  })

  it('rejects opening after close, and close is idempotent', async () => {
    const backend = new PostgresStorageBackend(connectionFor())
    await backend.close()
    await backend.close()
    await expect(backend.kv.open(DESCRIPTOR)).rejects.toMatchObject({ code: 'closed' })
  })
})

describe.skipIf(testUrl === undefined)('postgres backend contract', () => {
  const url = new URL(testUrl ?? 'postgres://localhost/none')
  const password = decodeURIComponent(url.password)
  const base = {
    host: url.hostname,
    port: url.port === '' ? 5432 : Number(url.port),
    database: url.pathname.replace(/^\//, ''),
    user: decodeURIComponent(url.username),
    ...password === '' ? {} : { password: () => Promise.resolve(password) },
  }
  const schemas: string[] = []
  let counter = 0

  afterAll(async () => {
    if (schemas.length === 0) return
    const admin = postgres({ ...base, max: 1 })
    for (const schema of schemas) await admin.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
    await admin.end()
  })

  // Each run needs a medium of its own, and one database is shared: a unique
  // schema per run is the isolation, and reopen() rebinds the same schema.
  runKvBackendContract('postgres', () => {
    counter += 1
    const schema = `dsh_contract_${process.pid}_${counter}`
    schemas.push(schema)
    const connection = connectionFor({ ...base, schema })
    return Promise.resolve({
      backend: new PostgresStorageBackend(connection),
      reopen: () => Promise.resolve(new PostgresStorageBackend(connection)),
    })
  })
})
