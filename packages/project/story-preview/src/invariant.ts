/** Package-owned invariant companion. @module @deepseek-ai/dsh-story-preview/invariant */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'
import type {} from './index.ts'

const PACKAGE_NAME = '@deepseek-ai/dsh-story-preview'

/** Cordis companion plugin name. */
export const name = 'story-preview-invariant'
/** Services required before the companion can reserve and check package ownership. */
export const inject = ['invariants']

/**
 * The relation this package owns and can violate: a session's stored state
 * against the tunnel that state promises.
 *
 * `ready` is not a description of the sandbox — it is a claim that the stored
 * `url` answers. That URL is a loopback port held open by one socket in THIS
 * process, so a `ready` record written while no tunnel is registered names a
 * port nothing listens on, and the operator who follows it gets a refused
 * connection with no account of why. Neither half is wrong on its own, which
 * is why no schema or type catches it: the record is valid, the empty tunnel
 * map is valid, and only their relation is broken.
 *
 * Checked over the change event, which the service emits after the durable
 * write resolves and which carries whether a tunnel was held at that moment.
 */
const install: InvariantInstaller = Object.assign((ctx: Context, report: (message: string) => void) => {
  ctx.on('story-preview/changed', ({ preview, reachable }) => {
    if (preview.state !== 'ready' || reachable) return
    report(
      `story preview ${preview.id} for run ${preview.runId} is recorded ready at `
      + `${preview.url ?? '(no url)'} while this process holds no tunnel for it`,
    )
  })
}, { inject: ['storyPreviews'] })

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
