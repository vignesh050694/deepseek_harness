# @deepseek-ai/dsh-test-run

Automated tests for the code a Session produced (`ctx.testRuns`): the durable suite its changes are checked by, and the runs that executed it. The package registers the generator and runner registries, stores one suite-and-run record per Session, and publishes the Host `testRuns.list/generate/run` Remote contract that the Tests tab reads.

This package owns the Service Definition role of the seam. [`@deepseek-ai/dsh-test-generator-subagent`](../test-generator-subagent) is the Service Provider that writes cases, [`@deepseek-ai/dsh-test-runner-playwright`](../test-runner-playwright) executes the frontend ones, and [`@deepseek-ai/dsh-client-ui-tests`](../../client/ui-tests) is the browser surface. A deployment chooses its frameworks independently of whether it stores runs at all, which is why the four are separate packages.

Public request, value, and failure types are exported from the package root and `@deepseek-ai/dsh-test-run/types`; [`src/types.ts`](src/types.ts) is their source.

## Two rules make a stored run trustworthy

**A run does not choose its own outcome.** A runner reports what each case did; this package derives the run's outcome from those statuses. Any `failed` or `error` case makes the run `failed`, and everything else passes — including a run whose cases were all skipped. The package's invariant companion asserts that agreement over the `test-run/settled` stream, so a run that concluded `passed` while holding a failed case fails loud rather than telling a reader that broken work is releasable.

**A run is durable before it starts.** The record is written as `in-progress` before any executor is called, so a reader sees work under way and a host that dies mid-execution leaves the attempt visible rather than silently absent. It then settles exactly once as `completed`, `failed`, or `timeout`.

Summary counts are derived on read from the stored results, so a count can never disagree with what it counts.

## Service contract

- `registerGenerator(generator)` contributes one generator under its own name; `config.generator` names which one runs.
- `registerRunner(runner)` contributes the runner for one `TestKind`. Exactly one runner executes a kind, so a second registration for a kind already taken throws rather than starting a fallback chain.
- `list(request)` returns the Session's suite and its runs, newest first, or `session-not-found`.
- `generate(agent, request)` writes a fresh suite over the Session's changes and stores it.
- `run(agent)` executes the stored suite and records what each case did.
- `list`, `generate`, and `run` are the same operations for a browser client, over the generated `testRuns` Remote namespace.

`generate` REPLACES the stored suite, because the caller asked for cases covering the work as it is now. A case whose kind no runner is registered for is dropped at generation rather than stored unrunnable.

`run` names its Session through the resolved agent rather than through a request, so the two cannot disagree. It refuses with `already-running` rather than starting a second concurrent operation, with `no-cases` when nothing has generated a suite, and with `no-workspace` when the Session's log records no working directory — there is then no directory to materialize a suite into or to run commands in.

A case whose kind has no runner at execution time is recorded as `error` with the reason, never omitted: the reader asked for that case to run, and an absent result would read as a case nobody asked about.

Each request carries the file policy resolved from the tested Session, when the composition mounts a policy owner. Resolving it here rather than in a runner is what puts the workspace-write boundary on the workspace under test: a policy resolved without a Session names the Host's own directory, and every write a runner makes into the tested workspace would be denied. Runners stay Session-free and pass what they are given to their filesystem and shell calls.

`screenshot` answers the bytes of one screenshot a run of this Session recorded. The seam answers for its own evidence because nothing else can: a Session's attachment route authorizes by whether the id appears in that Session's log, and a run is deliberately not logged. Authorization here asks the same question of the record that does own the evidence — does a stored run of THIS Session carry this id — and refuses with `evidence-not-found` otherwise, which is an authorization answer rather than a storage one: the store may well hold those bytes for another Session.

## Persistence

The service stores one row per tested Session in the `test_runs` storage domain through `ctx.storageDomain`. Each row carries the inspected Session header identity `{createdAt, cwd}`; a mismatch is treated as absence, which fences a reused `SessionId` whose header identity differs. A per-Session mutation queue encloses read, comparison, and whole-row write.

Screenshot **bytes** are not in the row. Evidence stores an [attachment reference](../../attachment/attachment/README.md) and the attachment store owns the object, which keeps one row bounded by the number of screenshots rather than by their size, and lets the browser load them over the session-authorized path the chat already uses for images.

`retainRuns` bounds a Session's history, `maxCases` bounds one generation, `maxEvidenceBytes` bounds one case's logs and one captured response body, and `generateTimeoutMs` and `runTimeoutMs` bound the two long operations. `runTimeoutMs` also travels to each runner as the request's `timeoutMs`, so a shell executor's own default command timeout cannot cap a suite below the budget the run was given.

A test run is not Session-log content and not a projection. It emits no session event and enters no model request for the tested Session.

## Progress

While an execution runs, a runner publishes what it is doing through the request's `report` callback, and the seam carries the latest report on the run as `progress`, with the finished-case count folded across runners so a reader watching a mixed suite sees one monotonic count. Progress is in-memory, is dropped when the run settles, and is absent from the durable row, so a settled run and a run left behind by an exited host both report none.

A generation publishes none. It writes no run record, so there is nowhere durable to hang a stage on, and the caller's own in-flight state is what says the generation is working.

## Configuration

`Config` is the deployment's half of test policy and lives in `cordis.yml`: `generator`, `generateTimeoutMs`, `runTimeoutMs`, `retainRuns`, `maxCases`, `maxEvidenceBytes`, and the `environment` composition layer.

`TEST_SETTINGS_NAMESPACE` (`tests`) is the user's half — where the tests point and how the browser runs them (`appUrl`, `apiBaseUrl`, `browser`, `headless`, `viewportWidth`, `viewportHeight`, `timeoutMs`, `workers`, `retries`). It is registered here rather than by a runner because it names the capability, not an implementation: a deployment composes one set of URLs and browser bounds that every registered runner obeys. The section resolves over the `environment` entry, and each operation reads the value in force when it starts.

## Model Experience

### Local test-run state

#### What the model sees

Nothing. `ctx.testRuns` registers no tool, prompt section, model-facing context, or Session event. The child agent a generator Service Provider starts is that provider's model-facing surface and is documented there.

#### Token effect

Zero. No suite, case, result, evidence, or failure from this package enters a model request. A Service Provider's own request to its generating child is documented in that provider's package.

#### KV Cache effect

Independent. Listing, generating, or running a suite does not touch the tested Session's model request prefix and cannot invalidate an otherwise reusable provider cache entry.

## Known Limitations and Deferred Work

- **No auto-trigger** — nothing in this package starts a generation or a run on its own; every operation comes from an explicit call. The Consumer that would run a suite when a story is delivered is deferred to its own package.
- **A generated suite is not editable here** — `generate` replaces the stored suite and no operation writes one case, so a person cannot yet correct a generated case, add one, or reorder the suite. The `authored` origin exists for that write and nothing produces it yet.
- **Regeneration discards hand-authored cases** — because `generate` replaces the suite wholesale, an `authored` case is lost with the rest of it; the seam reports no warning before the replacement.
- **No coverage projection** — the seam stores each case's `criterion` verbatim but derives nothing from it, so which acceptance criteria a suite leaves uncovered is not yet answerable from a read.
- **No run comparison** — two runs of one suite are stored and readable, and nothing derives which failures the newer one introduced.
- **Evidence is retained with its run** — evidence ages out only when `retainRuns` drops the run that holds it, and the attachment objects it references are not swept when that happens.
- **Progress does not survive the process** — `progress` lives in the memory of the Host running the execution. A second Host process reading the same storage root, or the same process after a restart, sees an `in-progress` run with no activity on it.
- **An interrupted run stays `in-progress`** — a host that dies mid-execution leaves a durable `in-progress` record that no later process settles, and `already-running` then refuses new operations for that Session until the record ages out of `retainRuns`.
- **Compare-and-set is single-process** — the per-Session queue serializes one service instance only; multiple Host processes writing one storage root can still lose updates because storage-domain exposes no cross-process conditional write.
- **No durable Session deletion cascade** — Session persistence has no deletion API, so the service retains rows for Sessions whose logs were removed out of band.
- **Trusted caller boundary** — `list`/`generate`/`run` carry no authenticated actor or audit identity. A deployment must expose the Host gateway only through its trusted or separately authenticated boundary until authorization and attribution are added.
