/** Package-owned invariant companion. @module @deepseek-ai/dsh-spec-packet/invariant */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'
import type {} from './index.ts'

const PACKAGE_NAME = '@deepseek-ai/dsh-spec-packet'

/** Cordis companion plugin name. */
export const name = 'spec-packet-invariant'
/** Services required before the companion can reserve and check package ownership. */
export const inject = ['invariants']

/**
 * The relation this package owns and can violate: a bundle's build order
 * against the packets that order is supposed to schedule.
 *
 * `order` is not a list of names — it is the sequence stories are created in,
 * and every consumer reads packets through it. A key present in the packet set
 * but missing from the order is a packet that silently never becomes work; a
 * key in the order with no packet behind it schedules nothing. Both records
 * are individually valid, which is why no schema catches it: only their
 * relation is broken.
 *
 * Checked over the import event, which carries the bundle and the packets that
 * were stored with it.
 */
const install: InvariantInstaller = Object.assign((ctx: Context, report: (message: string) => void) => {
  ctx.on('spec-packet/imported', ({ bundle, packets }) => {
    const stored = new Set(packets.map(packet => packet.key))
    const ordered = new Set(bundle.order)
    const unscheduled = [...stored].filter(key => !ordered.has(key))
    const phantom = [...ordered].filter(key => !stored.has(key))
    if (unscheduled.length === 0 && phantom.length === 0) return
    report(
      `spec bundle ${bundle.id} order does not match its packets`
      + (unscheduled.length === 0 ? '' : `; stored but never scheduled: ${unscheduled.join(', ')}`)
      + (phantom.length === 0 ? '' : `; scheduled but not stored: ${phantom.join(', ')}`),
    )
  })
}, { inject: ['specPackets'] })

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
