/**
 * Root-scoped spec-packet domain: authored specifications as the requirement a
 * run is built from.
 *
 * A story normally carries a sentence a person typed. A packet carries a
 * specification someone wrote — transactions, guards, acceptance criteria,
 * open decisions, and the prose behind each. This domain stores those and
 * turns a bundle of them into the stories a board already knows how to run.
 *
 * Three ownership rules run through the package.
 *
 * **Importing is not scheduling.** `import` reads an archive and stores what
 * it found; nothing becomes work until `createStories` is called with an
 * explicit selection. An operator sees every packet, its risk tier, its
 * classification and its unresolved prerequisites before any of it is queued.
 *
 * **A packet is never rewritten.** `raw` holds the manifest verbatim and the
 * documents are stored byte-for-byte, so what an agent later reads in the
 * checkout is what the author wrote, not this domain's summary of it.
 *
 * **Nothing is inferred about the work.** Build order comes from the packets'
 * own `depends_on` edges; module grouping from their own `family`. Where the
 * archive is ambiguous the ambiguity is reported, not resolved.
 *
 * @module @deepseek-ai/dsh-spec-packet
 */

import { randomUUID } from 'node:crypto'
import { createHash } from 'node:crypto'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
// Type-only: resolves ctx.storageDomain for the service inject.
import type {} from '@deepseek-ai/dsh-storage-domain'
// Type-only: resolves the project service stories are created through.
import type {} from '@deepseek-ai/dsh-project-management'
import { specPacketDomainSpec } from './spec.ts'
import type { StoredSpecFile, StoredSpecSource } from './spec.ts'
import { SpecPacketError, SpecBundleId, SpecPacketId } from './runtime.ts'
import { DEFAULT_ARCHIVE_LIMITS, expandArchive } from './archive.ts'
import { reduceBundle, resolveDependencies } from './bundle.ts'
import type {
  CreateSpecStoriesRequest,
  CreateSpecStoriesResult,
  DeleteSpecBundleRequest,
  DeleteSpecBundleResult,
  GetSpecBundleRequest,
  GetSpecBundleResult,
  GetSpecPacketFilesRequest,
  GetSpecPacketFilesResult,
  ImportSpecBundleRequest,
  ImportSpecBundleResult,
  ListSpecBundlesRequest,
  ListSpecBundlesResult,
  SpecBundle,
  SpecPacket,
  SpecPacketFileContent,
  SpecStoryCreation,
} from './types.ts'

export type * from './types.ts'
export {
  specBundleSchema, specPacketDomainSpec, specPacketFileSchema, specPacketSchema,
  storedSpecFileSchema, storedSpecSourceSchema,
} from './spec.ts'
export type { StoredSpecFile, StoredSpecSource } from './spec.ts'
export { SpecBundleId, SpecPacketError, SpecPacketId } from './runtime.ts'
export type { SpecPacketErrorCode } from './runtime.ts'
export { DEFAULT_ARCHIVE_LIMITS, expandArchive, normalizeArchivePath } from './archive.ts'
export { PACKET_MANIFEST, normalizeFileName, parsePacketManifest, roleOf, salvageManifest } from './packet.ts'
export type { ParsedManifest } from './packet.ts'
export { orderPackets } from './graph.ts'
export type { GraphNode, GraphOrder } from './graph.ts'
export { reduceBundle, resolveDependencies } from './bundle.ts'
export type { DraftBundle, DraftPacket } from './bundle.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    specPackets: SpecPacketService
  }

  interface Events {
    /**
     * One bundle finished importing. Fires after every packet, document and
     * archive row is durable, so a listener that reads the bundle sees all of
     * it.
     * @param payload.bundle - the stored bundle.
     * @param payload.packets - its packets, in dependency order.
     * @mode emit
     */
    'spec-packet/imported'(payload: {
      bundle: SpecBundle
      packets: readonly SpecPacket[]
    }): void
  }
}

/**
 * Deployment configuration for spec-packet imports.
 *
 * Every field bounds an upload. They are stated rather than fixed because the
 * right ceiling depends on what a deployment's authors actually deliver: the
 * bundles this was built against are about a megabyte, but a family that ships
 * rendered prototypes is legitimately larger.
 */
export interface Config {
  /** Ceiling on files recovered from one archive, across every nesting level. */
  maxEntries?: number
  /** Ceiling on total uncompressed bytes of one archive. */
  maxTotalBytes?: number
  /** Ceiling on one recovered file's bytes. */
  maxFileBytes?: number
  /** How many archives deep to descend; a bundle of per-family zips is depth 2. */
  maxDepth?: number
  /**
   * Whether the uploaded archive itself is kept. On by default so a parser
   * improvement can be re-run against exactly what was uploaded; a deployment
   * that must not retain the original turns it off and keeps the parse.
   */
  retainSource?: boolean
}

/** Schemastery validator for {@link Config}. */
export const Config: z<Config> = z.object({
  maxEntries: z.number().step(1).min(1).default(5000),
  maxTotalBytes: z.number().step(1).min(1024).default(268_435_456),
  maxFileBytes: z.number().step(1).min(1024).default(33_554_432),
  maxDepth: z.number().step(1).min(1).default(3),
  retainSource: z.boolean().default(true),
})

/** Cordis plugin name. */
export const name = 'spec-packet'

/** Services required before this domain can serve a request. */
export const inject = ['storageDomain', 'projects']

/** Freeze one bundle for a reader outside the domain. */
function snapshotBundle(bundle: SpecBundle): SpecBundle {
  return Object.freeze({ ...bundle })
}

/** Freeze one packet for a reader outside the domain. */
function snapshotPacket(packet: SpecPacket): SpecPacket {
  return Object.freeze({ ...packet })
}

/** The row key one document is stored under. */
function fileKey(packetId: string, path: string): string {
  return `${packetId}/${path}`
}

/**
 * The SpecPacketService (`ctx.specPackets`): the durable bundle store, the
 * archive reader behind it, and the story creation that turns packets into
 * work.
 */
export class SpecPacketService extends TypertRemoteService {
  static inject = ['storageDomain', 'projects']
  static Config: z<Config> = Config

  private bundleRows?: KvTable<string, SpecBundle>
  private packetRows?: KvTable<string, SpecPacket>
  private fileRows?: KvTable<string, StoredSpecFile>
  private sourceRows?: KvTable<string, StoredSpecSource>

  /**
   * @param ctx - the host context carrying every injected service.
   * @param config - the deployment's validated configuration.
   */
  constructor(ctx: Context, readonly config: Config = {}) {
    super(ctx, 'specPackets')
  }

  /** Open and own the spec-packet domain's four tables. */
  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(specPacketDomainSpec)
    this.ctx.effect(() => async () => {
      await domain.close()
    }, 'spec-packet.domainClose')
    this.bundleRows = domain.table('bundles')
    this.packetRows = domain.table('packets')
    this.fileRows = domain.table('files')
    this.sourceRows = domain.table('sources')
  }

  private requireTables() {
    // Fields are named apart from the Remote methods on purpose: an instance
    // field called `files` would shadow the `files()` method on the prototype,
    // and the RPC surface would silently lose it.
    if (this.bundleRows === undefined || this.packetRows === undefined
      || this.fileRows === undefined || this.sourceRows === undefined) {
      throw new Error('spec-packet: durable domain is not initialized')
    }
    return {
      bundles: this.bundleRows,
      packets: this.packetRows,
      files: this.fileRows,
      sources: this.sourceRows,
    }
  }

  /** The bounds one expansion runs under, from configuration. */
  private limits() {
    return {
      maxEntries: this.config.maxEntries ?? DEFAULT_ARCHIVE_LIMITS.maxEntries,
      maxTotalBytes: this.config.maxTotalBytes ?? DEFAULT_ARCHIVE_LIMITS.maxTotalBytes,
      maxFileBytes: this.config.maxFileBytes ?? DEFAULT_ARCHIVE_LIMITS.maxFileBytes,
      maxDepth: this.config.maxDepth ?? DEFAULT_ARCHIVE_LIMITS.maxDepth,
    }
  }

  /** Every packet of one bundle, in the order the bundle recorded. */
  private packetsOf(bundleId: string): readonly SpecPacket[] {
    const { bundles, packets } = this.requireTables()
    const bundle = bundles.get(bundleId)
    if (bundle === undefined) return []
    const byKey = new Map(
      [...packets.entries()]
        .map(([, packet]) => packet)
        .filter(packet => packet.bundleId === bundleId)
        .map(packet => [packet.key, packet] as const),
    )
    return bundle.order
      .map(key => byKey.get(key))
      .filter((packet): packet is SpecPacket => packet !== undefined)
  }

  /**
   * Import one archive: expand it, parse every packet, and store the result.
   *
   * Nothing becomes work here. The bundle, its packets and their documents are
   * stored and returned so an operator can see what arrived — including the
   * conflicts and warnings — before deciding what to schedule.
   *
   * @param request - the project, the archive's name, and its base64 bytes.
   * @returns the stored bundle and its packets, in dependency order.
   * @throws {@link SpecPacketError} when the archive is unreadable, unsafe, over a bound, or holds no packet.
   */
  @Remote('import')
  async import(request: ImportSpecBundleRequest): Promise<ImportSpecBundleResult> {
    const { projects } = await this.ctx.projects.list()
    if (!projects.some(project => project.id === request.projectId)) {
      throw new SpecPacketError(
        `no project "${request.projectId}" to import into`,
        'SPEC_BUNDLE_PROJECT_NOT_FOUND',
      )
    }

    const data = new Uint8Array(Buffer.from(request.dataBase64, 'base64'))
    if (data.length === 0) {
      throw new SpecPacketError('the uploaded archive is empty', 'SPEC_BUNDLE_UNREADABLE')
    }

    const draft = reduceBundle(expandArchive(data, this.limits()))
    if (draft.packets.length === 0) {
      throw new SpecPacketError(
        'no packet.yaml was found anywhere in the archive, so it holds no specification packets',
        'SPEC_BUNDLE_EMPTY',
      )
    }

    const { bundles, packets, files, sources } = this.requireTables()
    const bundleId = SpecBundleId(randomUUID())
    const known = new Set(draft.packets.map(packet => packet.key))
    const stored: SpecPacket[] = []

    for (const item of draft.packets) {
      const packetId = SpecPacketId(randomUUID())
      const manifest = item.manifest
      const packet: SpecPacket = {
        id: packetId,
        bundleId,
        key: item.key,
        title: manifest.title ?? item.key,
        ...manifest.family === undefined ? {} : { family: manifest.family },
        ...manifest.module === undefined ? {} : { module: manifest.module },
        ...manifest.status === undefined ? {} : { status: manifest.status },
        ...manifest.shape === undefined ? {} : { shape: manifest.shape },
        ...manifest.riskTier === undefined ? {} : { riskTier: manifest.riskTier },
        ...manifest.classification === undefined ? {} : { classification: manifest.classification },
        ...manifest.automation === undefined ? {} : { automation: manifest.automation },
        ...manifest.aiCapability === undefined ? {} : { aiCapability: manifest.aiCapability },
        contexts: manifest.contexts,
        dependsOn: resolveDependencies(manifest.dependsOn, known),
        downstreamConsumers: manifest.downstreamConsumers,
        transactions: manifest.transactions,
        guards: manifest.guards,
        stateMachines: manifest.stateMachines,
        screens: manifest.screens,
        protectedPaths: manifest.protectedPaths,
        acceptanceIds: manifest.acceptanceIds,
        goldenSet: manifest.goldenSet,
        crossCuttingAc: manifest.crossCuttingAc,
        openDecisions: manifest.openDecisions,
        ...manifest.doneWhen === undefined ? {} : { doneWhen: manifest.doneWhen },
        files: item.files,
        warnings: manifest.warnings,
        raw: item.raw,
      }
      await packets.put(packetId, packet)
      for (const [path, content] of item.contents) {
        await files.put(fileKey(packetId, path), { packetId, path, content })
      }
      stored.push(packet)
    }

    const bundle: SpecBundle = {
      id: bundleId,
      projectId: request.projectId,
      name: request.name,
      sourceSha256: createHash('sha256').update(data).digest('hex'),
      sourceBytes: data.length,
      packetKeys: draft.packets.map(packet => packet.key),
      order: draft.packets.map(packet => packet.key),
      conflicts: draft.conflicts,
      warnings: draft.warnings,
      importedAt: Date.now(),
    }
    await bundles.put(bundleId, bundle)

    if (this.config.retainSource !== false) {
      await sources.put(bundleId, {
        bundleId,
        dataBase64: request.dataBase64,
        bytes: data.length,
        sha256: bundle.sourceSha256,
      })
    }

    const frozenBundle = snapshotBundle(bundle)
    const frozenPackets = Object.freeze(stored.map(snapshotPacket))
    this.ctx.emit('spec-packet/imported', { bundle: frozenBundle, packets: frozenPackets })
    return { bundle: frozenBundle, packets: frozenPackets }
  }

  /**
   * Read stored bundles, newest first.
   * @param request - optional project filter.
   * @returns the matching bundles.
   */
  @Remote('list')
  list(request: ListSpecBundlesRequest): Promise<ListSpecBundlesResult> {
    const { bundles } = this.requireTables()
    const all = [...bundles.entries()].map(([, bundle]) => bundle)
    const filtered = request.projectId === undefined
      ? all
      : all.filter(bundle => bundle.projectId === request.projectId)
    return Promise.resolve({
      bundles: Object.freeze(
        [...filtered].sort((a, b) => b.importedAt - a.importedAt).map(snapshotBundle),
      ),
    })
  }

  /**
   * Read one bundle and its packets.
   * @param request - the bundle to read.
   * @returns the bundle and its packets in dependency order, both absent when unknown.
   */
  @Remote('get')
  get(request: GetSpecBundleRequest): Promise<GetSpecBundleResult> {
    const { bundles } = this.requireTables()
    const bundle = bundles.get(request.bundleId)
    return Promise.resolve({
      ...bundle === undefined ? {} : { bundle: snapshotBundle(bundle) },
      packets: Object.freeze(this.packetsOf(request.bundleId).map(snapshotPacket)),
    })
  }

  /**
   * Read one packet's documents.
   *
   * Served separately from the packet itself because the prose is the bulk: a
   * board listing sixteen packets must not carry a megabyte of specification
   * it will not render.
   *
   * @param request - the packet, and optionally which roles to return.
   * @returns the documents, in the order the packet records them.
   * @throws {@link SpecPacketError} when no packet carries that id.
   */
  @Remote('files')
  // Async so a refusal arrives as a rejection like every other method's: a
  // Remote that throws synchronously for one input and rejects for another
  // makes the caller handle failure twice.
  async files(request: GetSpecPacketFilesRequest): Promise<GetSpecPacketFilesResult> {
    const { packets, files } = this.requireTables()
    const packet = packets.get(request.packetId)
    if (packet === undefined) {
      throw new SpecPacketError(`no spec packet "${request.packetId}"`, 'SPEC_PACKET_NOT_FOUND')
    }
    const roles = request.roles === undefined ? undefined : new Set(request.roles)
    const out: SpecPacketFileContent[] = []
    for (const file of packet.files) {
      if (roles !== undefined && !roles.has(file.role)) continue
      const stored = files.get(fileKey(packet.id, file.path))
      if (stored === undefined) continue
      out.push({ file, content: stored.content })
    }
    return await Promise.resolve({ files: Object.freeze(out) })
  }

  /**
   * Turn selected packets into project stories.
   *
   * Stories are created in the bundle's dependency order and linked with the
   * same edges, so the board shows what must ship first. A packet's `family`
   * becomes the story's module, which is what groups the columns.
   *
   * Only edges INSIDE the selection become story links: a packet whose
   * prerequisite was not selected still records that prerequisite on itself,
   * but a story cannot depend on a story nobody created.
   *
   * @param request - the bundle and the packets to schedule.
   * @returns one entry per created story, in dependency order.
   * @throws {@link SpecPacketError} when the bundle is unknown or a story cannot be created.
   */
  @Remote('createStories')
  async createStories(request: CreateSpecStoriesRequest): Promise<CreateSpecStoriesResult> {
    const { bundles } = this.requireTables()
    const bundle = bundles.get(request.bundleId)
    if (bundle === undefined) {
      throw new SpecPacketError(`no spec bundle "${request.bundleId}"`, 'SPEC_BUNDLE_NOT_FOUND')
    }

    const packets = new Map(this.packetsOf(request.bundleId).map(packet => [packet.key, packet]))
    const selections = new Map(request.selections.map(selection => [selection.packetKey, selection]))
    const ordered = bundle.order.filter(key => selections.has(key) && packets.has(key))

    const storyIdByKey = new Map<string, string>()
    const created: SpecStoryCreation[] = []

    for (const key of ordered) {
      const packet = packets.get(key)
      const selection = selections.get(key)
      if (packet === undefined || selection === undefined) continue

      const dependsOn = packet.dependsOn
        .map(dependency => storyIdByKey.get(dependency.ref))
        .filter((id): id is string => id !== undefined)
      const moduleName = packet.family ?? packet.module

      const result = await this.ctx.projects.createStory({
        projectId: bundle.projectId,
        title: `${packet.key} — ${packet.title}`,
        ...selection.description === undefined || selection.description.trim().length === 0
          ? {}
          : { description: selection.description.trim() },
        ...moduleName === undefined ? {} : { moduleName },
        ...dependsOn.length === 0 ? {} : { dependsOn, dependencyType: 'finish_to_start' as const },
        ...selection.repository === undefined ? {} : { repository: selection.repository },
        ...selection.baseBranch === undefined ? {} : { baseBranch: selection.baseBranch },
        priority: packet.riskTier === 'high' ? 'high' : 'medium',
        specBundleId: bundle.id,
        specPacketId: packet.id,
        specPacketKey: packet.key,
      })

      storyIdByKey.set(key, result.story.id)
      created.push({ packetKey: key, storyId: result.story.id })
    }

    return { created: Object.freeze(created) }
  }

  /**
   * Delete one bundle and everything stored under it.
   * @param request - the bundle to delete.
   * @returns whether a bundle was found and removed.
   */
  @Remote('delete')
  async delete(request: DeleteSpecBundleRequest): Promise<DeleteSpecBundleResult> {
    const { bundles, packets, files, sources } = this.requireTables()
    if (bundles.get(request.bundleId) === undefined) return { ok: false }

    for (const [packetId, packet] of [...packets.entries()]) {
      if (packet.bundleId !== request.bundleId) continue
      for (const file of packet.files) await files.delete(fileKey(packetId, file.path))
      await packets.delete(packetId)
    }
    await sources.delete(request.bundleId)
    await bundles.delete(request.bundleId)
    return { ok: true }
  }
}

export default SpecPacketService
