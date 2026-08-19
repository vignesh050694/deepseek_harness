# Project Memory

Project memory is one durable Markdown digest per [workspace](workspace.md): what the project is, what it is built from, how it is laid out, and what changed recently. Every session that works in that workspace receives it as context, so a model arrives knowing roughly what it is looking at instead of rediscovering it each time.

The subsystem is a [capability seam](../glossary.md#capability-seam) across four packages. [`dsh-project-memory`](../../packages/project-memory/project-memory) is the Service Definition (`ctx.projectMemory`): it owns the digest, its durable storage, and the refresh lifecycle. [`dsh-project-memory-llm`](../../packages/project-memory/project-memory-llm) is the summarizer provider that produces the text with one auxiliary model request. [`dsh-project-memory-refresh`](../../packages/project-memory/project-memory-refresh) is the scheduler that keeps every registered workspace current and owns the user-facing cadence setting. [`dsh-project-memory-context`](../../packages/context/project-memory-context) is the consumer that delivers the digest into sessions. Composing the Definition alone gives a memory that only refreshes when asked and reaches no model.

Design record: [project memory management surface Agent Note](../../.agents/notes/implemented/feature/2026-08-19-project-memory-management-surface.md).

## What the model receives

The consumer composes one durable user message at a session's first step, framed as a `<system-reminder>` that names the workspace and the instant the digest was produced. The framing tells the model the digest is a generated summary rather than a substitute for reading the project, that it may be stale or wrong, and that what the person says outranks it. Because the message is durable, it is in the session log and replays with it — the [model-visible ⟺ logged](../../AGENTS.md#conventions) rule, not an ambient injection.

A session already holding the exact same text is not given it again: the consumer identifies a delivery by the SHA-1 of the digest, so a resumed session can tell "already delivered" from "changed since".

Repository-controlled text cannot close the frame it is placed in — a literal `</system-reminder>` in the digest is defused before framing, because the digest is written by a model from files a repository owns.

## Refresh

A refresh scans before it summarizes. The provider's `scan()` returns a cheap identity for the workspace's current content; an identity equal to the stored one moves `checkedAt` and returns without calling the summarizer. That is what keeps a scheduled sweep across many workspaces from costing one model request each.

Refreshes are serialized per workspace: a second caller joins the run already in flight rather than starting a competing scan. A summarizer that throws leaves the stored digest and its fingerprint exactly as they were and the caller receives `generate-failed` — there is no `failed` status, because a digest either describes the workspace or does not exist.

`project-memory/changed` announces every committed write, including a checked-only update, so a surface can move its "as of" stamp without re-reading.

## Hand-edited digests

A person can replace the digest with their own text through `save`, which is what the browser's **Manage Memory** action ([ui-workspace](../../packages/client/ui-workspace/README.md)) calls. The record then carries `source: 'user'`, and a refresh whose reason is not `manual` returns it untouched without calling the summarizer at all.

That guard runs twice — before the scan, so an edited workspace costs a scheduled sweep nothing, and again immediately before the write, so a save that landed while the summarizer was still running is not overwritten by a decision made before it arrived. `manual` passes both, because it is a person asking for exactly that replacement.

## Durable state

One `project_memory` storage domain over the [storage domain form](storage.md), one `digests` table keyed by `WorkspaceId`, no global singleton: the only ordering that exists is the workspace registry's, and it belongs to the workspace domain. The record holds the digest text, its status, the instants it was generated and last checked, the scan fingerprint it was produced from, the sampled and total file counts, and whether the summarizer or a person wrote it.

`status` is `ok` or `empty`. `empty` is a real answer rather than a missing one, so a session in a fresh checkout still receives context; saving blank text records `empty`, which is how a person clears the memory without deleting the record.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — this section is byte-identical in both language sides of the page. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxprojectmemory--projectmemoryruntime"></a>

### `ctx.projectMemory` — `ProjectMemoryRuntime`

The project-memory runtime. It owns the durable digests and serializes refreshes per workspace; producing the text belongs to the registered summarizer provider.

```ts cordis-catalog
/**
 * Register the composition's summarizer. One provider serves a
 * composition: two digests for one workspace have no defined precedence,
 * so a second registration throws rather than shadowing the first.
 * @param provider - The summarizer to install.
 * @returns the disposer that unregisters it.
 */
registerProvider(provider: ProjectMemoryProvider): () => void

/**
 * Read one workspace's stored digest, synchronously from memory.
 * @param workspaceId - Workspace to read.
 * @returns the digest, or `undefined` when none has been generated.
 */
get(workspaceId: WorkspaceId): ProjectMemoryDigest | undefined

/**
 * Bring one workspace's digest up to date. A scan identity equal to the
 * stored one moves `checkedAt` and returns without calling the summarizer,
 * which is what keeps a scheduled sweep over untouched workspaces cheap.
 * A generation failure leaves any stored digest in place.
 * @param workspaceId - Workspace to refresh.
 * @param options - Why the refresh was requested, and cancellation.
 * @returns the digest now in force, or an explicit refusal.
 */
refresh( workspaceId: WorkspaceId, options: { reason: ProjectMemoryRefreshReason; signal?: AbortSignal } = { reason: 'manual' }, ): Promise<ProjectMemoryRefreshResult>

/**
 * Read one workspace's digest for a browser client.
 * @param workspaceId - Workspace to read.
 * @returns the stored digest, `null` when none exists, or a refusal.
 */
@Remote('read') read(workspaceId: WorkspaceId): Promise<ProjectMemoryReadResult>

/**
 * Regenerate one workspace's digest at a person's request.
 * @param workspaceId - Workspace to refresh.
 * @returns the digest now in force, or an explicit refusal.
 */
@Remote('refresh') refreshRemote(workspaceId: WorkspaceId): Promise<ProjectMemoryRefreshResult>

/**
 * Replace one workspace's digest with text a person wrote. The stored scan
 * fingerprint and file counts are carried forward — they describe the
 * workspace content, which an edit to the prose does not change — and the
 * record is marked `user`, so a scheduled sweep leaves it alone.
 * @param workspaceId - Workspace whose digest is being replaced.
 * @param digest - The Markdown text to store.
 * @returns the digest now in force, or an explicit refusal.
 */
@Remote('save') async save(workspaceId: WorkspaceId, digest: string): Promise<ProjectMemorySaveResult>
```

Types: [WorkspaceId](workspace.md)

Source: [`packages/project-memory/project-memory/src/index.ts:87`](../../packages/project-memory/project-memory/src/index.ts)

<a id="project-memory-events"></a>

### `project-memory/*` events

<a id="project-memorychanged--emit"></a>

#### `project-memory/changed` — emit

One workspace's project memory changed durably. Fires after the write resolves, including the checked-only update a skipped regeneration makes, so a surface can move its "as of" stamp without re-reading. A listener that throws propagates to the refresh caller after the write has already committed.

```ts cordis-catalog
/**
 * One workspace's project memory changed durably. Fires after the write
 * resolves, including the checked-only update a skipped regeneration
 * makes, so a surface can move its "as of" stamp without re-reading.
 * A listener that throws propagates to the refresh caller after the write
 * has already committed.
 * @param payload.workspaceId - workspace whose digest changed.
 * @param payload.digest - the digest now in force.
 * @param payload.regenerated - whether the summarizer ran.
 * @param payload.reason - why the refresh that committed this ran.
 * @mode emit
 * @dshScopeScan unsupported
 */
'project-memory/changed'(payload: { workspaceId: WorkspaceId digest: ProjectMemoryDigest regenerated: boolean reason: ProjectMemoryRefreshReason }): void
```

Types: [WorkspaceId](workspace.md)

Source: [`packages/project-memory/project-memory/src/index.ts:53`](../../packages/project-memory/project-memory/src/index.ts)
<!-- END GENERATED cordis-surface -->
