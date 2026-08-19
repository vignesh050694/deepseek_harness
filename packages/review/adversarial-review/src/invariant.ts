/** Package-owned durable review-history invariants. @module @deepseek-ai/dsh-adversarial-review/invariant */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantFailure, InvariantInstaller } from '@deepseek-ai/dsh-invariants'
import { REVIEW_BLOCKING_SEVERITIES, verdictFor } from './derive.ts'
import type { AdversarialReview } from './types.ts'

const PACKAGE_NAME = '@deepseek-ai/dsh-adversarial-review'

/** Cordis companion plugin name. */
export const name = 'adversarial-review-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * Check the one relationship the durable schema cannot express: that a settled
 * run's verdict agrees with the findings stored beside it.
 *
 * The schema constrains which lifecycle states carry a verdict, not whether the
 * recorded verdict is the one those findings imply. A run concluding `pass`
 * while reporting a blocker would validate and then mislead every reader of the
 * tab, which is the single fact the whole surface rests on.
 */
function checkVerdictAgreement(review: AdversarialReview, fail: InvariantFailure): void {
  if (review.status !== 'completed') return
  const implied = verdictFor(review.comments)
  if (review.verdict === implied) return
  const blocking = review.comments.filter(comment =>
    REVIEW_BLOCKING_SEVERITIES.includes(comment.severity)).length
  fail(
    `review ${review.reviewId} of session ${review.sessionId} records verdict `
    + `'${String(review.verdict)}' while holding ${blocking} blocking finding(s), `
    + `which imply '${implied}'`,
  )
}

/** Fold over the settlement stream, the one point a run becomes durable and visible. */
const install: InvariantInstaller = Object.assign((ctx: Context, fail: InvariantFailure) => {
  ctx.on('adversarial-review/settled', (review) => {
    checkVerdictAgreement(review, fail)
  }, { global: true })
}, { inject: ['adversarialReview'] })

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
