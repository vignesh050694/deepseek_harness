# Agent Note: Log-derived per-message session changesets

Status: implemented

## Problem

Reviewing agent-authored work requires answering "which instruction caused this file change?". Nothing produced that answer: the Session log records instructions and tool calls, but no consumer folded them into a per-message record of file operations, and nothing persisted such a record for later query.

The obvious construction — intercept every file write, stamp it with the current message, and store the result in a dedicated table — carries two costs. It puts attribution work in the tool-call path, so it needs a latency budget. And it records a fact that would otherwise be derivable, so a bug in the interceptor produces a durable wrong answer that no later fix can correct, where a derivation is simply recomputed.

Sub-agents complicate attribution further. A forked child's log begins with a copy of its parent's, and a spawned child anchors on its own task prompt, which is an implementation detail of the parent's instruction rather than a human instruction of its own.

## Decision

`@deepseek-ai/dsh-session-changeset` owns `ctx.sessionChangeset` and **derives** every changeset by folding the Session log. `user/message` identifies each instruction, `tool/call` and `tool/result` pair by `CallId`, and `dsh-tool-fs` persists the mutated file in that result's `meta`. Nothing is intercepted and no new Session event exists, so `SESSION_FORMAT_VERSION` and the persistence catalog are untouched.

That `meta` records `path` and `operation: 'create' | 'update'` beside `diffs`, because `diffs` alone cannot answer either question. It is empty for a file creation — a create's content is already the `tool/call` arguments, and storing it again would write every created file into the log twice — and a hunk's `oldText: null` marks a pure insertion *within* a file. A reader inferring create-versus-update from hunks therefore drops every created file and mislabels every insert-only edit. Carrying the two facts the producing tool already holds avoids both, and avoids parsing the model-facing result text, which is written for a model and free to be reworded. Presentation is unaffected: `diffsFromMeta` and both diff cards read only `diffs`.

The attribution anchor is the most recent **append-origin** `user/message` whose `source.kind` is `'user'`. A `plugin`- or `tool`-sourced user message — a deferred tool context, a synthetic injection — does not move the anchor. That single rule is what attributes a whole multi-file response to the instruction that caused it, keeps two edits to one file under two different messages distinct, and makes a forked sub-agent inherit the parent's instruction without special handling. Replacement-origin surface events are skipped, so a landed compaction cannot report an operation the reader already accounted for.

A forked child's `seedLength` events contribute their anchor but no operations, because emitting them would report the parent's work twice under the child. A spawned child, which anchors on its own task prompt, is re-attributed to the parent instruction live at the child's `createdAt`; each operation keeps its own `sessionId` and `agentType` (resolved through `resolveSessionPreset`), so a reviewer sees both which agent acted and which instruction asked for it. A child with no resolvable parent anchor joins the unattributed bucket rather than inventing one.

Git covers the gap the log cannot: deletions and shell-driven edits never pass through `ctx.fs`. One `git rev-parse HEAD` and one `git status --porcelain=v1 -z` per assembled changeset record `baseCommitSha` and add every changed path no logged operation claims as an unattributed operation. `subprocess` is read through `ctx.get` rather than injected, and every git failure mode — absent binary, non-repository, no commit, timeout, failed spawn — resolves to `git: null` with the logged operations intact. Absent git is a capability the deployment lacks, not a misconfiguration to fail loud on.

Persistence is a storage-domain sidecar, `session_changesets`, one row per `SessionId`, written on `session/flush` and `session/disposed` and fenced by the inspected header identity `{createdAt, cwd}` exactly as the [message-feedback sidecar](2026-08-10-message-feedback-sidecar.md) is. Because the fold is deterministic over the log, the row is a cache: a lost write costs one recomputation, never a fact, so no durability barrier precedes it. Routing that domain to `@deepseek-ai/dsh-storage-postgres` satisfies a JSONB deployment without a bespoke table.

Symbol extraction ships as a declared, unmounted seam. Every operation carries `symbols: SymbolChanges | null` and the fold always writes `null`, so `summary.functionsAdded` and `functionsModified` stay `0`. The durable field exists now so a ts-morph and a Python-AST provider can populate it later without a format change.

## Alternatives considered

**Intercept `fs/write-intent` / `fs/edit-intent` and record operations as they happen.** Rejected. It would catch any `ctx.fs` mutation regardless of driving tool, but it needs the triggering message plumbed through the tool-execution actor, adds work to every file call, records a derivable fact durably, and produces nothing for existing Sessions. It still would not see shell-driven deletions, which is the gap that actually motivated a second mechanism.

**Intercept and append a `changeset/op` Session event.** Rejected. It keeps replayability but adds a `SessionEventMap` member, a persistence-catalog entry, and a relational invariant to own, all to store what the existing `tool/call`/`tool/result` pair plus `meta` already says.

**Run `git diff` per file operation for authoritative line-level diffs.** Rejected: a subprocess spawn per tool call, for diffs `dsh-tool-fs` already computed and logged.

**Parse the tool result's model-facing text for the path and `Created file` / `Updated file` wording.** Rejected: it needs no change to `dsh-tool-fs`, but it couples a durable derivation to prose written for a model, which is free to be reworded. The producing tool already holds both values as typed data.

**Store a created file's content as a hunk so every operation carries a diff.** Rejected: it would write every created file into the Session log a second time. A creation records `operationType: 'created'` with no hunks, and a consumer that wants the content reads the `tool/call` arguments.

**Ship ts-morph and a Python AST extractor in this change.** Rejected as separable. Two parser dependencies with their own hygiene, coverage, and platform gates roughly double the change for a field no consumer reads yet.

**Copy the parent's operations into each sub-agent changeset instead of skipping the seed.** Rejected: it double-counts under any consumer that sums both the parent and its descendants.

## Consequences

Attribution adds no work at tool-call time, so no per-call latency budget applies to it. A changeset is recomputed on every read, so a fix to the fold immediately corrects every Session that has the facts, and the sidecar's staleness is harmless; the cost is that `read` scales with log size and descendant count, since no cache-hit path short-circuits folding yet.

A Session logged before `meta` carried `path` and `operation` yields no attributed operations, because the fold reads facts that log does not contain; such a Session shows only what the git sweep can still observe. Nothing migrates those logs.

Only `ctx.fs`-reported mutations carry a triggering message. A file changed by a shell command appears through the git sweep with no hunks and no attribution, and because that sweep observes the whole working tree once at assembly time, it cannot say which instruction deleted a file and cannot see a path reverted within the Session.

Hunks are verbatim file content, so a changeset carries whatever secret the edited file carried; the package adds no redaction and its Host contract carries no authenticated actor, matching the rest of that surface. `triggerMessageId` values are minted by the fold and never accepted from a caller, so an unrecognized id in `byMessage` answers with the empty result and its note rather than widening a read.
