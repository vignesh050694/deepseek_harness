/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-project-memory-refresh`.
 * @module @deepseek-ai/dsh-project-memory-refresh/invariant
 */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-project-memory-refresh'

/** Cordis companion plugin name. */
export const name = 'project-memory-refresh-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: the cadence table is a pure function, and the sweep's
 * only durable effect belongs to `dsh-project-memory`, whose own records are
 * the authority. This package owns no relation between an event stream and
 * mutable data that a companion could check.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
