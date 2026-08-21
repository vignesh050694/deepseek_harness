# Agent Note: Live review progress and handing a finding back as work

Status: implemented

## Problem

Live testing of the adversarial review seam exposed two gaps that the package tests could not, because both are about what happens between the calls rather than what a call returns.

An examination takes minutes. The panel showed "Reviewing…" for the whole of it and nothing else — no signal that the reviewer had started, was reading anything, or was close to done. Confirming a run was alive meant reading the durable JSON store by hand. A reader with no such option has to decide between waiting on a static label and assuming the host hung.

And the review ended as advice. A run surfaced a real SQL `LIKE` injection and a real Alembic autogenerate miss; the reader's only options were to acknowledge, mark fixed, or ignore them. Acting on a finding meant retyping it into the chat. The seam produced the most valuable thing it could and then made the reader carry it across by hand.

Neither is fixable by making the reviewer better. The first is missing observation, the second is a missing verb.

## Decision

**Progress is reported by the reviewer and held in memory by the seam.** `AdversarialReviewerRequest` gains a `report` callback; `AdversarialReview` gains `progress`, non-null only while a run is under way in the process producing it. The seam keeps the latest report per run in a `Map`, drops it before committing the settled record, and refuses a report for a run it no longer holds.

It is deliberately not durable. Writing a stage per tool call would put dozens of writes into the row for a fact whose whole value expires in seconds, and a durable stage outlives the process that could still advance it — the exact record that already misleads readers as an orphaned `in-progress` run. Keeping it in memory makes "no progress on an in-progress run" mean one true thing: nobody in this process is working on it.

**The provider derives progress from the child's own session log.** `ctx.on('session/event')`, filtered to the child's id: `step/start` is `thinking`, `tool/call` is `examining` with the tool and its target, and distinct `file_path` arguments count the files opened. The reading is one-way. Nothing about it feeds the child, so the three independence mechanisms are untouched — but it is worth stating, because "the reviewer plugin now listens to a session log" is exactly the shape of change that could have broken them.

Three stages, each mapped to an event that actually occurs. A `summarizing` stage was considered and dropped: no event marks the child composing its answer, so it would have been a guess presented as an observation.

**The panel polls, because a review has no push channel.** A review is not a Session event by design, so it rides none of the streams the chat already has. While any run is in-progress — this panel's or another surface's — the panel re-reads `list` every 1.5 seconds and stops when none is. A run the panel already holds settled wins over an in-progress copy of the same run, since a run only ever moves one way and out-of-order HTTP responses otherwise show a finished review as still running.

**Fix with Agent is a client-only verb over `conversation.send`.** The finding becomes an ordinary queued turn in the reviewed Session's own conversation, addressed through that Session's Agent scope. The prompt names the location, severity, category, defect, and recommendation, and instructs the agent to explain its disagreement rather than change code it believes is correct.

Delivery records the finding as `acknowledged` with a note saying it was sent. That is the strongest claim the panel can make: the prompt was accepted. Whether the defect is gone is the agent's answer to give and the reader's to accept, and a `fixed` state written on hand-off would assert both.

## Alternatives considered

**Persist progress on the run.** Rejected. It multiplies writes to a durable row for a fact that expires in seconds, and leaves a stale stage on a run no process is advancing — indistinguishable from live work, which is the failure mode that already makes an orphaned `in-progress` record misleading.

**Push progress through a Session event.** Rejected, and it would have been the easiest transport. A review is kept out of the Session log so the chat stays about the work; routing its progress through the log would make judgements about a Session part of that Session's own history, model-visible by construction.

**Have the seam count files by parsing tool arguments.** Rejected. The Service Definition would have to know which tools read files and what their arguments are called — deployment-varying knowledge belonging to whichever provider chose those tools.

**Record `fixed` when the prompt is delivered.** Rejected. It asserts an outcome from an intent, and a reader scanning for open findings would not see one whose repair failed.

**Send the fix prompt from the Host.** Rejected. `conversation.send` is a client-side scope-addressed verb over the same channel the composer uses; a Host path would need a second way to deliver a user turn and a second set of rules for when it may.

## Consequences

A run under way names its stage, the tool call it is running, and how many files it has opened, refreshed about once a second and a half. A reader can hand any open finding to the coding agent in one click and see it recorded as sent.

Progress does not survive the process that produced it. A second Host reading the same storage root, or the same Host after a restart, sees an `in-progress` run carrying no activity — which is accurate, since neither is examining anything.

The listener is installed after `start` resolves, the first point the child's id exists. A child that produced a tool call before then would have it missed; none can, because publication precedes the first model round-trip. A remote run publishes no local session under its id and reports nothing past `preparing`.

Nothing follows a queued repair. The panel knows the prompt was accepted, not what became of it; the finding stays `acknowledged` until a reader marks it fixed, and a second review is the only thing that says whether the defect is gone. Delta review — matching findings across runs to report what a fix actually resolved — is the natural next piece and is not built here.

`sendFix` reads `ctx.sessions` as `ISessions`, which does not typecheck in the merged client program: the host `SessionStore` augmentation reaches `ctx.sessions` there, and 52 of the 77 errors already on this branch are that same clash, `ui-commands` included. This change uses the idiom those packages use and inherits their error rather than working around a declaration bug it does not own.
