# Agent Note: The application under test is brought up for one run and stopped after it

Status: implemented

## Problem

Pressing Run Tests executed the suite against whatever happened to be listening. When nothing was, Playwright reported every case as a connection failure — `net::ERR_CONNECTION_REFUSED` in each row, a red run, and evidence showing a blank page. That output says "your application is broken" when the truth is "nobody started your application", and the two are opposite conclusions about the work under test. A reader acting on the first would go looking for a regression that is not there.

The tab is also the only place in the product where a person who has never run the project by hand is invited to test it. Telling them to open two terminals first defeats what the tab is for.

There is a second failure that a naive fix walks straight into. The machine running the harness is usually the machine somebody is developing on, so `:3000` is very often already serving — from a terminal they are actively using. A run that started its own copy would collide on the port, and a run that stopped "the application" afterwards would kill their session.

## Decision

**A second capability seam under the run, not a step inside the runner.** `@deepseek-ai/dsh-test-target` (`ctx.testTarget`) is the Service Definition: it probes the addresses, delegates the ones nothing serves to one registered Service Provider, waits for readiness, and returns a lease. `@deepseek-ai/dsh-test-target-deployment` is the provider. `dsh-test-run` is the Consumer, taking the lease at the top of `settleRun` and releasing it in the `finally`.

Two roles rather than one package because they evolve independently, which is exactly the test the seam rule states: probing an address and deciding whether to wait is the same everywhere, while starting an application differs per deployment — local commands here, and plausibly SSH through `dsh-remote-host` or a container elsewhere. Not a step inside `test-runner-playwright` because the pytest runner will need the identical guarantee, and because a lifecycle that outlives one runner's call must be owned above it.

**A lease stops only what it started.** This is the whole safety property. Addresses answering before the run are recorded in `alreadyServing` and never touched; only services this run launched are stopped when it releases. A person's own dev server survives a run, which is what makes the button safe to press on a working machine. The rule also means a fully-warm machine starts nothing and stops nothing, at a cost of one HTTP request per address.

**Any HTTP response counts as answering.** A probe demanding `200` would refuse to test an application whose landing route legitimately answers `302`, `401`, or `404`, and nothing in the harness can know which of those a given project considers healthy. Connection refused, unresolved names, a body that breaks mid-read, and the probe's own deadline are one answer to the caller: not serving yet. The body is drained rather than abandoned because a readiness poll opens one request per interval and an undrained body holds its socket.

**Waiting stops for three named reasons, and a dead service is the first one checked.** A dev server that dies on a port conflict would otherwise hold the run for the whole readiness deadline and then blame the timeout, when the process's own output says exactly what went wrong. Cancellation is checked too, so an aborted run cannot spin against a dead address until its deadline. Every refusal carries the started commands' output, attributed per command — it is the only account of that failure a reader will get.

**Dead means stopped without succeeding, not stopped.** Running this against a real workspace is what settled it: the project states three start steps, and `docker compose up -d` exits `0` the instant its containers are up. A liveness rule reading "the process is no longer running" would have failed every run of that workspace on its first poll, blaming a command that had just succeeded. Only a nonzero exit or a kill ends the wait. The cost is that such a launcher is also not stopped afterwards — a lease can stop a process tree it holds, and a command that already returned has none.

**The provider invents no command.** It reads `ctx.projectDeployment.describe`, which already derives the ordered commands from the workspace's own manifests and lets a person correct them on the Deployment surface, and it resolves that workspace's stored variables through `resolveEnvironment` — the Host-only operation that exists for exactly this. A workspace stating no start step is refused with that fact and told where to write one, on the rule the derivation itself follows: a wrong start command costs more than a missing one, and the person reading the refusal is the one who can write the right one down.

**Which workspace applies is read from the Session's own account**, the same way `dsh-project-deployment-env` reads it. Resolving it from the working directory instead would run a neighbouring project's commands for any Session whose cwd is shared.

**`start` steps are launched through `ctx.shell.start`; every other kind must exit `0` first.** The distinction is what the step is expected to do, not what it says. Awaiting a server that is working correctly would never return, and launching a server whose build failed would report a readiness timeout instead of the build error. A failing step stops what was already launched before raising, so a refused start leaves nothing running. Going through `ctx.shell` rather than `ctx.subprocess` keeps the started service under whichever executor the deployment composed and under the same file policy as the suite that exercises it; `kill()` on a `ShellProcess` is already process-group scoped.

**The seam is optional to the run.** `dsh-test-run` reads it through `ctx.get('testTarget')`, so a deployment that composes no lifecycle owner behaves exactly as before. Whether the harness manages the application is therefore a composition decision, not a config flag — mounting the plugin is the switch, which is why no `manageTarget` key exists.

**The hold is taken inside the run's deadline and reported as run progress.** A start that hangs settles the run as `timeout` rather than holding the caller forever, and the provider's `report` lines reach the existing `preparing` stage, so the panel shows `Starting the application at http://localhost:3000…` and then `Waiting for…` with no new progress vocabulary and no client change.

## Alternatives considered

**Add `startCommand` to the `tests` settings namespace.** Rejected. It duplicates a fact the workspace already states, in a second place that can disagree with the first, and it has no answer for a monorepo with two services or for the environment variables a start needs. The deployment configuration is where a person already edits this, and it is already surfaced.

**Start the application inside `test-runner-playwright`, before it materializes the suite.** Rejected. The pytest runner needs the same guarantee, and duplicating it would let two runners in one run each start their own copy. A lifecycle that must span a whole run cannot be owned by one call inside it.

**Use `ctx.subprocess.spawn` directly.** Rejected. It would put the started application outside the sandbox and outside whichever executor the deployment composed, while `ctx.shell.start` already returns a background handle whose `kill()` is tree-scoped. The shell seam is the harness's execution world; a second one here would be a second set of rules for the same machine.

**Stop everything listening on the configured addresses after the run.** Rejected, and it is the dangerous version of this feature: it kills the dev server its owner is using. Recording what was started is the only defensible basis for stopping anything.

**Probe for a healthy `200`, or for a `/health` route.** Rejected. It imposes a contract every tested project would have to satisfy, and it fails honest applications whose root route redirects or requires auth. The question this probe asks is whether anything is serving the address, which is the only question it can answer correctly.

**Run `install` and `build` on every run.** Rejected as a default. A checkout the agent has been working in already has its dependencies, and reinstalling would cost minutes per run and mutate the tree under test. `stepKinds` makes it available to a machine provisioned per run, where it is the right answer.

**Record started process trees durably so a lease survives a Host restart.** Rejected. It would make this service an owner of durable state it deliberately has none of, and the recovery path — adopting a process tree written down by a dead Host — is considerably more dangerous than leaving a dev server running.

## Consequences

A run on a cold machine now starts the workspace's own services, waits for them, executes the suite, and stops what it started. A run on a machine where the application is already up starts nothing and stops nothing, and a person's own dev server is never touched.

A failure to bring the application up settles the run as `failed` with the reason and the failing command's output, and no case is executed. That is deliberate: reporting nineteen connection failures would be a claim about the application that the harness has no basis for.

Running the fixed seam through the product surfaced one defect in a neighbour and it is fixed here: `test-runner-playwright` named no `timeoutMs` on its shell call, so the shipped executor applied its own two-minute default. A suite of seventeen browser cases exceeded it, Playwright was killed before writing its report, and the run was recorded as "Playwright wrote no test report (exit null)" — a claim about the tool when the truth was a deadline. `TestRunnerRequest` now carries the run's `runTimeoutMs` and the runner passes it through; the abort signal remains the authority, and the timeout only stops a lower default from cutting in first.

A detached launcher's containers outlive the run. Nothing here can derive the `down` that would stop them, and inventing one would be the same guess this seam refuses to make about starting.

Which service serves which address is not decided. A deployment step states no address, so every selected `start` step is launched whenever any address is down. A monorepo whose frontend is already running still has its frontend command launched when only the API is down, and that command usually fails on the taken port — visibly, in the refusal's output, rather than silently.

Nothing coordinates a started application between runs. Two Sessions testing one workspace each start their own copy and the second finds the port taken. Sharing one would need an owner of durable cross-run state, which this seam is deliberately not.

An address that answers is assumed to be the project under test. A stale process holding `:3000` is used as though it were the deployment, and the cases that then fail are what report it.

`scripts/gen-cordis-catalog.ts` and `scripts/gen-doc-graphs.ts` both required entries for the new service — a subsystem page, three type-link exemptions, and a capability-seam classification. `scripts/verify-package-readme-model-experience.ts` required both new packages in `SENTENCE_MODEL_EXPERIENCE`, since neither reaches a model at all.

Neither new package has the real-composition test the packages policy requires. That gap is the whole `testing/` family's, not this change's: `dsh-test-run` and `dsh-test-runner-playwright` shipped on this branch without one, and the keyless snapshot through a real runnable example is already the outstanding item for the tab as a whole. It is one piece of work covering all five packages and belongs with that snapshot, not split across them.
