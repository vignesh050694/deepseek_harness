/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-client-ui-story-run-agents`.
 * @module @deepseek-ai/dsh-client-ui-story-run-agents/invariant
 */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-client-ui-story-run-agents'

/** Cordis companion plugin name. */
export const name = 'client-ui-story-run-agents-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: the surface is a presentation of one settings
 * namespace the story-run domain owns, read and written through the shared
 * settings scope. Registration of the `settings.section` entry is enforced by
 * the slot-system load contract, and the plugin emits no cordis events and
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
