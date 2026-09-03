/**
 * Pure payload vocabulary of the spec-packet domain: a SpecWiz bundle as this
 * harness stores it, and the packets a project board is built from.
 *
 * A packet is an authored specification, not a model's output. Everything here
 * is read from files a person wrote and kept verbatim where it cannot be
 * modelled: {@link SpecPacket.raw} carries the whole `packet.yaml`, so a field
 * this vocabulary has no name for is preserved rather than dropped.
 *
 * Two rules shape the parse this vocabulary describes.
 *
 * **Only `packet.yaml` is required.** Real bundles disagree about filenames
 * (`confirmation-a.md` against `confirmationa.md`), about keys (`themes`
 * against `theme`), and about which companion documents exist at all. A packet
 * missing any of them still parses; what could not be understood is recorded
 * in {@link SpecPacket.warnings} rather than raised.
 *
 * **Nothing is inferred about the work.** This domain does not decide what a
 * packet means, how hard it is, or what order to build it in beyond the
 * dependency edges the packets themselves declare.
 *
 * Free of this package's host-side imports, so the same declarations serve the
 * host through `./types` and the browser through `./client`.
 *
 * @module @deepseek-ai/dsh-spec-packet/types
 */

import type { Branded } from '@deepseek-ai/dsh-brand'

/** Identifies one imported bundle across its durable life. */
export type SpecBundleId = Branded<'SpecBundleId'>

/**
 * Identifies one stored packet. Minted per import rather than derived from
 * `packet_id`: the same packet key can be imported twice, from two bundles,
 * and both records stay readable.
 */
export type SpecPacketId = Branded<'SpecPacketId'>

/**
 * What one file in a packet is.
 *
 * `other` is not a failure — a bundle may carry an ADR, a diagram, or a note
 * this vocabulary has no name for, and those are still materialized into a
 * checkout for the agents to read.
 */
export type SpecFileRole =
  | 'packet'
  | 'spec'
  | 'scenarios'
  | 'task'
  | 'help'
  | 'review'
  | 'confirmation-a'
  | 'confirmation-b'
  | 'technical-log'
  | 'itar-scan'
  | 'prototype'
  | 'adr'
  | 'other'

/** One file belonging to one packet. */
export interface SpecPacketFile {
  /** What this file is, as far as the role matcher could tell. */
  readonly role: SpecFileRole
  /** Path inside the bundle, always forward-slashed and never absolute. */
  readonly path: string
  /** Base name, kept separately because the role matcher normalizes it away. */
  readonly name: string
  /** Exact byte length of the stored content. */
  readonly bytes: number
  /** SHA-256 of the content, used to detect a duplicate packet across archives. */
  readonly sha256: string
  /**
   * Whether the content is stored base64-encoded rather than as text. A
   * bundle may carry an image or a PDF beside its markdown, and a lossy
   * "decode as UTF-8 and hope" would corrupt it.
   */
  readonly binary: boolean
}

/** One `depends_on` edge, and whether this bundle satisfies it. */
export interface SpecDependency {
  /** The packet key depended on. */
  readonly ref: string
  /** The dependency's own status as the packet stated it, when it stated one. */
  readonly status?: string
  /** Why the dependency exists, in the author's words. */
  readonly note?: string
  /**
   * Whether `ref` names another packet in the same bundle. An unresolved edge
   * is an EXTERNAL prerequisite — something the target system already has —
   * not a broken bundle, so it is recorded rather than rejected.
   */
  readonly resolved: boolean
}

/** One transaction the packet specifies. */
export interface SpecTransaction {
  /** Transaction id, `T-1` style. */
  readonly id: string
  /** What the transaction is called. */
  readonly name: string
  /** Endpoints it covers, empty when the packet named none. */
  readonly endpoints: readonly string[]
  /** Acceptance-criterion ids this transaction is judged by. */
  readonly ac: readonly string[]
}

/**
 * One entity's lifecycle, as the packet declares it.
 *
 * Modelled because it is a contract a phase must not invent: a packet naming
 * its states has already decided them, and an agent asked to guess produces a
 * different vocabulary (`completed` for `done`) that then fails every guard
 * citing the real one.
 */
export interface SpecStateMachine {
  /** The entity whose lifecycle this is. */
  readonly entity: string
  /** Guard-id prefix for the rules that police it. */
  readonly guardPrefix?: string
  /** Every state the entity may occupy. */
  readonly states: readonly string[]
  /** States this packet treats as terminal. */
  readonly terminal: readonly string[]
  /** Transitions requiring an e-signature. */
  readonly esignTransitions: readonly string[]
  /** The packet that owns this machine when this one only cites it. */
  readonly ownerPacket?: string
  /** What the author noted about it. */
  readonly note?: string
}

/** One guard the packet declares or cites. */
export interface SpecGuard {
  /** Guard id, `G-PCB-01` style. */
  readonly id: string
  /** `hard` blocks the transaction; `warn` proceeds and records. */
  readonly mode: string
  /** Transactions the guard applies to. */
  readonly on: readonly string[]
  /** The rule, in the author's words. */
  readonly rule: string
  /** The packet that owns the guard when this one only cites it. */
  readonly ownerPacket?: string
}

/** One decision the packet left open. */
export interface SpecOpenDecision {
  /** Decision id, `OD-1` style. */
  readonly id: string
  /** What is undecided. */
  readonly decision: string
  /**
   * Whether the answer changes transactions, guards, or acceptance criteria.
   * A decision that is not load-bearing is buildable either way, and asking
   * about it wastes a clarification round.
   */
  readonly loadBearing: boolean
  /** The ruling, absent while the decision is genuinely open. */
  readonly ruling?: string
  /** Who owns the decision. */
  readonly owner?: string
  /** Supporting context the author recorded. */
  readonly note?: string
}

/** How the packet classifies its own export-control position. */
export interface SpecClassification {
  /** `controlled`, `uncontrolled`, or whatever the author wrote. */
  readonly verdict?: string
  /** Whether control varies per record within the packet's scope. */
  readonly packetScope?: string
  /** Whether the packet requires a verified US person. */
  readonly usPersonRequired?: boolean
  /** The reasoning, in the author's words. */
  readonly basis?: string
}

/** How the packet expects to be automated. */
export interface SpecAutomation {
  /** `human-in-loop`, `autonomous`, or whatever the author wrote. */
  readonly suitability?: string
  /** The lane the work belongs to, `itar` for example. */
  readonly lane?: string
  /** Why, in the author's words. */
  readonly reason?: string
}

/** Full durable state of one parsed packet. */
export interface SpecPacket {
  /** Stable identity. */
  readonly id: SpecPacketId
  /** The bundle this packet was imported from. */
  readonly bundleId: SpecBundleId
  /** `packet_id` as the author wrote it; unique within a bundle. */
  readonly key: string
  /** The packet title. */
  readonly title: string
  /** The family this packet belongs to; becomes the story's module. */
  readonly family?: string
  /** A module name, where the bundle used one instead of a family. */
  readonly module?: string
  /** `draft`, `in-review`, or whatever the author wrote. */
  readonly status?: string
  /** The packet's primary shape. */
  readonly shape?: string
  /** `high`, `medium`, `low`, or whatever the author wrote. */
  readonly riskTier?: string
  /** The packet's export-control position, absent when it stated none. */
  readonly classification?: SpecClassification
  /** How the packet expects to be automated, absent when it stated nothing. */
  readonly automation?: SpecAutomation
  /** What AI the packet permits; `none` is a constraint, not an absence. */
  readonly aiCapability?: string
  /** Business contexts the packet touches. */
  readonly contexts: readonly string[]
  /** Packets and systems this one needs first. */
  readonly dependsOn: readonly SpecDependency[]
  /** Packets that need this one. */
  readonly downstreamConsumers: readonly string[]
  /** The transactions specified. */
  readonly transactions: readonly SpecTransaction[]
  /** The guards declared or cited. */
  readonly guards: readonly SpecGuard[]
  /** The entity lifecycles declared or cited. */
  readonly stateMachines: readonly SpecStateMachine[]
  /** Screens the packet specifies. */
  readonly screens: readonly string[]
  /** Paths the packet marks as protected. */
  readonly protectedPaths: readonly string[]
  /** Every acceptance-criterion id, from the transactions and the cross-cutting list. */
  readonly acceptanceIds: readonly string[]
  /** The subset a reviewer must treat as blocking. */
  readonly goldenSet: readonly string[]
  /** Acceptance ids that apply across every transaction. */
  readonly crossCuttingAc: readonly string[]
  /** The decisions left open. */
  readonly openDecisions: readonly SpecOpenDecision[]
  /** The packet's own completion condition, in the author's words. */
  readonly doneWhen?: string
  /** Every file belonging to this packet, metadata only. */
  readonly files: readonly SpecPacketFile[]
  /** What the parser could not understand, in the order it met them. */
  readonly warnings: readonly string[]
  /** The whole `packet.yaml`, verbatim; nothing this vocabulary misses is lost. */
  readonly raw: string
}

/** One reason a bundle could not be reduced to a clean packet set. */
export interface SpecBundleConflict {
  /** The packet key the conflict is about. */
  readonly key: string
  /** What is wrong, as the operator reads it. */
  readonly reason: string
  /** The bundle-relative directories that collided. */
  readonly paths: readonly string[]
}

/** Full durable state of one imported bundle. */
export interface SpecBundle {
  /** Stable identity. */
  readonly id: SpecBundleId
  /** The project the bundle was imported into. */
  readonly projectId: string
  /** The uploaded archive's name, as the browser reported it. */
  readonly name: string
  /** SHA-256 of the uploaded archive. */
  readonly sourceSha256: string
  /** Byte length of the uploaded archive. */
  readonly sourceBytes: number
  /** Every packet key in this bundle, in the order they were found. */
  readonly packetKeys: readonly string[]
  /**
   * The packet keys in dependency order. Cycles do not remove a packet: the
   * cycle is recorded as a conflict and its members are appended, because a
   * bundle a person can still read and fix beats a bundle that vanished.
   */
  readonly order: readonly string[]
  /** Duplicate or contradictory packets found while reducing the archive. */
  readonly conflicts: readonly SpecBundleConflict[]
  /** Bundle-level parse notes, distinct from any one packet's. */
  readonly warnings: readonly string[]
  /** Epoch milliseconds the import completed. */
  readonly importedAt: number
}

/** One entry recovered from an archive, before anything is decided about it. */
export interface ArchiveEntry {
  /** Path inside the archive, forward-slashed, relative, and never `..`-bearing. */
  readonly path: string
  /** The file's bytes. */
  readonly data: Uint8Array
}

/** Bounds one expansion runs under, so a hostile archive cannot exhaust the host. */
export interface ArchiveLimits {
  /** Ceiling on files recovered across every nesting level. */
  readonly maxEntries: number
  /** Ceiling on total uncompressed bytes. */
  readonly maxTotalBytes: number
  /** Ceiling on one file's uncompressed bytes. */
  readonly maxFileBytes: number
  /** How many archives deep to descend; a bundle of bundles is depth 2. */
  readonly maxDepth: number
}

/** Request payload to import one archive into a project. */
export interface ImportSpecBundleRequest {
  /** The project to import into. */
  readonly projectId: string
  /** The archive's name, as the browser reported it. */
  readonly name: string
  /** The archive itself, base64-encoded. */
  readonly dataBase64: string
}

/** Response payload of an import: everything found, nothing yet turned into work. */
export interface ImportSpecBundleResult {
  /** The stored bundle. */
  readonly bundle: SpecBundle
  /** Its packets, in dependency order. */
  readonly packets: readonly SpecPacket[]
}

/** Request payload to list a project's bundles. */
export interface ListSpecBundlesRequest {
  /** Restrict to one project; omitted lists every bundle. */
  readonly projectId?: string
}

/** Response payload of a bundle listing. */
export interface ListSpecBundlesResult {
  /** The bundles, newest first. */
  readonly bundles: readonly SpecBundle[]
}

/** Request payload to read one bundle's packets. */
export interface GetSpecBundleRequest {
  /** The bundle to read. */
  readonly bundleId: string
}

/** Response payload of a bundle read. */
export interface GetSpecBundleResult {
  /** The bundle, absent when no bundle carries that id. */
  readonly bundle?: SpecBundle
  /** Its packets in dependency order, empty when the bundle is unknown. */
  readonly packets: readonly SpecPacket[]
}

/** Request payload to read one packet's files. */
export interface GetSpecPacketFilesRequest {
  /** The packet whose files to read. */
  readonly packetId: string
  /** Restrict to these roles; omitted returns every file. */
  readonly roles?: readonly SpecFileRole[]
}

/** One file's stored content. */
export interface SpecPacketFileContent {
  /** The file's metadata. */
  readonly file: SpecPacketFile
  /** Text content, or base64 when {@link SpecPacketFile.binary} is set. */
  readonly content: string
}

/** Response payload of a file read. */
export interface GetSpecPacketFilesResult {
  /** The requested files, in the order the packet records them. */
  readonly files: readonly SpecPacketFileContent[]
}

/** One packet's selection when turning a bundle into stories. */
export interface SpecStorySelection {
  /** The packet to create a story for. */
  readonly packetKey: string
  /** Repository the story targets, `owner/name`. */
  readonly repository?: string
  /** Branch the run starts from. */
  readonly baseBranch?: string
  /** Extra requirement text beside the packet, which the packet still outranks. */
  readonly description?: string
}

/** Request payload to turn selected packets into project stories. */
export interface CreateSpecStoriesRequest {
  /** The bundle whose packets are being scheduled. */
  readonly bundleId: string
  /** The packets to create stories for, and how each is targeted. */
  readonly selections: readonly SpecStorySelection[]
}

/** What one selection produced. */
export interface SpecStoryCreation {
  /** The packet the story was created for. */
  readonly packetKey: string
  /** The created story's id. */
  readonly storyId: string
}

/** Response payload of story creation. */
export interface CreateSpecStoriesResult {
  /** One entry per created story, in dependency order. */
  readonly created: readonly SpecStoryCreation[]
}

/** Request payload to delete one bundle and everything stored under it. */
export interface DeleteSpecBundleRequest {
  /** The bundle to delete. */
  readonly bundleId: string
}

/** Response payload of a bundle deletion. */
export interface DeleteSpecBundleResult {
  /** Whether a bundle was found and removed. */
  readonly ok: boolean
}
