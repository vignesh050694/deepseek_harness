/**
 * Reading the reviewing child's own work as progress: how one tool call becomes
 * a line a reader can follow, and what the plugin reports as the child moves
 * between thinking and looking at code.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {
  AdversarialReviewer,
  AdversarialReviewerRequest,
  ReviewerProgress,
} from '@deepseek-ai/dsh-adversarial-review'
import type { SessionChangeset } from '@deepseek-ai/dsh-session-changeset'
import * as ReviewerPlugin from '../src/index.ts'
import { readToolActivity } from '../src/progress.ts'

/** The child session id the fake seam publishes every run under. */
const CHILD = 'child-1' as SessionId

/** Captures the reviewer the plugin registers, standing in for the Service Definition. */
class TestReviewRegistry extends Service {
  reviewer: AdversarialReviewer | undefined

  constructor(ctx: Context) {
    super(ctx, 'adversarialReview')
  }

  registerReviewer(reviewer: AdversarialReviewer): () => void {
    this.reviewer = reviewer
    return () => { this.reviewer = undefined }
  }
}

/**
 * Subagent seam whose child settles only when the test says so, leaving the
 * plugin's listener installed while the test drives the child's session log.
 */
class TestSubagents extends Service {
  disposed = 0
  /**
   * Built in the constructor rather than per start, because cordis calls a
   * Service's own `start` as a load hook: one that never settles would hang the
   * plugin instead of the child.
   */
  private readonly settled: Promise<void>
  private release!: () => void

  constructor(ctx: Context) {
    super(ctx, 'subagents')
    this.settled = new Promise<void>((resolve) => { this.release = resolve })
  }

  getProvider(_name: string): { inheritsParentContext: boolean } {
    return { inheritsParentContext: false }
  }

  start(): Promise<unknown> {
    return Promise.resolve({
      id: CHILD,
      result: this.settled.then(() =>
        ({ output: [], structured: { findings: [] }, stopReason: 'completed' })),
      dispose: () => { this.disposed += 1; return Promise.resolve() },
    })
  }

  /** Let the child finish, so the examination settles and the listener unwinds. */
  finish(): void {
    this.release?.()
  }
}

/** A changeset with one modified file, enough for a brief to render. */
function changeset(): SessionChangeset {
  return {
    sessionId: 'session-1' as SessionId,
    workspaceId: null,
    workspacePath: null,
    startTime: null,
    endTime: null,
    changesByMessage: [],
    unattributed: [{
      filePath: 'src/auth.ts',
      operationType: 'modified',
      timestamp: 1_700_000_000_000,
      tool: 'patch_file',
      triggerMessageId: null,
      sessionId: 'session-1' as SessionId,
      hunks: [{ oldText: 'const a = 1', newText: 'const a = 2' }],
      truncated: false,
      symbols: null,
    }],
    git: null,
    summary: { filesChanged: 1, operations: 1, functionsAdded: 0, functionsModified: 0 },
    notes: [],
  } as unknown as SessionChangeset
}

interface Harness {
  readonly ctx: Context
  readonly subagents: TestSubagents
  readonly reviewer: AdversarialReviewer
  readonly reported: ReviewerProgress[]
  /**
   * Start one examination and resolve once its child is published and watched.
   * The examination is returned wrapped, because awaiting a promise that
   * resolves to a promise would flatten it and wait for the whole run.
   */
  begin(): Promise<{ readonly examination: Promise<unknown> }>
  /** Append one event to a session log the plugin may be watching. */
  emit(sessionId: SessionId, event: unknown): void
  dispose(): Promise<void>
}

/** Compose the plugin over the two stubbed seams and capture what it reports. */
async function setupHarness(): Promise<Harness> {
  const ctx = new Context()
  await ctx.plugin(TestReviewRegistry)
  await ctx.plugin(TestSubagents)
  await ctx.plugin(ReviewerPlugin, ReviewerPlugin.Config({} as ReviewerPlugin.Config))
  const reviewer = (ctx.adversarialReview as unknown as TestReviewRegistry).reviewer
  if (reviewer === undefined) throw new Error('the plugin registered no reviewer')
  const reported: ReviewerProgress[] = []
  const subagents = ctx.subagents as unknown as TestSubagents
  const request: AdversarialReviewerRequest = {
    parent: { id: 'session-1' as SessionId } as unknown as Agent,
    sessionId: 'session-1' as SessionId,
    messageId: null,
    changeset: changeset(),
    acceptanceCriteria: null,
    depth: 'standard',
    categories: ['bug', 'security', 'design', 'test', 'quality'],
    signal: AbortSignal.timeout(5_000),
    report: (progress) => { reported.push(progress) },
  }
  return {
    ctx,
    subagents,
    reviewer,
    reported,
    async begin() {
      const examination = reviewer.review(request)
      // A few turns of the microtask queue publish the child and install the
      // listener; the child itself never settles until the test says so.
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
      return { examination }
    },
    emit(sessionId, event) {
      ctx.emit('session/event', { id: sessionId } as never, event as never)
    },
    dispose: () => ctx.fiber.dispose(),
  }
}

let harness: Harness | undefined

afterEach(async () => {
  harness?.subagents.finish()
  await harness?.dispose()
  harness = undefined
})

/** Build one `tool/call` log event. */
function toolCall(name: string, args: string): unknown {
  return { type: 'tool/call', seq: 1, time: 0, data: { turn: 0, step: 0, callId: 'x', name, arguments: args } }
}

describe('reading one tool call', () => {
  it('names the file a read opened', () => {
    expect(readToolActivity('read', '{"file_path":"src/auth.ts","limit":50}'))
      .toEqual({ detail: 'read src/auth.ts', filePath: 'src/auth.ts' })
  })

  it('names a search by what it searched for, which is not a file it opened', () => {
    expect(readToolActivity('grep', '{"pattern":"ilike","path":"src"}'))
      .toEqual({ detail: 'grep ilike', filePath: null })
  })

  it('falls back to the directory a search names when it carries no pattern', () => {
    expect(readToolActivity('glob', '{"path":"src/app"}'))
      .toEqual({ detail: 'glob src/app', filePath: null })
  })

  it('reports the tool alone when the arguments name nothing it acts on', () => {
    expect(readToolActivity('read', '{"offset":1}')).toEqual({ detail: 'read', filePath: null })
    expect(readToolActivity('read', '{"file_path":""}')).toEqual({ detail: 'read', filePath: null })
  })

  it('reports the tool alone for arguments the model did not write as a JSON object', () => {
    // The model writes this string; the tool call itself fails downstream, and
    // progress must not fail with it.
    expect(readToolActivity('read', 'not json')).toEqual({ detail: 'read', filePath: null })
    expect(readToolActivity('read', '["src/auth.ts"]')).toEqual({ detail: 'read', filePath: null })
    expect(readToolActivity('read', 'null')).toEqual({ detail: 'read', filePath: null })
  })

  it('cuts an over-long target rather than letting one call fill the line', () => {
    const activity = readToolActivity('grep', JSON.stringify({ pattern: 'a'.repeat(500) }))
    expect(activity.detail.length).toBeLessThan(140)
    expect(activity.detail.endsWith('…')).toBe(true)
  })
})

describe('watching the reviewing child', () => {
  it('reports preparing before the child exists', async () => {
    harness = await setupHarness()
    const { examination } = await harness.begin()
    expect(harness.reported[0]).toEqual({ stage: 'preparing', detail: null, filesExamined: 0 })
    harness.subagents.finish()
    await examination
  })

  it('reports what the child is looking at, counting the files it opened', async () => {
    harness = await setupHarness()
    const { examination } = await harness.begin()
    harness.emit(CHILD, { type: 'step/start', seq: 1, time: 0, data: { turn: 0, step: 0 } })
    harness.emit(CHILD, toolCall('read', '{"file_path":"src/auth.ts"}'))
    harness.emit(CHILD, toolCall('grep', '{"pattern":"ilike"}'))
    harness.emit(CHILD, toolCall('read', '{"file_path":"src/db.ts"}'))
    // The same file twice is one file examined, not two.
    harness.emit(CHILD, toolCall('read', '{"file_path":"src/auth.ts"}'))
    // The next step keeps the last activity: a model generating for a minute
    // after a burst of reads would otherwise leave the line empty.
    harness.emit(CHILD, { type: 'step/start', seq: 2, time: 0, data: { turn: 0, step: 1 } })

    expect(harness.reported.slice(1)).toEqual([
      { stage: 'thinking', detail: null, filesExamined: 0 },
      { stage: 'examining', detail: 'read src/auth.ts', filesExamined: 1 },
      { stage: 'examining', detail: 'grep ilike', filesExamined: 1 },
      { stage: 'examining', detail: 'read src/db.ts', filesExamined: 2 },
      { stage: 'examining', detail: 'read src/auth.ts', filesExamined: 2 },
      { stage: 'thinking', detail: 'read src/auth.ts', filesExamined: 2 },
    ])
    harness.subagents.finish()
    await examination
  })

  it('ignores log events from every session but its own child', async () => {
    harness = await setupHarness()
    const { examination } = await harness.begin()
    // The reviewed session's own log must never be read as reviewer activity:
    // the whole point of the seam is that the two are separate.
    harness.emit('session-1' as SessionId, toolCall('read', '{"file_path":"src/other.ts"}'))
    expect(harness.reported).toHaveLength(1)
    harness.subagents.finish()
    await examination
  })

  it('ignores log events that say nothing about what the child is doing', async () => {
    harness = await setupHarness()
    const { examination } = await harness.begin()
    harness.emit(CHILD, { type: 'turn/start', seq: 1, time: 0, data: { turn: 0 } })
    expect(harness.reported).toHaveLength(1)
    harness.subagents.finish()
    await examination
  })

  it('stops watching once the examination settles', async () => {
    harness = await setupHarness()
    const { examination } = await harness.begin()
    harness.subagents.finish()
    await examination
    const settledReports = harness.reported.length

    harness.emit(CHILD, toolCall('read', '{"file_path":"src/late.ts"}'))
    expect(harness.reported).toHaveLength(settledReports)
  })
})
