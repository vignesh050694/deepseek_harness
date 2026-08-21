/** Package-owned durable test-history invariants. @module @deepseek-ai/dsh-test-run/invariant */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantFailure, InvariantInstaller } from '@deepseek-ai/dsh-invariants'
import { TEST_FAILING_STATUSES, outcomeFor } from './derive.ts'
import type { TestRun } from './types.ts'

const PACKAGE_NAME = '@deepseek-ai/dsh-test-run'

/** Cordis companion plugin name. */
export const name = 'test-run-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * Check the one relationship the durable schema cannot express: that a settled
 * run's outcome agrees with the case results stored beside it.
 *
 * The schema constrains which lifecycle states carry an outcome, not whether
 * the recorded outcome is the one those results imply. A run concluding
 * `passed` while holding a failed case would validate and then tell every
 * reader of the tab that broken work is releasable, which is the single fact
 * the whole surface rests on.
 */
function checkOutcomeAgreement(run: TestRun, fail: InvariantFailure): void {
  if (run.status !== 'completed') return
  const implied = outcomeFor(run.results)
  if (run.outcome === implied) return
  const failing = run.results.filter(result => TEST_FAILING_STATUSES.includes(result.status)).length
  fail(
    `test run ${run.runId} of session ${run.sessionId} records outcome `
    + `'${String(run.outcome)}' while holding ${failing} failing case(s), `
    + `which imply '${implied}'`,
  )
}

/** Fold over the settlement stream, the one point a run becomes durable and visible. */
const install: InvariantInstaller = Object.assign((ctx: Context, fail: InvariantFailure) => {
  ctx.on('test-run/settled', (run) => {
    checkOutcomeAgreement(run, fail)
  }, { global: true })
}, { inject: ['testRuns'] })

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
