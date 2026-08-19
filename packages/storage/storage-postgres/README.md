# @deepseek-ai/dsh-storage-postgres

PostgreSQL backend for the [storage hub](../storage/README.md): registers as backend `postgres`, serving the `kv` facet over one database schema. Which domains it serves is the domain layer's routing decision, never a hub-global one — `dsh-storage-domain`'s `routes` map sends one domain here while the rest stay on their default backend. Design and trade-offs: [domain KV storage Agent Note](../../../.agents/notes/proposed/architecture/2026-07-24-domain-kv-storage-and-workspace.md).

## Storage model

Document-per-row: each unit table becomes a physical `"<schema>"."u_<unit>_<table>" (key TEXT PRIMARY KEY, value JSONB)` table, so one key updates one row and stored records stay queryable with ordinary SQL. Writes bind the record's JSON text and cast it to `jsonb`; reads come back parsed by the driver. Unit identity lives in two metadata tables — `units` stamps each unit's format version at first open and rejects a differing descriptor with `version-mismatch`; `unit_globals` holds each unit's global singleton row. The physical layout version lives in the single `storage_meta` row; any other stamped value rejects (unreleased format, no migrations). Unit and table names are validated against the hub's `UNIT_NAME_RE`, and the schema name against this package's `IDENTIFIER_RE`, before they reach DDL, so no external input is ever interpolated into SQL identifiers.

Every write primitive is a single statement — the server's per-statement atomicity satisfies the KV contract without explicit transactions, and write ordering stays the caller's responsibility (the domain layer's write chain). Materialization is the exception: creating the schema, the metadata tables and a unit's record tables runs inside one transaction holding a fixed advisory lock, because `CREATE … IF NOT EXISTS` is not race-free in PostgreSQL and two harnesses may boot against one database at once.

The backend creates its schema but never a database: the database named in `Config` must already exist, and the role needs `CREATE` on it.

## Credentials

The password is a reference, never a value. `passwordEnv` names a credential resolved through `ctx.credentials` — falling back to the launching environment when no provider is composed — immediately before each connection attempt, so a rotated password reaches the next connection without recycling the pool. Omit the field when the server authenticates the role without one.

`.env` files cannot supply a `DSH_`-prefixed name: the app-boot loader rejects those outright, because only the launching environment may set them. Name the reference `POSTGRES_PASSWORD` or similar.

## Configuration (schemastery)

```ts
interface Config {
  host?: string              // default 'localhost'
  port?: number              // default 5432
  database: string           // must already exist
  user: string
  passwordEnv?: string       // credential reference; omit for passwordless authentication
  schema?: string            // default 'dsh'; created when absent
  ssl?: 'disable' | 'prefer' | 'require' | 'verify-full'   // default 'disable'
  poolMax?: number           // default 4
  connectTimeoutMs?: number  // default 10000; rounded up to whole seconds for the driver
  idleTimeoutMs?: number     // default 0 — retain idle connections for the pool's lifetime
}
```

## Model Experience

### Stored domain records

#### What the model sees

Nothing. This backend contributes no prompt, tool, or schema; it persists non-session domain data behind `ctx.storage` for host-side consumers only.

#### Token effect

Zero live-request tokens.

#### KV Cache effect

None — the backend never touches live request prefixes.

## Known Limitations and Deferred Work

- **`NUL` cannot be stored** — PostgreSQL `text` and `jsonb` reject `U+0000` in string values, so a record containing one fails the write with the server's own error. The KV contract calls records opaque JSON and states no such exclusion; the medium does.
- **`jsonb` does not preserve object key order or duplicate keys** — records round-trip as values, not as byte-identical JSON text. No consumer depends on either today.
- **No retry or failover policy** — a connection failure surfaces to the caller as the driver's error; the backend neither retries the statement nor fails over to another host.
- **Only the current `STORAGE_POSTGRES_SCHEMA_VERSION` opens** — any other stamped value is rejected rather than migrated (pre-release stance), and there is no path that moves records from the JSON or SQLite backends into this one.
- **The conformance suite needs a real server** — `POSTGRES_TEST_URL` gates it, and hosts without a database skip those cases under a coverage exemption in `vitest.config.ts`, exactly as the pwsh executor suites do.
