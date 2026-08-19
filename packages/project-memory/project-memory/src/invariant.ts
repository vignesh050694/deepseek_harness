/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-project-memory`.
 * @module @deepseek-ai/dsh-project-memory/invariant
 */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-project-memory'

/** Cordis companion plugin name. */
export const name = 'project-memory-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: the relation worth asserting — that every announced
 * digest equals the one storage holds — needs `ctx.projectMemory`, and a
 * companion that injects it never activates in the invariant harness, which
 * composes companions without their packages' services. The relation is
 * proven instead by the refresh suite, which reads the durable table back
 * after each announced change.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
