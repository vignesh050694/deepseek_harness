/**
 * Package-owned invariant companion for the deployment-backed test-target provider.
 * @module @deepseek-ai/dsh-test-target-deployment/invariant
 */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-test-target-deployment'

/** Cordis plugin name. */
export const name = 'test-target-deployment-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: this provider owns no mutable cross-plugin state and
 * publishes no event stream. Each start reads the workspace's configuration
 * fresh and returns handles the caller owns; what happens to those handles is
 * the lease's relationship to assert, and the lease belongs to
 * `dsh-test-target`.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
