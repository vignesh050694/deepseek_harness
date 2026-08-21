# Workspaces

A workspace is the persistent record of a directory the user works in: a stable id over a canonical path, a display title, and the ordered account of sessions that belong to it. The subsystem is one package ([dsh-workspace](../../packages/workspace/workspace), `ctx.workspaceRegistry`) — an optional host-side capability, not part of the agent-loop spine, and invisible to models (no tools, no prompt text, no session events). It stores its records through the [storage domain form](storage.md) and validates session membership against [`SessionHeader.cwd`](persistence.md#sessionheader--metadata-beside-the-log), so `storageDomain` and `sessionPersistence` are mandatory startup dependencies: an unavailable persistence peer leaves the plugin pending rather than being mistaken for an empty history. Design record: [domain KV storage Agent Note](../../.agents/notes/proposed/architecture/2026-07-24-domain-kv-storage-and-workspace.md); bootstrap and GUI ordering: [Workspace UI product-flow Agent Note](../../.agents/notes/implemented/feature/2026-07-25-workspace-ui-product-flow.md).

Source: [`packages/workspace/workspace/src/types.ts`](../../packages/workspace/workspace/src/types.ts)

## Identity

```ts type-equiv
/**
 * Identifies one workspace record. A generated uuid, never the path: path
 * normalization rewrites paths, and a reference anchor must stay stable.
 */
type WorkspaceId = Branded<'WorkspaceId'>
```

`WorkspaceId` is a [branded id](core.md#branded-ids). Path identity is separate: `realpathNormalize` (`fs.realpath`; trailing slashes, `..`, and symlinks resolved) is the one uniqueness canon — workspace paths are stored canonicalized, uniqueness is string equality of canonical paths (a symlink to an owned directory collides), and attach-time session cwd checks go through the same canon.

## The workspace entity

Consumers see only the `Workspace` interface; the implementation stays package-private.

```ts type-equiv
/**
 * Where a workspace's directory came from. `local` is a directory the operator
 * already had; `github` is a working copy this harness cloned, and carries the
 * facts a later refresh needs without re-reading `.git`.
 */
type WorkspaceSource =
  | { readonly kind: 'local' }
  | {
    readonly kind: 'github'
    /** `owner/name` identity of the cloned repository. */
    readonly fullName: string
    /** Plain HTTPS remote the working copy was cloned from (never token-bearing). */
    readonly remoteUrl: string
    /** Branch checked out at clone time. */
    readonly defaultBranch: string
  }
```

```ts type-equiv
/**
 * One workspace: a stable id over an existing directory, a display title, and
 * an ordered candidate account of sessions. Membership requires both an id in
 * that account and a session header whose canonical cwd equals the workspace
 * path. Consumers only see this interface; the implementation stays private.
 */
interface Workspace {
  /** Stable record id (generated uuid). */
  readonly id: WorkspaceId

  /**
   * Canonical directory path: the `fs.realpath` of the path given at create
   * time (trailing slashes, `..`, and symlinks all resolved). Never rewritten
   * afterwards, even when the directory disappears (see {@link status}).
   */
  readonly path: string

  /** Display title. Defaults to `basename(path)` at create; duplicates are allowed. */
  readonly title: string

  /**
   * Where this directory came from, stamped at create and never rewritten. A
   * record written before this field existed reads as `{ kind: 'local' }`:
   * every workspace that predates repository provisioning was an adopted
   * local directory.
   */
  readonly source: WorkspaceSource

  /**
   * Where this workspace's agent commands execute, stamped at create and
   * never rewritten. A record written before remote execution existed reads
   * as `{ kind: 'local' }`: every workspace that predates it ran on the
   * operator's own machine.
   */
  readonly executionTarget: WorkspaceExecutionTarget

  /** ISO-8601 creation instant, stamped at create and never rewritten. */
  readonly createdAt: string

  /** ISO-8601 instant of the last durable mutation (create counts as one). */
  readonly updatedAt: string

  /**
   * Header-validated sessions in manually owned order: a new session is
   * prepended at attach, explicit reordering goes through
   * `insertSessionBefore`, and activity never reorders. The durable candidate
   * account is filtered synchronously: missing headers, invalid cwd values,
   * and canonical cwd mismatches are never returned. A subsequent workspace
   * mutation prunes those filtered candidates durably.
   */
  readonly sessionIds: readonly SessionId[]

  /**
   * Replace the display title durably.
   * @param title - New title; any string, duplicates across workspaces allowed.
   * @returns resolution after durability.
   */
  setTitle(title: string): Promise<void>

  /**
   * Prepend a session to this workspace's candidate account. An already
   * accounted id resolves without writing, aside from the durable
   * filtered-candidate prune every accepted mutation performs. A new id's
   * live or persisted
   * header cwd must resolve to an existing directory equal to {@link path};
   * unknown ids, missing or invalid cwd values, and mismatches reject without
   * writing.
   * @param sessionId - The session to record.
   * @returns resolution after durability.
   */
  attachSession(sessionId: SessionId): Promise<void>

  /**
   * Move an accounted session within the manual order, DOM-insertBefore-like:
   * with an anchor the session lands before it, without one it appends to the
   * end. Only the moved id changes position. A session or anchor absent from
   * the account rejects without writing; a move to the current position
   * resolves without writing, aside from the durable filtered-candidate
   * prune every accepted mutation performs; decided on the domain write
   * chain.
   * @param sessionId - The accounted session to move.
   * @param beforeSessionId - Accounted anchor to insert before; omitted appends.
   * @returns resolution after durability.
   */
  insertSessionBefore(sessionId: SessionId, beforeSessionId?: SessionId): Promise<void>

  /**
   * Remove a session from this workspace's account. Idempotent: an id not on
   * the account resolves without writing, aside from the durable
   * filtered-candidate prune every accepted mutation performs; decided on
   * the domain write chain like attach. Never touches the session's own stored log.
   * @param sessionId - The session to remove.
   * @returns resolution after durability.
   */
  detachSession(sessionId: SessionId): Promise<void>

  /**
   * Live directory check, uncached: whether {@link path} currently exists and
   * is a directory. A missing directory never mutates the record — the
   * directory may only be temporarily moved.
   * @returns `'ok'` when the directory exists, `'missing-dir'` otherwise.
   */
  status(): Promise<'ok' | 'missing-dir'>
}
```

```ts type-equiv
/**
 * Where a workspace's agent commands execute. `local` is the operator's own
 * machine; `sandbox` routes every shell command to a configured remote host.
 *
 * `sandboxName` is the display label recorded at create, beside the id that
 * actually addresses the configuration — the same stamped-at-create rule
 * {@link WorkspaceSource}'s repository facts follow. Renaming a sandbox in
 * Settings therefore does not rewrite the label an existing workspace shows.
 */
type WorkspaceExecutionTarget =
  | { readonly kind: 'local' }
  | {
    readonly kind: 'sandbox'
    /** The remote-host configuration every command in this workspace routes to. */
    readonly sandboxId: RemoteHostId
    /** Display label recorded when the workspace was created. */
    readonly sandboxName: string
  }
```

A workspace's `source` records how its directory came to exist: the operator adopted one they already had, or the harness cloned it from a repository, in which case the record keeps the repository identity, the plain remote, and the branch so a later refresh needs no `.git` read. Only the creator knows which, so the origin is an argument to `create` rather than something the registry infers, and nothing rewrites it afterwards. Ownership truth is the record's ordered `sessionIds`, never derived from session cwd — but membership requires both: an id on the account and a header whose canonical cwd equals the workspace path, so one session structurally belongs to at most one workspace. Failed writes reject (`insertSessionBefore` account errors as `WorkspaceMoveInvalidError`, storage failures as plain errors); every accepted mutation stamps `updatedAt` and durably prunes candidates that no longer pass the membership check.

## The registry: `ctx.workspaceRegistry`

`WorkspaceRegistry` ([signatures](#ctxworkspaceregistry--workspaceregistry)) owns registration and resolution. `create(path, { title?, source? })` canonicalizes the path, rejects a nonexistent path (the original `ENOENT`) or a non-directory, returns the existing entity unchanged when the canonical path is already owned — origin included, so re-adopting a path never rewrites where it came from — and otherwise creates a record with `title ?? basename(path)` and `source ?? { kind: 'local' }` prepended to the durable registry order — a new record cannot duplicate an existing display title (`WorkspaceNameConflictError`). `get(id)` and the ordered `list()` are synchronous cache reads; `resolveByPath(path)` applies the same realpath canon without creating. `delete(id)` removes only the registration, order entry, and session account — the directory, user files, live sessions, and persisted logs are never touched, so those sessions become Ungrouped ([decision](../../.agents/notes/implemented/feature/2026-07-27-workspace-registration-deletion.md)); unknown ids return `false`. Create and delete persist a pending-mutation marker before their two writes (record + order) can diverge; startup resolves exactly the marked mutation — by deleting the marked table row, which completes an interrupted delete and rolls back an interrupted create (the registration is re-creatable, so rollback is the safe direction) — and an unmarked order/table mismatch fails loud as corruption.

Sessions get their cwd at create time from whoever creates them, not from this registry — the API gateway resolves a new session's cwd from the chosen workspace's `path` (falling back to an explicit or default cwd), creates the session so the cwd lands in its immutable [`SessionHeader`](persistence.md#sessionheader--metadata-beside-the-log), then calls `attachSession`, which re-validates that stored header cwd against the workspace path. On the first successful start, the registry bootstraps history from persisted headers alone (`id`, `cwd`, `createdAt` — never event bodies), grouping sessions with a valid canonical cwd into per-directory workspaces, newest first; the initialized marker is written last so an interrupted bootstrap resumes safely. The bootstrap is one-time: cwd-less legacy sessions stay Ungrouped, and sessions created afterwards join a workspace only through `attachSession`.

## Consumers

[dsh-host-apiproxy](../../packages/host/apiproxy) is the product consumer: it serves workspace CRUD to GUI clients over `ctx.workspaceRegistry` and performs the create-session-then-attach flow above. [dsh-agent-instructions](../../packages/context/agent-instructions) is **not** a consumer despite the name: it discovers AGENTS.md-style instruction files under an agent's own cwd and never touches `ctx.workspaceRegistry` — the shared word refers to the user's working directory, not to this registry's entities.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — this section is byte-identical in both language sides of the page. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxdirectorypicker--directorypicker-abstract-seam"></a>

### `ctx.directoryPicker` — `DirectoryPicker` (abstract seam)

Abstract directory-picking service. Subclass, implement `capability()`, and load the subclass as a plugin — it registers as `ctx.directoryPicker` (one implementation per context; loading a second throws, cordis' standard duplicate-service behavior). The capability object must be stable for the service lifetime: consumers may capture it across calls.

```ts cordis-catalog
/**
 * The backend's interaction capability.
 * @returns the discriminated capability consumers switch on.
 */
abstract capability(): DirectoryPickerCapability
```

Source: [`packages/host/directory-picker/src/index.ts:131`](../../packages/host/directory-picker/src/index.ts)

<a id="ctxprojectdeployment--projectdeploymentruntime"></a>

### `ctx.projectDeployment` — `ProjectDeploymentRuntime`

The deployment runtime (`ctx.projectDeployment`): what one workspace runs to build and start itself, and the environment its commands need.

Two rules govern it. **A read is a fresh read**: the steps are derived from the workspace's manifests every time, so a project that grew a build script since the last read reports one. **A saved list is not the derivation's to replace**: once a person stores steps, a read returns exactly those and reports separately whether the manifests now imply something else.

```ts cordis-catalog
/**
 * Describe one workspace's deployment as of now.
 * @param workspaceId - Workspace to describe.
 * @param signal - Cancellation for the manifest reads.
 * @returns the configuration in force, or an explicit refusal.
 */
async describe(workspaceId: WorkspaceId, signal?: AbortSignal): Promise<DeploymentResult>

/**
 * Replace the workspace's steps with the list a person authored. The whole
 * list is submitted every time, so editing, adding, deleting, and reordering
 * are one operation and no step identity has to survive between them.
 * @param workspaceId - Workspace to store the steps for.
 * @param steps - The complete ordered list, which may be empty.
 * @param signal - Cancellation for the manifest reads the stored fingerprint is taken from.
 * @returns the configuration now in force, or an explicit refusal.
 */
async saveSteps( workspaceId: WorkspaceId, steps: readonly DeploymentStepInput[], signal?: AbortSignal, ): Promise<DeploymentResult>

/**
 * Discard the saved steps, so the next read derives them again. The
 * workspace's variables are untouched: they are what a person configured,
 * not what the derivation guessed.
 * @param workspaceId - Workspace to reset.
 * @returns the configuration now in force, or an explicit refusal.
 */
async resetSteps(workspaceId: WorkspaceId): Promise<DeploymentResult>

/**
 * Store one environment variable's value. The value goes to the credential
 * store under this workspace's namespaced reference; this package records
 * only that the workspace has the name.
 * @param workspaceId - Workspace the variable belongs to.
 * @param key - POSIX environment-variable name.
 * @param value - The value, which is never stored or returned here.
 * @returns the configuration now in force, or an explicit refusal.
 */
async setVariable(workspaceId: WorkspaceId, key: string, value: string): Promise<DeploymentResult>

/**
 * Remove one environment variable, value included.
 * @param workspaceId - Workspace the variable belongs to.
 * @param key - The name to remove; removing an absent one is a no-op.
 * @returns the configuration now in force, or an explicit refusal.
 */
async deleteVariable(workspaceId: WorkspaceId, key: string): Promise<DeploymentResult>

/**
 * Store every assignment of a `.env` document.
 *
 * The document is read before anything is stored, so a file the reader
 * cannot fully understand changes nothing: a partial import leaves a person
 * believing the whole file landed. Values are never expanded — no `$NAME`,
 * no command substitution — because the file arrives from outside the
 * harness.
 * @param workspaceId - Workspace the variables belong to.
 * @param document - The file's text.
 * @param overwrite - Whether an assignment for a key the workspace already has replaces it.
 * @returns what was stored and what was skipped, or an explicit refusal.
 */
async importDotenv(workspaceId: WorkspaceId, document: string, overwrite: boolean): Promise<DeploymentImportResult>

/**
 * The environment one workspace's commands run with.
 *
 * Host-only, and deliberately not a Remote verb: this is the one operation
 * that returns values, and it exists for the shell seam that puts them in a
 * child process's environment. A key whose credential no longer resolves is
 * omitted rather than passed as an empty string, which would shadow an
 * ambient value with a blank.
 * @param workspaceId - Workspace whose commands are about to run.
 * @returns every configured variable, keyed by the name the command sees.
 */
async resolveEnvironment(workspaceId: WorkspaceId): Promise<Record<string, string>>

/**
 * Describe one workspace's deployment for a browser client.
 * @param workspaceId - Workspace to describe.
 * @returns the configuration in force, or an explicit refusal.
 */
@Remote('read') read(workspaceId: WorkspaceId): Promise<DeploymentResult>

/**
 * Replace the workspace's steps for a browser client.
 * @param workspaceId - Workspace to store the steps for.
 * @param steps - The complete ordered list.
 * @returns the configuration now in force, or an explicit refusal.
 */
@Remote('saveSteps') saveStepsRemote(workspaceId: WorkspaceId, steps: readonly DeploymentStepInput[]): Promise<DeploymentResult>

/**
 * Discard the saved steps for a browser client.
 * @param workspaceId - Workspace to reset.
 * @returns the configuration now in force, or an explicit refusal.
 */
@Remote('resetSteps') resetStepsRemote(workspaceId: WorkspaceId): Promise<DeploymentResult>

/**
 * Store one environment variable for a browser client.
 * @param workspaceId - Workspace the variable belongs to.
 * @param key - POSIX environment-variable name.
 * @param value - The value, which no reply ever carries back.
 * @returns the configuration now in force, or an explicit refusal.
 */
@Remote('setVariable') setVariableRemote(workspaceId: WorkspaceId, key: string, value: string): Promise<DeploymentResult>

/**
 * Remove one environment variable for a browser client.
 * @param workspaceId - Workspace the variable belongs to.
 * @param key - The name to remove.
 * @returns the configuration now in force, or an explicit refusal.
 */
@Remote('deleteVariable') deleteVariableRemote(workspaceId: WorkspaceId, key: string): Promise<DeploymentResult>

/**
 * Import a `.env` document for a browser client.
 * @param workspaceId - Workspace the variables belong to.
 * @param document - The file's text.
 * @param overwrite - Whether an assignment for an existing key replaces it.
 * @returns what was stored and what was skipped, or an explicit refusal.
 */
@Remote('importDotenv') importDotenvRemote(workspaceId: WorkspaceId, document: string, overwrite: boolean): Promise<DeploymentImportResult>
```

Source: [`packages/workspace/project-deployment/src/index.ts:110`](../../packages/workspace/project-deployment/src/index.ts)

<a id="ctxprojectinfo--projectinforuntime"></a>

### `ctx.projectInfo` — `ProjectInfoRuntime`

The project-info runtime (`ctx.projectInfo`): reads one workspace's manifests and reports the stack they prove, the tools they require, and the setup they imply.

Every read is a fresh read. There is no stored result and no cache: the facts live in files a person edits between one read and the next, and the whole read costs a fixed handful of stats plus, on a local workspace, one `--version` invocation per required tool.

```ts cordis-catalog
/**
 * Describe one workspace as of now.
 * @param workspaceId - Workspace to describe.
 * @param signal - Cancellation for the manifest reads and the probes.
 * @returns the info, or an explicit refusal.
 */
async describe(workspaceId: WorkspaceId, signal?: AbortSignal): Promise<ProjectInfoReadResult>

/**
 * Install the composition's analyzer: the model-backed stack detection a
 * surface falls back to when the manifest read proves nothing.
 * @param analyzer - The analyzer to install.
 * @returns the disposer that removes it.
 */
registerAnalyzer(analyzer: ProjectInfoAnalyzer): () => void

/**
 * Derive one workspace's stack through the registered analyzer. This is the
 * expensive answer — it spends a model request — so the runtime never runs
 * it as part of {@link describe}; a surface asks for it when the manifest
 * read reported nothing.
 *
 * One analysis runs per workspace at a time: a second caller joins the run
 * already in flight rather than starting a competing one, which is what
 * keeps a reopened dialog from paying twice.
 * @param workspaceId - Workspace to analyze.
 * @param signal - Cancellation for the run that this call starts; a joined run keeps its own.
 * @returns the analysis, or an explicit refusal.
 */
analyze(workspaceId: WorkspaceId, signal?: AbortSignal): Promise<ProjectAnalysisResult>

/**
 * Describe one workspace for a browser client.
 * @param workspaceId - Workspace to describe.
 * @returns the info, or an explicit refusal.
 */
@Remote('read') read(workspaceId: WorkspaceId): Promise<ProjectInfoReadResult>

/**
 * Derive one workspace's stack for a browser client.
 * @param workspaceId - Workspace to analyze.
 * @returns the analysis, or an explicit refusal.
 */
@Remote('analyze') analyzeRemote(workspaceId: WorkspaceId): Promise<ProjectAnalysisResult>
```

Source: [`packages/workspace/project-info/src/index.ts:107`](../../packages/workspace/project-info/src/index.ts)

<a id="ctxworkspacefileexplorer--workspacefileexplorer"></a>

### `ctx.workspaceFileExplorer` — `WorkspaceFileExplorer`

Workspace-scoped read-only file explorer service. Resolves workspace ids through the workspace registry, reads directory entries and file content through the filesystem seam, and enforces `.gitignore` filtering and path-containment on every call.

```ts cordis-catalog
/**
 * List direct children of a directory within a workspace, filtered by
 * `.gitignore` rules and the built-in ignore set. The resolved directory is
 * validated to be inside the workspace root; path-traversal attempts are
 * rejected.
 * @param workspaceId - target workspace.
 * @param relDir - relative directory path from workspace root; `''` or
 *   `undefined` lists the root itself.
 * @param signal - aborts the filesystem reads.
 * @returns the filtered entry list and a `truncated` flag.
 */
async listEntries( workspaceId: WorkspaceId, relDir: string = '', signal?: AbortSignal, ): Promise<{ entries: ExplorerEntry[]; truncated: boolean }>

/**
 * Read a file within a workspace. Text files are returned as UTF-8; images
 * are returned as base64 with a media-type hint; binary files that fail
 * the text-decoding gate are returned as base64 with a "cannot preview"
 * media type. Large files exceeding the configured cap report `truncated`
 * and do not load the full content.
 * @param workspaceId - target workspace.
 * @param relPath - relative file path from workspace root.
 * @param signal - aborts the filesystem reads.
 * @returns the file content, encoding, media type, size, and truncation flag.
 */
async readFile( workspaceId: WorkspaceId, relPath: string, signal?: AbortSignal, ): Promise<ExplorerFileContent>
```

Source: [`packages/host/workspace-file-explorer/src/index.ts:189`](../../packages/host/workspace-file-explorer/src/index.ts)

<a id="ctxworkspaceregistry--workspaceregistry"></a>

### `ctx.workspaceRegistry` — `WorkspaceRegistry`

Durable workspace registry. Startup waits for `sessionPersistence`, builds one canonical-cwd header index, and completes the one-time history bootstrap before the service becomes active. The persistence dependency is mandatory so an unavailable peer can never be mistaken for an empty history and commit the initialized marker.

```ts cordis-catalog
/**
 * Create or reuse a workspace for an existing directory. The path is
 * canonicalized through `fs.realpath`; a nonexistent path rejects with the
 * original error and a non-directory rejects. Repeated calls for the same
 * canonical path return the existing entity without changing its title or
 * its source — the first registration owns both.
 * A newly created workspace is prepended to the durable registry order.
 * Different canonical paths may share a display title.
 * @param path - Existing directory to own, in any path spelling.
 * @param options - Record fields applied only when a new record is created.
 * @returns the existing or newly durable workspace.
 */
async create(path: string, options: WorkspaceCreateOptions = {}): Promise<Workspace>

/**
 * Look up a workspace by id.
 * @param id - Workspace id.
 * @returns the workspace, or `undefined` when unknown.
 */
get(id: WorkspaceId): Workspace | undefined

/**
 * Synchronous workspace projection in durable registry order. Every
 * entity's `sessionIds` getter is already filtered by the startup/live
 * canonical-cwd header index; this method performs no persistence reads.
 * @returns a fresh ordered array of workspace entities.
 */
list(): Workspace[]

/**
 * Delete one workspace registration while retaining its directory and every
 * session log. The durable order is updated before the table deletion; a
 * failed table write restores the prior order and keeps the entity
 * published. Unknown ids are an idempotent no-op for domain callers.
 * @param id - Workspace registration to remove.
 * @returns `true` when a record was deleted, `false` when it was unknown.
 */
delete(id: WorkspaceId): Promise<boolean>

/**
 * Move one workspace within the durable display order, DOM-insertBefore-like.
 * With an anchor it lands before that workspace; without one it appends.
 * @param id - Workspace to move.
 * @param beforeId - Workspace anchor; omitted appends.
 * @returns the complete committed workspace order.
 */
insertBefore(id: WorkspaceId, beforeId?: WorkspaceId): Promise<readonly WorkspaceId[]>

/**
 * Archive one session durably. The session must exist (live or in session
 * persistence); its workspace accounting — or lack of one — is irrelevant.
 * An already archived id resolves without writing.
 * @param sessionId - The session to archive.
 * @returns resolution after durability.
 */
archiveSession(sessionId: SessionId): Promise<void>

/**
 * Resolve by canonical directory path without creating or mutating a
 * workspace. A missing path rejects during `realpath`; an existing unowned
 * directory returns `undefined`.
 * @param path - Existing directory path in any spelling.
 * @returns the workspace owning the canonical path, when one exists.
 */
async resolveByPath(path: string): Promise<Workspace | undefined>
```

Types: [SessionId](core.md)

Source: [`packages/workspace/workspace/src/index.ts:115`](../../packages/workspace/workspace/src/index.ts)
<!-- END GENERATED cordis-surface -->
