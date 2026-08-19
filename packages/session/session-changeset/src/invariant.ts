/** Package-owned invariant companion. @module @deepseek-ai/dsh-session-changeset/invariant */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-session-changeset'

/** Cordis companion plugin name. */
export const name = 'session-changeset-invariant'
/** Services required before the companion can reserve and check package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: every changeset is recomputed from the session log on
 * read, so the sidecar row is a cache with no relationship of its own to
 * violate. The log relationships the fold depends on — turn enclosure and
 * same-step call/result pairing — are already asserted by the `dsh-session`
 * companion, and the domain schema validates each row on reopen.
 */
const install: InvariantInstaller = Object.assign(() => {}, { inject: ['sessionChangeset'] })

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
