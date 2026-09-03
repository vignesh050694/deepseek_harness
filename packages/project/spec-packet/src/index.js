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
var __runInitializers = (this && this.__runInitializers) || function (thisArg, initializers, value) {
    var useValue = arguments.length > 2;
    for (var i = 0; i < initializers.length; i++) {
        value = useValue ? initializers[i].call(thisArg, value) : initializers[i].call(thisArg);
    }
    return useValue ? value : void 0;
};
var __esDecorate = (this && this.__esDecorate) || function (ctor, descriptorIn, decorators, contextIn, initializers, extraInitializers) {
    function accept(f) { if (f !== void 0 && typeof f !== "function") throw new TypeError("Function expected"); return f; }
    var kind = contextIn.kind, key = kind === "getter" ? "get" : kind === "setter" ? "set" : "value";
    var target = !descriptorIn && ctor ? contextIn["static"] ? ctor : ctor.prototype : null;
    var descriptor = descriptorIn || (target ? Object.getOwnPropertyDescriptor(target, contextIn.name) : {});
    var _, done = false;
    for (var i = decorators.length - 1; i >= 0; i--) {
        var context = {};
        for (var p in contextIn) context[p] = p === "access" ? {} : contextIn[p];
        for (var p in contextIn.access) context.access[p] = contextIn.access[p];
        context.addInitializer = function (f) { if (done) throw new TypeError("Cannot add initializers after decoration has completed"); extraInitializers.push(accept(f || null)); };
        var result = (0, decorators[i])(kind === "accessor" ? { get: descriptor.get, set: descriptor.set } : descriptor[key], context);
        if (kind === "accessor") {
            if (result === void 0) continue;
            if (result === null || typeof result !== "object") throw new TypeError("Object expected");
            if (_ = accept(result.get)) descriptor.get = _;
            if (_ = accept(result.set)) descriptor.set = _;
            if (_ = accept(result.init)) initializers.unshift(_);
        }
        else if (_ = accept(result)) {
            if (kind === "field") initializers.unshift(_);
            else descriptor[key] = _;
        }
    }
    if (target) Object.defineProperty(target, contextIn.name, descriptor);
    done = true;
};
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { Service } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol';
import { specPacketDomainSpec } from "./spec.js";
import { SpecPacketError, SpecBundleId, SpecPacketId } from "./runtime.js";
import { DEFAULT_ARCHIVE_LIMITS, expandArchive } from "./archive.js";
import { reduceBundle, resolveDependencies } from "./bundle.js";
export { specBundleSchema, specPacketDomainSpec, specPacketFileSchema, specPacketSchema, storedSpecFileSchema, storedSpecSourceSchema, } from "./spec.js";
export { SpecBundleId, SpecPacketError, SpecPacketId } from "./runtime.js";
export { DEFAULT_ARCHIVE_LIMITS, expandArchive, normalizeArchivePath } from "./archive.js";
export { PACKET_MANIFEST, normalizeFileName, parsePacketManifest, roleOf, salvageManifest } from "./packet.js";
export { orderPackets } from "./graph.js";
export { reduceBundle, resolveDependencies } from "./bundle.js";
/** Schemastery validator for {@link Config}. */
export const Config = z.object({
    maxEntries: z.number().step(1).min(1).default(5000),
    maxTotalBytes: z.number().step(1).min(1024).default(268_435_456),
    maxFileBytes: z.number().step(1).min(1024).default(33_554_432),
    maxDepth: z.number().step(1).min(1).default(3),
    retainSource: z.boolean().default(true),
});
/** Cordis plugin name. */
export const name = 'spec-packet';
/** Services required before this domain can serve a request. */
export const inject = ['storageDomain', 'projects'];
/** Freeze one bundle for a reader outside the domain. */
function snapshotBundle(bundle) {
    return Object.freeze({ ...bundle });
}
/** Freeze one packet for a reader outside the domain. */
function snapshotPacket(packet) {
    return Object.freeze({ ...packet });
}
/** The row key one document is stored under. */
function fileKey(packetId, path) {
    return `${packetId}/${path}`;
}
/**
 * The SpecPacketService (`ctx.specPackets`): the durable bundle store, the
 * archive reader behind it, and the story creation that turns packets into
 * work.
 */
let SpecPacketService = (() => {
    let _classSuper = TypertRemoteService;
    let _instanceExtraInitializers = [];
    let _import_decorators;
    let _list_decorators;
    let _get_decorators;
    let _files_decorators;
    let _createStories_decorators;
    let _delete_decorators;
    return class SpecPacketService extends _classSuper {
        static {
            const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
            _import_decorators = [Remote('import')];
            _list_decorators = [Remote('list')];
            _get_decorators = [Remote('get')];
            _files_decorators = [Remote('files')];
            _createStories_decorators = [Remote('createStories')];
            _delete_decorators = [Remote('delete')];
            __esDecorate(this, null, _import_decorators, { kind: "method", name: "import", static: false, private: false, access: { has: obj => "import" in obj, get: obj => obj.import }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _list_decorators, { kind: "method", name: "list", static: false, private: false, access: { has: obj => "list" in obj, get: obj => obj.list }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _get_decorators, { kind: "method", name: "get", static: false, private: false, access: { has: obj => "get" in obj, get: obj => obj.get }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _files_decorators, { kind: "method", name: "files", static: false, private: false, access: { has: obj => "files" in obj, get: obj => obj.files }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _createStories_decorators, { kind: "method", name: "createStories", static: false, private: false, access: { has: obj => "createStories" in obj, get: obj => obj.createStories }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _delete_decorators, { kind: "method", name: "delete", static: false, private: false, access: { has: obj => "delete" in obj, get: obj => obj.delete }, metadata: _metadata }, null, _instanceExtraInitializers);
            if (_metadata) Object.defineProperty(this, Symbol.metadata, { enumerable: true, configurable: true, writable: true, value: _metadata });
        }
        config = __runInitializers(this, _instanceExtraInitializers);
        static inject = ['storageDomain', 'projects'];
        static Config = Config;
        bundleRows;
        packetRows;
        fileRows;
        sourceRows;
        /**
         * @param ctx - the host context carrying every injected service.
         * @param config - the deployment's validated configuration.
         */
        constructor(ctx, config = {}) {
            super(ctx, 'specPackets');
            this.config = config;
        }
        /** Open and own the spec-packet domain's four tables. */
        async [Service.init]() {
            const domain = await this.ctx.storageDomain.open(specPacketDomainSpec);
            this.ctx.effect(() => async () => {
                await domain.close();
            }, 'spec-packet.domainClose');
            this.bundleRows = domain.table('bundles');
            this.packetRows = domain.table('packets');
            this.fileRows = domain.table('files');
            this.sourceRows = domain.table('sources');
        }
        requireTables() {
            // Fields are named apart from the Remote methods on purpose: an instance
            // field called `files` would shadow the `files()` method on the prototype,
            // and the RPC surface would silently lose it.
            if (this.bundleRows === undefined || this.packetRows === undefined
                || this.fileRows === undefined || this.sourceRows === undefined) {
                throw new Error('spec-packet: durable domain is not initialized');
            }
            return {
                bundles: this.bundleRows,
                packets: this.packetRows,
                files: this.fileRows,
                sources: this.sourceRows,
            };
        }
        /** The bounds one expansion runs under, from configuration. */
        limits() {
            return {
                maxEntries: this.config.maxEntries ?? DEFAULT_ARCHIVE_LIMITS.maxEntries,
                maxTotalBytes: this.config.maxTotalBytes ?? DEFAULT_ARCHIVE_LIMITS.maxTotalBytes,
                maxFileBytes: this.config.maxFileBytes ?? DEFAULT_ARCHIVE_LIMITS.maxFileBytes,
                maxDepth: this.config.maxDepth ?? DEFAULT_ARCHIVE_LIMITS.maxDepth,
            };
        }
        /** Every packet of one bundle, in the order the bundle recorded. */
        packetsOf(bundleId) {
            const { bundles, packets } = this.requireTables();
            const bundle = bundles.get(bundleId);
            if (bundle === undefined)
                return [];
            const byKey = new Map([...packets.entries()]
                .map(([, packet]) => packet)
                .filter(packet => packet.bundleId === bundleId)
                .map(packet => [packet.key, packet]));
            return bundle.order
                .map(key => byKey.get(key))
                .filter((packet) => packet !== undefined);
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
        async import(request) {
            const { projects } = await this.ctx.projects.list();
            if (!projects.some(project => project.id === request.projectId)) {
                throw new SpecPacketError(`no project "${request.projectId}" to import into`, 'SPEC_BUNDLE_PROJECT_NOT_FOUND');
            }
            const data = new Uint8Array(Buffer.from(request.dataBase64, 'base64'));
            if (data.length === 0) {
                throw new SpecPacketError('the uploaded archive is empty', 'SPEC_BUNDLE_UNREADABLE');
            }
            const draft = reduceBundle(expandArchive(data, this.limits()));
            if (draft.packets.length === 0) {
                throw new SpecPacketError('no packet.yaml was found anywhere in the archive, so it holds no specification packets', 'SPEC_BUNDLE_EMPTY');
            }
            const { bundles, packets, files, sources } = this.requireTables();
            const bundleId = SpecBundleId(randomUUID());
            const known = new Set(draft.packets.map(packet => packet.key));
            const stored = [];
            for (const item of draft.packets) {
                const packetId = SpecPacketId(randomUUID());
                const manifest = item.manifest;
                const packet = {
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
                };
                await packets.put(packetId, packet);
                for (const [path, content] of item.contents) {
                    await files.put(fileKey(packetId, path), { packetId, path, content });
                }
                stored.push(packet);
            }
            const bundle = {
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
            };
            await bundles.put(bundleId, bundle);
            if (this.config.retainSource !== false) {
                await sources.put(bundleId, {
                    bundleId,
                    dataBase64: request.dataBase64,
                    bytes: data.length,
                    sha256: bundle.sourceSha256,
                });
            }
            const frozenBundle = snapshotBundle(bundle);
            const frozenPackets = Object.freeze(stored.map(snapshotPacket));
            this.ctx.emit('spec-packet/imported', { bundle: frozenBundle, packets: frozenPackets });
            return { bundle: frozenBundle, packets: frozenPackets };
        }
        /**
         * Read stored bundles, newest first.
         * @param request - optional project filter.
         * @returns the matching bundles.
         */
        list(request) {
            const { bundles } = this.requireTables();
            const all = [...bundles.entries()].map(([, bundle]) => bundle);
            const filtered = request.projectId === undefined
                ? all
                : all.filter(bundle => bundle.projectId === request.projectId);
            return Promise.resolve({
                bundles: Object.freeze([...filtered].sort((a, b) => b.importedAt - a.importedAt).map(snapshotBundle)),
            });
        }
        /**
         * Read one bundle and its packets.
         * @param request - the bundle to read.
         * @returns the bundle and its packets in dependency order, both absent when unknown.
         */
        get(request) {
            const { bundles } = this.requireTables();
            const bundle = bundles.get(request.bundleId);
            return Promise.resolve({
                ...bundle === undefined ? {} : { bundle: snapshotBundle(bundle) },
                packets: Object.freeze(this.packetsOf(request.bundleId).map(snapshotPacket)),
            });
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
        // Async so a refusal arrives as a rejection like every other method's: a
        // Remote that throws synchronously for one input and rejects for another
        // makes the caller handle failure twice.
        async files(request) {
            const { packets, files } = this.requireTables();
            const packet = packets.get(request.packetId);
            if (packet === undefined) {
                throw new SpecPacketError(`no spec packet "${request.packetId}"`, 'SPEC_PACKET_NOT_FOUND');
            }
            const roles = request.roles === undefined ? undefined : new Set(request.roles);
            const out = [];
            for (const file of packet.files) {
                if (roles !== undefined && !roles.has(file.role))
                    continue;
                const stored = files.get(fileKey(packet.id, file.path));
                if (stored === undefined)
                    continue;
                out.push({ file, content: stored.content });
            }
            return await Promise.resolve({ files: Object.freeze(out) });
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
        async createStories(request) {
            const { bundles } = this.requireTables();
            const bundle = bundles.get(request.bundleId);
            if (bundle === undefined) {
                throw new SpecPacketError(`no spec bundle "${request.bundleId}"`, 'SPEC_BUNDLE_NOT_FOUND');
            }
            const packets = new Map(this.packetsOf(request.bundleId).map(packet => [packet.key, packet]));
            const selections = new Map(request.selections.map(selection => [selection.packetKey, selection]));
            const ordered = bundle.order.filter(key => selections.has(key) && packets.has(key));
            const storyIdByKey = new Map();
            const created = [];
            for (const key of ordered) {
                const packet = packets.get(key);
                const selection = selections.get(key);
                if (packet === undefined || selection === undefined)
                    continue;
                const dependsOn = packet.dependsOn
                    .map(dependency => storyIdByKey.get(dependency.ref))
                    .filter((id) => id !== undefined);
                const moduleName = packet.family ?? packet.module;
                const result = await this.ctx.projects.createStory({
                    projectId: bundle.projectId,
                    title: `${packet.key} — ${packet.title}`,
                    ...selection.description === undefined || selection.description.trim().length === 0
                        ? {}
                        : { description: selection.description.trim() },
                    ...moduleName === undefined ? {} : { moduleName },
                    ...dependsOn.length === 0 ? {} : { dependsOn, dependencyType: 'finish_to_start' },
                    ...selection.repository === undefined ? {} : { repository: selection.repository },
                    ...selection.baseBranch === undefined ? {} : { baseBranch: selection.baseBranch },
                    priority: packet.riskTier === 'high' ? 'high' : 'medium',
                    specBundleId: bundle.id,
                    specPacketId: packet.id,
                    specPacketKey: packet.key,
                });
                storyIdByKey.set(key, result.story.id);
                created.push({ packetKey: key, storyId: result.story.id });
            }
            return { created: Object.freeze(created) };
        }
        /**
         * Delete one bundle and everything stored under it.
         * @param request - the bundle to delete.
         * @returns whether a bundle was found and removed.
         */
        async delete(request) {
            const { bundles, packets, files, sources } = this.requireTables();
            if (bundles.get(request.bundleId) === undefined)
                return { ok: false };
            for (const [packetId, packet] of [...packets.entries()]) {
                if (packet.bundleId !== request.bundleId)
                    continue;
                for (const file of packet.files)
                    await files.delete(fileKey(packetId, file.path));
                await packets.delete(packetId);
            }
            await sources.delete(request.bundleId);
            await bundles.delete(request.bundleId);
            return { ok: true };
        }
    };
})();
export { SpecPacketService };
export default SpecPacketService;
//# sourceMappingURL=index.js.map