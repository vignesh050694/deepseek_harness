/**
 * Ordering the packets of one bundle by the dependencies they declare.
 *
 * The order matters because a bundle is a build queue: `pcr-builder-01` cites
 * guards that `process-plan-core-01` owns and says plainly that it "cannot
 * ship before it releases". Running them in upload order would start the
 * dependent packet first.
 *
 * Two decisions the sort makes, both of them about not losing work:
 *
 * **An unresolved reference is not an error.** Packets depend on things the
 * target system already has — `item-master-core-01`, `e-signature-kernel` —
 * which are prerequisites of the project, not members of the bundle. Edges to
 * them are dropped from the ordering and kept on the packet.
 *
 * **A cycle does not remove a packet.** Its members are reported as a conflict
 * and then appended in their original order, because a bundle a person can
 * read and correct beats a bundle whose packets silently vanished.
 *
 * @module @deepseek-ai/dsh-spec-packet/src/graph
 */

/** One node of the ordering: a packet key and the keys it waits for. */
export interface GraphNode {
  /** The packet key. */
  readonly key: string
  /** Keys it depends on; references outside the node set are ignored. */
  readonly dependsOn: readonly string[]
}

/** The outcome of one ordering. */
export interface GraphOrder {
  /** Every key, dependencies before dependents; cycle members last. */
  readonly order: readonly string[]
  /** Keys that could not be ordered because they depend on each other. */
  readonly cycle: readonly string[]
}

/**
 * Order packets so every resolvable dependency precedes its dependents.
 *
 * Stable by construction: ties keep the input order, so re-importing the same
 * bundle produces the same board rather than a reshuffled one.
 *
 * @param nodes - the packets and their declared edges, in the order found.
 * @returns the ordering, and any keys caught in a cycle.
 */
export function orderPackets(nodes: readonly GraphNode[]): GraphOrder {
  const known = new Set(nodes.map(node => node.key))
  const pending = new Map<string, Set<string>>()
  for (const node of nodes) {
    // Self-references and edges outside the bundle are not waits: neither can
    // ever be satisfied by another member, and treating them as waits would
    // report the whole bundle as a cycle.
    pending.set(node.key, new Set(node.dependsOn.filter(ref => ref !== node.key && known.has(ref))))
  }

  const order: string[] = []
  const placed = new Set<string>()
  for (;;) {
    // Scanned in input order rather than drained from a queue: that is what
    // keeps ties stable across imports.
    const ready = nodes.filter(node => !placed.has(node.key) && pending.get(node.key)?.size === 0)
    if (ready.length === 0) break
    for (const node of ready) {
      order.push(node.key)
      placed.add(node.key)
    }
    for (const waits of pending.values()) {
      for (const key of placed) waits.delete(key)
    }
  }

  const cycle = nodes.filter(node => !placed.has(node.key)).map(node => node.key)
  return { order: [...order, ...cycle], cycle }
}
