/** Package-owned invariant companion. @module @deepseek-ai/dsh-bash-remote/invariant */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-bash-remote'

/** Cordis companion plugin name. */
export const name = 'bash-remote-invariant'
/** Services required before the companion can reserve and check package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: this executor owns no data and no event stream. Where a
 * call runs is decided by the tool layer from the workspace record and carried
 * on the resolved spec, so the only relation worth checking — that a routing
 * composition also supplies the domain that resolves targets — is checked
 * where it can be acted on, at tool-plugin load in `dsh-tool-bash`.
 */
const install: InvariantInstaller = Object.assign(() => {}, { inject: ['shell'] })

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
