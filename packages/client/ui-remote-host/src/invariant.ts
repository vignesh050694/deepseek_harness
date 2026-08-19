/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-client-ui-remote-host`.
 * @module @deepseek-ai/dsh-client-ui-remote-host/invariant
 */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-client-ui-remote-host'

/** Cordis companion plugin name. */
export const name = 'client-ui-remote-host-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: both surfaces are pure presentations of the
 * root-scoped `remoteHosts` Remote; registration of the `settings.section`
 * entry and of the two execution-target holes is enforced by the slot-system
 * load contract, and the plugin owns no store, emits no cordis events, and
 * holds no cross-plugin mutable state.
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
