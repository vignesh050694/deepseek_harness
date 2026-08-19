/** Package-owned invariant companion. @module @deepseek-ai/dsh-github/invariant */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-github'

/** Cordis companion plugin name. */
export const name = 'github-invariant'
/** Services required before the companion can reserve and check package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: the service is the only writer of the `GITHUB_TOKEN`
 * credential (the authorized poll path), the credential seam validates writes,
 * and every operation re-resolves the token, so no second authority or
 * cross-domain relation needs a runtime check.
 */
const install: InvariantInstaller = Object.assign(() => {}, { inject: ['github'] })

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
