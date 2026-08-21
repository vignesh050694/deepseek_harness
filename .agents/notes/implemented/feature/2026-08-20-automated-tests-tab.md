# Agent Note: Automated tests as a Chat tab, generated from the changes and run against the deployment

Status: implemented

## Problem

The adversarial review seam judges the code a Session produced by reading it. That catches a great deal, and it cannot catch the thing a reader most wants to know before shipping: whether the running application does what the acceptance criteria say. A reviewer that reads a diff can be confidently wrong about behavior; only running the application settles it.

Doing that by hand costs the reader the whole afternoon the harness was supposed to save. They have to write the cases from the criteria, wire them to wherever the application is deployed, run them, and then keep the screenshots and responses somewhere a second person can look at. Nothing in the harness held any part of that, so every story ended with the same manual ritual and no durable record of its outcome.

The two halves also fail differently and must not be collapsed. "The generator wrote no case for scenario 4" and "scenario 4's case failed" are opposite facts about the work, and a surface that reports them the same way is worse than no surface.

## Decision

**A capability seam with four roles, modelled on the review seam.** `@deepseek-ai/dsh-test-run` is the Service Definition — the generator and per-kind runner registries, the durable suite-and-run history, and the `testRuns.list/generate/run` Remote face. `@deepseek-ai/dsh-test-generator-subagent` writes the cases, `@deepseek-ai/dsh-test-runner-playwright` executes the frontend ones, and `@deepseek-ai/dsh-client-ui-tests` is the tab. A deployment chooses its frameworks independently of whether it stores runs at all, which is what makes these four packages rather than one.

**The suite and the run are separate durable facts.** One row per Session holds the suite — what the deployment decided to check — and the runs executed against it. A case the newest run did not execute reads as not run, never as passing, so a suite that grew since the last run cannot report coverage the run never produced. This is the one modelling decision the whole surface rests on; folding results into the cases would have made "we added a case" and "the case passed" indistinguishable one read later.

**A run does not choose its own outcome.** Runners report per-case statuses; the seam derives the run's outcome from them, and the package's invariant companion asserts that agreement over the `test-run/settled` stream. The rule is the same one the review seam applies to verdicts, for the same reason: a component that both produces the evidence and grades it can grade itself wrong, and a run reporting `passed` while holding a failed case would tell a reader that broken work is releasable.

**A case nothing could execute is an `error`, never an omission.** A kind whose runner is absent produces one `error` result per case naming the gap. An absent result would read as a case nobody asked about, which is precisely how a deployment silently stops testing half its application.

**Execution goes through `ctx.shell`.** The runner never spawns a process of its own, so whichever executor the deployment composed applies — including `dsh-bash-sandbox`, which is how the story's confinement requirement is met without this package learning what a sandbox is. The suite is materialized into a harness-owned directory under the workspace and removed afterwards; nothing is written beside the project's committed tests, because a generated case is the seam's data and leaving it in the source tree would dirty a person's working copy for work they did not do.

**Screenshots go to `ctx.attachments`.** The store owns the bytes and answers for them over the session-authorized path the chat already uses for images; the durable row stores references only. That keeps one row bounded by the number of screenshots rather than by their size, and it is why the tab loads evidence through `ctx.conversation.resolveImage` rather than opening a second image path with its own object-URL lifetime to get wrong.

**The Playwright runner decides each case from the JSON report, not the exit code.** A nonzero exit is what a failing suite looks like. A run that produced no readable report is a different thing — Playwright never started, or died before writing one — and fails the whole run with the command's own output. "No tests ran" and "every test passed" must never look alike to a reader, which is also why a workspace that cannot resolve Playwright fails loudly instead of reporting zero cases. That output is read from the first lines of stderr, where a tool that never started says why, and otherwise from the last lines of stdout, where a tool that started and then failed puts its summary; one line from either end is routinely a package manager's notice about itself, which explains nothing.

**The seam resolves the file policy from the tested Session; runners pass it on.** The `sandboxPolicy` owner resolves a workspace-write root from the calling Session's cwd, and with no Session it names the Host's own directory instead. A runner materializing a suite into the tested workspace therefore has every write denied unless the request carries the Session's policy, which is what running the product against a real workspace showed. Resolution stays in the Service Definition, which holds the Agent; runners remain Session-free and hand what they are given to their filesystem and shell calls, the same split `tool-bash` follows.

**What a Playwright command needs from the machine is deployment configuration.** The runner's `env` states it. A confining executor allows writes only under the tested workspace and the platform temporary areas, so a `command` reaching Playwright through a package manager has to be pointed at a cache inside one of them; npm at its default under the user's home cannot write even its own log directory, and the shipped composition failed on that before Playwright started. The tested application's own addresses are applied after `env` and cannot be redirected by it.

**A Session is claimed before the first `await`, not by its durable record.** The in-progress row is written after the Session is inspected, so two calls racing to that point would both find nothing under way and both proceed — one generation overwriting the other's suite, or two runs recording themselves. An in-memory claim taken synchronously at the top of `generate` and `run` closes that window; the durable record still refuses a Session an exited host left mid-execution, and only that refusal names a run, because only that one is a run a reader can open.

**The seam answers for its own evidence.** A Session's attachment route authorizes by whether the id appears in that Session's log, and a test run is deliberately never logged, so every screenshot a run captures is unreadable through it — running the product showed exactly that, as `This screenshot could not be loaded` on every case. `testRuns.screenshot` asks the same question of the record that does own the evidence: does a stored run of THIS Session carry this id. It refuses with `evidence-not-found`, an authorization answer rather than a storage one, because the store may well hold those bytes for another Session. The bytes reach the browser as a `data:` URL; an object URL is smaller on the wire but puts a revocation lifetime in a panel that opens one image at a time and discards it with the row.

**Terminal color sequences are stripped where report strings are read.** Playwright writes its own colored output into the JSON report verbatim, and a browser renders those escapes as text: a failure arrives as `[2mexpect( [22m [31mlocator [39m`, with the escapes shown in the middle of every phrase. Stripping happens in the one helper that reads a string out of the report, so no field can be missed.

**Deployment policy and user policy are split.** Retention, bounds, and deadlines are `Config` in `cordis.yml`. Where the tests point and how the browser runs them is the `tests` settings namespace, registered by the Service Definition because it names the capability, not an implementation: one set of URLs and browser bounds that every registered runner obeys.

## Alternatives considered

**Store the generated test code in the workspace's own test tree.** Rejected. It makes the cases visible and committable, which is genuinely attractive, and it puts harness-generated files into a person's working copy where a regeneration silently rewrites them and `git status` blames the person for it. The sidecar is authoritative and the suite is materialized only for the seconds a run takes; an explicit export verb can be added later without moving the source of truth.

**Have the runner spawn Playwright directly.** Rejected. It works on the operator's machine and nowhere else: a sandboxed or remote workspace is exactly where a person most wants tests confined, and a runner owning its own child process bypasses every executor the deployment composed to arrange that.

**Report the run's outcome from the runner.** Rejected on the same rule the review seam's verdict follows. The runner is the component with an interest in its own run looking clean.

**Give generation a progress channel like a run has.** Rejected. A generation writes no durable record, so a stage would have nowhere to live and no reader could open it; the caller's own in-flight state is what says a generation is working. The `TestProgressStage` vocabulary carries only the three stages an execution actually reaches.

**Reuse the review subagent's `readToolActivity` for generation progress.** Rejected with the above. Importing it would have coupled the testing seam to the review seam for a helper neither owns, to serve a channel that turned out not to exist.

**Emit a session event when a run settles.** Rejected. A test run is a judgement about a Session, and routing it through that Session's log would make it model-visible by construction and part of the history it is judging — the same reasoning that keeps reviews out of the log.

**Fold each generated file's extra `test()` calls away and report only the first.** Rejected. A model writes more than one `test()` per file often enough that dropping the extras would report a pass for assertions nobody ran. A case fails if any of its specs did.

## Consequences

A reader on any Session that changed files can generate a suite from those changes, run it against the configured deployment, and see `✅ 12 passed, ❌ 2 failed, ⏭️ 1 skipped` with each failing case's message in its row and its screenshots, HTTP exchanges, logs, and stack one click away. The whole run is durable and survives a host restart as a visible attempt rather than disappearing.

No acceptance criteria reach the generator from any shipped surface. Nothing durably links a Session to the story it was developed for — the Develop flow seeds a fresh session with a prompt and records nothing — so the generator judges the changes on their own terms and each case's `criterion` is what the generator wrote for itself. This is the single largest gap against the story, and closing it is a change to `dsh-user-story` rather than to this seam.

A stored suite cannot be edited, and a regeneration replaces it wholesale. The `authored` case origin exists for the write that would fix this and nothing produces it yet, so a person who wants to correct a generated case currently cannot.

A frontend case captures no HTTP exchanges. Playwright can observe network traffic, but only through a fixture injected into every generated case, which would make the generated code depend on the runner package — the evidence type carries `exchanges` for the backend runner that reads them from a JUnit-adjacent artifact instead.

The shipped web composition points npm's cache at a path under `/tmp`. That is the writable area a confining executor grants, and it is stated in `cordis.patch.yml` rather than assumed by the runner, so a deployment whose `command` needs nothing from the machine sets nothing.

Running a generated suite against a real application is what taught the generator brief the rules it was missing, and the counts are the argument. Of seventeen cases, **17** wrote `process.env.DSH_TEST_APP_URL || 'http://localhost:3000'` — a fallback that aims the whole suite at whatever answers that port, directly against an instruction the brief already carried. **12** awaited `page.waitForURL('**/')`, a pattern matching every URL the application has, so it resolved whether or not the navigation under test happened; only **2** asserted a route with `toHaveURL`. **7** used a bare `getByText` substring, and four of those failed Playwright's strict mode against pages that were rendering correctly — `getByText(/users/i)` matches a nav link, a heading, and a status line at once. **2** reached for `.first()` to paper over that ambiguity, which picks one of several matches and cannot report that it picked the wrong one. **1** slept on `page.waitForTimeout(2000)`. And one invented an account nobody seeded, hanging on a login that never succeeded until its own thirty-second timeout.

None of those is a judgement call the model should be making per case, so the frontend kind brief now states all four as rules, and the persona carries the three that are framework-independent: fixture values come from something the project states, the assertion checks what the case is named after (a negative assertion most of all, since "not visible" is equally true when the page never loaded), and a case that writes data stays repeatable. The brief also says outright that cases share no setup — each runs as its own file — so nothing tries to import a helper that cannot exist.

Nothing verifies that generated code runs before it is stored. A case that fails to parse is discovered when the runner executes it, where the run's suite-level errors become that case's `error` explanation.

Cleanup runs `cleanupCommand` through the shell, POSIX `rm -rf` by default. A deployment whose executor cannot run it accumulates materialized suites under `workDirectory`, and the sweep failure is deliberately not reported: the results are already complete, and failing a run over a directory would cost the reader the answer they came for.

`scripts/gen-doc-graphs.ts` refused to render with four services unclassified — `testRuns` and the three (`projectInfo`, `projectMemory`, `workspaceFileExplorer`) that arrived unclassified in the working tree ahead of this change. All four are classified here so the generated graphs render; the three that are not this change's own are mechanical entries read from their packages' own READMEs and belong to whoever lands those features.

`verify-built-package-invariants` fails for both new packages, and neither failure is this change's to fix. `dsh-test-run` fails exactly as `dsh-adversarial-review` already does on this branch: tsdown extracts the module its `index.js` and `invariant.js` share into a hash-named `lib/<name>-<hash>.js` chunk that no `files` entry can name literally. `dsh-client-ui-tests` fails because `build:lib:client` cannot complete at all here — the `SessionStore`/`ISessions` clash documented in the review-progress note breaks the client program before any bundle is emitted.

`packages/README.md` was exactly at its 1006-word ceiling, so listing the new `testing/` group required raising it to 1020. The index must name every group; there was nothing to condense that would not have removed a group's description.
