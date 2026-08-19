/**
 * Package-owned invariant companion for the workspace file explorer service.
 * @module @deepseek-ai/dsh-host-workspace-file-explorer/invariant
 */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-host-workspace-file-explorer'

/** Cordis companion plugin name. */
export const name = 'host-workspace-file-explorer-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: the service is stateless — each listEntries/readFile
 * is one filesystem round trip scoped by workspace ownership validation; the
 * filesystem itself is the authoritative state.
 */
const install: InvariantInstaller = () => {}

/**
 * Register the workspace file explorer invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
