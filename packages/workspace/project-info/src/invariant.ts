/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-project-info`.
 * @module @deepseek-ai/dsh-project-info/invariant
 */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-project-info'

/** Cordis companion plugin name. */
export const name = 'project-info-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: this package holds no state to relate anything to. A
 * read derives its whole result from files read during that call, stores
 * nothing, caches nothing, and emits no event, so there is no authoritative
 * stream a companion could compare a later observation against. That every
 * reported technology names a manifest that proves it is asserted instead by
 * the detection suite, which drives the same functions over fixed content.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
