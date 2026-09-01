/** Package-owned invariant companion. @module @deepseek-ai/dsh-story-run/invariant */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'
import type {} from './index.ts'

const PACKAGE_NAME = '@deepseek-ai/dsh-story-run'

/** Cordis companion plugin name. */
export const name = 'story-run-invariant'
/** Services required before the companion can reserve and check package ownership. */
export const inject = ['invariants']

/**
 * The relation this package owns and can violate: a run's phase against its
 * clarification rounds. `clarifying` is the only phase that waits on a person,
 * so a round left unanswered under any other phase means the pipeline advanced
 * past an answer it never received — a lost human decision, which no schema or
 * type can catch because both states are individually valid.
 *
 * Checked over the stored list, which is the authority both the Remote surface
 * and the pipeline write through.
 */
const install: InvariantInstaller = Object.assign((ctx: Context, report: (message: string) => void) => {
  ctx.on('story-run/advanced', ({ run }) => {
    const open = run.clarifications.find(round => round.answers === undefined)
    if (open === undefined || run.phase === 'clarifying') return
    report(
      `story run ${run.id} is in phase "${run.phase}" while clarification round `
      + `${String(open.round)} is still unanswered`,
    )
  })
}, { inject: ['storyRuns'] })

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
