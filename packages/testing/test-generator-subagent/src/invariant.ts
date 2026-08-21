/** Package-owned invariant companion for the subagent test generator. @module @deepseek-ai/dsh-test-generator-subagent/invariant */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-test-generator-subagent'

/** Cordis plugin name. */
export const name = 'test-generator-subagent-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: this generator owns no mutable cross-plugin state and
 * publishes no event stream of its own. Its isolation requirement is enforced
 * at the call that would violate it — `generate` refuses a subagent provider
 * whose children inherit parent history before any child exists — and the
 * subagent seam's own companion is what watches established children. What
 * happens to the cases it returns, including the kind filter and the count
 * bound, is asserted by `dsh-test-run`'s companion over the durable record.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
