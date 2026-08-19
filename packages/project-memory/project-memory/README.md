# @deepseek-ai/dsh-project-memory

The Service Definition of project memory: one durable Markdown digest per workspace (`ctx.projectMemory`), describing what the project is, what it is built from, how it is laid out, and what changed recently. A summarizer provider produces the text; a separate consumer injects it into sessions; a separate scheduler decides when to refresh. This package owns the digest, its storage, and the refresh lifecycle.

## Service contract

- `get(workspaceId)` returns the stored digest synchronously from memory, or `undefined` when none has been generated.
- `refresh(workspaceId, { reason, signal })` brings one workspace up to date and returns the digest now in force, or an explicit refusal (`workspace-not-found`, `provider-unavailable`, `generate-failed`).
- `save(workspaceId, digest)` replaces the digest with text a person wrote, marks the record `user`, and returns the digest now in force.
- `registerProvider(provider)` installs the composition's summarizer and returns the disposer.

Four rules govern a refresh:

**A scan comes before a digest.** The provider's `scan()` returns a cheap identity for the workspace's current content. An identity equal to the stored one moves `checkedAt` and returns `regenerated: false` without calling the summarizer — that is what keeps a scheduled sweep across many workspaces from costing one model request each.

**A refresh is serialized per workspace.** A second caller joins the run already in flight and receives its result; it never starts a competing scan. The slot is released inside the operation rather than on a continuation chained to it, so the next caller cannot join a run that has already settled.

**A failure never destroys a good memory.** A summarizer that throws leaves the stored digest and its fingerprint exactly as they were, and the caller receives `generate-failed`. There is no `failed` status: a digest either describes the workspace or does not exist.

**A hand-written digest is not the summarizer's to replace.** `save` marks a record `user`; a refresh whose reason is not `manual` returns that record untouched and never calls the summarizer. The check runs before the scan, so an edited workspace costs a sweep nothing, and again immediately before the write, so a save landing while the summarizer ran is not overwritten. `manual` is a person asking for exactly this replacement, so it passes both checks — which is what the surface's Regenerate action sends.

`project-memory/changed` announces every committed write, including a checked-only update, so a surface can move its "as of" stamp without re-reading. It is emitted after the write is durable and outside the refresh's own error handling: a listener that throws is that listener's defect, and reporting it as a failed generation would hide it behind a digest that did commit.

## Durable state

One `project_memory` storage domain, one `digests` table keyed by `WorkspaceId`, no global singleton — the only ordering that exists is the workspace registry's, and it belongs to the workspace domain. Which backend serves it is the domain layer's routing decision; the Web composition mounts this package without naming a backend, so it takes the domain layer's default alongside every other domain.

The record holds the digest text, its status (`ok` or `empty`), the instants it was generated and last checked, the scan fingerprint it was produced from, the sampled and total file counts, and whether the summarizer or a person wrote it. `empty` is a real answer rather than a missing one, so a session in a fresh checkout still receives context; a `save` of blank text records `empty`, which is how a person clears the memory without deleting the record.

Domain version `1` adds the required `source` field. A medium stamped `0` rejects at open rather than reading a record whose authorship cannot be established — treating a pre-`source` row as generated would let a sweep overwrite a digest a person may have written.

## Model Experience

### The digest text

#### What the model sees

Nothing directly. This package stores the digest and never renders it into a request; [`dsh-project-memory-context`](../../context/project-memory-context/README.md) is the consumer that injects it, and it owns the framing the model reads.

#### Token effect

Zero direct tokens. The stored digest's size is what bounds the consumer's injection, and the summarizer provider owns the budget that produces it.

#### KV Cache effect

None directly. The named consumer owns any request-prefix change a refreshed digest causes.

## Known Limitations and Deferred Work

- **A save races only against a manual regeneration** — the commit-point re-check protects a save against a scheduled sweep, but two `manual` operations on one workspace (Regenerate and Save pressed together) still resolve last-write-wins. The dialog disables one while the other runs; nothing at this layer enforces it.
- **One summarizer per composition** — `registerProvider` throws on a second registration, because two digests for one workspace have no defined precedence. A deployment that wants a different summarizer per workspace has no way to express it.
- **No digest history** — only the latest digest is retained, so there is no way to see what a workspace's memory said yesterday or to roll one back.
- **Regeneration is whole-workspace** — a changed fingerprint re-reads and re-summarizes everything; there is no incremental path that updates only the part of the digest a change affects.
- **Cancellation does not unwind a committed write** — aborting mid-refresh stops the scan or the summarizer, but a refresh whose durable write already resolved stays committed.
