# Remote Sandbox Execution

[dsh-remote-host](../../packages/remote-host/remote-host) (`ctx.remoteHosts`) owns the machines a Workspace can run its agent commands on instead of the operator's own: the stored connection configurations, the credential behind each one, the connection test that proves a configuration works, and the pooled SSH connections routed commands travel over. [dsh-bash-remote](../../packages/remote-host/bash-remote) is the executor that runs commands through it, and [dsh-client-ui-remote-host](../../packages/client/ui-remote-host) is the browser half: the Settings page that manages the machines and the step that chooses one while a Workspace is being added.

The domain is model-free — no operation performs a model request — and root-scoped: the configurations belong to the deployment, not to a session. What IS per-session is where a command runs, and that is a Workspace fact: `WorkspaceRegistry` stores an execution target on each record, and `resolveForSession` reads it. A deployment that composes no sandbox therefore behaves exactly as it did before this subsystem existed, because every Workspace resolves to local execution.

Two neighbouring subsystems answer different questions and are composed together. [The file sandbox](sandbox.md) confines a process on THIS machine; a remote host is isolation by being a different machine. A routed command is not confined by the local sandbox — it never touches this filesystem — so a routed result carries no local enforcement facts.

Source: [`packages/remote-host/remote-host/src/types.ts`](../../packages/remote-host/remote-host/src/types.ts)

## Public types

The default SSH port (`DEFAULT_SSH_PORT`, 22) is applied when a create request or a draft omits one.

```ts type-equiv
/**
 * Identifies one remote-host configuration. Minted as `rh` followed by hex,
 * never derived from the name: renaming a sandbox must not orphan the
 * workspaces and the stored secret that point at it.
 */
type RemoteHostId = Branded<'RemoteHostId'>
```

```ts type-equiv
/** Which credential a configuration authenticates with. */
type RemoteHostAuthKind = 'password' | 'privateKey'
```

```ts type-equiv
/**
 * One configured remote sandbox as every reader outside the domain sees it.
 * The credential is represented by {@link authKind} alone; the value itself
 * lives in the credential seam and never enters this projection.
 */
interface RemoteHost {
  /** Stable identity, referenced by workspaces and by the stored secret. */
  readonly id: RemoteHostId
  /** Operator-chosen display name, unique across the store. */
  readonly name: string
  /** Hostname or IP address of the SSH endpoint. */
  readonly host: string
  /** TCP port of the SSH endpoint. */
  readonly port: number
  /** Login user. */
  readonly username: string
  /** Which credential the stored secret is. */
  readonly authKind: RemoteHostAuthKind
  /**
   * Absolute remote directory every routed command starts in. Absent runs
   * commands in whatever directory the login shell selects, which is the
   * remote user's home on a stock server.
   */
  readonly workdir?: string
  /**
   * SHA-256 fingerprint of the SSH host key this endpoint presented on the
   * connection test that stored it (`SHA256:<base64>`, OpenSSH spelling).
   * Every later connection refuses a different key: the configuration carries
   * a password, and handing it to whatever answers the address is exactly the
   * interception this field exists to stop. Absent only for a record written
   * before a test recorded one.
   */
  readonly hostKeyFingerprint?: string
  /** Epoch milliseconds of the create mutation. */
  readonly createdAt: number
  /** Epoch milliseconds of the last durable mutation (create counts as one). */
  readonly updatedAt: number
  /**
   * Epoch milliseconds of the last connection test this configuration passed,
   * absent while it has never passed one. A configuration is saved only after
   * a passing test, so absence means the credential was rewritten by a later
   * update that was never re-tested.
   */
  readonly verifiedAt?: number
}
```

```ts type-equiv
/**
 * The credential half of one configuration. Accepted on every write and on an
 * unsaved-draft test; returned by nothing.
 */
type RemoteHostSecret =
  | {
    readonly kind: 'password'
    /** The login password. */
    readonly password: string
  }
  | {
    readonly kind: 'privateKey'
    /** PEM-encoded private key text. */
    readonly privateKey: string
    /** Passphrase protecting the key, absent for an unencrypted key. */
    readonly passphrase?: string
  }
```

```ts type-equiv
/** The endpoint fields shared by a create request and an unsaved test draft. */
interface RemoteHostEndpoint {
  /** Hostname or IP address. */
  readonly host: string
  /** TCP port; omitted uses {@link DEFAULT_SSH_PORT}. */
  readonly port?: number
  /** Login user. */
  readonly username: string
  /** Absolute remote working directory; omitted uses the login shell's default. */
  readonly workdir?: string
}
```

```ts type-equiv
/** The fields a person supplies when adding one sandbox configuration. */
interface CreateRemoteHostRequest extends RemoteHostEndpoint {
  /** Display name; non-empty, trimmed, and unique across the store. */
  readonly name: string
  /** The credential to store for this configuration. */
  readonly secret: RemoteHostSecret
}
```

```ts type-equiv
/**
 * The fields a person may revise. Every field is optional and an omitted one
 * is left as stored; supplying {@link secret} replaces the stored credential
 * and clears the configuration's verified stamp.
 */
interface UpdateRemoteHostRequest {
  /** The configuration to revise. */
  readonly id: RemoteHostId
  /** New display name. */
  readonly name?: string
  /** New hostname or IP address. */
  readonly host?: string
  /** New TCP port. */
  readonly port?: number
  /** New login user. */
  readonly username?: string
  /** New remote working directory; the empty string clears it. */
  readonly workdir?: string
  /** Replacement credential. */
  readonly secret?: RemoteHostSecret
}
```

```ts type-equiv
/** Identifies one configuration for a read-only operation. */
interface RemoteHostRef {
  /** The configuration to address. */
  readonly id: RemoteHostId
}
```

```ts type-equiv
/** An unsaved form's endpoint and credential, tested before anything is stored. */
interface RemoteHostDraft extends RemoteHostEndpoint {
  /** The credential to authenticate the test with. */
  readonly secret: RemoteHostSecret
}
```

```ts type-equiv
/**
 * What to test: a stored configuration by id, or an unsaved draft. The draft
 * arm is what lets the Settings form gate its Save on a passing test, since
 * nothing has been stored to address by id yet.
 */
type TestRemoteHostRequest =
  | { readonly kind: 'stored'; readonly id: RemoteHostId }
  | { readonly kind: 'draft'; readonly draft: RemoteHostDraft }
```

```ts type-equiv
/** Every configuration the store holds, in creation order. */
interface RemoteHostListResult {
  /** The stored configurations, secrets excluded by construction. */
  readonly hosts: readonly RemoteHost[]
}
```

```ts type-equiv
/** One configuration after a create or update. */
interface RemoteHostMutationResult {
  /** The stored configuration as it now reads. */
  readonly host: RemoteHost
}
```

```ts type-equiv
/** Acknowledgement of one deletion. */
interface DeleteRemoteHostResult {
  /** True when a configuration was deleted; false when the id held none. */
  readonly deleted: boolean
}
```

```ts type-equiv
/**
 * The outcome of one connection test. A refusal is reported as a value rather
 * than thrown: the form renders the reason beside the fields that produced it,
 * and every arm — timeout, authentication, unreachable host — is a normal
 * answer to "can these credentials reach that machine".
 */
interface TestRemoteHostResult {
  /** Whether the endpoint accepted the credential and answered a probe command. */
  readonly ok: boolean
  /**
   * The remote's own identification (`uname -sr` output, trimmed) on success.
   * Present only when {@link ok}.
   */
  readonly banner?: string
  /**
   * SHA-256 fingerprint of the host key the endpoint presented, on success.
   * A create or update stores it, so the next connection can refuse a
   * substituted machine.
   */
  readonly hostKeyFingerprint?: string
  /**
   * One sentence naming why the connection failed, safe to render: the
   * credential is never interpolated into it. Present only when not {@link ok}.
   */
  readonly error?: string
  /** Stable classification of the failure, for a surface that branches on it. */
  readonly code?: string
}
```

## Where a command runs

`resolveForSession(session)` is the whole routing decision, and it lives here rather than in the shell tool for one reason: only this domain knows what a sandbox id means. It reads the Workspace registry — the optional `ctx.workspaceRegistry` — for the Workspace accounting the calling session, and answers with that Workspace's target or `undefined`. A deployment with no registry composed (every non-web profile) therefore runs everything locally by construction, with no branch to get wrong.

`dsh-tool-bash` calls it exactly as it calls `ctx.sandboxPolicy.resolve()`: only when the composed executor advertises that it honors the answer (`ctx.shell.remoteCapable`), and always from the calling session. The resolved target crosses the [bash seam](shell.md) as an opaque `{ id, name }` — never an endpoint and never a credential — so nothing a result renders or a log retains can carry one. A composition that advertises routing without this domain fails at tool-plugin load rather than silently running a sandboxed Workspace's commands on the operator's machine.

## Storing a configuration

A configuration is stored only after it has connected. `create` and a credential-changing `update` run the connection test themselves, so "saved" means "reached that machine at least once" no matter which client wrote it; the Settings form's disabled Save button is the affordance for the rule, not the enforcement of it. The same test is what learns the machine's host key.

The credential never enters the record. The durable document carries `authKind` and nothing else about it; the value lives in the [credential seam](credentials.md) under `DSH_REMOTE_HOST_<ID>`, derived from the id rather than the name so a rename cannot orphan it. Every operation re-resolves it, so a revoked or externally edited secret reaches the next command without a restart. `delete` drops the record and then the credential: an orphaned credential is inert, while a record whose secret is missing would fail every command.

`RemoteHost` is the only projection of a configuration that leaves the domain, and it has no field a secret could travel in — which is what makes "never exposed in an API response" a property of the types rather than a rule a caller has to follow.

## The connection

A host key is trusted once and then pinned. The connection test records the endpoint's SHA-256 fingerprint on the configuration, and every later connection refuses a key that does not match — checked inside the handshake's verifier, so a substituted machine never receives the password. Moving a configuration to a different address drops the pin, because that is a different machine until proven otherwise.

The algorithm allowlist is fixed, not configurable: modern authenticated-encryption ciphers, ephemeral key exchanges, encrypt-then-MAC integrity, and SHA-2 host-key signatures. A server offering only legacy ciphers, `ssh-dss` host keys, or truncated MACs fails the handshake instead of silently negotiating them.

One connection is kept per configuration and reused across commands — a fresh handshake per `ls` would dominate every call. An entry is evicted the moment its client closes or errors, so the next command reconnects rather than writing into a dead socket, and it is keyed by the endpoint it was opened against, so editing an address or credential retires it. Disposal closes every pooled connection.

## Running a command remotely

`dsh-bash-remote` is the sandboxing local executor with one arm added. A call with no resolved target takes the inherited local path unchanged. A routed call runs the same command string through the remote login shell with the same model-friendly terminal environment exported first, and starts in the CONFIGURATION's working directory — never the resolved local workdir, which names a path on this machine and would either fail remotely or, worse, succeed against an unrelated directory that shares the spelling.

## Failures

Every transport failure is classified from the fields the SSH client reports — the protocol stage, or the socket error code — into one `RemoteHostError`, and the reported sentence is rebuilt from that classification rather than forwarded, so no message can contain the credential that produced it.

| Code | Meaning |
|---|---|
| `REMOTE_HOST_INVALID_NAME` / `REMOTE_HOST_INVALID_ENDPOINT` / `REMOTE_HOST_INVALID_SECRET` | A field could not be used; refused before anything reaches the network. |
| `REMOTE_HOST_NAME_CONFLICT` | Another configuration already carries that display name. |
| `REMOTE_HOST_NOT_FOUND` | No stored configuration with that id. |
| `REMOTE_HOST_AUTH_FAILED` | The machine refused the credential, or presented a host key other than the pinned one. |
| `REMOTE_HOST_UNREACHABLE` / `REMOTE_HOST_TIMEOUT` | The endpoint could not be reached, or did not complete a handshake in time. |
| `REMOTE_HOST_CONNECTION_FAILED` | A routed command could not reach its sandbox. |

`test` reports every one of these as a VALUE rather than a rejection: each is a normal answer to "can these credentials reach that machine", and the form renders it beside the fields that produced it.

A routed command is different. `REMOTE_HOST_CONNECTION_FAILED` rejects the run — an infrastructure failure by the bash seam's contract — and its message names the cause together with the one recovery a person has: check the host status, or test the connection in Settings. It is deliberately terminal: a machine that refused the connection refuses it again, so the agent stops instead of spending a turn budget rediscovering that the sandbox is down.

## Web surface

[dsh-client-ui-remote-host](../../packages/client/ui-remote-host) contributes two surfaces. The `sandboxes` entry of the `settings.section` list slot lists the configured machines, adds one behind a passing connection test, and deletes one. The execution-target step occupies [ui-workspace](../../packages/client/ui-workspace)'s two execution-target holes and answers, for the Workspace being added, whether its commands run locally or in a named sandbox — rendering only where there is a choice, so a deployment with nothing configured keeps a one-step add flow. `@deepseek-ai/dsh-api-remotes` mounts the generated `remoteHosts` contribution, so the browser half calls `ctx.remote.remoteHosts` and never touches the transport.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — this section is byte-identical in both language sides of the page. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxremotehosts--remotehostservice"></a>

### `ctx.remoteHosts` — `RemoteHostService`

Remote-host service (`ctx.remoteHosts`): the durable, root-scoped store of sandbox configurations plus the SSH connections routed commands run over.

The Remote surface is session-less — the configurations are a deployment's, not a session's — while resolveForSession is host-side only: it answers where one session's commands execute, which is a question only the shell tool asks.

```ts cordis-catalog
/**
 * Read every stored sandbox configuration.
 * @returns the configurations in creation order, credentials excluded.
 */
@Remote('list') list(): Promise<RemoteHostListResult>

/**
 * Store one sandbox configuration, after proving it connects.
 * @param request - endpoint, display name, and credential.
 * @returns the stored configuration.
 * @throws {@link RemoteHostError} for an invalid field, a duplicate name, or
 * a connection the endpoint refused.
 */
@Remote('create') async create(request: CreateRemoteHostRequest): Promise<RemoteHostMutationResult>

/**
 * Revise one stored configuration. A change to the endpoint or the
 * credential is re-tested before it is stored, on the same rule `create`
 * follows; a rename alone is stored without reconnecting.
 * @param request - the configuration id plus the fields to revise.
 * @returns the stored configuration as it now reads.
 * @throws {@link RemoteHostError} for an unknown id, an invalid field, a
 * duplicate name, or a connection the revised endpoint refused.
 */
@Remote('update') async update(request: UpdateRemoteHostRequest): Promise<RemoteHostMutationResult>

/**
 * Delete one stored configuration and its credential. Workspaces still
 * pointing at it keep the reference: a routed command then fails naming the
 * missing configuration, which is the honest answer — silently demoting
 * those workspaces to local execution would run untrusted work on the
 * operator's own machine.
 *
 * Named `delete` rather than `remove` because the browser-side namespace
 * service that carries a Remote reserves `remove` for un-installing a
 * method, and rejects a colliding endpoint when the client plugin mounts.
 * @param ref - the configuration to delete.
 * @returns whether a configuration was deleted.
 */
@Remote('delete') async delete(ref: RemoteHostRef): Promise<DeleteRemoteHostResult>

/**
 * Test whether a configuration — stored or still on the form — reaches its
 * machine. A refusal is a value, not a rejection: every arm is a normal
 * answer to the question the operator asked.
 * @param request - the stored id or the unsaved draft to test.
 * @returns the outcome, with the remote's identification or one sentence of cause.
 */
@Remote('test') async test(request: TestRemoteHostRequest): Promise<TestRemoteHostResult>

/**
 * Route one session's shell commands to a sandbox directory for as long as
 * the caller holds the returned disposer. A binding takes precedence over
 * the session's workspace, which is what lets a caller that owns a checkout
 * on the machine — a story run's per-story clone — put its own agents there
 * without a workspace record for a directory this machine does not have.
 *
 * Binding the same session again replaces the previous target; the disposer
 * of a replaced binding no longer removes anything, so a caller that rebinds
 * keeps only the newest disposer.
 * @param sessionId - the session whose commands route to this directory.
 * @param ref - the sandbox and the absolute directory on it.
 * @returns the disposer that unbinds the session.
 */
bindSession(sessionId: SessionId, ref: RemoteExecutionRef): () => void

/**
 * Where one session's shell commands execute: an explicit binding when the
 * session has one, otherwise the workspace registry's durable answer. A
 * deployment that composes no registry and binds nothing — every non-web
 * profile — runs everything locally by construction.
 * @param session - the calling session, absent for a direct non-agent call.
 * @returns the sandbox to route to, or `undefined` for local execution.
 */
resolveForSession(session: Session | undefined): RemoteExecutionRef | undefined

/**
 * The live connection for one configuration, opening or reusing it.
 * @param ref - the sandbox to reach, with the name a failure is reported under.
 * @returns the stored configuration and its ready connection.
 * @throws {@link RemoteHostError} `REMOTE_HOST_CONNECTION_FAILED`, carrying
 * the transport cause and the one recovery a person has.
 */
async connect(ref: RemoteExecutionAddress): Promise<{ host: RemoteHost; connection: SshConnection }>
```

Types: [Session](session.md) · [SessionId](core.md)

Source: [`packages/remote-host/remote-host/src/index.ts:316`](../../packages/remote-host/remote-host/src/index.ts)
<!-- END GENERATED cordis-surface -->
