# @deepseek-ai/dsh-test-runner-playwright

The Service Provider that executes `frontend` cases for [`@deepseek-ai/dsh-test-run`](../test-run). It materializes the Session's suite into a harness-owned directory, runs Playwright over it through `ctx.shell`, reads the JSON report, and returns one result per case with its evidence.

## How one run works

1. Lay out `<workspace>/<workDirectory>/<run key>/` with `specs/`, `artifacts/`, a generated `playwright.config.ts`, and the report the run will write. The run key is fresh per call, so two runs never share a tree.
2. Write one spec file per case as `case-<index>.spec.ts`. The index rather than the case name is what names the file, because a case name is the model's prose and would otherwise decide a filesystem path.
3. Run `command --config <path>` through `ctx.shell`, under the run's own timeout, with the deployment's `env` plus `DSH_TEST_APP_URL` and `DSH_TEST_API_URL` in the command's environment. The generated cases read their targets from there, which is what lets one case run against another deployment unchanged; the two addresses are applied last, so `env` cannot redirect them.
4. Read the JSON report, join each spec back to the case whose file produced it, and move the image artifacts into `ctx.attachments`.
5. Remove the materialized suite.

Execution goes through the shell seam rather than through a child process of this package's own, so whichever executor the deployment composed applies — including [`dsh-bash-sandbox`](../../shell/bash-sandbox), which is how a confined run is achieved without this package knowing what a sandbox is.

Every filesystem and shell call carries the file policy the seam resolved from the tested Session. A confining backend fences a write by the policy it is given, and a policy resolved without a Session names the Host's own directory instead of the workspace under test — under which materializing the suite is denied. The runner never resolves one itself: the request states it, exactly as the request states where the application answers.

The timeout is the request's, not the executor's. A shell executor applies its own default to a call that names none, and the shipped one's is two minutes; a suite killed there writes no report, and the run would then be recorded as "Playwright wrote nothing" rather than as the deadline it hit. The request's `signal` still decides when the run is over — the timeout only stops a lower default from cutting in first.

The suite is never written beside the project's committed tests. A generated case is the seam's data, and leaving it in the source tree would dirty a person's working copy for work they did not do.

## What decides a case

**The report, not the exit code.** A nonzero exit is what a failing suite looks like, so it decides nothing on its own. A run that produced no readable report is a different thing entirely — Playwright never started, or died before writing one — and that fails the whole run with the command's own output, because "no tests ran" and "every test passed" must never look alike to a reader.

That output is read from the end that wrote the explanation: the first lines of stderr, where a tool that never started says why, and otherwise the last lines of stdout, where a tool that started and then failed puts its summary. A single line from either end is routinely a package manager's notice about itself.

**The last attempt, not the first.** Playwright records one result per attempt when `retries` is set. A case that failed and then passed is a flake, not a failure, and reporting the first attempt would contradict Playwright's own exit code.

**Every spec in the file.** A generated case is one file, but a model writes more than one `test()` in it often enough that dropping the extras would report a pass for assertions nobody ran. The case fails if any of its specs did.

`timedOut` and `interrupted` map to `failed` rather than `error`: the case ran and did not satisfy its assertion in the time it was given, which is a statement about the application. `error` is reserved for a case that never ran — a spec file that failed to load produces no spec at all, and the run's own errors become that case's explanation.

## Configuration

| key | meaning |
| --- | --- |
| `runnerName` | registry name recorded on results |
| `command` | base command that runs Playwright; the runner appends `--config <path>` |
| `cleanupCommand` | command that removes one materialized suite; the runner appends the quoted directory |
| `workDirectory` | workspace-relative directory suites are materialized under |
| `env` | environment the command needs beyond the tested addresses |
| `maxScreenshotsPerCase` | screenshots retained for one case |

`command` and `cleanupCommand` are configuration rather than constants because how a deployment reaches Playwright — a workspace binary, `npx`, a container wrapper — varies with the machine and not with the suite, and the POSIX removal form does not run on every shell executor this harness composes.

`env` is configuration for the same reason and answers a specific fact about confined execution: a confining executor allows writes only under the tested workspace and the platform temporary areas, so a `command` that reaches Playwright through a package manager must be pointed at a cache inside one of them. Left at its default under the user's home, npm cannot write even its own log directory, and every run fails before Playwright starts.

## Model Experience

None, as the runner executes commands and reads their output for a person reading the Tests tab; it registers no tool, prompt section, or session event, and the cases it executes were written by [`dsh-test-generator-subagent`](../test-generator-subagent), which documents its own.

#### KV Cache effect

Independent; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

- **No HTTP exchanges for a frontend case** — `exchanges` is always empty here. Playwright can observe network traffic, but capturing it needs a fixture injected into every generated case, which would make the generated code depend on this package.
- **`browser.version` is not observed** — the recorded browser context echoes the configured engine and viewport; the report carries no engine version to read, so the field is empty rather than guessed.
- **No video** — the generated config sets `video: 'off'`. A recording is a large artifact with no store to own it, unlike a screenshot, which the attachment seam already answers for.
- **Screenshots past `maxScreenshotsPerCase` are dropped** — the extras are left in `artifacts/` and swept with the suite, so nothing later can recover them.
- **A lost artifact is silent** — an image that cannot be read or that the attachment store refuses is skipped, keeping the case's own status, and the result does not say a screenshot was expected.
- **Cleanup assumes the composed shell can run `cleanupCommand`** — the default is POSIX `rm -rf`. A deployment whose executor cannot run it accumulates materialized suites under `workDirectory`, and the sweep failure is not reported.
- **The workspace must resolve Playwright itself** — this package declares no dependency on it. A workspace without it fails the whole run with the command's output rather than reporting each case, which is deliberate: reporting zero cases would read as a suite that passed.
- **One shared work directory per workspace** — two Hosts running suites for two Sessions in one workspace write under the same `workDirectory`. Run keys keep the trees apart, but nothing coordinates the sweep between them.
