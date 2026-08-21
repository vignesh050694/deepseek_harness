/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-project-deployment-env`.
 * @module @deepseek-ai/dsh-project-deployment-env/invariant
 */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-project-deployment-env'

/** Cordis companion plugin name. */
export const name = 'project-deployment-env-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: this package holds no state and owns no event. It
 * registers one contributor whose answer is derived, per call, from the
 * workspace registry and the deployment runtime — both of which assert their
 * own relationships. The one rule that is this package's, that a session
 * outside every workspace receives no entries, is asserted by its own suite,
 * which drives the contributor over a registry that holds the session and one
 * that does not.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
