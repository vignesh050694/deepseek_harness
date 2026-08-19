# @deepseek-ai/dsh-project-memory-refresh

The scheduled half of [project memory](../project-memory/README.md): a sweep that keeps every registered workspace's digest current, and the user-settings section a person changes the cadence in. Compose it when refresh should happen on its own; leave it out and project memory refreshes only when asked.

## Cadence

`frequency` is one of `off`, `6h`, `12h`, `24h` (the default) or `48h`. `off` is the absence of a schedule rather than a very long one: nothing is armed at all, which is the setting for a deployment with many workspaces or a metered model budget.

The section is registered through `installSettingsSection`, so the plugin's `cordis.yml` entry is the base layer and the user document overrides it. Its `onChange` re-arms the scheduler, which is how a change made in Settings takes effect **without restarting the server**. A write that does not change the frequency leaves the pending sweep due when it already was, so repeatedly saving the same value cannot postpone a sweep indefinitely.

A refresh a person asked for restarts the clock: the plugin observes `project-memory/changed` and, when the reason was `manual`, counts the next scheduled sweep from that moment rather than leaving a redundant automatic scan due minutes later.

## The sweep

One `setTimeout` is armed at a time — never `setInterval` — and every wake re-reads the clock before deciding it is due, so a suspended host or a stepped clock cannot fire a sweep early or accumulate a backlog. Long waits are split under the platform's maximum timer delay. The pending wake is unreferenced: background maintenance must not hold the process open.

Workspaces are refreshed **one at a time**, because each refresh can spend a model request and a host with many workspaces should not fire them all at once. A workspace whose scan identity is unchanged costs nothing — the runtime skips the summarizer — which is what makes a sweep over a mostly-idle set cheap. One workspace refusing does not stop the sweep; the failure is logged and the next workspace proceeds.

Each outcome is logged: `project memory refreshed for workspace <id>`, `project memory checked, unchanged for workspace <id>`, or a warning naming the failure.

Disposal reaches quiescence: it stops scheduling, then awaits the sweep in flight. A sweep observes the stop between workspaces, so teardown does not wait out a whole set.

## Configuration (schemastery)

```ts
interface Config {
  frequency?: 'off' | '6h' | '12h' | '24h' | '48h'   // default '24h'
  startupDelayMs?: number                            // default 60000
}
```

## Model Experience

### The scheduled sweep

#### What the model sees

Nothing. This plugin registers no tool and injects no prompt; it decides when [`dsh-project-memory`](../project-memory/README.md) refreshes a digest, and the consumer that injects that digest owns everything a model reads.

#### Token effect

Zero direct tokens, and indirectly at most one summarization request per changed workspace per interval. An unchanged workspace spends none.

#### KV Cache effect

None directly. A sweep that regenerates a digest changes what the injecting consumer contributes to later sessions; that consumer owns the effect.

## Known Limitations and Deferred Work

- **The cadence is global** — one frequency governs every workspace. A workspace that changes hourly and one that has not moved in a month are swept on the same schedule.
- **A missed sweep is not made up** — a host that was down over a due time sweeps at the next one, not immediately at start; only `startupDelayMs` separates a restart from its first sweep.
- **The sweep is unbounded in time** — a set of large workspaces can keep one sweep running past the next due time, in which case that next sweep is skipped rather than queued.
- **Cadence changes are not audited** — the log records sweeps, not who changed the frequency or when.
