/** Package-owned invariant companion. @module @deepseek-ai/dsh-user-story/invariant */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-user-story'

/** Cordis companion plugin name. */
export const name = 'user-story-invariant'
/** Services required before the companion can reserve and check package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: the service is the single writer of the storage-domain
 * global, the domain schema validates the stored list on reopen, and no second
 * authority exists.
 */
const install: InvariantInstaller = Object.assign(() => {}, { inject: ['userStories'] })

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
