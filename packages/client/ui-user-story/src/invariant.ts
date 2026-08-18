/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-client-ui-user-story`.
 * @module @deepseek-ai/dsh-client-ui-user-story/invariant
 */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-client-ui-user-story'

/** Cordis companion plugin name. */
export const name = 'client-ui-user-story-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: the user-story module renders a full-screen page
 * holding the root-scope global story list with the add form and develop
 * flow; the registration of its root-scope slots and correct module
 * composition are enforced by the slot-system load contract, and the plugin
 * owns no store, emits no cordis events, and holds no cross-plugin mutable
 * state.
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
