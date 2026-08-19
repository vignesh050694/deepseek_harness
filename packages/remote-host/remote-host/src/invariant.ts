/** Package-owned invariant companion. @module @deepseek-ai/dsh-remote-host/invariant */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-remote-host'

/** Cordis companion plugin name. */
export const name = 'remote-host-invariant'
/** Services required before the companion can reserve and check package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: the service is the single writer of both authorities it
 * owns — the storage-domain global and the per-configuration credential — the
 * domain schema validates the stored list on reopen, and the credential seam
 * validates every write. A relation between the two is checked where it can be
 * acted on instead: `remove()` drops the credential with the record, and a
 * routed command resolves the credential per call, so a configuration whose
 * secret vanished fails that command rather than a background check.
 */
const install: InvariantInstaller = Object.assign(() => {}, { inject: ['remoteHosts'] })

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
