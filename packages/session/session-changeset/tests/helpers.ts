import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import { CallId, createAssistantMessage, createToolResultMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import SessionStore, {
  SESSION_FORMAT_VERSION,
  Session,
  SessionId,
  type SessionEvent,
  type SessionHeader,
} from '@deepseek-ai/dsh-session'
import SessionPersistence, {
  SessionPersistenceRevision,
  type SessionInspection,
  type SessionLocation,
  type SessionPersistenceSnapshot,
} from '@deepseek-ai/dsh-session-persistence'
import { SessionQueryEngine } from '@deepseek-ai/dsh-session-query'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import SessionChangesetService from '../src/index.ts'
import type { Config } from '../src/index.ts'

/** Deterministic defaults every fixture session shares. */
const FIXTURE_CREATED_AT = 1_700_000_000_000
/** Workspace root every fixture session reports as its cwd. */
export const FIXTURE_CWD = '/workspace'

/** Bounds used by every harness that does not override them. */
export const TEST_CONFIG: Config = {
  maxDiffLinesPerFile: 500,
  gitTimeoutMs: 5_000,
  gitOutputMaxBytes: 1024 * 1024,
}

/** One applied hunk a fixture tool result reports. */
export interface FixtureHunk {
  readonly oldText: string | null
  readonly newText: string
}

/** Create a detached session for direct fold tests. */
export function fixtureSession(
  rawId: string,
  options: {
    readonly createdAt?: number
    readonly cwd?: string | null
    readonly parentSession?: SessionId
    readonly seed?: Session
  } = {},
): Session {
  const id = SessionId(rawId)
  const cwd = options.cwd === null ? undefined : options.cwd ?? FIXTURE_CWD
  const seedEvents = options.seed?.events ?? []
  const header: SessionHeader = {
    version: SESSION_FORMAT_VERSION,
    id,
    createdAt: options.createdAt ?? FIXTURE_CREATED_AT,
    ...(cwd === undefined ? {} : { cwd }),
    ...(options.parentSession === undefined ? {} : { parentSession: options.parentSession }),
    ...(seedEvents.length === 0 ? {} : { seedLength: seedEvents.length }),
  }
  return Session.create(id, [...seedEvents], header)
}

/** Append one human instruction and return its message id. */
export function appendPrompt(session: Session, text: string): MessageId {
  const message = createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  })
  session.append('user/message', message, { surfaceOp: 'append' })
  return message.id
}

/** Append one plugin-sourced injection, which must not re-anchor attribution. */
export function appendInjection(session: Session, text: string): MessageId {
  const message = createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind: 'plugin', plugin: 'test-injection', form: 'instructions' },
  })
  session.append('user/message', message, { surfaceOp: 'append' })
  return message.id
}

let callCounter = 0

/**
 * Append one file-mutating tool call and its result, in the same shape
 * `dsh-tool-fs` produces.
 */
export function appendFileTool(
  session: Session,
  options: {
    readonly tool?: string
    /** Mutated file; omitted only when the caller supplies raw `meta`. */
    readonly path?: string
    /** Defaults to `create` when the fixture reports no hunks, else `update`. */
    readonly operation?: 'create' | 'update'
    readonly hunks?: readonly FixtureHunk[]
    readonly turn?: number
    readonly step?: number
    readonly meta?: unknown
    readonly replaceSeq?: number
    readonly skipCall?: boolean
  },
): number {
  callCounter += 1
  const callId = CallId(`call-${callCounter}`)
  const turn = options.turn ?? 1
  const step = options.step ?? 1
  if (options.skipCall !== true) {
    session.append('tool/call', {
      turn,
      step,
      callId,
      name: options.tool ?? 'write',
      arguments: '{}',
    })
  }
  const message = createToolResultMessage({
    callId,
    content: [{ type: 'text', text: 'ok' }],
    isError: false,
  })
  const hunks = options.hunks ?? []
  const meta = options.meta === undefined
    ? {
      path: options.path,
      operation: options.operation ?? (hunks.length === 0 ? 'create' : 'update'),
      diffs: hunks.map(hunk => ({ path: options.path, ...hunk })),
    }
    : options.meta
  const data = { turn, step, message, meta } as never
  const event = options.replaceSeq === undefined
    ? session.append('tool/result', data, { surfaceOp: 'append' })
    : session.append('tool/result', data, {
      surfaceOp: { op: 'replace', start: options.replaceSeq, end: options.replaceSeq },
      sourceEventSeqs: [options.replaceSeq],
    })
  return event.seq
}

/**
 * Rewrite one already-appended `tool/result` in place, the way compaction
 * lands a content-only replacement over a result the reader already saw.
 */
export function appendToolResultRewrite(session: Session, seq: number): void {
  const original = session.events.find(event => event.seq === seq)
  if (original?.type !== 'tool/result') throw new Error(`no tool/result at seq ${seq}`)
  const block = original.data.message.content[0]
  session.append('tool/result', {
    ...original.data,
    message: {
      ...original.data.message,
      content: [{ ...block, content: [{ type: 'text', text: 'rewritten' }] }],
    },
  } as never, {
    surfaceOp: { op: 'replace', start: seq, end: seq },
    sourceEventSeqs: [seq],
  })
}

/** Append one assistant message so a fixture turn reads like a real one. */
export function appendAnswer(session: Session, text: string): void {
  session.append('assistant/message', {
    turn: 1,
    step: 1,
    message: createAssistantMessage({
      content: [{ type: 'text', text }],
      source: { provider: 'test', model: 'test' },
    }),
  }, { surfaceOp: 'append' })
}

/** In-memory persistence so cold sessions are readable without a real backend. */
class TestPersistence extends SessionPersistence {
  override readonly supportsRawArtifacts = false

  readonly durable = new Map<SessionId, SessionInspection>()

  locate(): SessionLocation | undefined { return undefined }
  create(): Promise<void> { return Promise.resolve() }
  append(): Promise<void> { return Promise.resolve() }

  load(id: SessionId): Promise<SessionInspection> {
    return this.readFrom(id, 0)
  }

  inspect(id: SessionId): Promise<SessionInspection> {
    return this.readFrom(id, 0)
  }

  readFrom(
    id: SessionId,
    fromSeq: number,
  ): Promise<{ meta: SessionHeader; events: SessionEvent[] }> {
    const stored = this.durable.get(id)
    return stored === undefined
      ? Promise.reject(new Error(`test persistence: session '${id}' not found`))
      : Promise.resolve({
        meta: stored.meta,
        events: stored.events.filter(event => event.seq >= fromSeq),
      })
  }

  list(): Promise<SessionHeader[]> {
    return Promise.resolve([...this.durable.values()].map(value => value.meta))
  }

  listSnapshots(): Promise<SessionPersistenceSnapshot[]> {
    return Promise.resolve([...this.durable.values()].map((value, index) => ({
      header: value.meta,
      revision: SessionPersistenceRevision(`test:${index}:${value.events.length}`),
    })))
  }

  /** Publish one detached fixture session as durable history. */
  store(session: Session): void {
    this.durable.set(session.id, { meta: session.header, events: session.events })
  }

  /** Publish one header with an explicit event list, including an empty one. */
  storeRaw(inspection: SessionInspection): void {
    this.durable.set(inspection.meta.id, inspection)
  }
}

/**
 * Minimal concrete query engine: the inherited reads are what this package
 * uses. The two hooks let a test drive lineage outcomes the live corpus cannot
 * produce on its own.
 */
class TestSessionQuery extends SessionQueryEngine {
  static override inject = ['sessions']

  /** Rejection every `traceSession` call should produce. */
  traceFailure: Error | undefined
  /** Extra descendant headers appended to each real trace. */
  extraDescendants: SessionHeader[] = []

  override async traceSession(
    sessionId: SessionId,
    signal?: AbortSignal,
  ): ReturnType<SessionQueryEngine['traceSession']> {
    if (this.traceFailure !== undefined) throw this.traceFailure
    const trace = await super.traceSession(sessionId, signal)
    if (this.extraDescendants.length === 0) return trace
    return {
      ...trace,
      descendants: [
        ...trace.descendants,
        ...this.extraDescendants.map(header => ({
          session: { header, live: false, persisted: true },
          descendants: [],
        })),
      ],
    }
  }

  override searchSessions(): never {
    throw new Error('test session query: full-text search is not exercised')
  }

  override searchEvents(): never {
    throw new Error('test session query: full-text search is not exercised')
  }
}

/** A peer service a harness mounts with no configuration of its own. */
export type FakeServicePlugin = new (ctx: Context) => Service

/** A composed service under a real storage hub, domain form, and JSON backend. */
export interface TestHarness {
  readonly ctx: Context
  readonly query: TestSessionQuery
  readonly persistence: TestPersistence
  readonly root: string
  dispose(): Promise<void>
}

/**
 * Compose the changeset service over the real storage stack.
 * @param config - changeset bounds for this harness.
 * @param extras - optional peer services mounted before the changeset service.
 */
export async function setupHarness(
  config: Config = TEST_CONFIG,
  extras: readonly FakeServicePlugin[] = [],
): Promise<TestHarness> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-session-changeset-test-'))
  const ctx = new Context()
  try {
    await ctx.plugin(SessionStore)
    await ctx.plugin(TestPersistence)
    await ctx.plugin(TestSessionQuery, { readWindowMax: 50 })
    await ctx.plugin(Storage)
    await ctx.plugin(StorageJson, { root })
    await ctx.plugin(StorageDomain, { backend: 'json' })
    for (const extra of extras) await ctx.plugin(extra)
    await ctx.plugin(SessionChangesetService, config)
  } catch (error) {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
    throw error
  }
  return {
    ctx,
    query: ctx.sessionQuery as unknown as TestSessionQuery,
    persistence: ctx.sessionPersistence as unknown as TestPersistence,
    root,
    async dispose() {
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true })
    },
  }
}

/** One scripted git invocation for the fake subprocess service. */
export interface ScriptedRun {
  readonly exitCode: number
  readonly stdout?: string
}

/**
 * Register a `subprocess` service that replies to git from a fixed script.
 * The changeset service reads it through `ctx.get`, so only the two methods
 * it calls need to exist.
 */
export function fakeSubprocessPlugin(script: readonly ScriptedRun[]): FakeServicePlugin {
  return class FakeSubprocess extends Service {
    private runs = 0

    constructor(ctx: Context) {
      super(ctx, 'subprocess')
    }

    resolveExecutable(name: string): Promise<string> {
      return Promise.resolve(`/usr/bin/${name}`)
    }

    spawn(): unknown {
      this.runs += 1
      const run = script[this.runs - 1] ?? { exitCode: 0 }
      return {
        collected: {
          stdout: { readFrom: () => ({ text: run.stdout ?? '' }) },
          stderr: { readFrom: () => ({ text: '' }) },
        },
        done: Promise.resolve({ exitCode: run.exitCode }),
      }
    }
  }
}

/** Register a `workspaceRegistry` service resolving one directory, or failing. */
export function fakeWorkspaceRegistryPlugin(
  outcome: { readonly id?: string; readonly failure?: string },
): FakeServicePlugin {
  return class FakeWorkspaceRegistry extends Service {
    constructor(ctx: Context) {
      super(ctx, 'workspaceRegistry')
    }

    resolveByPath(): Promise<{ id: string } | undefined> {
      if (outcome.failure !== undefined) return Promise.reject(new Error(outcome.failure))
      return Promise.resolve(outcome.id === undefined ? undefined : { id: outcome.id })
    }
  }
}
