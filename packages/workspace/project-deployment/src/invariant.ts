/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-project-deployment`.
 * @module @deepseek-ai/dsh-project-deployment/invariant
 */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'
import type { DomainChanged } from '@deepseek-ai/dsh-storage-domain'

const PACKAGE_NAME = '@deepseek-ai/dsh-project-deployment'

/**
 * The domain and the grammar are restated here rather than imported from the
 * runtime. A companion that checks a rule with the same code that applies it
 * agrees with that code by construction, including when the code is wrong;
 * restating both also keeps the compiled companion free of the runtime's
 * modules, which is what lets it load on its own.
 */
const DOMAIN = 'project_deployment'
const POSIX_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/** Cordis companion plugin name. */
export const name = 'project-deployment-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * Owned relationship: every name in a durable configuration record can address
 * a credential. The runtime rejects a name outside the POSIX grammar before it
 * stores one and derives the credential reference from that same name, so a
 * record that landed with an unusable name proves a write path that bypassed
 * the validation — and the variable it names could never be resolved into a
 * command's environment again.
 */
const install: InvariantInstaller = (ctx: Context, fail: (message: string) => never) => {
  ctx.on('domain/changed', (change: DomainChanged) => {
    if (change.domain !== DOMAIN || change.operation !== 'put') return
    const keys = (change.value as { variableKeys?: unknown } | null)?.variableKeys
    if (!Array.isArray(keys)) return
    for (const key of keys as unknown[]) {
      if (typeof key !== 'string' || !POSIX_NAME.test(key)) {
        fail(
          `project-deployment record '${change.key}' landed durably holding the variable name `
          + `${JSON.stringify(key)}, which no credential reference can be derived from — `
          + 'some write path bypassed ctx.projectDeployment',
        )
      }
    }
  })
}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
