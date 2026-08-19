/**
 * The service's lifecycle and resolution edges: how it identifies a Session
 * that is live rather than merely persisted, what it does when its own
 * dependencies fail, and how it behaves once the plugin is going away.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import AdversarialReviewService from '../src/index.ts'
import {
  agentFor,
  BASE_CONFIG,
  changesetWith,
  emptyChangeset,
  finding,
  sessionFixture,
  setupHarness,
  TestReviewer,
  type TestHarness,
} from './helpers.ts'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'

let harness: TestHarness | undefined

afterEach(async () => {
  await harness?.dispose()
  harness = undefined
})

/** Register a reviewer and run one review, returning whatever the service reported. */
async function review(active: TestHarness, sessionId: SessionId, reviewer = new TestReviewer()) {
  active.service.registerReviewer(reviewer)
  return active.service.run(agentFor(sessionId), { messageId: null, acceptanceCriteria: null })
}

/** Record one reader decision against a finding of a known run. */
function decide(
  active: TestHarness,
  sessionId: SessionId,
  reviewId: string,
  commentId: string,
  state: 'fixed' | 'ignored',
) {
  return active.service.annotate({
    sessionId,
    reviewId: reviewId as never,
    commentId: commentId as never,
    state,
    note: null,
  })
}

describe('composition validation', () => {
  it('refuses an empty category list, which would leave the reviewer nothing to report', () => {
    const ctx = new Context()
    try {
      expect(() => new AdversarialReviewService(ctx, { ...BASE_CONFIG, categories: [] }))
        .toThrow(/categories must name at least one finding category/)
    } finally {
      void ctx.fiber.dispose()
    }
  })

  it('fails loud when a read reaches the service before its durable domain opens', () => {
    const ctx = new Context()
    try {
      const service = new AdversarialReviewService(ctx, BASE_CONFIG)
      expect(() => (service as unknown as { requireTable(): unknown }).requireTable())
        .toThrow(/durable domain is not initialized/)
    } finally {
      void ctx.fiber.dispose()
    }
  })
})

describe('identifying the reviewed session', () => {
  it('resolves a live Session directly, without consulting the durable catalog', async () => {
    harness = await setupHarness()
    const live = harness.ctx.sessions.create(SessionId('live-session'))
    harness.changeset.bySession.set(live.id, changesetWith(live.id))
    const result = await review(harness, live.id)
    expect(result.ok).toBe(true)
  })

  it('resolves a Session that becomes live while the catalog is being read', async () => {
    harness = await setupHarness()
    const id = SessionId('late-session')
    const active = harness
    active.persistence.onListSnapshots = () => {
      active.persistence.onListSnapshots = undefined
      active.ctx.sessions.create(id)
    }
    const result = await harness.service.list({ sessionId: id })
    expect(result.ok && result.value.reviews).toEqual([])
  })

  it('keeps the working directory that fences a sidecar to one log lifecycle', async () => {
    harness = await setupHarness()
    const session = sessionFixture('with-cwd', { cwd: '/repo' })
    harness.seed(session)
    const first = await review(harness, session.id)
    expect(first.ok).toBe(true)

    const listed = await harness.service.list({ sessionId: session.id })
    expect(listed.ok && listed.value.reviews).toHaveLength(1)
  })

  it('reports session-not-found from run for a session with no log at all', async () => {
    harness = await setupHarness()
    const result = await review(harness, SessionId('never-existed'))
    expect(result.ok).toBe(false)
    expect(!result.ok && result.error.code).toBe('session-not-found')
  })

  it('reports session-not-found from annotate for a session with no log at all', async () => {
    harness = await setupHarness()
    const result = await harness.service.annotate({
      sessionId: SessionId('never-existed'),
      reviewId: 'r1' as never,
      commentId: 'c1' as never,
      state: 'fixed',
      note: null,
    })
    expect(result.ok).toBe(false)
    expect(!result.ok && result.error.code).toBe('session-not-found')
  })
})

describe('what counts as something to review', () => {
  it('reviews a whole session whose operations are all attributed to messages', async () => {
    harness = await setupHarness()
    const session = sessionFixture('attributed')
    harness.seed(session, 'msg-1' as MessageId)
    const result = await review(harness, session.id)
    expect(result.ok).toBe(true)
  })

  it('treats a message group with no operations as nothing to review', async () => {
    harness = await setupHarness()
    const session = sessionFixture('empty-group')
    harness.persistence.setDurable(session)
    harness.changeset.bySession.set(session.id, {
      ...emptyChangeset(session.id),
      changesByMessage: [{ messageId: 'msg-1', operations: [] }],
    } as never)
    const reviewer = new TestReviewer()
    harness.service.registerReviewer(reviewer)
    const result = await harness.service.run(agentFor(session.id), {
      messageId: 'msg-1' as MessageId,
      acceptanceCriteria: null,
    })
    expect(!result.ok && result.error.code).toBe('nothing-to-review')
  })

  it('reports session-not-found when the changeset source cannot serve the session', async () => {
    harness = await setupHarness()
    const session = sessionFixture('no-changeset')
    harness.seed(session)
    harness.changeset.missing = true
    const result = await review(harness, session.id)
    expect(result.ok).toBe(false)
    expect(!result.ok && result.error.code).toBe('session-not-found')
  })
})

describe('recording an unsuccessful examination', () => {
  it('records a non-Error throw under its stringified value', async () => {
    harness = await setupHarness()
    const session = sessionFixture('string-throw')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.failure = 'the provider went away' as unknown as Error
    const result = await review(harness, session.id, reviewer)
    expect(result.ok && result.value.status).toBe('failed')
    expect(result.ok && result.value.failure).toBe('the provider went away')
  })

  it('substitutes a reason when the reviewer failed without stating one', async () => {
    harness = await setupHarness()
    const session = sessionFixture('silent-throw')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.failure = new Error('')
    const result = await review(harness, session.id, reviewer)
    expect(result.ok && result.value.failure).toBe('the reviewer failed')
  })
})

describe('annotating across several runs and findings', () => {
  it('touches only the addressed finding, leaving its run\'s other findings alone', async () => {
    harness = await setupHarness()
    const session = sessionFixture('multi-finding')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.findings = [
      finding({ severity: 'blocker', description: 'first' }),
      finding({ severity: 'major', description: 'second' }),
    ]
    const ran = await review(harness, session.id, reviewer)
    if (!ran.ok) throw new Error('expected a run')
    const [first, second] = ran.value.comments
    if (first === undefined || second === undefined) throw new Error('expected two findings')

    await harness.service.annotate({
      sessionId: session.id,
      reviewId: ran.value.reviewId,
      commentId: first.commentId,
      state: 'fixed',
      note: null,
    })
    const listed = await harness.service.list({ sessionId: session.id })
    const comments = listed.ok ? listed.value.reviews[0]?.comments ?? [] : []
    expect(comments.find(c => c.commentId === first.commentId)?.state).toBe('fixed')
    expect(comments.find(c => c.commentId === second.commentId)?.state).toBe('open')
  })

  it('touches only the addressed run, leaving the session\'s other runs alone', async () => {
    harness = await setupHarness()
    const session = sessionFixture('multi-run')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.findings = [finding()]
    const dispose = harness.service.registerReviewer(reviewer)
    const older = await harness.service.run(agentFor(session.id), {
      messageId: null,
      acceptanceCriteria: null,
    })
    dispose()
    const second = new TestReviewer()
    second.findings = [finding()]
    const newer = await review(harness, session.id, second)
    if (!older.ok || !newer.ok) throw new Error('expected two runs')

    const target = newer.value.comments[0]
    if (target === undefined) throw new Error('expected a finding on the newer run')
    await harness.service.annotate({
      sessionId: session.id,
      reviewId: newer.value.reviewId,
      commentId: target.commentId,
      state: 'ignored',
      note: null,
    })

    const listed = await harness.service.list({ sessionId: session.id })
    const runs = listed.ok ? listed.value.reviews : []
    expect(runs.find(r => r.reviewId === newer.value.reviewId)?.comments[0]?.state).toBe('ignored')
    expect(runs.find(r => r.reviewId === older.value.reviewId)?.comments[0]?.state).toBe('open')
  })
})

describe('the reviewer registry disposer', () => {
  it('leaves a replacement registered under the same name in place', async () => {
    harness = await setupHarness()
    const first = new TestReviewer()
    const dispose = harness.service.registerReviewer(first)
    dispose()
    const replacement = new TestReviewer()
    harness.service.registerReviewer(replacement)
    dispose()

    const session = sessionFixture('replaced-reviewer')
    harness.seed(session)
    const result = await harness.service.run(agentFor(session.id), {
      messageId: null,
      acceptanceCriteria: null,
    })
    expect(result.ok).toBe(true)
    expect(replacement.requests).toHaveLength(1)
  })
})

describe('serializing mutations on one session', () => {
  it('settles overlapping decisions in order without losing either', async () => {
    harness = await setupHarness()
    const session = sessionFixture('overlapping')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.findings = [
      finding({ severity: 'blocker', description: 'first' }),
      finding({ severity: 'major', description: 'second' }),
    ]
    const ran = await review(harness, session.id, reviewer)
    if (!ran.ok) throw new Error('expected a run')
    const [first, second] = ran.value.comments
    if (first === undefined || second === undefined) throw new Error('expected two findings')

    const [left, right] = await Promise.all([
      decide(harness, session.id, ran.value.reviewId, first.commentId, 'fixed'),
      decide(harness, session.id, ran.value.reviewId, second.commentId, 'ignored'),
    ])
    expect(left?.ok && left.value.state).toBe('fixed')
    expect(right?.ok && right.value.state).toBe('ignored')

    const listed = await harness.service.list({ sessionId: session.id })
    const comments = listed.ok ? listed.value.reviews[0]?.comments ?? [] : []
    expect(comments.map(comment => comment.state).sort()).toEqual(['fixed', 'ignored'])
  })
})

describe('a durable write that fails', () => {
  it('rejects that mutation without wedging the queue for the next one', async () => {
    harness = await setupHarness()
    const session = sessionFixture('write-failure')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.findings = [
      finding({ severity: 'blocker', description: 'first' }),
      finding({ severity: 'major', description: 'second' }),
    ]
    const ran = await review(harness, session.id, reviewer)
    if (!ran.ok) throw new Error('expected a run')
    const [first, second] = ran.value.comments
    if (first === undefined || second === undefined) throw new Error('expected two findings')

    // The queue must survive a storage fault: a rejected write settles its own
    // caller and hands the next queued mutation a working table.
    const table = (harness.service as unknown as { table: { put: (...args: never[]) => Promise<void> } }).table
    const realPut = table.put.bind(table)
    let failed = false
    table.put = (...args) => {
      if (failed) return realPut(...args)
      failed = true
      return Promise.reject(new Error('storage went away'))
    }

    const [left, right] = await Promise.allSettled([
      decide(harness, session.id, ran.value.reviewId, first.commentId, 'fixed'),
      decide(harness, session.id, ran.value.reviewId, second.commentId, 'ignored'),
    ])
    expect(left.status).toBe('rejected')
    expect(right.status).toBe('fulfilled')

    const listed = await harness.service.list({ sessionId: session.id })
    const comments = listed.ok ? listed.value.reviews[0]?.comments ?? [] : []
    expect(comments.find(comment => comment.commentId === second.commentId)?.state).toBe('ignored')
    expect(comments.find(comment => comment.commentId === first.commentId)?.state).toBe('open')
  })
})

describe('disposal', () => {
  it('refuses a mutation submitted after the service starts going away', async () => {
    harness = await setupHarness()
    const session = sessionFixture('disposing')
    harness.seed(session)
    await harness.disposeReview()
    await expect(harness.service.annotate({
      sessionId: session.id,
      reviewId: 'r1' as never,
      commentId: 'c1' as never,
      state: 'fixed',
      note: null,
    })).rejects.toThrow(/service is disposing/)
  })
})

describe('the session store the harness composes', () => {
  it('composes over a real SessionStore rather than a stand-in', async () => {
    harness = await setupHarness()
    expect(harness.ctx.get('sessions')).toBeInstanceOf(SessionStore)
  })
})
