/**
 * Live progress on a run under way: what the seam publishes while a reviewer
 * works, and what it refuses to keep once the run has settled.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { AdversarialReviewerRequest } from '../src/index.ts'
import { agentFor, sessionFixture, setupHarness, TestReviewer, type TestHarness } from './helpers.ts'

let harness: TestHarness | undefined

afterEach(async () => {
  await harness?.dispose()
  harness = undefined
})

/** Start one run against a fresh Session and pause inside the reviewer. */
async function startRun(reviewer: TestReviewer): Promise<{
  readonly settled: Promise<unknown>
  readonly request: AdversarialReviewerRequest
  readonly sessionId: ReturnType<typeof sessionFixture>['id']
}> {
  if (harness === undefined) throw new Error('the harness is not set up')
  const session = sessionFixture('progress-run')
  harness.seed(session)
  harness.service.registerReviewer(reviewer)
  const settled = harness.service.run(agentFor(session.id), {
    messageId: null,
    acceptanceCriteria: null,
  })
  await reviewer.entered
  const request = reviewer.requests[0]
  if (request === undefined) throw new Error('the reviewer was not called')
  return { settled, request, sessionId: session.id }
}

describe('a run under way', () => {
  it('starts out preparing, before the reviewer has reported anything', async () => {
    harness = await setupHarness()
    const reviewer = new TestReviewer()
    reviewer.delayMs = 50
    const { settled, sessionId } = await startRun(reviewer)

    const during = await harness.service.list({ sessionId })
    const progress = during.ok ? during.value.reviews[0]?.progress : undefined
    expect(progress?.stage).toBe('preparing')
    expect(progress?.detail).toBeNull()
    expect(progress?.filesExamined).toBe(0)
    expect(typeof progress?.updatedAt).toBe('number')
    await settled
  })

  it('publishes the latest activity the reviewer reports', async () => {
    harness = await setupHarness()
    const reviewer = new TestReviewer()
    reviewer.delayMs = 50
    const { settled, request, sessionId } = await startRun(reviewer)

    request.report({ stage: 'examining', detail: 'read src/auth.ts', filesExamined: 1 })
    request.report({ stage: 'examining', detail: 'read src/db.ts', filesExamined: 2 })

    const during = await harness.service.list({ sessionId })
    // Only the latest: progress answers "what now", so keeping the earlier
    // report would show the reviewer somewhere it has already left.
    expect(during.ok && during.value.reviews[0]?.progress?.detail).toBe('read src/db.ts')
    expect(during.ok && during.value.reviews[0]?.progress?.filesExamined).toBe(2)
    await settled
  })

  it('drops the activity once the run settles', async () => {
    harness = await setupHarness()
    const reviewer = new TestReviewer()
    reviewer.delayMs = 5
    const { settled, request } = await startRun(reviewer)
    request.report({ stage: 'thinking', detail: null, filesExamined: 1 })
    const result = await settled as { ok: boolean; value: { progress: unknown } }

    // A settled run reports its outcome; a stage it is no longer in would read
    // as work still under way.
    expect(result.ok && result.value.progress).toBeNull()
  })

  it('ignores a report that arrives after the run settled', async () => {
    harness = await setupHarness()
    const reviewer = new TestReviewer()
    const { settled, request, sessionId } = await startRun(reviewer)
    await settled

    request.report({ stage: 'examining', detail: 'read src/late.ts', filesExamined: 9 })

    const after = await harness.service.list({ sessionId })
    expect(after.ok && after.value.reviews[0]?.status).toBe('completed')
    expect(after.ok && after.value.reviews[0]?.progress).toBeNull()
  })

  it('carries no activity for a run left behind by an earlier process', async () => {
    harness = await setupHarness()
    const reviewer = new TestReviewer()
    reviewer.failure = new Error('the reviewer fell over')
    const { settled, sessionId } = await startRun(reviewer)
    await settled

    // The durable record is all a later reader has: nothing in storage carries
    // a stage, so a rehydrated run reports none rather than a stale one.
    const after = await harness.service.list({ sessionId })
    expect(after.ok && after.value.reviews[0]?.status).toBe('failed')
    expect(after.ok && after.value.reviews[0]?.progress).toBeNull()
  })
})
