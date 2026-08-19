/**
 * Package-owned invariant companion for the adversarial review UI plugin.
 * @module @deepseek-ai/dsh-client-ui-review/invariant
 */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-client-ui-review'

/** Cordis companion plugin name. */
export const name = 'client-ui-review-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: a pure-consumer UI plugin — it registers a conversation
 * view entry and owns no mutable cross-plugin state; the verdict/finding
 * agreement it displays is asserted by the owning service's own companion, and
 * its view-slot registration is a plain effect whose disposal the slot ledger's
 * own specs observe directly.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
