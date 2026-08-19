# @deepseek-ai/dsh-session-changeset

Per-message file changesets for the DeepSeek Harness: which file operations each human instruction caused, for any live or persisted Session. The package registers `ctx.sessionChangeset`, caches each changeset in a storage-domain sidecar, and publishes the Host `sessionChangeset.read` and `sessionChangeset.byMessage` unary Remote contract.

Public request, value, and failure types are exported from the package root and `@deepseek-ai/dsh-session-changeset/types`; [`src/types.ts`](src/types.ts) is their source, and the advisory note strings live in [`src/constants.ts`](src/constants.ts).

## Attribution is derived, not recorded

Nothing here intercepts a file write. The Session log already carries every fact a changeset needs: `user/message` identifies each instruction, `tool/call` and `tool/result` pair by `CallId`, and `dsh-tool-fs` stores the mutated `path`, its `operation`, and the applied contextual-diff hunks in that result's `meta`. [`src/fold.ts`](src/fold.ts) folds those events in one pass.

That choice has three consequences worth knowing. Attribution adds no work at tool-call time, so no per-call budget applies to it. A changeset replays deterministically, so re-reading one Session twice gives the same answer and no state can drift. And the sidecar is a cache: losing a row costs one recomputation, never a fact.

One rule decides every attribution: the anchor is the most recent **append-origin** `user/message` whose `source.kind` is `'user'`. A synthetic injection — a `plugin`- or `tool`-sourced user message, including a deferred tool context — does not move the anchor, so every tool call in one multi-file response belongs to the instruction that caused it. Replacement-origin surface events are skipped, so a landed compaction cannot report the same operation twice.

An operation records `filePath` (workspace-relative when the Session header records a `cwd`), `operationType`, `timestamp`, `tool`, `triggerMessageId`, the recording `sessionId`, its applied `hunks`, `truncated`, and the optional `agentType` resolved through `resolveSessionPreset`.

`operationType` comes from the tool's own `meta.operation`, never from the hunks. Two cases make that distinction load-bearing: a **creation carries no hunks at all**, because its full content is already the `tool/call` arguments and `dsh-tool-fs` deliberately does not store it a second time; and a hunk's `oldText: null` marks a **pure insertion within** a file, not the creation of one. A reader that inferred creation from `oldText` would drop every created file and mislabel every insert-only edit. `deleted` comes only from the git sweep below.

## Sub-agent work

`read` folds the target Session and every descendant `ctx.sessionQuery.traceSession` reports, then attributes each descendant's operations to the parent instruction that was live when the descendant was created. Each operation keeps its own `sessionId` and `agentType`, so a reviewer sees which agent in the chain made the change without losing which instruction asked for it.

A forked child's log begins with a copy of its parent's, so its `seedLength` events contribute their attribution anchor but no operations; emitting them would report the parent's work twice. A child created before its parent logged any instruction has no anchor and joins the unattributed bucket. A descendant whose log cannot be read is skipped, and an untraceable lineage leaves the Session's own operations complete.

## Git observation

Deletions and shell-driven edits (`rm`, `mv`, `sed -i`, a codegen script) never reach `ctx.fs`, so they never reach the Session log. [`src/git.ts`](src/git.ts) runs one `git rev-parse HEAD` and one `git status --porcelain=v1 -z` per assembled changeset through `ctx.subprocess`, recording `baseCommitSha` and turning every changed path no logged operation already claims into an unattributed operation. A rename is reported as its origin deleted plus its destination created.

`subprocess` is read through `ctx.get`, not injected. Absent git, a directory that is not a repository, a repository with no commit, a timeout, and a failed spawn all resolve to `git: null` with the logged operations intact — this is a capability the deployment does not have, not a misconfiguration.

## Configuration

| key | meaning |
|---|---|
| `maxDiffLinesPerFile` | Required positive safe integer: diff lines retained per file per message. |
| `gitTimeoutMs` | Required positive safe integer: whole-millisecond cap on one git command. |
| `gitOutputMaxBytes` | Required positive safe integer: collected output cap for one git command. |

```yaml
- id: session-changeset
  name: '@deepseek-ai/dsh-session-changeset'
  config:
    maxDiffLinesPerFile: 500
    gitTimeoutMs: 5000
    gitOutputMaxBytes: 1048576
```

The service injects `sessionQuery`, `storageDomain`, and `sessions`, and reads optional `subprocess` and `workspaceRegistry` through `ctx.get`. Its durable domain is `session_changesets`, with one `sessions` table row per `SessionId`.

Hunks are budgeted per file per message. Whole hunks are kept while the running total fits; the first hunk that would exceed `maxDiffLinesPerFile` and every hunk after it are dropped, so a retained hunk is always a complete change rather than one clipped mid-edit. A changeset that lost any hunk carries the note `Large changeset. Full diffs available in git history.`

## Service and Host Remote contract

The same two `SessionChangesetService` methods are published by `TypertRemoteService` and `@Remote`; the Host endpoint names are `sessionChangeset.read` and `sessionChangeset.byMessage`. Both return a discriminated business union: `{ ok: true, value }` or `{ ok: false, error }`.

| Method | Request | Success `value` | Rejected `error.code` |
|---|---|---|---|
| `read` | `SessionChangesetReadRequest { sessionId }` | `SessionChangeset` | `session-not-found` |
| `byMessage` | `SessionChangesetByMessageRequest { sessionId, messageId }` | `SessionChangesetByMessageValue { operations, note? }` | `session-not-found` |

A message that triggered no file operation returns an empty `operations` array and the note `This message did not modify any files.` `persist(sessionId)` and `storedFor(sessionId, header)` are service-only: `persist` writes the current changeset and runs on `session/flush` and `session/disposed`, and `storedFor` reads a row back for the same log lifecycle.

Each stored row carries the inspected Session header identity `{createdAt, cwd}`. A mismatch is treated as absence, which fences a reused `SessionId` whose header identity differs.

`triggerMessageId` values are minted by the fold from the log and are never accepted from a caller. `byMessage` selects an exact group and answers an unrecognized id with the empty result and its note, so no caller-supplied id can widen a read or reach another Session's data.

## Model Experience

### Per-message changesets

#### What the model sees

Nothing. `ctx.sessionChangeset` serves Host-side consumers only: the package registers no tool, injects no prompt section, and appends no Session event, so no request field ever carries this package's data.

#### Token effect

Zero. No changeset, operation, hunk, or note from this package enters a model request.

#### KV Cache effect

Independent. Folding, persisting, or querying a changeset never touches a model request prefix and cannot invalidate an otherwise reusable provider cache entry.

## Known Limitations and Deferred Work

- **Symbol extraction is a declared seam with no provider** — every operation carries `symbols: null`, and `summary.functionsAdded`/`functionsModified` are therefore always `0`. The `SymbolChanges` type and the field exist so a TypeScript (ts-morph) and Python (AST) extractor can populate them without a durable format change; neither provider is written.
- **Only `ctx.fs`-reported mutations are attributed** — a file changed by a shell command appears in the unattributed bucket through the git sweep, with no hunks and no triggering message. Attributing shell-driven edits would need either shell-command parsing or a per-tool-call git diff, both rejected for this seam.
- **The git sweep is whole-tree, not per-message** — it observes the working tree once at assembly time, so it cannot say which instruction deleted a file, and a path reverted within the session is invisible to it.
- **No secondary index** — storage-domain exposes none, so `byMessage` scans one Session's record. That record holds every operation a query in this package addresses, but a cross-Session "which message touched this path" query would need an index this layer does not have.
- **Logs written before `meta` carried `path` and `operation` yield no attributed operations** — the fold reads facts the tool did not record then, so an older Session shows only what the git sweep can still see. Nothing migrates those logs; the changeset reports what its source actually contains.
- **A created file records no hunks** — `hunks` is empty for a creation, so a consumer that wants the created content reads it from the `tool/call` arguments in the Session log. Copying it into the changeset would store every created file twice.
- **Hunks are verbatim file content** — a diff summary carries whatever secret the edited file carried, and this package adds no redaction. Expose the Host gateway only through its trusted or separately authenticated boundary.
- **Trusted caller boundary** — `read` and `byMessage` carry no authenticated actor or audit identity, matching the rest of the Host Remote surface.
- **No durable Session deletion cascade** — Session persistence has no deletion API, so a row may outlive out-of-band removal of its log.
- **The sidecar is written, never read back by `read`** — every read recomputes from the log. `storedFor` exposes the stored row for a consumer that wants the last committed snapshot, but no cache-hit path short-circuits folding yet.
