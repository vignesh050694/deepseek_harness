/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-project-info-llm`.
 * @module @deepseek-ai/dsh-project-info-llm/invariant
 */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-project-info-llm'

/** Cordis companion plugin name. */
export const name = 'project-info-llm-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: this package registers one analyzer and holds only
 * the last answer per workspace, keyed by the manifest identity it was
 * derived from. There is no authoritative event stream or mutable shared
 * datum a companion could relate a later observation to — the runtime that
 * owns the analyzer seam emits nothing, and the cache is replaced whole by
 * the run that produced it. That an answer only ever names a file the request
 * carried is asserted instead by the parser suite, which drives the same
 * function over fixed answers.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
