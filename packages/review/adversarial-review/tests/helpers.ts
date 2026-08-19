import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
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
import type {
  SessionChangeset,
  SessionChangesetReadRequest,
  SessionChangesetReadResult,
} from '@deepseek-ai/dsh-session-changeset'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import AdversarialReviewService from '../src/index.ts'
import type {
  AdversarialReviewer,
  AdversarialReviewerRequest,
  AdversarialReviewerResult,
  Config,
  ReviewFinding,
} from '../src/index.ts'

/** Deployment policy every test starts from; each spec overrides only what it exercises. */
export const BASE_CONFIG: Config = {
  reviewer: 'test',
  timeoutMs: 5_000,
  maxFindings: 50,
  retainRuns: 20,
  maxNoteBytes: 64,
  depth: 'standard',
  categories: ['bug', 'security', 'design', 'test', 'quality'],
  minSeverity: 'minor',
}

/** Build one finding, defaulting every field a test does not care about. */
export function finding(overrides: Partial<ReviewFinding> = {}): ReviewFinding {
  return {
    filePath: 'src/auth.ts',
    startLine: 42,
    endLine: 48,
    severity: 'major',
    category: 'bug',
    description: 'The login endpoint does not validate the email format.',
    recommendation: 'Validate the address before the lookup.',
    ...overrides,
  }
}

/** Build a changeset that records one file operation, so a review has something to examine. */
export function changesetWith(
  sessionId: SessionId,
  messageId: MessageId | null = null,
): SessionChangeset {
  const operation = {
    filePath: 'src/auth.ts',
    operationType: 'modified' as const,
    timestamp: 1_700_000_000_000,
    tool: 'patch_file',
    triggerMessageId: messageId,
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
    changesByMessage: messageId === null ? [] : [{ messageId, operations: [operation] }],
    unattributed: messageId === null ? [operation] : [],
    git: null,
    summary: { filesChanged: 1, operations: 1, functionsAdded: 0, functionsModified: 0 },
    notes: [],
  }
}

/** An empty changeset: the shape a Session that changed no file produces. */
export function emptyChangeset(sessionId: SessionId): SessionChangeset {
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

/** Controllable changeset source; the review service reads only `read`. */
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
    const changeset = this.bySession.get(request.sessionId)
      ?? emptyChangeset(request.sessionId)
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

/** A reviewer whose findings, latency, and failure each test controls. */
export class TestReviewer implements AdversarialReviewer {
  readonly requests: AdversarialReviewerRequest[] = []
  findings: readonly ReviewFinding[] = []
  reviewerModel: string | null = 'test-model'
  failure: Error | undefined
  /** Milliseconds to wait before answering; used to reach the run deadline. */
  delayMs = 0
  /** Resolves once `review` has been entered, so a test can observe the in-progress record. */
  entered: Promise<void>
  private announceEntry!: () => void

  constructor(readonly name = 'test') {
    this.entered = new Promise((resolve) => { this.announceEntry = resolve })
  }

  async review(request: AdversarialReviewerRequest): Promise<AdversarialReviewerResult> {
    this.requests.push(request)
    this.announceEntry()
    if (this.delayMs > 0) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, this.delayMs)
        request.signal.addEventListener('abort', () => {
          clearTimeout(timer)
          reject(new Error('aborted'))
        }, { once: true })
      })
    }
    if (this.failure !== undefined) throw this.failure
    return { findings: this.findings, reviewerModel: this.reviewerModel }
  }
}

/** Build a Session fixture without publishing a live Session. */
export function sessionFixture(
  rawId: string,
  options: { readonly createdAt?: number; readonly cwd?: string } = {},
): Session {
  const id = SessionId(rawId)
  const header: SessionHeader = {
    version: SESSION_FORMAT_VERSION,
    id,
    createdAt: options.createdAt ?? 1_700_000_000_000,
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
  }
  return Session.create(id, [], header)
}

/** A stand-in for the reviewed Session's agent; the service reads only its id. */
export function agentFor(sessionId: SessionId): Agent {
  return { id: sessionId } as unknown as Agent
}

export interface TestHarness {
  readonly ctx: Context
  readonly persistence: TestPersistence
  readonly changeset: TestChangeset
  readonly service: AdversarialReviewService
  readonly root: string
  /** Register a Session as durable and give it a changeset with one operation. */
  seed(session: Session, messageId?: MessageId | null): void
  disposeReview(): Promise<void>
  dispose(): Promise<void>
}

/** Compose the service over the real storage hub/domain/JSON backend. */
export async function setupHarness(overrides: Partial<Config> = {}): Promise<TestHarness> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-adversarial-review-test-'))
  const ctx = new Context()
  let disposeReview: (() => Promise<void>) | undefined
  try {
    await ctx.plugin(SessionStore)
    await ctx.plugin(TestPersistence)
    await ctx.plugin(TestChangeset)
    await ctx.plugin(Storage)
    await ctx.plugin(StorageJson, { root })
    await ctx.plugin(StorageDomain, { backend: 'json' })
    const fiber = await ctx.plugin(AdversarialReviewService, { ...BASE_CONFIG, ...overrides })
    disposeReview = fiber.dispose
  } catch (error) {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
    throw error
  }
  if (disposeReview === undefined) throw new Error('adversarial review test plugin did not load')
  const persistence = ctx.sessionPersistence as unknown as TestPersistence
  const changeset = ctx.sessionChangeset as unknown as TestChangeset
  return {
    ctx,
    persistence,
    changeset,
    service: ctx.adversarialReview,
    root,
    seed(session, messageId = null) {
      persistence.setDurable(session)
      changeset.bySession.set(session.id, changesetWith(session.id, messageId))
    },
    disposeReview,
    async dispose() {
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true })
    },
  }
}
