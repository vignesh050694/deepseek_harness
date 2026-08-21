# dsh-client-ui-tests

The **Tests** tab: the browser surface over [`@deepseek-ai/dsh-test-run`](../../testing/test-run). It registers the `tests` entry (order 17) on the `conversation.view` list slot, beside the review panel. `@deepseek-ai/dsh-api-remotes` mounts the generated `testRuns` contribution, so the plugin calls `ctx.remote.testRuns` and never touches the transport.

## What the panel shows

The Session's generated suite, one row per case, each carrying the newest run's verdict for it. A run's header reports the status, the outcome, and the counts a reader scans first — `✅ 12 passed, ❌ 2 failed, ⏭️ 1 skipped` — with the total duration beside them. An errored case is counted among the failures rather than in a category of its own: a case that never ran is not a case that passed.

**A case the newest run did not execute reads as not run, never as passing.** A suite that grew since the last run would otherwise report coverage the run never produced.

**A failing case shows its message in the row.** A reader looking at a red case needs the assertion that failed before they need anything else, so the message is not behind the expand control.

Expanding a case reveals what it checks, the acceptance-criteria scenario it covers, and everything the executor captured: the screenshots in capture order, each HTTP exchange with its status and body, the console and executor logs, the failure's stack, and the browser it ran in. A screenshot that cannot be loaded reports itself as broken and leaves the case's own status alone — the case's result is not in doubt because an image is missing.

While a run is under way the panel re-reads the suite on an interval and renders the progress the host publishes, because a run is not a Session event and reaches no push channel the chat already has. A run the panel already holds settled wins over an in-progress copy from a read that overlapped the settlement.

Each business failure has its own copy, because "no runner configured", "nothing changed to test", "generate a suite first", and "this session has no working directory" are four different things for a reader to do next.

## Screenshots

Screenshot bytes come from `testRuns.screenshot`, not from the Session's own attachment route. That route authorizes by whether an id appears in the Session's log, and a test run is deliberately never logged, so every screenshot a run captured is unreadable through it; the seam that stored the evidence is the one that can say a reader of this Session is entitled to it.

The bytes arrive base64 and become a `data:` URL. An object URL would be smaller on the wire but would put a revocation lifetime in this panel, and an evidence image is opened one at a time and discarded with the row.

## Model Experience

None, as the plugin registers a view tab and reads a Host sidecar; it contributes no tool, prompt section, or Session event, and the child agent that writes the cases belongs to [`dsh-test-generator-subagent`](../../testing/test-generator-subagent), which documents its own.

#### KV Cache effect

Independent. Opening the tab, generating a suite, and running it do not touch the tested Session's model request prefix and cannot invalidate an otherwise reusable provider cache entry.

## Known Limitations and Deferred Work

- **Progress is polled, not pushed** — a run is not a Session event, so it reaches no push channel the chat already has. Progress can lag by up to one 1.5-second interval, and a run whose Host process exited shows none at all.
- **No acceptance criteria reach the generator** — nothing durably links a Session to the story it was developed for, so the panel passes none and the generator judges the changes on their own terms. The `criterion` field each case carries is whatever the generator wrote for itself.
- **The suite cannot be edited here** — a generated case cannot be corrected, added to, deleted, or reordered from the panel, because the seam exposes no write for one case.
- **Only the newest run is shown** — the run history is read and counted, and selecting an earlier run or comparing two runs is not built, though the seam already returns the data both need.
- **No coverage report** — which acceptance criteria a suite leaves uncovered is not shown, because the seam derives nothing from the stored `criterion` values yet.
- **Test code is not displayed** — each case's source is read from the seam and never rendered, so a reader who disagrees with a result cannot see what the case actually asserted.
- **Evidence renders inline, not in a lightbox** — a screenshot is bounded to the case row's width, and the panel offers no full-size preview of its own.
