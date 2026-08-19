import { describe, expect, it } from 'vitest'
import InvariantRegistry, { InvariantError } from '@deepseek-ai/dsh-invariants'
import * as AdversarialReviewInvariant from '../src/invariant.ts'
import type { AdversarialReview } from '../src/index.ts'
import { finding, sessionFixture, setupHarness, TestReviewer, type TestHarness } from './helpers.ts'

/** A settled run whose verdict and findings a test can put into disagreement. */
function settled(overrides: Partial<AdversarialReview> = {}): AdversarialReview {
  return {
    reviewId: 'r1',
    sessionId: 's1',
    messageId: null,
    status: 'completed',
    verdict: 'changes-requested',
    startedAt: 0,
    endedAt: 1,
    reviewer: 'test',
    reviewerModel: null,
    failure: null,
    comments: [{
      ...finding({ severity: 'blocker' }),
      commentId: 'c1',
      state: 'open',
      note: null,
      updatedAt: 0,
    }],
    summary: {
      total: 1,
      open: 1,
      byCategory: { bug: 1, security: 0, design: 0, test: 0, quality: 0 },
      bySeverity: { blocker: 1, critical: 0, major: 0, minor: 0 },
    },
    ...overrides,
  } as unknown as AdversarialReview
}

/** Compose the service harness with the invariant registry and this package's companion. */
async function setupChecked(): Promise<TestHarness> {
  const harness = await setupHarness()
  await harness.ctx.plugin(InvariantRegistry, { enabled: true })
  await harness.ctx.plugin(AdversarialReviewInvariant)
  return harness
}

describe('adversarial-review invariant companion', () => {
  it('removes its registry contribution when its fiber is disposed (HMR safety)', async () => {
    const harness = await setupHarness()
    try {
      await harness.ctx.plugin(InvariantRegistry, { enabled: true })
      const fiber = await harness.ctx.plugin(AdversarialReviewInvariant)

      expect(() => {
        harness.ctx.invariants.register('@deepseek-ai/dsh-adversarial-review', () => {})
      }).toThrow(/already registered/u)

      await fiber.dispose()
      await expect(harness.ctx.plugin(AdversarialReviewInvariant).await()).resolves.toBeDefined()
    } finally {
      await harness.dispose()
    }
  })

  it('accepts a run the service itself settled, whose verdict the service derived', async () => {
    const harness = await setupChecked()
    try {
      const session = sessionFixture('agreeing')
      harness.seed(session)
      const reviewer = new TestReviewer()
      reviewer.findings = [finding({ severity: 'blocker' })]
      harness.service.registerReviewer(reviewer)

      const result = await harness.service.run({ id: session.id } as never, {
        messageId: null,
        acceptanceCriteria: null,
      })
      expect(result.ok && result.value.verdict).toBe('changes-requested')
    } finally {
      await harness.dispose()
    }
  })

  it('accepts a settled run with no findings and a passing verdict', async () => {
    const harness = await setupChecked()
    try {
      expect(() => {
        harness.ctx.emit('adversarial-review/settled', settled({
          verdict: 'pass',
          comments: [],
        }))
      }).not.toThrow()
    } finally {
      await harness.dispose()
    }
  })

  it('rejects a completed run that passed while holding a blocking finding', async () => {
    const harness = await setupChecked()
    try {
      expect(() => {
        harness.ctx.emit('adversarial-review/settled', settled({ verdict: 'pass' }))
      }).toThrow(expect.objectContaining<Partial<InvariantError>>({
        code: 'INVARIANT',
        packageName: '@deepseek-ai/dsh-adversarial-review',
      }))
    } finally {
      await harness.dispose()
    }
  })

  it('names the verdict recorded and the number of findings that contradict it', async () => {
    const harness = await setupChecked()
    try {
      expect(() => {
        harness.ctx.emit('adversarial-review/settled', settled({ verdict: 'pass' }))
      }).toThrow(/records verdict 'pass' while holding 1 blocking finding\(s\), which imply 'changes-requested'/)
    } finally {
      await harness.dispose()
    }
  })

  it('ignores an unfinished run, which has no verdict to disagree with', async () => {
    const harness = await setupChecked()
    try {
      expect(() => {
        harness.ctx.emit('adversarial-review/settled', settled({
          status: 'in-progress',
          verdict: null,
          endedAt: null,
        }))
      }).not.toThrow()
    } finally {
      await harness.dispose()
    }
  })
})
