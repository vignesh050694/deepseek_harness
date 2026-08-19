/**
 * The durable schema's own constraints. These run at the persistence boundary
 * on every reopen, so each rejection below is what stops a corrupt or
 * self-contradictory row from reaching a reader as if it were a real review.
 */
import { describe, expect, it } from 'vitest'
import {
  adversarialReviewRowSchema,
  reviewCategorySchema,
  reviewCommentStateSchema,
  reviewSeveritySchema,
  reviewStatusSchema,
  reviewVerdictSchema,
  storedReviewCommentSchema,
  storedReviewSchema,
} from '../src/spec.ts'

/** A well-formed stored finding; each test perturbs exactly one field. */
const comment = {
  commentId: 'c1',
  filePath: 'src/auth.ts',
  startLine: 42,
  endLine: 48,
  severity: 'blocker',
  category: 'security',
  description: 'Missing validation.',
  recommendation: 'Validate the address.',
  state: 'open',
  note: null,
  updatedAt: 10,
}

/** A well-formed completed run carrying one finding. */
const review = {
  reviewId: 'r1',
  messageId: null,
  status: 'completed',
  verdict: 'changes-requested',
  startedAt: 5,
  endedAt: 10,
  reviewer: 'subagent',
  reviewerModel: 'test-model',
  failure: null,
  comments: [comment],
}

describe('closed vocabularies', () => {
  it('accepts every member and refuses anything else', () => {
    for (const [schema, members] of [
      [reviewStatusSchema, ['in-progress', 'completed', 'failed', 'timeout']],
      [reviewVerdictSchema, ['pass', 'changes-requested']],
      [reviewSeveritySchema, ['blocker', 'critical', 'major', 'minor']],
      [reviewCategorySchema, ['bug', 'security', 'design', 'test', 'quality']],
      [reviewCommentStateSchema, ['open', 'acknowledged', 'fixed', 'ignored']],
    ] as const) {
      for (const member of members) expect(schema.safeParse(member).success).toBe(true)
      expect(schema.safeParse('something-else').success).toBe(false)
    }
  })
})

describe('a stored finding', () => {
  it('accepts a range and a whole-file finding alike', () => {
    expect(storedReviewCommentSchema.safeParse(comment).success).toBe(true)
    expect(storedReviewCommentSchema.safeParse({
      ...comment, startLine: null, endLine: null,
    }).success).toBe(true)
    expect(storedReviewCommentSchema.safeParse({
      ...comment, startLine: 42, endLine: 42,
    }).success).toBe(true)
  })

  it('refuses a half-stated range, which would leave the tab unable to highlight', () => {
    for (const half of [{ startLine: 42, endLine: null }, { startLine: null, endLine: 48 }]) {
      const result = storedReviewCommentSchema.safeParse({ ...comment, ...half })
      expect(result.success).toBe(false)
      expect(result.error?.issues[0]?.message).toMatch(/both range bounds or neither/)
    }
  })

  it('refuses an inverted range', () => {
    const result = storedReviewCommentSchema.safeParse({ ...comment, startLine: 48, endLine: 42 })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.message).toMatch(/must not precede its startLine/)
  })

  it('refuses a non-positive line number', () => {
    expect(storedReviewCommentSchema.safeParse({
      ...comment, startLine: 0, endLine: 0,
    }).success).toBe(false)
  })

  it('refuses empty text where a reader needs words', () => {
    for (const blank of [{ filePath: '' }, { description: '' }, { recommendation: '' }, { note: '' }]) {
      expect(storedReviewCommentSchema.safeParse({ ...comment, ...blank }).success).toBe(false)
    }
  })
})

describe('a stored run', () => {
  it('accepts each settled lifecycle in its consistent form', () => {
    expect(storedReviewSchema.safeParse(review).success).toBe(true)
    expect(storedReviewSchema.safeParse({
      ...review, status: 'in-progress', verdict: null, endedAt: null, comments: [],
    }).success).toBe(true)
    for (const status of ['failed', 'timeout']) {
      expect(storedReviewSchema.safeParse({
        ...review, status, verdict: null, failure: 'why', comments: [],
      }).success).toBe(true)
    }
  })

  it('refuses an unfinished run that records an end time, and vice versa', () => {
    const early = storedReviewSchema.safeParse({
      ...review, status: 'in-progress', verdict: null,
    })
    expect(early.success).toBe(false)
    expect(early.error?.issues.some(issue => /has no end time/.test(issue.message))).toBe(true)

    const late = storedReviewSchema.safeParse({ ...review, endedAt: null })
    expect(late.success).toBe(false)
    expect(late.error?.issues.some(issue => /records end time/.test(issue.message))).toBe(true)
  })

  it('refuses an end time that precedes the start', () => {
    const result = storedReviewSchema.safeParse({ ...review, startedAt: 10, endedAt: 5 })
    expect(result.success).toBe(false)
    expect(result.error?.issues.some(issue => /must not precede its startedAt/.test(issue.message)))
      .toBe(true)
  })

  it('refuses a verdict on an unfinished run, and a completed run without one', () => {
    const unfinished = storedReviewSchema.safeParse({
      ...review, status: 'in-progress', endedAt: null,
    })
    expect(unfinished.success).toBe(false)
    expect(unfinished.error?.issues.some(issue => /only a completed review/.test(issue.message)))
      .toBe(true)

    const undecided = storedReviewSchema.safeParse({ ...review, verdict: null })
    expect(undecided.success).toBe(false)
    expect(undecided.error?.issues.some(issue => /only a completed review/.test(issue.message)))
      .toBe(true)
  })

  it('refuses an unexplained failure, and an explanation on a run that succeeded', () => {
    const silent = storedReviewSchema.safeParse({
      ...review, status: 'failed', verdict: null, comments: [],
    })
    expect(silent.success).toBe(false)
    expect(silent.error?.issues.some(issue => /records failure text/.test(issue.message))).toBe(true)

    const noisy = storedReviewSchema.safeParse({ ...review, failure: 'why' })
    expect(noisy.success).toBe(false)
    expect(noisy.error?.issues.some(issue => /has no failure text/.test(issue.message))).toBe(true)
  })

  it('accepts a run scoped to one message', () => {
    const result = storedReviewSchema.safeParse({ ...review, messageId: 'msg-1' })
    expect(result.success).toBe(true)
    expect(result.data?.messageId).toBe('msg-1')
  })

  it('refuses duplicate finding ids, which would make lookup ambiguous', () => {
    const result = storedReviewSchema.safeParse({ ...review, comments: [comment, comment] })
    expect(result.success).toBe(false)
    expect(result.error?.issues.some(issue => /duplicate review finding id 'c1'/.test(issue.message)))
      .toBe(true)
  })
})

describe('a session sidecar row', () => {
  it('accepts a lifecycle-fenced history', () => {
    expect(adversarialReviewRowSchema.safeParse({
      session: { createdAt: 1, cwd: '/repo' },
      reviews: [review, { ...review, reviewId: 'r2' }],
    }).success).toBe(true)
    expect(adversarialReviewRowSchema.safeParse({
      session: { createdAt: 1 },
      reviews: [],
    }).success).toBe(true)
  })

  it('refuses duplicate run ids, which would make run lookup ambiguous', () => {
    const result = adversarialReviewRowSchema.safeParse({
      session: { createdAt: 1 },
      reviews: [review, review],
    })
    expect(result.success).toBe(false)
    expect(result.error?.issues.some(issue => /duplicate review run id 'r1'/.test(issue.message)))
      .toBe(true)
  })
})
