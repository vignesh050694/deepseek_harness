# @deepseek-ai/dsh-test-target

The Service Definition of the application's lifecycle around one test run (`ctx.testTarget`). It asks each address a run needs whether anything is serving it, delegates the ones that are not to the single registered Service Provider, waits for them to come up, and hands the caller a lease naming what has to be stopped afterwards. [`@deepseek-ai/dsh-test-run`](../test-run) is the consumer; [`test-target-deployment`](../test-target-deployment) is the provider this repository ships.

A suite that runs against nothing reports every case as a connection failure, which reads as broken software rather than as an application nobody started. That is the failure this seam exists to prevent.

## The rule that makes it safe to press

**A lease stops only what it started.** An address that was already being served — the dev server in somebody's other terminal — is recorded in `alreadyServing` and never touched, so releasing the lease cannot take down the thing its owner is in the middle of using. A run on a machine where everything is already up starts nothing, stops nothing, and costs one request per address.

## Service contract

- `ensure(request)` returns the lease, or throws: no provider for an address that is down, a provider that could not start, or a started service that never answered.
- `registerProvider(provider)` returns the disposer. Exactly one provider may be registered; a second is a composition mistake, not a fallback, because two providers would each start their own copy of one application on one port.
- `release()` on the lease is idempotent and never rejects. The caller releases in a `finally` and this package releases on its own readiness failure, so the same services are reachable from two paths.

The service keeps nothing between calls. A lease belongs to the caller that took it and the processes behind it belong to the shell executor that spawned them, so a run whose Host dies leaves the application running rather than leaving this service holding handles nobody can reach.

## What counts as answering

Any HTTP response at all. A readiness probe that demanded a `200` would refuse to test an application whose landing route legitimately answers `302`, `401`, or `404`, and nothing here can know which of those a project considers healthy. A connection that is refused, a name that does not resolve, a body that breaks mid-read, and the probe's own deadline are one answer: not serving yet.

The response body is drained rather than abandoned, because a readiness poll opens one request per interval and an undrained body holds its socket.

## Waiting, and giving up

Polling stops for one of three reasons, and each names itself: a started service **stopped without succeeding**, the caller **cancelled**, or the **readiness deadline** passed. The first is the one that matters most in practice — a dev server that dies on a port conflict would otherwise hold the run until the deadline and then blame the timeout for it, when the process's own output says exactly what went wrong. Every refusal carries that output, per command.

Exiting is not the same as failing. A start command is allowed to be a launcher that returns — `docker compose up -d` is the ordinary case — so only a nonzero exit or a kill means the thing it was supposed to start is not coming. A provider reports that distinction through `failed`; treating every exit as a death would refuse every run of a workspace that starts its services detached.

## Configuration

| Key | Meaning |
| --- | --- |
| `probeTimeoutMs` | Deadline for one probe of one address. |
| `probeIntervalMs` | Milliseconds between readiness polls of an address that has not answered. |
| `readinessTimeoutMs` | Milliseconds a started service is given to begin answering. |

`readinessTimeoutMs` is configuration rather than a constant because a cold Vite start and a container image pull differ by an order of magnitude, and getting it wrong costs either a run that fails a healthy slow start or one that holds a dead start open.

## Model Experience

None, as this package registers no tool, prompt section, or session event. It answers HTTP requests to decide whether to start a process for a person who pressed Run Tests; no result of it enters a model request.

#### KV Cache effect

Independent: no operation contributes request tokens, so nothing here can invalidate a reusable prefix.

## Known Limitations and Deferred Work

- **An address that answers is assumed to be the right application** — the probe cannot tell the project under test from an unrelated server that happens to hold the port, so a stale process on `:3000` is used as though it were the deployment. The alternative, a health contract every project would have to state, is not one this seam can impose.
- **A lease does not survive its Host** — a process that dies mid-run leaves the started services running with nothing left to stop them. Recording started process trees durably would make the seam an owner of state it deliberately has none of.
- **`alreadyServing` is not re-checked** — an application that stops during the run is not noticed here; the cases that fail are what report it.
- **A detached launcher is not stopped** — a lease can only stop a process tree it still holds, so `docker compose up -d` leaves its containers running after the run. Stopping them would need a `down` command this package has no way to derive.
- **One provider, one deployment** — a workspace whose frontend and backend want different start mechanisms cannot compose two providers. The one provider registered receives every address that is down.
