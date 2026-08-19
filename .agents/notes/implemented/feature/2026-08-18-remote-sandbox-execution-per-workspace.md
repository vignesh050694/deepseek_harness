# Agent Note: Remote sandbox execution, chosen per Workspace

Status: implemented

## Problem

Every command an agent ran, ran on the machine hosting the harness. A person who wanted to try something destructive, execute untrusted code, or work against a standardized cloud box had exactly one way to do it: not run it. The [file sandbox](2026-07-06-sandbox.md) confines a process on that same machine — valuable, and not the same thing as running somewhere disposable.

Three things were missing. The product had no record of a machine to run on: no endpoint, no credential, and no way for a person to prove one works before depending on it. The Workspace record could not say where its commands execute, so even with a machine configured there was nothing to attach the choice to. And the bash seam had no way to carry an answer: an executor sees a resolved spec, never a session, so nothing downstream could learn which machine a given call belonged to.

## Decision

A Workspace has an **execution target**, and reaching a machine is a domain of its own.

`packages/remote-host/` holds two packages. `@deepseek-ai/dsh-remote-host` (`ctx.remoteHosts`) owns the stored configurations, their credentials, the connection test, and one pooled SSH connection per configuration. `@deepseek-ai/dsh-bash-remote` is the bash executor that runs a routed call over that connection — it IS `dsh-bash-sandbox` with one arm added, so a call with no target keeps every local mechanic unchanged. `@deepseek-ai/dsh-client-ui-remote-host` is the browser half: the Settings page that manages the machines, and the step that chooses one while a Workspace is being added.

**The group is named for what it is.** The story called the plugin `dsh-sandbox-ssh`, which would have landed it in `packages/sandbox/` beside the Landlock/Seatbelt confinement providers and made "sandbox" mean two unrelated things in one package group. `remote-host/` names the machine; the product still says "Remote Sandbox" to the person choosing one, because that is what it is *for* them.

**Where a command runs is resolved per call, from the session, exactly as the sandbox policy is.** `dsh-tool-bash` already resolves `ctx.sandboxPolicy.resolve({ session })` and stamps the result on the request; `remote` is resolved and stamped the same way, gated on the same kind of capability fact (`ctx.shell.remoteCapable`, beside `sandboxMode`). This is what keeps executors session-free, which the shell seam states as its character. It also gives the composition guard for free: an executor that advertises routing without `ctx.remoteHosts` composed fails at tool-plugin load, rather than silently running a sandboxed Workspace's commands on the operator's machine.

**The seam carries an opaque `{ id, name }` and nothing else.** `ShellRemoteTarget` names no endpoint and no credential: the domain resolves both at execution time. A secret therefore cannot reach a rendered result, a settings document, or a log by travelling through the bash seam, and `dsh-shell` gains no dependency on the remote-host domain to declare the field.

**`resolveForSession` lives in the domain, not in the tool.** Only this domain knows what a sandbox id means, and it reads the Workspace registry through an OPTIONAL `ctx.workspaceRegistry`, so every profile that composes no registry runs locally by construction rather than by a branch someone has to get right.

**The durable target is a Workspace creation fact.** `WorkspaceExecutionTarget` is `{ kind: 'local' }` or `{ kind: 'sandbox', sandboxId, sandboxName }`, defaulted at the durable boundary exactly as `WorkspaceSource` is, so every record written before this existed reads as the local execution it was. The display label is stamped beside the id for the row chip, on the same rule the GitHub source's `fullName` follows.

**Adding a Workspace ends with where it will run.** ui-workspace declares a third `single` child hole per surface — `sidebar.workspaces.executionTarget` and `conversation.hero.workspace.executionTarget` — and ui-remote-host fills it. The step sits between a source handing back a directory and the adoption. An unoccupied hole adopts immediately, which is every composition without remote execution; an occupant with no sandbox configured answers `local` and renders nothing, the same way a renderless native-chooser occupant drives a dialog it does not draw. That is the package's standing rule — a dialog offering one option costs a click and offers nothing to choose between — applied one step later in the flow.

### The domain half

**A configuration is stored only after it has connected.** `create` and a credential-changing `update` run the connection test themselves and refuse to store a configuration that failed it, so "saved" means "reached that machine at least once" no matter which client wrote it. The form's disabled Save button is the affordance for that rule rather than the enforcement of it — a rule enforced only in a React component is not enforced.

**The credential is the credential seam's.** The story asked for AES-256 at rest; the [credential seam](../../../../packages/credentials/credentials/README.md) is this platform's standard secret store, which is what the acceptance criterion actually names. The value lives under `DSH_REMOTE_HOST_<ID>`, derived from the id rather than the name so a rename cannot orphan it, and is re-resolved at every operation. `RemoteHost` — the only projection that leaves the domain — has no field a secret could travel in, so "never exposed in an API response" is a property of the types rather than a rule callers follow.

**Two security decisions the story did not ask for, taken because the alternative is indefensible.** The negotiable algorithm set is a fixed allowlist (modern AEAD ciphers, ephemeral key exchange, encrypt-then-MAC, SHA-2 host keys) with no config key to widen it. And a host key is trusted once and then pinned: the connection test records the endpoint's SHA-256 fingerprint, and every later connection refuses a different key — checked inside the handshake verifier, so a substituted machine never receives the password. Handing a reusable password to whatever answers an address is exactly the interception a sandbox invites.

**A failed routed command is terminal.** `REMOTE_HOST_CONNECTION_FAILED` rejects the run (an infrastructure failure by the seam's contract) with a message naming the transport cause and the one recovery a person has. A machine that refused the connection refuses it again, so the agent stops rather than spending a turn budget rediscovering that the sandbox is down.

## Alternatives considered

**Routing the filesystem seam too, as the story's Scenario 5 describes.** Deferred, not rejected, and confirmed with the requester before building. The `fs` seam is demanding — canonical target identity, versions, atomic staged writes, bounded streamed reads, containment — and `dsh-fs-e2b` is ~800 lines of provider meeting it. Shell execution is the story's own Epic Gate (`whoami` returns the remote machine), and the split world it leaves is recorded as the first limitation in both package READMEs rather than papered over.

**Swapping the composition per session instead of routing per call.** Rejected: `ctx.fs`/`ctx.subprocess`/`ctx.shell` are root-scoped, and a preset mount is chosen by a person per session, not derived from a Workspace. Per-call resolution is also what makes Scenario 7 true by construction — a local Workspace takes the inherited path with nothing to bypass.

**Intercepting `tools/execute`, as the story specifies.** Rejected: this codebase's answer to "swap how a capability is performed" is a Service Provider behind the seam, not a listener that rewrites another plugin's calls. A wrapper at the tool layer would also have to re-implement the deadline, output-bounding, and cancellation semantics the executor already owns.

**An SSH subprocess provider (`ctx.subprocess`) instead of a bash executor.** Rejected: the subprocess seam has no session either, and it is the wrong altitude — its vocabulary is argv, process trees, and local signals, most of which have no remote counterpart. Routing at the bash seam keeps one provider owning one command's whole lifecycle.

**Reusing the system `ssh` binary through the existing subprocess seam.** Rejected: password authentication needs `sshpass` or an askpass helper on every platform the harness runs on, which is a portability and a security regression at once. `ssh2` is a maintained pure-JS client with no native build required (its optional `cpu-features` addon stays unbuilt).

**A per-configuration AES key managed by this domain.** Rejected under "prefer maintained dependencies and existing seams": it would duplicate the credential provider's precedence rules, file permissions, and external-edit publication for one consumer, and the key itself would then need somewhere to live.

**Letting a removed configuration demote its Workspaces to local execution.** Rejected: the whole point of the choice is that some work must not run on the operator's machine. A Workspace pointing at a configuration that no longer exists fails its commands and says so.

## Testing

The domain's suite drives a doubled SSH server (`vi.mock('ssh2')`) over a real storage-domain global and a credential double: every connection-test arm (success with the remote's identification, authentication refusal, unreachable host), the fixed algorithm allowlist actually reaching the client, storing and its refusals (a machine that refused, a duplicate name, each unusable field rejected before anything reaches the network), the host-key pin refusing a substituted machine and being dropped by a moved endpoint, removal taking the credential with the record, and every arm of `resolveForSession`. Two assertions exist only to keep a secret out of places it must never reach: the stored record serializes without the password, and a classified refusal's message does not contain it.

The transport's own suite covers script composition (the `cd … || exit 1` guard, exported environment, single-quote escaping), the failure classification table, bounded capture, and the pool's reuse, credential-change retirement, death eviction, release, and disposal — the pool takes its connector as a constructor parameter, so those run without a socket.

The executor's suite proves the routing rule from both sides: a spec with no target runs a REAL local process and never touches the domain double, while a routed one reports the remote's output, exit code, and signal, enters the configuration's working directory rather than the local workdir, exports the same terminal environment, and fails terminally when the connection cannot be opened. Background runs cover settlement, a connection that failed before the command started, and a kill that lands while the channel is still opening.

The browser suites cover the Settings form's earned Save (disabled until a passing test, withdrawn by a connection-field edit, retained across a rename), each refusal's rendering, removal, and the credential-shaped fields; the step's auto-answer with nothing configured, its choice recording, and its dismissal; and the registration/disposal of both surfaces. The picker suite proves the owner half: a directory is adopted straight away with no occupant, waits for the step with one, and is abandoned when the step is dismissed or its occupant unloads.

Workspace and apiproxy suites gain the durable and wire round-trips, and the registry's existing legacy-record fixtures now prove the `executionTarget` default continuously, as they already do for `source`.

The shipped-composition pin in `apps/cli` now asserts the composed row ids are unique before indexing them. Retiring a base row belongs at a patch's TOP LEVEL; declaring it under `insert:` adds a SECOND row of that id, which the Loader rejects only when the tree mounts — and a plain `Map` over the composed list silently collapses the duplicate, so the pin has to name it first. `apps/web`'s shipped-composition scenario catches the same fault, but only in the built `test:web` lane.

No snapshot changed: the shipped base composition still mounts `bash-sandbox`, so no assembled transcript's model-visible output moves. The web-app layer is where `bash-remote` replaces it. The Settings dialog golden gains the `sandboxes` section row.

## Consequences

- A sandboxed Workspace's world is split: its bash commands run remotely while its file tools still read and write the host machine. This is the deferred `fs` provider's absence and it is the first thing to fix.
- The model is told the local file policy (`sandbox:policy` names a host path) even for a session whose commands run elsewhere. Nothing currently reconciles the two.
- Composing `bash-remote` in place of `bash-sandbox` is a web-app-layer decision; a deployment that forgets it gets a Settings page that stores machines nothing routes to.
- `ShellExecSpec` gained a required-but-nullable `remote` field, so every executor and every test that builds a spec literal names it — the same cost `sandboxPolicy` already imposes.
- `dsh-tool-bash` now type-imports `@deepseek-ai/dsh-remote-host`, mirroring its existing `dsh-sandbox-policy` import. The runtime service stays optional; only the declaration is shared.
- Host-key trust is on-first-use, there is no `update` surface in Settings yet, and a configuration deleted while a Workspace points at it breaks that Workspace's commands. Each is recorded in the package READMEs.
- The deletion verb is `delete`, not `remove`: the browser-side namespace service carrying a Remote reserves `remove` for un-installing a method and refuses a colliding endpoint when the client plugin mounts. Nothing checks that reserved set at generation time, so the collision surfaces as a failed browser boot.
