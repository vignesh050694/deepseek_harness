# @deepseek-ai/dsh-remote-host

The remote-sandbox domain (`ctx.remoteHosts`): the machines a Workspace can run its agent commands on. It owns the stored connection configurations, the credential behind each one, the connection test that proves a configuration works, and the pooled SSH connections routed commands travel over. [`@deepseek-ai/dsh-bash-remote`](../bash-remote/README.md) is the consumer that runs commands through it.

## Configuration

```yaml
- id: remote-host
  name: '@deepseek-ai/dsh-remote-host'
  config:
    connectTimeoutMs: 15000
    keepaliveMs: 15000
```

`connectTimeoutMs` bounds one handshake. `keepaliveMs` is the interval between keepalive probes on a pooled connection — the knob that decides how quickly a dropped link is noticed instead of failing the next command late. Neither endpoint nor credential is configured here: those are per-machine records a person edits in Settings.

## Service API (`ctx.remoteHosts`)

| Member | Semantics |
|---|---|
| `list()` | Every stored configuration, in creation order. Credentials are absent by construction — no result type has a field one could travel in. |
| `create(request)` | Validate, **connect**, then store. A configuration whose machine refused the connection is not stored, and its credential is not written. |
| `update(request)` | Revise one configuration. A changed endpoint or credential is re-tested on the same rule; a rename alone is stored without reconnecting, and retires the pooled connection either way. |
| `delete(ref)` | Drop the record and its credential. Workspaces still pointing at it keep the reference. |
| `test(request)` | Connect and run `uname -sr` against a stored configuration or an unsaved form draft. Every refusal is a **value**, not a rejection. |
| `resolveForSession(session)` | Host-side only: where one session's commands run, read from the Workspace registry. `undefined` means this machine. |
| `connect(ref)` | Host-side only: the pooled connection for one configuration, for a consumer about to run a command. |

The transport primitives are exported beside the service — `sshConnect`, `sshExec`, `sshOpen`, `SshConnectionPool`, and the fixed `SSH_ALGORITHMS` allowlist — because the consumer runs commands over the connection this domain hands it.

## Ownership rules

**A configuration is stored only after it has connected.** `create` and a credential-changing `update` run the connection test themselves, so "saved" means "reached that machine at least once" no matter which client wrote it. The Settings form's disabled Save button is the affordance for that rule, not the enforcement of it.

**The credential never enters the record.** The durable document carries `authKind` and nothing else about it; the value lives in the [credential seam](../../credentials/credentials/README.md) under `DSH_REMOTE_HOST_<ID>`, derived from the id rather than the name so a rename cannot orphan it. Every operation re-resolves it, so a revoked or externally edited secret reaches the next command without a restart.

**A host key is trusted once and then pinned.** The connection test records the endpoint's SHA-256 fingerprint on the configuration, and every later connection refuses a key that does not match — checked in the handshake's verifier, so a substituted machine never receives the password. Moving a configuration to a different address drops the pin, because that is a different machine until proven otherwise.

**The algorithm allowlist is fixed.** `SSH_ALGORITHMS` is a security invariant, not a deployment tunable: a server offering only legacy ciphers, `ssh-dss` host keys, or truncated MACs fails the handshake rather than silently negotiating them.

**A refusal never carries the credential.** Every transport failure is classified from the `level`/`code` fields ssh2 reports into `RemoteHostError`, and the reported sentence is rebuilt from that classification rather than forwarded, so nothing a surface renders or a log retains can contain a password.

## Connections

One connection is kept per configuration and reused across commands — a fresh handshake per `ls` would dominate every call. An entry is evicted the moment its client closes or errors, so the next command reconnects rather than writing into a dead socket, and it is keyed by the endpoint it was opened against, so editing an address or credential retires it. Disposal closes every pooled connection and refuses further acquisition.

## Model Experience

None, as the domain registers no tool, no prompt section, and no session event; a routed command reaches the model through [`dsh-tool-bash`](../../shell/tool-bash/README.md), whose result is the remote machine's own output.

#### KV Cache effect

No direct invalidation; this package contributes no request tokens.

## Known Limitations and Deferred Work

- **Shell commands only** — the filesystem seam is not routed. A Workspace targeting a sandbox runs its bash commands remotely while `read`/`write`/`edit` still address the host machine, so the two worlds do not agree. Routing the filesystem needs an SSH provider of the [`fs` seam](../../fs/fs/README.md) to the standard [`dsh-fs-e2b`](../../e2b/fs-e2b/README.md) meets.
- **A workspace's sandbox is stamped at creation** — there is no action that moves an existing Workspace between local and remote execution, and removing a configuration a Workspace points at makes that Workspace's commands fail rather than silently demoting them to the operator's machine.
- **Host-key trust is on-first-use** — the first connection test accepts whatever key answers and pins it. A machine substituted before that first test is trusted; `known_hosts` and certificate authorities are not consulted.
- **No jump hosts, agent forwarding, or `~/.ssh/config`** — a configuration is one direct endpoint with one credential; nothing is read from the operator's own SSH configuration.
- **The connection test is one probe** — `uname -sr` proves a command ran; it does not check that a required toolchain, working directory, or network route exists on the machine.
