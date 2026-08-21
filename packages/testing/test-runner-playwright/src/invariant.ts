/** Package-owned invariant companion for the Playwright frontend runner. @module @deepseek-ai/dsh-test-runner-playwright/invariant */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-test-runner-playwright'

/** Cordis plugin name. */
export const name = 'test-runner-playwright-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: this runner owns no mutable cross-plugin state and
 * publishes no event stream of its own. Each call materializes a suite under a
 * fresh directory, executes it, and returns results the caller owns; the one
 * relationship worth asserting — that a run's outcome agrees with the case
 * results it holds — belongs to `dsh-test-run`, which is what makes the results
 * durable and emits the stream carrying them.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
