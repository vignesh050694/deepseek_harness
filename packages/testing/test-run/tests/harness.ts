import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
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
import type {
  SessionChangeset,
  SessionChangesetReadRequest,
  SessionChangesetReadResult,
} from '@deepseek-ai/dsh-session-changeset'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import TestRunService from '../src/index.ts'
import type {
  Config,
  TestCase,
  TestCaseResult,
  TestEnvironment,
  TestGenerator,
  TestGeneratorRequest,
  TestGeneratorResult,
  TestKind,
  TestRunner,
  TestRunnerRequest,
  TestRunnerResult,
} from '../src/index.ts'

/** The environment every test starts from; each spec overrides only what it exercises. */
const BASE_ENVIRONMENT: TestEnvironment = {
  appUrl: 'http://localhost:3000',
  apiBaseUrl: 'http://localhost:8000',
  browser: 'chromium',
  headless: true,
  viewportWidth: 1280,
  viewportHeight: 720,
  timeoutMs: 30_000,
  workers: 2,
  retries: 0,
}

/** Deployment policy every test starts from. */
export const BASE_CONFIG: Config = {
  generator: 'test',
  generateTimeoutMs: 5_000,
  runTimeoutMs: 5_000,
  retainRuns: 5,
  maxCases: 20,
  maxEvidenceBytes: 4_096,
  environment: BASE_ENVIRONMENT,
}

/** One written case as a generator returns it, defaulting what a test ignores. */
export function written(
  overrides: Partial<Omit<TestCase, 'caseId' | 'origin'>> = {},
): Omit<TestCase, 'caseId' | 'origin'> {
  return {
    name: 'Access the Tests tab',
    kind: 'frontend',
    criterion: 'Given the user is in an active chat session',
    code: 'test("opens", async ({ page }) => { await page.goto("/") })',
    expectation: 'The Tests panel opens.',
    ...overrides,
  }
}

/** One case result as a runner returns it, defaulting what a test ignores. */
export function resultFor(testCase: TestCase, overrides: Partial<TestCaseResult> = {}): TestCaseResult {
  return {
    caseId: testCase.caseId,
    name: testCase.name,
    kind: testCase.kind,
    status: 'passed',
    durationMs: 12,
    failure: null,
    evidence: { screenshots: [], exchanges: [], logs: '', stack: null, browser: null },
    ...overrides,
  }
}

/** Build a changeset that records one file operation, so a generation has something to cover. */
export function changesetWith(sessionId: SessionId): SessionChangeset {
  const operation = {
    filePath: 'src/auth.ts',
    operationType: 'modified' as const,
    timestamp: 1_700_000_000_000,
    tool: 'patch_file',
    triggerMessageId: null,
    sessionId,
    hunks: [{ oldText: 'const a = 1', newText: 'const a = 2' }],
    truncated: false,
    symbols: null,
  }
  return {
    sessionId,
    workspaceId: null,
    workspacePath: null,
    startTime: null,
    endTime: null,
    changesByMessage: [],
    unattributed: [operation],
    git: null,
    summary: { filesChanged: 1, operations: 1, functionsAdded: 0, functionsModified: 0 },
    notes: [],
  }
}

/** An empty changeset: the shape a Session that changed no file produces. */
function emptyChangeset(sessionId: SessionId): SessionChangeset {
  return {
    sessionId,
    workspaceId: null,
    workspacePath: null,
    startTime: null,
    endTime: null,
    changesByMessage: [],
    unattributed: [],
    git: null,
    summary: { filesChanged: 0, operations: 0, functionsAdded: 0, functionsModified: 0 },
    notes: [],
  }
}

/** Controllable changeset source; the service reads only `read`. */
class TestChangeset extends Service {
  readonly bySession = new Map<SessionId, SessionChangeset>()
  missing = false

  constructor(ctx: Context) {
    super(ctx, 'sessionChangeset')
  }

  read(request: SessionChangesetReadRequest): Promise<SessionChangesetReadResult> {
    if (this.missing) {
      return Promise.resolve({
        ok: false,
        error: { code: 'session-not-found', sessionId: request.sessionId },
      } as SessionChangesetReadResult)
    }
    const changeset = this.bySession.get(request.sessionId) ?? emptyChangeset(request.sessionId)
    return Promise.resolve({ ok: true, value: changeset } as SessionChangesetReadResult)
  }
}

/** Minimal controllable persistence provider for service-level tests. */
class TestPersistence extends SessionPersistence {
  override readonly supportsRawArtifacts = false

  static inject = ['sessions']

  readonly durable = new Map<SessionId, SessionInspection>()
  /** Runs while `listSnapshots` is awaited, so a test can publish a Session mid-lookup. */
  onListSnapshots: (() => void) | undefined

  locate(_meta: SessionHeader): SessionLocation | undefined { return undefined }
  create(_meta: SessionHeader): Promise<void> { return Promise.resolve() }
  append(_id: SessionId, _events: readonly SessionEvent[]): Promise<void> { return Promise.resolve() }

  load(id: SessionId): Promise<SessionInspection> {
    return this.readFrom(id, 0)
  }

  inspect(id: SessionId): Promise<SessionInspection> {
    const live = this.ctx.sessions.get(id)
    if (live !== undefined) return Promise.resolve({ meta: live.header, events: live.events })
    const stored = this.durable.get(id)
    return stored === undefined
      ? Promise.reject(new Error(`test persistence: session '${id}' not found`))
      : Promise.resolve(stored)
  }

  readFrom(id: SessionId, fromSeq: number): Promise<{ meta: SessionHeader; events: SessionEvent[] }> {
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

  async listSnapshots(): Promise<SessionPersistenceSnapshot[]> {
    await Promise.resolve()
    this.onListSnapshots?.()
    return [...this.durable.values()].map((value, index) => ({
      header: value.meta,
      revision: SessionPersistenceRevision(`test:${index}:${value.events.length}`),
    }))
  }

  setDurable(session: Session): void {
    this.durable.set(session.id, { meta: session.header, events: session.events })
  }
}

/** A generator whose cases, latency, and failure each test controls. */
export class StubGenerator implements TestGenerator {
  readonly requests: TestGeneratorRequest[] = []
  cases: readonly Omit<TestCase, 'caseId' | 'origin'>[] = [written()]
  failure: Error | undefined
  /** Milliseconds to wait before answering; used to reach the generation deadline. */
  delayMs = 0
  /** Resolves once `generate` has been entered, so a test can race a second call. */
  entered: Promise<void>
  private announceEntry!: () => void

  constructor(readonly name = 'test') {
    this.entered = new Promise((resolve) => { this.announceEntry = resolve })
  }

  async generate(request: TestGeneratorRequest): Promise<TestGeneratorResult> {
    this.requests.push(request)
    this.announceEntry()
    if (this.delayMs > 0) await delayUntilAborted(this.delayMs, request.signal)
    if (this.failure !== undefined) throw this.failure
    return { cases: this.cases }
  }
}

/** A runner whose results, latency, and failure each test controls. */
export class StubRunner implements TestRunner {
  readonly requests: TestRunnerRequest[] = []
  /** Answer built from the requested cases; a test replaces it to control statuses. */
  answer: (cases: readonly TestCase[]) => TestCaseResult[] =
    cases => cases.map(testCase => resultFor(testCase))

  failure: Error | undefined
  delayMs = 0
  entered: Promise<void>
  private announceEntry!: () => void

  constructor(readonly kind: TestKind = 'frontend', readonly name = `${kind}-stub`) {
    this.entered = new Promise((resolve) => { this.announceEntry = resolve })
  }

  async run(request: TestRunnerRequest): Promise<TestRunnerResult> {
    this.requests.push(request)
    this.announceEntry()
    if (this.delayMs > 0) await delayUntilAborted(this.delayMs, request.signal)
    if (this.failure !== undefined) throw this.failure
    return { results: this.answer(request.cases) }
  }
}

/** Sleep that rejects the moment the caller's deadline fires. */
function delayUntilAborted(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(new Error('aborted'))
    }, { once: true })
  })
}

/** Build a Session fixture without publishing a live Session. */
export function sessionFixture(
  rawId: string,
  options: { readonly createdAt?: number; readonly cwd?: string | null } = {},
): Session {
  const id = SessionId(rawId)
  const cwd = options.cwd === undefined ? '/workspace' : options.cwd
  const header: SessionHeader = {
    version: SESSION_FORMAT_VERSION,
    id,
    createdAt: options.createdAt ?? 1_700_000_000_000,
    ...(cwd === null ? {} : { cwd }),
  }
  return Session.create(id, [], header)
}

/**
 * A stand-in for the tested Session's agent. The service reads its id, and the
 * Session behind it when a policy owner is mounted.
 * @param sessionId - the Session this agent addresses.
 * @param session - the Session itself, for a composition that resolves a file policy from it.
 * @returns the stand-in agent.
 */
export function agentFor(sessionId: SessionId, session?: Session): Agent {
  return { id: sessionId, session } as unknown as Agent
}

/**
 * A stand-in attachment store: it answers reads for the references a test put
 * in it and refuses everything else, which is what the real store does for an
 * id it never issued.
 */
class StubAttachments extends Service {
  /** Bytes keyed by the attachment id a test recorded on a result. */
  readonly images = new Map<string, Uint8Array>()

  constructor(ctx: Context) {
    super(ctx, 'attachments')
  }

  /**
   * Read one stored image.
   * @param ref - the reference the seam recovered from its own record.
   * @returns the reference and its bytes.
   */
  readImage(ref: { attachmentId: string; mediaType: string }): Promise<{
    ref: { attachmentId: string; mediaType: string }
    data: Uint8Array
  }> {
    const data = this.images.get(ref.attachmentId)
    return data === undefined
      ? Promise.reject(new Error(`no image stored under "${ref.attachmentId}"`))
      : Promise.resolve({ ref, data })
  }
}

/**
 * A stand-in policy owner: it records what the service asked it to resolve for
 * and answers a workspace-write policy over the asking Session's own cwd.
 */
class StubSandboxPolicy extends Service {
  /** Every resolution the service requested, in order. */
  readonly requests: { session?: Session }[] = []

  constructor(ctx: Context) {
    super(ctx, 'sandboxPolicy')
  }

  /**
   * Answer the policy for one call.
   * @param request - the Session the caller is acting for.
   * @returns a workspace-write policy rooted at that Session's cwd.
   */
  resolve(request: { session?: Session } = {}): { mode: string; workspaceRoot: string } {
    this.requests.push(request)
    return { mode: 'workspace-write', workspaceRoot: request.session?.header.cwd ?? '/fallback' }
  }
}

/**
 * A stand-in lifecycle owner: it records what the service asked it to hold up
 * and hands back a lease whose release a test can observe.
 */
class StubTestTarget extends Service {
  /** Every hold the service requested, in order. */
  readonly requests: {
    sessionId: string
    cwd: string
    addresses: readonly { role: string; url: string }[]
    sandboxPolicy: unknown
    report: (detail: string) => void
  }[] = []

  /** Leases released so far, by the order their hold was taken. */
  readonly released: number[] = []

  /** Set to refuse the next hold, which is what an application that never came up produces. */
  failure: Error | undefined

  /** Set to keep a hold pending, so a test can observe the run while the start is still under way. */
  gate: Promise<void> | undefined

  constructor(ctx: Context) {
    super(ctx, 'testTarget')
  }

  /**
   * Take one hold on the tested application.
   * @param request - the addresses the run needs and the bounds to secure them under.
   * @returns the lease the run must release.
   */
  async ensure(request: StubTestTarget['requests'][number]): Promise<{
    alreadyServing: readonly unknown[]
    started: readonly unknown[]
    release: () => Promise<void>
  }> {
    const index = this.requests.length
    this.requests.push(request)
    await this.gate
    if (this.failure !== undefined) throw this.failure
    return {
      alreadyServing: [],
      started: [],
      release: () => {
        this.released.push(index)
        return Promise.resolve()
      },
    }
  }
}

export interface TestHarness {
  readonly ctx: Context
  readonly persistence: TestPersistence
  readonly changeset: TestChangeset
  readonly service: TestRunService
  readonly root: string
  /** Register a Session as durable and give it a changeset with one operation. */
  seed(session: Session): void
  /**
   * Write a durable in-progress run for a Session directly, which is what a
   * host that died mid-execution leaves behind for the next one to find.
   */
  seedRunning(session: Session, runId: string): Promise<void>
  /** The mounted policy owner, or `undefined` for a composition without one. */
  readonly policy: StubSandboxPolicy | undefined
  /** The mounted attachment store, which a test seeds with the bytes an evidence read should find. */
  readonly attachments: StubAttachments
  /** The mounted application-lifecycle owner, or `undefined` for a composition without one. */
  readonly testTarget: StubTestTarget | undefined
  disposeService(): Promise<void>
  dispose(): Promise<void>
}

/**
 * Compose the service over the real storage hub/domain/JSON backend.
 * @param overrides - config fields replacing the harness defaults.
 * @param options - composition choices the service reads through `ctx.get`.
 * @returns the composed harness.
 */
export async function setupHarness(
  overrides: Partial<Config> = {},
  options: { readonly sandboxPolicy?: boolean; readonly testTarget?: boolean } = {},
): Promise<TestHarness> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-test-run-test-'))
  const ctx = new Context()
  let disposeService: (() => Promise<void>) | undefined
  try {
    if (options.sandboxPolicy === true) await ctx.plugin(StubSandboxPolicy)
    if (options.testTarget === true) await ctx.plugin(StubTestTarget)
    await ctx.plugin(StubAttachments)
    await ctx.plugin(SessionStore)
    await ctx.plugin(TestPersistence)
    await ctx.plugin(TestChangeset)
    await ctx.plugin(Storage)
    await ctx.plugin(StorageJson, { root })
    await ctx.plugin(StorageDomain, { backend: 'json' })
    const fiber = await ctx.plugin(TestRunService, { ...BASE_CONFIG, ...overrides })
    disposeService = fiber.dispose
  } catch (error) {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
    throw error
  }
  if (disposeService === undefined) throw new Error('test-run test plugin did not load')
  const persistence = ctx.sessionPersistence as unknown as TestPersistence
  const changeset = ctx.sessionChangeset as unknown as TestChangeset
  return {
    ctx,
    persistence,
    changeset,
    service: ctx.testRuns,
    root,
    policy: options.sandboxPolicy === true
      ? (ctx.get('sandboxPolicy') as unknown as StubSandboxPolicy)
      : undefined,
    attachments: ctx.get('attachments') as unknown as StubAttachments,
    testTarget: options.testTarget === true
      ? (ctx.get('testTarget') as unknown as StubTestTarget)
      : undefined,
    seed(session) {
      persistence.setDurable(session)
      changeset.bySession.set(session.id, changesetWith(session.id))
    },
    async seedRunning(session, runId) {
      // Written through the table the service itself owns: the domain is
      // single-open, and a second handle on the same spec is refused.
      const table = (ctx.testRuns as unknown as {
        requireTable(): { put(id: SessionId, row: unknown): Promise<void> }
      }).requireTable()
      await table.put(session.id, {
        session: {
          createdAt: session.header.createdAt,
          ...(session.header.cwd === undefined ? {} : { cwd: session.header.cwd }),
        },
        cases: [],
        generatedAt: null,
        generator: null,
        runs: [{
          runId: runId as never,
          status: 'in-progress',
          outcome: null,
          startedAt: 1,
          endedAt: null,
          failure: null,
          results: [],
        }],
      })
    },
    disposeService,
    async dispose() {
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true })
    },
  }
}
