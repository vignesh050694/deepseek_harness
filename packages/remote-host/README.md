# remote-host/ — remote sandbox execution

The machines a Workspace can run its agent commands on instead of the operator's own. One domain owns the stored connection configurations, their credentials, and the pooled SSH connections; one bash executor routes a call to them. Where a given session's commands run is a Workspace fact, resolved per call by the tool layer — so a deployment that configures no sandbox behaves exactly as it did before this group existed.

The group is named for what it is. `sandbox/` next door means process confinement on THIS machine; a remote host is isolation by being a different machine, and the two are composed together rather than instead of one another.

| Package | Role | ctx key |
|---|---|---|
| [`remote-host/`](remote-host/README.md) | Stored configurations, credentials, connection tests, pooled SSH connections | `ctx.remoteHosts` |
| [`bash-remote/`](bash-remote/README.md) | Service Provider: the sandboxing local executor, plus the remote arm | `ctx.shell` |

The browser half is [`@deepseek-ai/dsh-client-ui-remote-host`](../client/ui-remote-host/README.md). The subsystem reference — the seam, the credential lifecycle, and what a routed command does and does not cover — is [docs/subsystems/remote-host.md](../../docs/subsystems/remote-host.md).
