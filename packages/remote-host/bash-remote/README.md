# @deepseek-ai/dsh-bash-remote

Routing implementation of the [bash executor seam](../../shell/shell/README.md). It **is** [`@deepseek-ai/dsh-bash-sandbox`](../../shell/bash-sandbox/README.md) — every local mechanic, deadline, and confinement rule inherited verbatim — with one addition: a call whose resolved spec names a remote target runs on that machine over SSH instead of on this one.

## Configuration

```yaml
- id: bash-remote
  name: '@deepseek-ai/dsh-bash-remote'
  config:
    timeoutMs: 60000
```

The config is the local executor's, verbatim. Where a session's commands run is per-Workspace durable state, and how to reach a machine is a [remote-host configuration](../remote-host/README.md), so neither is here. Compose this row **in place of** `bash-sandbox`: a host composes exactly one provider of `ctx.shell`.

## Routing

The decision is not made here. `dsh-tool-bash` resolves the calling session's target through `ctx.remoteHosts` and stamps it on the request, exactly as it resolves the sandbox policy, and this executor only reads it. That is what `remoteCapable` exists for: the tool resolves a target only when the composed executor honors one, and a composition that drops this package stops routing loudly rather than running a sandboxed Workspace's commands on the operator's machine.

- **A call with no target** takes the inherited local path unchanged. A Workspace configured for local execution behaves exactly as it did before this package existed.
- **A routed call** runs the same command string through the remote login shell, with the same model-friendly terminal environment (`TERM=dumb`, `NO_COLOR`, pagers off) exported first, so a command does not observe a different world for having been routed.
- **The working directory is the remote configuration's**, never `spec.workdir`. The resolved workdir names a path on THIS machine — the Workspace directory — and entering it remotely would either fail or, worse, succeed against an unrelated directory that shares the spelling. A configuration with no working directory runs wherever the login shell starts.
- **A remote command is confined by the machine it runs on**, so no `ShellSandboxInfo` is stamped on a routed result: reporting a local sandbox mode for a command that never touched this filesystem would describe an enclosure that did not apply.

## Failures

A connection that cannot be established fails the call with `REMOTE_HOST_CONNECTION_FAILED`, whose message names the transport cause and the one recovery a person has ("check the host status or test the connection in Settings"). That is an infrastructure failure by the seam's contract, so it rejects rather than resolving as a command that exited badly — and it is deliberately terminal: a machine that refused the connection refuses it again, so the loop stops instead of spending a turn budget rediscovering that the sandbox is down.

A background start whose connection fails settles the handle as `killed` and delivers the reason through the read path, which is how the local path reports a failed spawn.

## Model Experience

Indirectly, through [`dsh-tool-bash`](../../shell/tool-bash/README.md). A routed call returns the remote machine's own stdout, stderr, and exit status; the model is not told which machine ran it beyond what the command itself reports.

#### KV Cache effect

No direct invalidation; the named consumer owns any request-prefix changes.

## Known Limitations and Deferred Work

- **Bash only** — `ctx.terminal` sessions, the persistent-bash tool, and every filesystem tool still run on the host machine, so a sandboxed Workspace's world is split between the two. See the [domain's limitations](../remote-host/README.md#known-limitations-and-deferred-work).
- **Routed output has no spill file** — the local executor spills a truncated stream to a temp file and points at it; a routed read reports `lossy` with no path, because the overflow was never on this machine.
- **A remote kill is best-effort** — the channel's `KILL` signal is a request the server may ignore, so the channel is closed behind it; a remote process that survives its channel is not reaped.
- **No PTY** — commands run without a terminal, so a command that requires one behaves as it would under a pipe.
