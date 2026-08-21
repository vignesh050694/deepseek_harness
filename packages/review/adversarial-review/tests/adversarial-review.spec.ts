import { afterEach, describe, expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { AdversarialReview } from '../src/index.ts'
import {
  agentFor,
  emptyChangeset,
  finding,
  sessionFixture,
  setupHarness,
  TestReviewer,
  type TestHarness,
} from './helpers.ts'

let harness: TestHarness | undefined

afterEach(async () => {
  await harness?.dispose()
  harness = undefined
})

/** Run one review through a registered reviewer and require it to have started. */
async function runReview(
  active: TestHarness,
  reviewer: TestReviewer,
  sessionId: SessionId,
  messageId: MessageId | null = null,
): Promise<AdversarialReview> {
  const result = await active.service.run(agentFor(sessionId), {
    messageId,
    acceptanceCriteria: null,
  })
  if (!result.ok) throw new Error(`expected a run, got '${result.error.code}'`)
  expect(reviewer.requests).toHaveLength(1)
  return result.value
}

describe('review history', () => {
  it('reports session-not-found for a session with no live or persisted log', async () => {
    harness = await setupHarness()
    const result = await harness.service.list({ sessionId: SessionId('absent') })
    expect(result).toEqual({ ok: false, error: { code: 'session-not-found', sessionId: 'absent' } })
  })

  it('reads an empty history for a known session that was never reviewed', async () => {
    harness = await setupHarness()
    const session = sessionFixture('known')
    harness.seed(session)
    const result = await harness.service.list({ sessionId: session.id })
    expect(result.ok && result.value.reviews).toEqual([])
  })

  it('hides runs left by a reused session id whose header identity differs', async () => {
    harness = await setupHarness()
    const original = sessionFixture('reused', { createdAt: 1 })
    harness.seed(original)
    harness.service.registerReviewer(new TestReviewer())
    await harness.service.run(agentFor(original.id), { messageId: null, acceptanceCriteria: null })

    harness.persistence.setDurable(sessionFixture('reused', { createdAt: 2 }))
    const result = await harness.service.list({ sessionId: original.id })
    expect(result.ok && result.value.reviews).toEqual([])
  })

  it('drops the oldest run once the retained window is exceeded', async () => {
    harness = await setupHarness({ retainRuns: 2 })
    const session = sessionFixture('bounded')
    harness.seed(session)
    for (let index = 0; index < 3; index += 1) {
      const dispose = harness.service.registerReviewer(new TestReviewer())
      await harness.service.run(agentFor(session.id), { messageId: null, acceptanceCriteria: null })
      dispose()
    }
    const result = await harness.service.list({ sessionId: session.id })
    expect(result.ok && result.value.reviews).toHaveLength(2)
  })
})

describe('reviewer registry', () => {
  it('refuses a second reviewer under a name already taken', async () => {
    harness = await setupHarness()
    harness.service.registerReviewer(new TestReviewer('same'))
    expect(() => harness?.service.registerReviewer(new TestReviewer('same')))
      .toThrow(/reviewer 'same' is already registered/)
  })

  it('stops dispatching to a reviewer after its registration is disposed', async () => {
    harness = await setupHarness()
    const session = sessionFixture('disposed')
    harness.seed(session)
    const dispose = harness.service.registerReviewer(new TestReviewer())
    dispose()
    const result = await harness.service.run(agentFor(session.id), {
      messageId: null,
      acceptanceCriteria: null,
    })
    expect(result).toEqual({ ok: false, error: { code: 'no-reviewer', reviewer: 'test' } })
  })
})

describe('running a review', () => {
  it('rejects with no-reviewer rather than reviewing nothing', async () => {
    harness = await setupHarness()
    const session = sessionFixture('unreviewed')
    harness.seed(session)
    const result = await harness.service.run(agentFor(session.id), {
      messageId: null,
      acceptanceCriteria: null,
    })
    expect(result).toEqual({ ok: false, error: { code: 'no-reviewer', reviewer: 'test' } })
  })

  it('rejects with nothing-to-review when the session changed no file', async () => {
    harness = await setupHarness()
    const session = sessionFixture('unchanged')
    harness.persistence.setDurable(session)
    harness.changeset.bySession.set(session.id, emptyChangeset(session.id))
    harness.service.registerReviewer(new TestReviewer())
    const result = await harness.service.run(agentFor(session.id), {
      messageId: null,
      acceptanceCriteria: null,
    })
    expect(result).toEqual({ ok: false, error: { code: 'nothing-to-review', sessionId: session.id } })
  })

  it('rejects with nothing-to-review when the named message changed no file', async () => {
    harness = await setupHarness()
    const session = sessionFixture('other-message')
    harness.seed(session, 'msg-1' as MessageId)
    harness.service.registerReviewer(new TestReviewer())
    const result = await harness.service.run(agentFor(session.id), {
      messageId: 'msg-2' as MessageId,
      acceptanceCriteria: null,
    })
    expect(result.ok).toBe(false)
    expect(!result.ok && result.error.code).toBe('nothing-to-review')
  })

  it('records a completed run with the findings the reviewer reported', async () => {
    harness = await setupHarness()
    const session = sessionFixture('reviewed')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.findings = [finding()]
    harness.service.registerReviewer(reviewer)

    const review = await runReview(harness, reviewer, session.id)
    expect(review.status).toBe('completed')
    expect(review.reviewer).toBe('test')
    expect(review.reviewerModel).toBe('test-model')
    expect(review.failure).toBeNull()
    expect(review.endedAt).not.toBeNull()
    expect(review.comments).toHaveLength(1)
    expect(review.comments[0]?.state).toBe('open')
    expect(review.comments[0]?.description).toBe(finding().description)
  })

  it('hands the reviewer only the changeset, criteria, and bounds', async () => {
    harness = await setupHarness({ depth: 'deep', categories: ['security'] })
    const session = sessionFixture('isolated')
    harness.seed(session)
    const reviewer = new TestReviewer()
    harness.service.registerReviewer(reviewer)

    await harness.service.run(agentFor(session.id), {
      messageId: null,
      acceptanceCriteria: 'The endpoint rejects a malformed address.',
    })
    const request = reviewer.requests[0]
    expect(request?.sessionId).toBe(session.id)
    expect(request?.depth).toBe('deep')
    expect(request?.categories).toEqual(['security'])
    expect(request?.acceptanceCriteria).toBe('The endpoint rejects a malformed address.')
    expect(request?.changeset.unattributed).toHaveLength(1)
    expect(Object.keys(request ?? {}).sort()).toEqual([
      'acceptanceCriteria', 'categories', 'changeset', 'depth', 'messageId', 'parent', 'report',
      'sessionId', 'signal',
    ])
  })

  it('publishes the run as in-progress before the reviewer answers', async () => {
    harness = await setupHarness()
    const session = sessionFixture('in-flight')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.delayMs = 50
    harness.service.registerReviewer(reviewer)

    const pending = harness.service.run(agentFor(session.id), {
      messageId: null,
      acceptanceCriteria: null,
    })
    await reviewer.entered
    const during = await harness.service.list({ sessionId: session.id })
    expect(during.ok && during.value.reviews[0]?.status).toBe('in-progress')
    expect(during.ok && during.value.reviews[0]?.verdict).toBeNull()
    expect(during.ok && during.value.reviews[0]?.endedAt).toBeNull()
    await pending
  })

  it('refuses a second concurrent run for one session', async () => {
    harness = await setupHarness()
    const session = sessionFixture('concurrent')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.delayMs = 50
    harness.service.registerReviewer(reviewer)

    const pending = harness.service.run(agentFor(session.id), {
      messageId: null,
      acceptanceCriteria: null,
    })
    await reviewer.entered
    const second = await harness.service.run(agentFor(session.id), {
      messageId: null,
      acceptanceCriteria: null,
    })
    expect(!second.ok && second.error.code).toBe('already-running')
    await pending
  })
})

describe('verdict and summary', () => {
  it('requires changes when the reviewer reported a blocking finding', async () => {
    harness = await setupHarness()
    const session = sessionFixture('blocked')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.findings = [finding({ severity: 'minor' }), finding({ severity: 'blocker' })]
    harness.service.registerReviewer(reviewer)

    const review = await runReview(harness, reviewer, session.id)
    expect(review.verdict).toBe('changes-requested')
  })

  it('passes a run whose findings are all below the blocking severities', async () => {
    harness = await setupHarness()
    const session = sessionFixture('passing')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.findings = [finding({ severity: 'major' }), finding({ severity: 'minor' })]
    harness.service.registerReviewer(reviewer)

    const review = await runReview(harness, reviewer, session.id)
    expect(review.verdict).toBe('pass')
  })

  it('passes a run that found nothing', async () => {
    harness = await setupHarness()
    const session = sessionFixture('clean')
    harness.seed(session)
    const reviewer = new TestReviewer()
    harness.service.registerReviewer(reviewer)

    const review = await runReview(harness, reviewer, session.id)
    expect(review.verdict).toBe('pass')
    expect(review.summary).toEqual({
      total: 0,
      open: 0,
      byCategory: { bug: 0, security: 0, design: 0, test: 0, quality: 0 },
      bySeverity: { blocker: 0, critical: 0, major: 0, minor: 0 },
    })
  })

  it('ranks findings most severe first and counts them by category and severity', async () => {
    harness = await setupHarness()
    const session = sessionFixture('ranked')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.findings = [
      finding({ severity: 'minor', category: 'quality' }),
      finding({ severity: 'blocker', category: 'security' }),
      finding({ severity: 'major', category: 'bug' }),
    ]
    harness.service.registerReviewer(reviewer)

    const review = await runReview(harness, reviewer, session.id)
    expect(review.comments.map(comment => comment.severity)).toEqual(['blocker', 'major', 'minor'])
    expect(review.summary.total).toBe(3)
    expect(review.summary.open).toBe(3)
    expect(review.summary.byCategory).toEqual({ bug: 1, security: 1, design: 0, test: 0, quality: 1 })
    expect(review.summary.bySeverity).toEqual({ blocker: 1, critical: 0, major: 1, minor: 1 })
  })
})

describe('finding bounds', () => {
  it('drops a finding in a category the deployment did not ask for', async () => {
    harness = await setupHarness({ categories: ['security'] })
    const session = sessionFixture('filtered-category')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.findings = [finding({ category: 'quality' }), finding({ category: 'security' })]
    harness.service.registerReviewer(reviewer)

    const review = await runReview(harness, reviewer, session.id)
    expect(review.comments.map(comment => comment.category)).toEqual(['security'])
  })

  it('drops a finding below the configured severity threshold', async () => {
    harness = await setupHarness({ minSeverity: 'critical' })
    const session = sessionFixture('filtered-severity')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.findings = [
      finding({ severity: 'blocker' }),
      finding({ severity: 'critical' }),
      finding({ severity: 'major' }),
      finding({ severity: 'minor' }),
    ]
    harness.service.registerReviewer(reviewer)

    const review = await runReview(harness, reviewer, session.id)
    expect(review.comments.map(comment => comment.severity)).toEqual(['blocker', 'critical'])
  })

  it('retains at most the configured number of findings', async () => {
    harness = await setupHarness({ maxFindings: 2 })
    const session = sessionFixture('capped')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.findings = [finding(), finding(), finding(), finding()]
    harness.service.registerReviewer(reviewer)

    const review = await runReview(harness, reviewer, session.id)
    expect(review.comments).toHaveLength(2)
    expect(review.summary.total).toBe(2)
  })
})

describe('failed and timed-out runs', () => {
  it('records a reviewer fault as a failed run carrying its message', async () => {
    harness = await setupHarness()
    const session = sessionFixture('failing')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.failure = new Error('the provider refused the request')
    harness.service.registerReviewer(reviewer)

    const review = await runReview(harness, reviewer, session.id)
    expect(review.status).toBe('failed')
    expect(review.verdict).toBeNull()
    expect(review.failure).toBe('the provider refused the request')
    expect(review.endedAt).not.toBeNull()
  })

  it('records a reviewer that outran its deadline as a timed-out run', async () => {
    harness = await setupHarness({ timeoutMs: 10 })
    const session = sessionFixture('slow')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.delayMs = 5_000
    harness.service.registerReviewer(reviewer)

    const review = await runReview(harness, reviewer, session.id)
    expect(review.status).toBe('timeout')
    expect(review.verdict).toBeNull()
    expect(review.failure).toContain('10ms deadline')
  })

  it('leaves a settled failure readable in the session history', async () => {
    harness = await setupHarness()
    const session = sessionFixture('history-failure')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.failure = new Error('boom')
    harness.service.registerReviewer(reviewer)
    await runReview(harness, reviewer, session.id)

    const listed = await harness.service.list({ sessionId: session.id })
    expect(listed.ok && listed.value.reviews).toHaveLength(1)
    expect(listed.ok && listed.value.reviews[0]?.status).toBe('failed')
  })
})

describe('reader decisions', () => {
  it('records a decision against one finding without changing the reviewer text', async () => {
    harness = await setupHarness()
    const session = sessionFixture('annotated')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.findings = [finding()]
    harness.service.registerReviewer(reviewer)
    const review = await runReview(harness, reviewer, session.id)
    const target = review.comments[0]
    if (target === undefined) throw new Error('expected one finding')

    const result = await harness.service.annotate({
      sessionId: session.id,
      reviewId: review.reviewId,
      commentId: target.commentId,
      state: 'acknowledged',
      note: 'accepted as debt',
    })
    expect(result.ok && result.value.state).toBe('acknowledged')
    expect(result.ok && result.value.note).toBe('accepted as debt')
    expect(result.ok && result.value.description).toBe(target.description)

    const listed = await harness.service.list({ sessionId: session.id })
    expect(listed.ok && listed.value.reviews[0]?.comments[0]?.state).toBe('acknowledged')
    expect(listed.ok && listed.value.reviews[0]?.summary.open).toBe(0)
  })

  it('stores a blank note as no note at all', async () => {
    harness = await setupHarness()
    const session = sessionFixture('blank-note')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.findings = [finding()]
    harness.service.registerReviewer(reviewer)
    const review = await runReview(harness, reviewer, session.id)
    const target = review.comments[0]
    if (target === undefined) throw new Error('expected one finding')

    const result = await harness.service.annotate({
      sessionId: session.id,
      reviewId: review.reviewId,
      commentId: target.commentId,
      state: 'ignored',
      note: '   ',
    })
    expect(result.ok && result.value.note).toBeNull()
  })

  it('rejects a note beyond the configured byte bound before touching the history', async () => {
    harness = await setupHarness({ maxNoteBytes: 4 })
    const session = sessionFixture('long-note')
    harness.seed(session)
    const result = await harness.service.annotate({
      sessionId: session.id,
      reviewId: 'nonexistent' as never,
      commentId: 'nonexistent' as never,
      state: 'ignored',
      note: 'far too long',
    })
    expect(result).toEqual({
      ok: false,
      error: { code: 'note-too-large', maxBytes: 4, actualBytes: 12 },
    })
  })

  it('reports review-not-found for a run absent from the session history', async () => {
    harness = await setupHarness()
    const session = sessionFixture('no-run')
    harness.seed(session)
    const result = await harness.service.annotate({
      sessionId: session.id,
      reviewId: 'absent-run' as never,
      commentId: 'absent-finding' as never,
      state: 'fixed',
      note: null,
    })
    expect(result.ok).toBe(false)
    expect(!result.ok && result.error.code).toBe('review-not-found')
  })

  it('reports comment-not-found for a finding absent from an existing run', async () => {
    harness = await setupHarness()
    const session = sessionFixture('no-finding')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.findings = [finding()]
    harness.service.registerReviewer(reviewer)
    const review = await runReview(harness, reviewer, session.id)

    const result = await harness.service.annotate({
      sessionId: session.id,
      reviewId: review.reviewId,
      commentId: 'absent-finding' as never,
      state: 'fixed',
      note: null,
    })
    expect(result.ok).toBe(false)
    expect(!result.ok && result.error.code).toBe('comment-not-found')
  })
})

describe('settlement stream', () => {
  it('emits the settled run exactly once, after its record is durable', async () => {
    harness = await setupHarness()
    const session = sessionFixture('emitted')
    harness.seed(session)
    const reviewer = new TestReviewer()
    reviewer.findings = [finding({ severity: 'blocker' })]
    harness.service.registerReviewer(reviewer)

    const settled: AdversarialReview[] = []
    harness.ctx.on('adversarial-review/settled', (review) => { settled.push(review) }, { global: true })
    const review = await runReview(harness, reviewer, session.id)

    expect(settled).toHaveLength(1)
    expect(settled[0]?.reviewId).toBe(review.reviewId)
    expect(settled[0]?.verdict).toBe('changes-requested')
    const listed = await harness.service.list({ sessionId: session.id })
    expect(listed.ok && listed.value.reviews[0]).toEqual(settled[0])
  })
})
