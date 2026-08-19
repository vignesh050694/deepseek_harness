/** Package-owned reviewer-isolation invariant. @module @deepseek-ai/dsh-adversarial-review-subagent/invariant */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantFailure, InvariantInstaller } from '@deepseek-ai/dsh-invariants'
// Type-only: merges the `subagents` service and its lifecycle events onto Context.
import type {} from '@deepseek-ai/dsh-subagent'

const PACKAGE_NAME = '@deepseek-ai/dsh-adversarial-review-subagent'

/** Cordis companion plugin name. */
export const name = 'adversarial-review-subagent-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * Watch the subagent lifecycle stream for a reviewing child established by a
 * provider that seeds parent history.
 *
 * `review()` refuses such a provider before starting, so this asserts the
 * relationship holds for children that actually reached publication — the point
 * where a seeded child would already have read the conversation it is meant to
 * judge from the outside. The registry is mutable and the check at start reads
 * it separately, so nothing else in the process observes this pairing.
 */
const install: InvariantInstaller = Object.assign((ctx: Context, fail: InvariantFailure) => {
  ctx.on('subagent/start', (info) => {
    const provider = ctx.subagents.getProvider(info.provider)
    if (provider !== undefined && provider.inheritsParentContext) {
      fail(
        `subagent run ${info.runId} was established by provider '${info.provider}', `
        + 'whose children inherit the parent conversation',
      )
    }
  }, { global: true })
}, { inject: ['adversarialReview', 'subagents'] })

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
