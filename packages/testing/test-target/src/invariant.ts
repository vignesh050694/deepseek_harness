/** Package-owned invariant companion for the test-target seam. @module @deepseek-ai/dsh-test-target/invariant */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-test-target'

/** Cordis plugin name. */
export const name = 'test-target-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: this service keeps nothing between calls and emits no
 * event stream. A lease and the processes behind it belong to the caller that
 * took it and to the shell executor that spawned them, so there is no mutable
 * relationship here for a check to hold — and asserting that a provider is
 * registered would assert composition, not behavior.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
