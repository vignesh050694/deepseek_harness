# @deepseek-ai/dsh-adversarial-review

Independent, durable judgements about the code a Session produced, kept apart from the Session's own conversation. The package registers `ctx.adversarialReview`, persists one lifecycle-bound sidecar row per Session in storage-domain, and publishes the Host `adversarialReview.list`, `adversarialReview.run`, and `adversarialReview.annotate` unary Remote contract.

This package owns the Service Definition role of the adversarial-review capability seam: the reviewer registry, the durable run history, and the Remote face. The Service Provider that examines code (`@deepseek-ai/dsh-adversarial-review-subagent`) and the browser surface that presents findings (`@deepseek-ai/dsh-client-ui-review`) are separate packages, because a deployment chooses its reviewer independently of whether it stores reviews at all.

Public run, finding, request, and failure types are exported from the package root and `@deepseek-ai/dsh-adversarial-review/types`; [`src/types.ts`](src/types.ts) is their source. The ids this package owns are exported from `@deepseek-ai/dsh-adversarial-review/brand`.

## Configuration

| key | meaning |
|---|---|
| `reviewer` | Required registry name of the reviewer that examines code. A run with no such reviewer registered returns `no-reviewer` rather than falling back. |
| `timeoutMs` | Required positive safe integer: whole-millisecond deadline for one examination. |
| `maxFindings` | Required positive safe integer: findings retained from one examination, most severe first. |
| `retainRuns` | Required positive safe integer: runs retained per Session; older runs are dropped once exceeded. |
| `maxNoteBytes` | Required positive safe integer: maximum UTF-8 byte length of one reader note. |
| `depth` | Required `quick` \| `standard` \| `deep`: how thoroughly the reviewer works. |
| `categories` | Required non-empty list over `bug`, `security`, `design`, `test`, `quality`. A finding outside them is dropped. |
| `minSeverity` | Required `blocker` \| `critical` \| `major` \| `minor`: the least severe level retained. |

```yaml
- id: adversarial-review
  name: '@deepseek-ai/dsh-adversarial-review'
  config:
    reviewer: subagent
    timeoutMs: 300000
    maxFindings: 50
    retainRuns: 20
    maxNoteBytes: 4096
    depth: standard
    categories: [bug, security, design, test, quality]
    minSeverity: minor
```

The service injects `storageDomain`, `sessionPersistence`, `sessions`, and `sessionChangeset`. Its durable domain is `adversarial_reviews`, with one `sessions` table row per `SessionId`.

## What independence means here

The seam hands a reviewer the folded changeset, the acceptance criteria the caller supplied, and the review bounds. It does not hand over the development agent's reasoning, tool calls, or intermediate messages, and no path exists from those into a reviewer request. A reviewer that needs more context reads the workspace itself under whatever restrictions its own package applies.

A review is deliberately not a Session event. The chat log records what the development agent did; a review is a judgement about that log, so findings live in this package's sidecar and never enter a model request from here.

## Data, lifecycle, and durability

`AdversarialReview` contains `reviewId`, `sessionId`, the reviewed `messageId` or `null`, `status`, `verdict`, `startedAt`/`endedAt`, the `reviewer` name and `reviewerModel` that produced it, a `failure` explanation, live `progress`, its `comments`, and a derived `summary`.

A run is durable as `in-progress` before the reviewer starts, so a reader sees it as under way and a host restart leaves it visible rather than lost. It then settles exactly once as `completed`, `failed`, or `timeout`. Only a `completed` run carries a verdict; only `failed` and `timeout` carry a failure explanation; only a settled run carries an end time. The durable schema rejects any other combination.

The verdict is derived from the findings, not chosen by the reviewer: any `blocker` or `critical` finding makes the run `changes-requested`, and everything else passes, including a run that found nothing. A reviewer therefore cannot report blockers and declare the work acceptable in the same breath. The package's invariant companion asserts this agreement over the `adversarial-review/settled` stream.

`progress` reports what a reviewer is doing while a run is under way: a `preparing`/`thinking`/`examining` stage, the activity the reviewer named, and how many workspace files it has opened. A reviewer publishes it through the `report` callback on its request. It is held in memory, not in the durable row, and it is dropped when the run settles, so a settled run and a run left behind by an exited host both carry `null`. A reviewer that reports nothing is not degraded — the durable `in-progress` status is the fact a reader needs.

Summary counts are derived on read from the stored findings rather than stored beside them, so a count can never disagree with what it counts.

Findings are ranked most severe first on read, keeping the reviewer's own order within one severity. Each stored finding carries the reader's `state` and `note`; the reviewer's own text never changes after the run settles.

Each stored row carries the inspected Session header identity `{createdAt, cwd}`. A mismatch is treated as absence, fencing a reused `SessionId` whose header identity differs.

## Service and Host Remote contract

The three `AdversarialReviewService` methods are published by `TypertRemoteService` and `@Remote`; the Host endpoint names are `adversarialReview.list`, `adversarialReview.run`, and `adversarialReview.annotate`. Every method returns a discriminated business union: `{ ok: true, value }` or `{ ok: false, error }`. Storage and reviewer-infrastructure failures are recorded on the run rather than mislabeled as business errors — "the review failed" is part of a Session's review history.

| Method | Request | Success `value` | Rejected `error.code` |
|---|---|---|---|
| `list` | `AdversarialReviewListRequest { sessionId }` | `AdversarialReviewListValue { reviews }` | `session-not-found` |
| `run` | agent identity + `AdversarialReviewRunRequest { messageId, acceptanceCriteria }` | the settled `AdversarialReview` | `session-not-found`, `no-reviewer`, `already-running`, `nothing-to-review` |
| `annotate` | `AdversarialReviewAnnotateRequest { sessionId, reviewId, commentId, state, note }` | updated `AdversarialReviewComment` | `session-not-found`, `review-not-found`, `comment-not-found`, `note-too-large` |

`run` names its Session through the resolved agent rather than in the request, so the two can never disagree. It rejects with `already-running` rather than starting a second concurrent examination of one Session, and with `nothing-to-review` when the changeset records no file operation for the requested scope.

`registerReviewer(reviewer)` contributes one Service Provider under its own name and returns the registration's disposer. A second registration under a name already taken throws: composing two reviewers under one name is a mistake, not a fallback.

## Model Experience

### Local adversarial-review state

#### What the model sees

Nothing. `ctx.adversarialReview` registers no tool, prompt section, model-facing context, or Session event. The reviewing child agent a Service Provider starts is that provider's model-facing surface and is documented there.

#### Token effect

Zero. No run, finding, verdict, or failure from this package enters a model request. A Service Provider's own request to its reviewing child is documented in that provider's package.

#### KV Cache effect

Independent. Listing, running, or annotating a review does not touch the reviewed Session's model request prefix and cannot invalidate an otherwise reusable provider cache entry.

## Known Limitations and Deferred Work

- **No auto-trigger** — nothing in this package starts a review on its own; every run comes from an explicit `run` call. The turn-end Consumer that would start one after a file change is deferred to its own package.
- **Whole-Session scope only in practice** — `run` accepts a `messageId`, but no shipped caller narrows to one message, so per-message review history is storable and readable without being reachable from a surface yet.
- **Acceptance criteria are caller-supplied** — the seam has no link to a story or issue tracker and cannot fetch the criteria a change claims to satisfy; a caller that does not pass them leaves the reviewer judging the diff on its own terms.
- **Compare-and-set is single-process** — the per-Session queue serializes one service instance only; multiple Host processes writing one storage root can still lose updates because storage-domain exposes no cross-process conditional write.
- **Progress does not survive the process** — `progress` lives in the memory of the Host running the examination. A second Host process reading the same storage root, or the same process after a restart, sees an `in-progress` run with no activity on it.
- **An interrupted run stays `in-progress`** — a host that dies mid-examination leaves a durable `in-progress` record that no later process settles, and `already-running` then refuses new runs for that Session until the record ages out of `retainRuns`.
- **No durable Session deletion cascade** — Session persistence has no deletion API, so the service retains rows for Sessions whose logs were removed out of band.
- **Trusted caller boundary** — `list`/`run`/`annotate` carry no authenticated actor or audit identity. A deployment must expose the Host gateway only through its trusted or separately authenticated boundary until authorization and attribution are added.
- **Reader decisions carry no actor** — `annotate` records what was decided, never who decided it, so a shared deployment cannot attribute an acknowledged or ignored finding.
