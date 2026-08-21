# Adversarial Review

[`@deepseek-ai/dsh-adversarial-review`](../../packages/review/adversarial-review) owns independent judgements about the code a Session produced. It is deliberately separate from [message feedback](feedback.md), which records what a person thought: a review is produced by an agent that had no part in the work, and is kept apart from the conversation it judges.

The seam has three roles. This package is the Service Definition — the reviewer registry, the durable run history, and the Host `adversarialReview.list/run/annotate` Remote contract. [`@deepseek-ai/dsh-adversarial-review-subagent`](../../packages/review/adversarial-review-subagent) is the Service Provider that examines code. [`@deepseek-ai/dsh-client-ui-review`](../../packages/client/ui-review) is the browser surface.

Source: [`packages/review/adversarial-review/src/types.ts`](../../packages/review/adversarial-review/src/types.ts)

## What makes the judgement independent

Three mechanisms carry it, and none of them is the prompt.

**The seam hands over the code, not the conversation.** A reviewer request carries the folded changeset, the caller's acceptance criteria, and the review bounds. It carries no Session log and no path to one, so the development agent's reasoning, tool calls, and intermediate messages cannot reach the agent judging them.

**The child cannot write.** The shipped provider refuses a subagent provider whose children inherit parent history, and reaches its child through the subagent seam's `toolFilter`. The tools registry applies that as a scoped restriction, so a tool outside the granted list is absent from the child's prompt *and* refuses to execute. Read-only access is enforced by the executor rather than requested in prose.

**The reviewer does not choose its own conclusion.** It reports findings; the Service Definition derives the verdict from their severities. Any `blocker` or `critical` finding makes a run `changes-requested`; everything else passes, including a run that found nothing. The package's invariant companion asserts that agreement over the `adversarial-review/settled` stream, so a run that concluded `pass` while holding a blocker fails loud rather than misleading a reader.

## Run lifecycle

A run is durable as `in-progress` before the reviewer is called, so a reader sees work under way and a host that dies mid-examination leaves the attempt visible rather than silently absent. It then settles exactly once as `completed`, `failed`, or `timeout`.

While the examination runs, the reviewer publishes what it is doing through the request's `report` callback, and the seam carries the latest report on the run as `progress`. The shipped provider derives it from the reviewing child's own session log: `preparing` before the child exists, `thinking` when a model step opens, `examining` naming the tool call and its target, and a count of the distinct files the child opened. The named activity survives into the following step, so a reader watching a long generation still sees the last file the reviewer opened. That reading is one-way and feeds nothing back into the child. Progress is in-memory, is dropped when the run settles, and is absent from the durable row, so a settled run and a run left behind by an exited host both report none.

The durable schema rejects every inconsistent combination: only a `completed` run carries a verdict, only a settled run carries an end time, and only a `failed` or `timeout` run carries a failure explanation. A reviewer fault is recorded on the run rather than raised to the caller — "the review failed" is part of a Session's review history.

Summary counts and the category and severity breakdowns are derived on read from the stored findings, so a count can never disagree with what it counts. Findings are ranked most severe first, keeping the reviewer's own order within one severity.

## Persistence

The service stores one row per reviewed Session in the `adversarial_reviews` storage domain through `ctx.storageDomain`. Each row carries the inspected Session header identity `{createdAt, cwd}`; a mismatch is treated as absence, which fences a reused `SessionId` whose header identity differs.

A review is not Session-log content and not a projection. It emits no session event, enters no model request for the reviewed Session, and triggers no telemetry handoff.

`retainRuns` bounds a Session's history, `maxFindings` bounds one run, `timeoutMs` bounds one examination, and `maxNoteBytes` bounds one reader note. A per-Session mutation queue encloses read, comparison, and whole-row write, so those guarantees cover concurrent calls in one Host process.

`run` names its Session through the resolved agent rather than through the request, so the two cannot disagree. It rejects with `already-running` rather than starting a second concurrent examination, and with `nothing-to-review` when the changeset records no file operation for the requested scope.

## Web surface

[`@deepseek-ai/dsh-client-ui-review`](../../packages/client/ui-review) registers the `review` entry (order 16) on the `conversation.view` list slot, beside the file explorer's `explore` tab. `@deepseek-ai/dsh-api-remotes` mounts the generated `adversarialReview` contribution, so the plugin calls `ctx.remote.adversarialReview` and never touches the transport.

The panel shows the newest run's status and verdict, a category breakdown, and the findings ranked most severe first. Each finding names its file and line range, or says `whole file` when the reviewer reported none. A reader can acknowledge, mark fixed, or ignore a finding; the decision writes straight through `adversarialReview.annotate` and never changes the reviewer's own text.

While a run is under way the panel re-reads the history on an interval and renders the activity the host publishes, because a review is not a Session event and reaches no push channel the chat already has. A run the panel already holds settled wins over an in-progress copy from a read that overlapped the settlement.

**Fix with Agent** hands one finding back to the coding agent as an ordinary queued turn in the reviewed Session's own conversation, through the scope-addressed `conversation.send`. The prompt carries the finding's location, severity, category, defect, and recommendation, and tells the agent the reviewer never saw the conversation and may be wrong. Delivery records the finding as `acknowledged` with a note saying it was sent — what is known then is that the reader acted on it, not that it is fixed.

Each business failure has its own copy, because "no reviewer configured", "nothing changed to review", and "a review is already running" are opposite instructions to a reader.

## Boundaries and limitations

- Nothing starts a review on its own. Every run comes from an explicit `run` call; the turn-end consumer that would trigger one after a file change is deferred.
- Progress lives in the memory of the Host running the examination, so a second Host process or the same one after a restart sees an `in-progress` run with no activity on it.
- Nothing follows a queued repair. The panel knows the prompt was accepted, not what the agent did about it; a second review is the only thing that says whether the finding is gone.
- `run` accepts a `messageId`, but no shipped surface narrows to one message, so per-message review history is storable and readable without being reachable.
- The seam has no link to a story or issue tracker and cannot fetch the criteria a change claims to satisfy; absent a caller-supplied value, the reviewer judges the diff on its own terms.
- A host that dies mid-examination leaves a durable `in-progress` record that no later process settles, and `already-running` then refuses new runs for that Session until the record ages out of `retainRuns`.
- The mutation queue is process-local. Storage-domain has no cross-process conditional write, so multiple Host writers to one storage root have no lost-update guarantee.
- Session persistence has no durable deletion API, so rows can remain for Sessions whose logs were removed out of band.
- The Host contract records no authenticated actor or audit identity and therefore assumes a trusted caller boundary. `annotate` records what was decided, never who decided it.
- Findings are shown as text. Deep-linking a finding into the `explore` tab needs an entry point that package does not currently expose.
- History is rendered as a completed-run count; selecting an earlier run and the pass-rate trend are not built, though the seam already returns the data they need.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — this section is byte-identical in both language sides of the page. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxadversarialreview--adversarialreviewservice"></a>

### `ctx.adversarialReview` — `AdversarialReviewService`

Storage-domain sidecar service over an independent reviewer. It reads Session history and never appends to a Session log or creates an Agent of its own; the reviewer it dispatches to owns any child agent it needs.

```ts cordis-catalog
/**
 * Contribute one reviewer under its own name. Registering a second reviewer
 * under a name already taken is a composition mistake, not a fallback.
 * @param reviewer - the Service Provider to register.
 * @returns the registration's disposer.
 */
registerReviewer(reviewer: AdversarialReviewer): () => void

/**
 * Read the review history belonging to the current persisted Session
 * lifecycle, newest run first. Runs left by a reused Session id are invisible.
 * @param request - the Session to inspect.
 * @returns the Session's runs or `session-not-found`.
 */
@Remote('list') async list(request: AdversarialReviewListRequest): Promise<AdversarialReviewListResult>

/**
 * Examine one Session's file changes with the configured reviewer and record
 * the outcome. The run is durable before the reviewer starts, so a reader
 * sees it as under way and a host restart leaves it visible rather than lost.
 * @param agent - the reviewed Session's agent, used as the reviewer's delegation parent.
 * @param request - what to review and the criteria it claims to satisfy.
 * @returns the settled run, or an explicit reason no run was started.
 */
@Remote('run') async run(agent: Agent, request: AdversarialReviewRunRequest): Promise<AdversarialReviewRunResult>

/**
 * Record what the reader decided about one finding. The finding's text is the
 * reviewer's and never changes; only the reader's state and note do.
 * @param request - the addressed finding and the decision to record.
 * @returns the updated finding, or an explicit business failure.
 */
@Remote('annotate') async annotate(request: AdversarialReviewAnnotateRequest): Promise<AdversarialReviewAnnotateResult>
```

Types: [Agent](core.md)

Source: [`packages/review/adversarial-review/src/index.ts:182`](../../packages/review/adversarial-review/src/index.ts)

<a id="adversarial-review-events"></a>

### `adversarial-review/*` events

<a id="adversarial-reviewsettled--emit"></a>

#### `adversarial-review/settled` — emit

One review run reached a terminal status and its record is durable. Emitted after the settled record is committed, so an observer that reads the history sees exactly what this payload carries.

```ts cordis-catalog
/**
 * One review run reached a terminal status and its record is durable.
 * Emitted after the settled record is committed, so an observer that reads
 * the history sees exactly what this payload carries.
 * @param review - the settled run, as `list` would project it.
 * @mode emit
 */
'adversarial-review/settled'(review: AdversarialReview): void
```

Source: [`packages/review/adversarial-review/src/index.ts:129`](../../packages/review/adversarial-review/src/index.ts)
<!-- END GENERATED cordis-surface -->
