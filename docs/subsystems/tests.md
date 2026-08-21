# Automated Tests

[`@deepseek-ai/dsh-test-run`](../../packages/testing/test-run) owns the tests a Session's changes are checked by and the runs that executed them. It is deliberately separate from [adversarial review](review.md), which judges the code as text: a review says what looks wrong, a test run says what the deployed application actually did, with the screenshots, responses, and logs to show for it.

The seam has four roles. This package is the Service Definition — the generator and runner registries, the durable suite-and-run history, and the Host `testRuns.list/generate/run` Remote contract. [`@deepseek-ai/dsh-test-generator-subagent`](../../packages/testing/test-generator-subagent) is the Service Provider that writes cases. [`@deepseek-ai/dsh-test-runner-playwright`](../../packages/testing/test-runner-playwright) is the Service Provider that executes the frontend ones. [`@deepseek-ai/dsh-client-ui-tests`](../../packages/client/ui-tests) is the browser surface.

A second seam sits under it. [`@deepseek-ai/dsh-test-target`](../../packages/testing/test-target) owns the tested application's lifecycle for the length of one run, and [`@deepseek-ai/dsh-test-target-deployment`](../../packages/testing/test-target-deployment) starts one from the steps its workspace already states.

Source: [`packages/testing/test-run/src/types.ts`](../../packages/testing/test-run/src/types.ts)

## The suite and the run are separate facts

A **suite** is what the deployment decided to check: one durable list of cases per Session, each naming the acceptance-criteria scenario it covers, the framework its kind implies, its complete source, and what it treats as a pass. A **run** is one observation of the application against that suite.

Keeping them apart is what lets the surface be honest about coverage. A case the newest run did not execute is reported as not run, never as passing, so a suite that grew since the last run cannot read as covered.

`generate` replaces the stored suite, because the caller asked for cases covering the work as it is now. A case whose kind no runner is registered for is dropped at generation rather than stored unrunnable, so a deployment that composes one runner does not accumulate cases it can never execute.

## What makes a stored run trustworthy

**A run does not choose its own outcome.** A runner reports what each case did; the Service Definition derives the outcome from those statuses. Any `failed` or `error` case makes a run `failed`, and everything else passes — including a run whose cases were all skipped. The package's invariant companion asserts that agreement over the `test-run/settled` stream, so a run that concluded `passed` while holding a failed case fails loud rather than telling a reader that broken work is releasable.

**A run is durable before it starts.** The record is written as `in-progress` before any executor is called, so a reader sees work under way and a host that dies mid-execution leaves the attempt visible rather than silently absent. It then settles exactly once as `completed`, `failed`, or `timeout`.

**A case nothing could execute says so.** A kind whose runner is absent at execution time produces an `error` result per case naming the gap, never a missing one: the reader asked for that case to run, and an absent result would read as a case nobody asked about.

Summary counts are derived on read from the stored results, so a count can never disagree with what it counts.

## Independence of the generated suite

The generator's independence rests on the same three mechanisms the reviewer's does, and none of them is the prompt.

**The seam hands over the code, not the conversation.** A generation request carries the folded changeset, the caller's acceptance criteria, the kinds a runner exists for, and where the application answers. It carries no Session log and no path to one, so the development agent's reasoning cannot decide what the tests assert.

**The child cannot write.** The shipped provider refuses a subagent provider whose children inherit parent history, and reaches its child through the subagent seam's `toolFilter`. A tool outside the granted list is absent from the child's prompt *and* refuses to execute.

**The persona is fixed.** It instructs the child to write tests that would catch the code being wrong and to omit a scenario it cannot test rather than write a case that asserts nothing. A deployment able to soften that could quietly produce a suite that reports coverage which does not exist. It also requires every credential and fixture value to come from something the project states, requires the assertion to check what the case is named after, and requires a case that writes data to stay repeatable.

Independence keeps a suite from echoing the implementation; it does not keep a case from reporting on itself. A separate set of rules travels with each kind in the brief, and each was written after watching a generated suite fail for a reason that had nothing to do with the software under test: no fallback base URL, one element per locator and no `.first()`, `expect(page).toHaveURL(...)` rather than `page.waitForURL('**/')`, and no `page.waitForTimeout(...)`. The [package README](../../packages/testing/test-generator-subagent/README.md) states them and why.

## Executing a suite

A runner materializes the suite into a harness-owned directory under the workspace, executes it, collects the evidence, and removes what it materialized. Nothing is written beside the project's committed tests: a generated case is the seam's data, and leaving it in the source tree would dirty a person's working copy for work they did not do.

Execution goes through [`ctx.shell`](shell.md) rather than through a child process of a runner's own, so whichever executor the deployment composed applies — including the sandboxing one, which is how a confined run is achieved without a runner knowing what a sandbox is. The generated cases read their targets from `DSH_TEST_APP_URL` and `DSH_TEST_API_URL`, which the runner puts into the command's environment, so one case runs against another deployment unchanged.

Each foreground command carries the run's own `runTimeoutMs` as its timeout. A shell executor applies its own default to a call that names none — two minutes in the shipped one — and a suite killed at that mark leaves no report, so the run would be recorded as "the executor wrote nothing" instead of as the deadline it actually hit. The abort signal remains the authority; the timeout only stops a lower default from cutting in first.

The Playwright runner decides each case from the JSON report rather than the exit code — a nonzero exit is what a failing suite looks like — and fails the whole run when no readable report was produced. "No tests ran" and "every test passed" must never look alike to a reader, which is also why a workspace that cannot resolve Playwright fails loudly instead of reporting zero cases.

## Bringing the application up

A suite runs against a deployed application, so a run started while nothing is listening reports every case as a connection failure — which reads as broken software rather than as an application nobody started. `ctx.testTarget` is what prevents that reading.

Before it dispatches anything, a run asks the seam to guarantee the addresses its environment names: `appUrl` always, and `apiBaseUrl` when the project states one. The seam requests each address once. Everything that answers is left exactly as it is. Anything that does not is handed to the single registered Service Provider, which starts it; the seam then polls until every address answers, and the run proceeds.

**A lease stops only what it started.** That is the rule that makes the Run Tests button safe to press on a machine somebody is working on: a dev server already running in another terminal is recorded as already serving and survives the run untouched, while everything the run brought up is stopped when it releases the lease in its `finally`. A run whose suite threw still takes down what it started.

The lease is taken inside the run's deadline, so a start that hangs settles the run as `timeout` rather than holding the caller. A start that cannot happen at all — no provider registered for an address that is down, a workspace that states no start step, a service that stopped before answering — settles the run as `failed` with that reason and the failing command's own output, and no case is executed.

A start command that exits `0` is not a stopped service. Launching detached is ordinary — `docker compose up -d` returns as soon as its containers are up — so only a nonzero exit or a kill ends the wait early. The consequence is that a detached launcher is also not stopped afterwards: a lease can only stop a process tree it still holds.

Any HTTP response counts as answering. A probe that demanded a `200` would refuse to test an application whose landing route legitimately answers `302`, `401`, or `404`, and nothing in the harness can know which of those a project considers healthy.

The shipped provider invents no command. It reads the workspace's own [deployment configuration](../../packages/workspace/project-deployment/README.md) — the ordered steps the Deployment surface shows and lets a person correct — runs the kinds the composition selected, and launches each `start` step through `ctx.shell` with the workspace's stored environment variables. A `start` step is left running and becomes what the lease stops; every other kind must exit successfully first, because the steps are ordered precisely because each depends on the one before it. A workspace that states no start step is refused with that fact and told where to write one.

Composing no lifecycle owner is a supported deployment: `ctx.testTarget` is read optionally, and a Host without it runs against whatever is already listening, exactly as before.

## Evidence

Each executed case carries what the executor observed: screenshots in capture order, the HTTP exchanges it made, the console and executor logs, the failure's stack, and the browser it ran in. Logs and response bodies are bounded to `maxEvidenceBytes`, keeping the tail, because a failing case's last lines carry the assertion that failed while its first lines carry setup noise.

Screenshot **bytes** are not in the durable row. Evidence stores an [attachment reference](attachment.md) and the attachment store owns the object, which keeps one row bounded by the number of screenshots rather than by their size, and lets the browser load them over the session-authorized path the chat already uses for images.

## Persistence

The service stores one row per tested Session in the `test_runs` storage domain through `ctx.storageDomain`. Each row carries the inspected Session header identity `{createdAt, cwd}`; a mismatch is treated as absence, which fences a reused `SessionId` whose header identity differs.

A test run is not Session-log content and not a projection. It emits no session event and enters no model request for the tested Session.

`retainRuns` bounds a Session's history, `maxCases` bounds one generation, `maxEvidenceBytes` bounds one case's logs and one captured response body, and `generateTimeoutMs` and `runTimeoutMs` bound the two long operations. A per-Session mutation queue encloses read, comparison, and whole-row write, so those guarantees cover concurrent calls in one Host process.

`run` names its Session through the resolved agent rather than through a request, so the two cannot disagree. It refuses with `already-running` rather than starting a second concurrent operation, with `no-cases` when nothing has generated a suite, and with `no-workspace` when the Session's log records no working directory.

## Configuration

`Config` is the deployment's half of test policy and lives in `cordis.yml`. The `tests` settings namespace is the user's half — `appUrl`, `apiBaseUrl`, `browser`, `headless`, `viewportWidth`, `viewportHeight`, `timeoutMs`, `workers`, `retries` — registered by the Service Definition because it names the capability, not an implementation: a deployment composes one set of URLs and browser bounds that every registered runner obeys. The section resolves over the `environment` entry, and each operation reads the value in force when it starts.

## Web surface

[`@deepseek-ai/dsh-client-ui-tests`](../../packages/client/ui-tests) registers the `tests` entry (order 17) on the `conversation.view` list slot, beside the review panel. `@deepseek-ai/dsh-api-remotes` mounts the generated `testRuns` contribution, so the plugin calls `ctx.remote.testRuns` and never touches the transport.

The panel shows the suite, the newest run's counts and outcome, and each case's verdict with its duration. A failing case shows its message in the row rather than behind the expand control, because a reader looking at a red case needs the assertion that failed first. Expanding a case reveals what it checks, the criterion it covers, and its evidence.

While a run is under way the panel re-reads the suite on an interval and renders the progress the host publishes, because a run is not a Session event and reaches no push channel the chat already has. A run the panel already holds settled wins over an in-progress copy from a read that overlapped the settlement.

## Boundaries and limitations

- Nothing starts a generation or a run on its own. Every operation comes from an explicit call; the Consumer that would run a suite when a story is delivered is deferred.
- A started application is not shared between runs, and an address that answers is assumed to be the project under test. Two Sessions testing one workspace each start their own copy, and a stale process holding the port is used as though it were the deployment.
- No acceptance criteria reach the generator from any shipped surface. Nothing durably links a Session to the story it was developed for, so the generator judges the changes on their own terms and the stored `criterion` on each case is what the generator wrote for itself.
- A stored suite cannot be edited. `generate` replaces it wholesale and no operation writes one case, so a person cannot correct a generated case, add one, or reorder the suite — and a regeneration discards any hand-authored case with the rest of it. The `authored` origin exists for that write and nothing produces it yet.
- Which acceptance criteria a suite leaves uncovered is not derived, and two runs of one suite are stored without anything comparing them.
- A frontend case captures no HTTP exchanges. Playwright can observe network traffic, but capturing it needs a fixture injected into every generated case, which would make the generated code depend on the runner package.
- Nothing verifies that generated code runs before it is stored. A case that fails to parse is discovered when the runner executes it, where it is recorded as an `error`.
- Progress lives in the memory of the Host running the execution, so a second Host process or the same one after a restart sees an `in-progress` run with no activity on it.
- A host that dies mid-execution leaves a durable `in-progress` record that no later process settles, and `already-running` then refuses new operations for that Session until the record ages out of `retainRuns`.
- Evidence ages out only when `retainRuns` drops the run holding it, and the attachment objects it references are not swept when that happens.
- The mutation queue is process-local. Storage-domain has no cross-process conditional write, so multiple Host writers to one storage root have no lost-update guarantee.
- The Host contract records no authenticated actor or audit identity and therefore assumes a trusted caller boundary.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — this section is byte-identical in both language sides of the page. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxtestruns--testrunservice"></a>

### `ctx.testRuns` — `TestRunService`

Storage-domain sidecar service over the generator and runner seams. It reads Session history and never appends to a Session log; the generator it dispatches to owns any child agent it needs, and the runners own every command they execute.

```ts cordis-catalog
/**
 * Contribute one generator under its own name. Registering a second generator
 * under a name already taken is a composition mistake, not a fallback.
 * @param generator - the Service Provider to register.
 * @returns the registration's disposer.
 */
registerGenerator(generator: TestGenerator): () => void

/**
 * Contribute the runner for one kind of case. Exactly one runner executes a
 * kind, so a second registration for a kind already taken is a composition
 * mistake rather than a fallback chain.
 * @param runner - the Service Provider to register.
 * @returns the registration's disposer.
 */
registerRunner(runner: TestRunner): () => void

/**
 * Read the suite and run history belonging to the current persisted Session
 * lifecycle, newest run first. Rows left by a reused Session id are invisible.
 * @param request - the Session to inspect.
 * @returns the Session's suite and runs, or `session-not-found`.
 */
@Remote('list') async list(request: TestRunListRequest): Promise<TestRunListResult>

/**
 * Read the bytes of one screenshot a run of this Session recorded.
 *
 * The seam answers for its own evidence because nothing else can. A Session's
 * attachment route authorizes by whether the id appears in that Session's
 * log, and a run is deliberately not logged, so every screenshot a run
 * captured is unreadable through it. Authorization here is the same question
 * asked of the record that does own the evidence: does a stored run of THIS
 * Session carry this id.
 * @param agent - the tested Session's agent, which names the Session the evidence must belong to.
 * @param request - the attachment id carried on a stored case result.
 * @returns the screenshot's media type and base64 bytes, or why this Session cannot read it.
 */
@Remote('screenshot') async screenshot(agent: Agent, request: TestRunScreenshotRequest): Promise<TestRunScreenshotResult>

/**
 * Write a fresh suite for one Session's changes with the configured generator
 * and store it. The generated suite REPLACES the stored one, because the
 * caller asked for cases covering the work as it is now.
 * @param agent - the tested Session's agent, used as the generator's delegation parent.
 * @param request - the criteria the cases should cover.
 * @returns the stored suite, or an explicit reason none was generated.
 */
@Remote('generate') async generate(agent: Agent, request: TestRunGenerateRequest): Promise<TestRunGenerateResult>

/**
 * Execute the Session's stored suite and record what each case did. The run is
 * durable before any executor starts, so a reader sees it as under way and a
 * host restart leaves it visible rather than lost.
 * @param agent - the tested Session's agent, which names the Session and its workspace.
 * @returns the settled run, or an explicit reason no run was started.
 */
@Remote('run') async run(agent: Agent): Promise<TestRunExecuteResult>
```

Types: [Agent](core.md)

Source: [`packages/testing/test-run/src/index.ts:299`](../../packages/testing/test-run/src/index.ts)

<a id="ctxtesttarget--testtargetservice"></a>

### `ctx.testTarget` — `TestTargetService`

Owner of the tested application's lifecycle for the length of one run.

The service holds no state between calls: a lease belongs to the caller that took it, and the processes behind it belong to the shell executor that spawned them. That is deliberate — a run whose host dies leaves the application running rather than leaving this service holding handles nobody can reach.

```ts cordis-catalog
/**
 * Register the one provider that knows how to start this deployment's
 * applications.
 * @param provider - the Service Provider to register.
 * @returns the disposer that unregisters it.
 * @throws when a provider is already registered, which would start one application twice.
 */
registerProvider(provider: TestTargetProvider): () => void

/**
 * Guarantee every requested address is being served, starting what is not.
 *
 * The returned lease is what the caller must release; releasing it stops the
 * services this call started and nothing else. A caller that asks for an
 * address nobody serves and no provider can start is refused here rather than
 * left to discover it one failing case at a time.
 * @param request - the addresses one run needs and the bounds to secure them under.
 * @returns the lease naming what this call started.
 * @throws when no provider is registered for an address that is down, when the
 * provider could not start, or when a started service never answered.
 */
async ensure(request: TestTargetRequest): Promise<TestTargetLease>
```

Source: [`packages/testing/test-target/src/index.ts:116`](../../packages/testing/test-target/src/index.ts)

<a id="test-run-events"></a>

### `test-run/*` events

<a id="test-runsettled--emit"></a>

#### `test-run/settled` — emit

One test run reached a terminal status and its record is durable. Emitted after the settled record is committed, so an observer that reads the history sees exactly what this payload carries.

```ts cordis-catalog
/**
 * One test run reached a terminal status and its record is durable.
 * Emitted after the settled record is committed, so an observer that reads
 * the history sees exactly what this payload carries.
 * @param run - the settled run, as `list` would project it.
 * @mode emit
 */
'test-run/settled'(run: TestRun): void
```

Source: [`packages/testing/test-run/src/index.ts:168`](../../packages/testing/test-run/src/index.ts)
<!-- END GENERATED cordis-surface -->
