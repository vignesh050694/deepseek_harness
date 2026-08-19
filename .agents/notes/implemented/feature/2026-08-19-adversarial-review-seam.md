# Agent Note: Adversarial review as an independent capability seam

Status: implemented

## Problem

An agent that writes code is the worst available judge of it. It shares every assumption the code rests on, has already decided the approach is sound, and has the whole conversation that rationalized each choice sitting in its context. Asking it to review its own work returns agreement, not review.

The product needed a second opinion that is structurally incapable of that agreement: a judgement about the code produced in a Session, made by an agent with no part in producing it, presented apart from the conversation so the chat stays about the work while the critique stays about the result.

Nothing existing fits. `feedback/` records what a *person* thought about a message. `session-changeset` knows which files a Session changed but has no opinion about them. The subagent seam can start a child, but nothing said which children are allowed to see the parent conversation, and a delegation whose child inherits parent history would reproduce exactly the bias the surface exists to remove.

Three properties had to hold no matter how the prompt is worded, because a prompt is the one part a deployment can quietly weaken: the reviewer must not see the development agent's reasoning, must not be able to modify what it judges, and must not be able to report blocking defects while declaring the work acceptable.

## Decision

The capability is a seam split across three packages. `@deepseek-ai/dsh-adversarial-review` owns the Service Definition — the reviewer registry, the durable run history, and the `adversarialReview.list/run/annotate` Remote face. `@deepseek-ai/dsh-adversarial-review-subagent` owns the Service Provider that examines code. `@deepseek-ai/dsh-client-ui-review` owns the browser surface, a `conversation.view` tab at order 16 beside the file explorer's `explore`. A deployment chooses its reviewer independently of whether it stores reviews, and stores reviews independently of whether it shows them.

**Independence is a property of the seam, not of the prompt.** `AdversarialReviewerRequest` carries the folded changeset, the caller's acceptance criteria, and the review bounds. It carries no Session log, no message history, and no path to either — a provider that wanted the development agent's reasoning would have to be given a new field to get it. The shipped provider adds two further fences. It refuses a subagent provider whose `inheritsParentContext` is true, checked at review time rather than at load because a provider may register after the plugin applies. And it reaches the child through the subagent seam's `toolFilter`, which the tools registry applies as a scoped restriction: a tool outside `allowTools` is absent from the child's prompt *and* refuses to execute, so read-only access is enforced by the executor rather than requested in prose.

**The reviewer reports findings; the seam derives the verdict.** A `blocker` or `critical` finding makes the run `changes-requested`; everything else passes, including a run that found nothing. No reviewer chooses its own conclusion, so none can contradict its own evidence. The invariant companion asserts that agreement over the `adversarial-review/settled` stream, which is the one point a run becomes durable and visible.

**A review is not a Session event.** The chat log records what the development agent did; a review is a judgement *about* that log. Findings live in the `adversarial_reviews` storage domain, one lifecycle-fenced row per reviewed Session, following the `message-feedback` sidecar pattern including its `{createdAt, cwd}` identity fence. Nothing in this family reaches a model request for the reviewed Session, so the model-visible/logged rule is not engaged.

**Runs are durable before they start.** A run is written as `in-progress` before the reviewer is called, so a reader sees work under way and a host that dies mid-examination leaves the attempt visible rather than silently absent. It then settles exactly once as `completed`, `failed`, or `timeout`. The durable schema rejects every inconsistent combination: only a completed run carries a verdict, only a settled run carries an end time, only an unsuccessful one carries an explanation. A reviewer fault is recorded on the run rather than thrown at the caller — "the review failed" is part of a Session's review history, not an error the surface should swallow.

**Derived facts are derived.** Summary counts and category and severity breakdowns are computed on read, so a stored count can never disagree with the findings it counts.

`run` names its Session through the resolved agent rather than through the request, so the two cannot disagree. The Session's changeset is read through `ctx.sessionChangeset`, which already folds per-message file operations with their diffs — the reviewer needed exactly that and nothing was added to produce it.

The persona is fixed in source rather than exposed as config. Reviewer model, depth, categories, and severity threshold are all deployment choices; the instruction to be adversarial is not, because a deployment able to soften it could turn the surface into the agreement machine the story was written to prevent.

The story's suggested "find at least 3 issues before concluding the code is good" was deliberately not implemented. A quota makes a reviewer that found nothing invent something, and a fabricated blocker is worse than a missed one: it costs the reader their trust in every real finding beside it. The persona instructs skepticism and states that an invented finding is the worse error.

## Alternatives considered

**Fork the development Session for the reviewer.** Rejected, and it is what the story asked for. A fork seeds the child with the parent's completed turns, which hands the reviewer the entire chain of reasoning that produced the code — every rationalization it is supposed to test independently. `spawn` is the correct provider precisely because its children start empty. The shipped provider refuses a seeding provider rather than trusting composition to pick the right one.

**Let the reviewer return its own verdict.** Rejected. A reviewer that reports two blockers and concludes `PASS` would be self-contradictory, and nothing downstream could tell which half to believe. Deriving the verdict from severities makes the contradiction unrepresentable rather than merely detectable.

**Store findings as Session events.** Rejected. Review comments would become conversation-adjacent history, forks would inherit judgements about code they no longer contain, and every finding would become model-visible by construction — the opposite of keeping the chat about the work.

**Ask the reviewer not to modify files.** Rejected as the sole mechanism. Instruction-level restriction fails exactly when it matters, and the tools registry already offers real enforcement through scoped restriction. `allowTools` is deployment-owned so a composition's read-only claim is auditable in `cordis.yml`.

**One package for the whole feature.** Rejected. The reviewer, the storage, and the surface change for different reasons and belong to different planes — the browser half cannot import the host half at all — so the three-role seam split is the shape the repository already requires.

**Persist a summary alongside the findings.** Rejected. Two representations of one fact drift, and the drift surfaces as a dashboard whose headline count disagrees with the list beneath it.

## Consequences

The Review tab shows a verdict, a category breakdown, and severity-ranked findings a reader can acknowledge, mark fixed, or ignore, over runs the host settled. The reviewer cannot write files, cannot see the conversation, and cannot declare work acceptable while reporting blockers against it.

`retainRuns` bounds a Session's history and `maxFindings` bounds one run, so neither grows without limit. `timeoutMs` bounds one examination, and a reviewer that outruns it is recorded as `timeout` rather than left pending.

A host that dies mid-examination leaves a durable `in-progress` record that no later process settles. `already-running` then refuses new runs for that Session until the record ages out of `retainRuns`. Recovering such a record needs a sweep this change does not add.

Several story scenarios are storable and readable without being reachable. Per-message review scope exists in the seam and the schema, but no shipped surface narrows to one message. Acceptance criteria are accepted and passed to the reviewer, but nothing links a Session to a story, so the criteria arrive only when a caller supplies them. Review history is returned in full; the tab renders a completed-run count rather than a selectable list or a pass-rate trend.

Not built here, and named in the package READMEs: the auto-trigger on turn end, the Settings section over the deployment policy, the Explorer deep-link from a finding to its line, and "Fix with Agent". The Explorer deep-link in particular needs an entry point `dsh-client-ui-workspace-file-explorer` does not currently expose.

`reviewerModel` echoes configuration rather than observing the route the child actually used, so a run whose reviewer inherited the parent route records `null`.

A writing tool named in `allowTools` defeats the read-only guarantee. The list is trusted as deployment policy and is not checked against a registry of which tools mutate, because no such registry exists.
