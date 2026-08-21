# testing/ — automated tests over the code a Session produced

The testing family answers a question neither the chat log nor a reviewer can: does the running application actually do what the acceptance criteria say? A [review](../review/README.md) is a judgement about the code as text; a test run is an observation of the deployed application behaving, with the screenshots, responses, and logs to show for it.

| Package | Role | ctx key |
|---|---|---|
| `test-run/` | Service Definition: generator and runner registries, durable suite-and-run history, Host `testRuns.list/generate/run` Remote contract | `testRuns` |
| `test-generator-subagent/` | Service Provider: writes cases for a changeset with an isolated read-only child agent | — |
| `test-runner-playwright/` | Service Provider: executes `frontend` cases with Playwright through the shell seam | — |
| `test-target/` | Service Definition: probes the addresses a run needs, holds them up for its length, and stops only what it started | `testTarget` |
| `test-target-deployment/` | Service Provider: starts an application from the deployment steps its workspace states | — |

The browser surface over this seam is [`client/ui-tests`](../client/ui-tests), a `conversation.view` tab beside the review panel.

The suite and the run are separate facts. A suite is what the deployment decided to check; a run is one observation against it. A case the newest run did not execute is reported as not run rather than as passing, so a suite that grew since the last run cannot read as covered.

A runner reports what each case did; it does not declare the run's outcome. The Service Definition derives the outcome from the case statuses, so a run holding a failed case cannot report the work as passing. That agreement is asserted by the definition package's invariant companion over the `test-run/settled` stream.

A run's first act is to make sure there is something to run against. `ctx.testTarget` asks each address the environment names whether anything answers it, starts what does not, and hands the run a lease it releases at the end. The lease stops only what it started: a dev server somebody already had running is recorded as already serving and survives the run untouched, which is what makes the tab safe to press on a working machine. A deployment that composes no lifecycle owner runs exactly as it did before, against whatever is already listening.

Execution goes through [`ctx.shell`](../shell/README.md) rather than through a child process of a runner's own, so whichever executor a deployment composed applies — including the sandboxing one. Screenshots go to [`ctx.attachments`](../attachment/README.md), which owns the bytes and answers for them over the session-authorized path the chat already uses for images; the durable test row stores references only.

Test runs are not Session log content. They live in the `test_runs` storage domain, one row per tested Session, and nothing in this family enters a model request for the tested Session.
