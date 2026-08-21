# @deepseek-ai/dsh-test-target-deployment

The Service Provider that starts an application for [`@deepseek-ai/dsh-test-target`](../test-target) from the deployment steps its own workspace states. It reads the configuration [`ctx.projectDeployment`](../../workspace/project-deployment/README.md) already holds — the same ordered commands the Deployment surface shows and lets a person correct — runs the ones a test run needs, and hands each long-lived process back as something the run's lease can stop.

## How one start works

1. Resolve which workspace the tested Session belongs to, read on the same terms every other workspace-scoped contribution reads it: from the workspace's own session account, never guessed from a working directory that a neighbouring project might share.
2. `describe` that workspace, and keep the steps whose kind this deployment runs.
3. Resolve the workspace's stored environment variables, which is what a start command needs and the only operation that returns their values.
4. Run each kept step in the order the configuration states, in `<workspace>/<step working directory>`: a `start` step is launched and left running, and every other kind must exit successfully before the next step begins.

Nothing here invents a command. A workspace that states no step of a kind this deployment runs is refused with that fact and told where to write one, on the rule the derivation itself follows: a wrong start command costs more than a missing one, and the person reading the refusal is the one who can write the right one down.

Execution goes through `ctx.shell`, so a started service is confined by whichever executor the deployment composed and carries the same file policy as the suite that exercises it.

## Why a preparatory step is separated from a start

The two are distinguished by what they are expected to do, not by what they say. A `start` step is launched with `ctx.shell.start` and never awaited, because awaiting a server that is working correctly would never return. Every other kind is run with `ctx.shell.run` and must exit `0`, because the steps are ordered precisely because each depends on the one before it — launching a server whose build failed would report a readiness timeout instead of the build error.

A step that fails stops the start, and whatever was already launched is stopped before the failure is raised, so a refused start leaves nothing running.

A launched command that exits `0` is reported as still healthy rather than as dead. `docker compose up -d` starts its containers and returns, and calling that a failed service would refuse every run of a workspace that states one; only a nonzero exit or a kill says the thing it was supposed to start is not coming.

## Configuration

| Key | Meaning |
| --- | --- |
| `providerName` | Registry name reported when this provider refuses a start. |
| `stepKinds` | Deployment step kinds a test run executes, in the order stated. |
| `prepareTimeoutMs` | Deadline for one step that must finish before the next begins. |
| `outputMaxBytes` | Bytes of one service's output retained for a startup-failure message. |

`stepKinds` is configuration because what a machine must do before its application answers varies with the machine: a checkout an agent has been working in already has its dependencies and needs only `start`, while one provisioned per run needs `install` and `build` ahead of it. Running `install` on every test run of a warm checkout would cost minutes per run and mutate the tree under test.

## Model Experience

None, as this package registers no tool, prompt section, or session event. It runs a workspace's own commands for a person who pressed Run Tests, and their output reaches a model only if that person pastes it.

#### KV Cache effect

Independent; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

- **Which service serves which address is not decided** — every kept `start` step is launched whenever any address is down, because a deployment step states no address. A monorepo whose frontend is already running still has its frontend start command launched when only the API is down.
- **A detached launcher is not torn down** — `stop()` kills a process tree, and a command that already returned has none. Containers a `start` step launched detached keep running after the run.
- **Nothing is torn down between preparatory steps** — a `migrate` step that fails after a `start` step launched stops the launched services, but a preparatory step that half-applied is left as it is; this package runs commands and does not know how to undo one.
- **The steps' own ordering is trusted** — `describe` returns them in run order and this package preserves it. A saved list a person ordered wrongly starts things in that wrong order.
- **A start is never reused** — two runs of two Sessions in one workspace each start their own copy, and the second finds the first's port taken. Nothing coordinates a shared application between runs.
