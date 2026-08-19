# Agent Note: Project memory becomes editable from the workspace row

Status: implemented

## Problem

Project memory was built, tested, and unreachable. Three packages produced a durable Markdown digest per workspace — the Service Definition, the LLM summarizer, the scheduler — plus a context consumer that delivers it to every session in that workspace. Nothing composed any of them: no `cordis.yml` in the repository named a single one, so no digest was ever generated, stored, or injected. The capability existed only as source.

It was also not buildable. `pnpm run build` failed at Typert analysis on `project-memory/src/index.ts`, so the package could not ship even if a composition had wanted it.

The digest itself is a generated summary that every session in the workspace silently receives as context. When it is wrong — stale after a refactor, or simply mistaken about what the project is — a person had no way to see what the model was being told, let alone correct it. `ProjectMemoryRuntime` exposed `get` and `refresh` and no write path at all.

## Decision

**The Remote already existed; the composition did not.** `ProjectMemoryRuntime` is a `TypertRemoteService` with `@Remote('read')` and `@Remote('refresh')`, so the wire, the client namespace, and the typed client stub are all generated from the Host FaceModel. Reaching the browser needed no hand-written RPC: the work was mounting the generated contribution in the api-remotes client facade and mounting the four Host plugins in the Web bundle.

**`save` is a third Remote, not a mode of `refresh`.** Replacing the digest with a person's text and regenerating it from the workspace are different operations with different results — one takes text and returns the digest now in force, the other takes nothing and reports whether the summarizer ran. Folding them would give `refresh` a parameter that changes what it means.

**Authorship is stored, because a save that a sweep silently reverts is not a save.** The record carries `source: 'generated' | 'user'`. A refresh whose reason is not `manual` returns a `user` record untouched; `manual` — what the dialog's Regenerate button sends — replaces it, because that is a person asking for exactly that. The guard runs twice: before the scan, so an edited workspace costs a scheduled sweep nothing, and again immediately before the write, so a save landing while the summarizer was running is not overwritten by a decision made before it arrived.

Storing authorship rather than, say, freezing the scan fingerprint keeps the two facts separate. The fingerprint describes workspace content; editing the prose does not change what the files are, so a save carries the stored fingerprint forward unchanged and the next `manual` regeneration still knows whether the content moved.

**The dialog is one more optional row action, not a new surface.** `ui-workspace` already had the pattern: Pull renders only while the GitHub occupant that performs it is composed. Manage Memory follows it exactly — an optional `projectMemory` member on the injected face, an optional callback into the row, a menu row that is absent when the callback is. A composition without project memory shows Rename and Delete, unchanged.

**The Client package takes no dependency on the Host package's types.** `memoryView` names the five fields it renders structurally instead of importing `ProjectMemoryDigest`. The generated Remote stub already carries the real types across the seam; re-importing them would put a Host module in the Client program to restate what the stub knows.

## Two type-plane defects this exposed

Both were latent and would have hit the next package that crossed the same seam.

`@deepseek-ai/dsh-workspace` had no `paths` entry for its `types` subpath, so `@deepseek-ai/dsh-workspace/types` resolved through `exports` to built `lib/` while every other workspace import resolved to `src`. Typert refused the Remote boundary because the symbol it found in the artifact plane was not the one the source plane exported. That is the mixed-planes rule failing exactly where it says it will.

Adding the mapping then surfaced the second: `workspace/src/types.ts` imported `SessionId` from the **root** `@deepseek-ai/dsh-session`, which carries the Host `Context.sessions` merge. Once the Client face compiled that source file, `ctx.sessions` in every Client package resolved to the Host `SessionStore` instead of the Client `SessionRuntime`. A types module reachable from the Client face must import from type subpaths only; the root entry is a value module with declaration merges attached.

## Alternatives considered

**A dedicated `ui-project-memory` client package** registering into a slot, rather than extending `ui-workspace`. Rejected because the menu items are a literal array in `Rows.tsx`, not a slot; introducing a menu-contribution slot to host one row is a larger change to a shared surface than the optional-callback pattern that file already uses twice.

**Read-only display with Regenerate only.** Rejected because it does not answer the problem: seeing that the digest is wrong without being able to fix it leaves the person waiting on a summarizer that will produce the same text until the files change. It also needs no new storage, which is the whole reason it looked attractive.

**Letting a scheduled sweep overwrite hand-edits, and telling the user so.** Rejected: a persisted edit that disappears within the refresh interval is worse than no edit, and the honest version of that warning is an argument for not shipping the feature.

**A `frozen` boolean instead of `source`.** Rejected because it answers one question ("may a sweep replace this?") and loses the other ("who wrote what I am reading?"), and the dialog needs the second to stamp the text. `source` answers both.

**Deleting the record to clear the memory.** Rejected in favour of saving blank text, which records `status: 'empty'` — the vocabulary the seam already has for "this workspace has nothing to summarize", and a state the consumer already handles.

## Consequences

The Web bundle now composes project memory end to end: the digest is generated, stored, injected into every session in the workspace, refreshed on a 24-hour default cadence, and editable from the workspace row. That is a real behavior change for the model — every session in a workspace now receives a `<system-reminder>` it did not before — and it costs one auxiliary model request per workspace whose content changed since the last sweep.

The domain version moves to `1` for the required `source` field, so any medium stamped `0` rejects at open. Nothing had ever written one, which is why this is a version bump and not a migration.

`ui-workspace` now injects `remote` and `remote.projectMemory`. Every composition mounting the browser must mount the api-remotes client facade, which mounts the namespace unconditionally; a composition that mounts the browser without it suspends the fiber rather than degrading, which the pre-existing `remote.*` inject convention already accepts.

Verified in the running Web app against the real Host: the row menu shows Manage Memory between Rename and Delete, the dialog reads an absent digest as its empty state, a saved edit persists across a page reload and a server restart and re-reads stamped as hand-written, and a Regenerate with no API key configured surfaces the provider's message while leaving the saved text intact.

Not verified end to end: a successful regeneration, which needs a real `DEEPSEEK_API_KEY`. The refusal path is covered in both directions, and the summarizer itself has its own suite.
