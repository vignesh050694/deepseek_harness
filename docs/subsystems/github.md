# GitHub Integration

[dsh-github](../../packages/github/github) (`ctx.github`) connects one GitHub account to the harness, turns a repository it can reach into a local working copy an agent session can edit, and moves that copy forward later. It is the host half of the Web GitHub surfaces ([dsh-client-ui-github](../../packages/client/ui-github)) — the Settings card and the repository chooser behind the workspace GitHub source — and the provisioning step behind the user-story Develop flow: a story executed against a GitHub destination runs in the checkout this domain produced. The integration is model-free — no operation performs a model request — and root-scoped: nothing here is session state.

Only the device flow is opt-in. Without an OAuth App `clientId` in the plugin config, `startDeviceFlow` and `pollDeviceFlow` fail with `GITHUB_NOT_CONFIGURED` and `status()` answers `configured: false`, which a surface renders as the device flow being unavailable rather than an action that must fail; the token route and every token-based operation stay available, so a deployment that registers no OAuth App still connects an account. The [package README](../../packages/github/github/README.md) owns the configuration table and the deferred work.

Source: [`packages/github/github/src/types.ts`](../../packages/github/github/src/types.ts)

## Public types

```ts type-equiv
/** The OAuth scope granted to the connected access token (a GitHub scope string, e.g. `repo`). */
type GithubScope = string
```

```ts type-equiv
/** A GitHub account summary safe to send to a configuration UI. */
interface GithubAccount {
  /** The account login, also used as the token's owner identity. */
  readonly login: string
  /** Human display name, absent when the profile carries none. */
  readonly name?: string
  /** Profile avatar URL, absent when the profile carries none. */
  readonly avatarUrl?: string
  /** Profile page URL. */
  readonly htmlUrl: string
}
```

```ts type-equiv
/** One repository read from the connected account, in wire form. */
interface GithubRepo {
  /** `owner/name` identity, the address used to select and clone the repo. */
  readonly fullName: string
  /** Repository name segment. */
  readonly name: string
  /** Owner login segment. */
  readonly owner: string
  /** Short description, absent when the repo carries none. */
  readonly description?: string
  /** HTTPS clone URL (may carry a token at clone time; plain here). */
  readonly cloneUrl: string
  /** Default branch as reported by GitHub. */
  readonly defaultBranch: string
  /** Whether the repo is private (and therefore may require scoped access). */
  readonly isPrivate: boolean
}
```

```ts type-equiv
/** The connection facts the Settings surface renders when GitHub is connected. */
interface GithubConnectedStatus {
  readonly connected: true
  /** The account the stored token belongs to. */
  readonly account: GithubAccount
  /** The scope granted, when GitHub echoes one. */
  readonly scope?: GithubScope
}
```

```ts type-equiv
/** The connection facts the Settings surface renders while a device flow is in flight. */
interface GithubDevicePendingStatus {
  readonly connected: false
  /** A flow can only be in flight once the deployment opted in. */
  readonly configured: true
  /** The user code a person enters on the device-verification page. */
  readonly deviceUserCode: string
  /** The page the person visits to approve the device. */
  readonly deviceVerificationUri: string
  /** Whole seconds until the device flow expires. */
  readonly deviceExpiresInSeconds: number
  /** Whole seconds a client waits between polls of this flow. */
  readonly deviceIntervalSeconds: number
}
```

```ts type-equiv
/** The connection facts when GitHub is not connected and no flow is in flight. */
interface GithubDisconnectedStatus {
  readonly connected: false
  /**
   * Whether the deployment configured an OAuth client id, which is what the
   * device flow needs. `false` means only the personal-access-token route can
   * connect, so a surface offers that one instead of a device flow every
   * attempt would reject.
   */
  readonly configured: boolean
}
```

```ts type-equiv
/** Result of reading the current connection: connected, or disconnected with optional in-flight device flow. */
type GithubConnectionStatus =
  | GithubConnectedStatus
  | GithubDevicePendingStatus
  | GithubDisconnectedStatus
```

```ts type-equiv
/** The facts a fresh device flow surfaces to the user, before any account exists. */
interface GithubDeviceFlowStart {
  /** The human-typed device code. */
  readonly userCode: string
  /** The approval page URL. */
  readonly verificationUri: string
  /** Whole seconds before the flow invalidates. */
  readonly expiresInSeconds: number
  /** Poll interval in seconds the client should wait between polls. */
  readonly intervalSeconds: number
}
```

```ts type-equiv
/** One poll of the in-flight device flow. */
type GithubDevicePollPhase = 'pending' | 'authorized' | 'expired' | 'error'
```

```ts type-equiv
/** Result of one device-flow poll. */
interface GithubDevicePollResult {
  /** Where the flow stands after this poll. */
  readonly phase: GithubDevicePollPhase
  /** The connected account, present only when the phase is `authorized`. */
  readonly account?: GithubAccount
  /** Human-readable rejection reason, present only when the phase is `error`. */
  readonly error?: string
  /**
   * Seconds to wait before the next poll, present only when the phase is
   * `pending` and GitHub refused the cadence (`slow_down`). A surface that
   * keeps its old timer stays refused, so the flow never settles: adopt this
   * as the new interval.
   */
  readonly retryInSeconds?: number
}
```

```ts type-equiv
/** The whole connected repo list, in GitHub listing order. */
interface GithubListReposResult {
  /** Every repo the connected account can see, newest-updated first. */
  readonly repos: readonly GithubRepo[]
}
```

```ts type-equiv
/** Request to connect an account with a token the operator supplies directly. */
interface GithubConnectTokenRequest {
  /**
   * A GitHub personal access token. The classic form needs the `repo` scope to
   * clone private repositories; a fine-grained token needs read access to the
   * repositories it will provision.
   */
  readonly token: string
}
```

```ts type-equiv
/** Result of connecting a supplied token. */
interface GithubConnectTokenResult {
  /** The account the accepted token belongs to. */
  readonly account: GithubAccount
}
```

```ts type-equiv
/** Request to provision one repo as a local working copy. */
interface ProvisionGithubRepoRequest {
  /** `owner/name` identity of the repo to provision. */
  readonly fullName: string
}
```

```ts type-equiv
/** Result of provisioning one repo. */
interface ProvisionGithubRepoResult {
  /** The provisioned repo's `owner/name` identity. */
  readonly fullName: string
  /** Absolute path of the working copy on the host. */
  readonly path: string
  /** Plain HTTPS remote the working copy was cloned from (never token-bearing). */
  readonly remoteUrl: string
  /** Default branch of the provisioned working copy. */
  readonly defaultBranch: string
}
```

```ts type-equiv
/** Request to fast-forward one already provisioned working copy. */
interface PullGithubRepoRequest {
  /** `owner/name` identity of the repo the working copy tracks. */
  readonly fullName: string
  /** Absolute path of the working copy to refresh. */
  readonly path: string
}
```

```ts type-equiv
/** Result of refreshing one working copy. */
interface PullGithubRepoResult {
  /** The refreshed repo's `owner/name` identity. */
  readonly fullName: string
  /** Absolute path of the refreshed working copy. */
  readonly path: string
  /** Branch that was fast-forwarded. */
  readonly branch: string
}
```

```ts type-equiv
/** Result of disconnecting the current account. */
interface GithubDisconnectResult {
  /** Always success on return; failures throw as {@link GithubError}. */
  readonly ok: true
}
```

## The device flow

Connecting uses GitHub's OAuth **device flow**, so no redirect URI, browser callback, or client secret is part of the deployment. `startDeviceFlow()` posts the client id and scope to the device-code endpoint and returns the user code and verification URL for a person to enter; the `device_code` GitHub answers with is the host-side handle and never crosses the wire. `pollDeviceFlow()` advances that one flow: `authorization_pending` settles as `pending`; `slow_down` also settles as `pending` but carries the interval GitHub demands and widens the tracked flow's interval to it, since otherwise every poll is refused and the flow can never settle; `expired_token` settles as `expired`, any other error body as `error`, and success stores the access token and reads the account back. Expiry is judged against GitHub's reported lifetime rather than a timer, so a host idle between polls answers the same way it would have.

One flow is tracked per host process, and the tracker is never persisted: a restart mid-flow drops the in-flight flow without touching a stored token, and the next `startDeviceFlow()` replaces whatever the tracker held. While a flow is in flight and no token is stored, `status()` carries its user code, verification URL, remaining lifetime, and poll interval, so a surface that mounts (or reloads) mid-flow shows the code already handed out instead of starting a second flow.

## The token

The access token lives in the [credential seam](credentials.md) under the `GITHUB_TOKEN` reference — the same layered store every adapter key uses — and every operation re-resolves it. A disconnect, an external edit of the credentials document, or a token revoked elsewhere therefore reaches the next call without a restart, and no operation caches a token across calls. `disconnect()` drops any in-flight flow and removes the stored value when the resolved source is writable; a token inherited from the process environment is reported as connected but is not the domain's to delete.

`status()` proves the stored token by reading the account (`GET /user`); a rejected read answers disconnected rather than raising, because an unusable token is indistinguishable from none for a surface deciding what to show. That read is also what makes the client id irrelevant to connection state: an account connected from a supplied token reports connected in a deployment that has no OAuth App at all.

`connectToken({ token })` is the second route in. It trims the supplied value, refuses an empty one, and validates it against `GET /user` **before** storing, so an unusable token neither replaces a working connection nor defers its failure to the next operation; GitHub's 401 becomes `GITHUB_TOKEN_INVALID`, and any other refusal propagates unchanged.

## Provisioning a working copy

`provision({ fullName })` reads the repo (`GET /repos/:owner/:repo`, which also proves the token can access it), then clones `https://<host>/<owner>/<name>.git` into `<cloneRoot>/<owner>/<name>` — a shallow clone of the reported default branch — and returns the absolute path, the plain remote, and the branch. The two identity segments are URL-encoded separately: encoding `owner/name` whole would escape its separator and address a single path segment GitHub always reports as missing. The clone root defaults to `<harness home>/repos`. An existing checkout at that path is reused rather than re-cloned, so provisioning the same repo twice is idempotent and a second Develop run reuses the first clone; any other directory occupying that path is a `GITHUB_CLONE_CONFLICT` rather than a target to clone into or replace.

Cloning runs through the [subprocess seam](subprocess.md): `git` is resolved as an executable and spawned with a whole-command deadline that aborts the process tree, and its output is captured under a byte cap and reported in the failure message, so a refused clone names git's own reason. The token travels inside the clone URL as `x-access-token` basic credentials — the seam scrubs credential-shaped environment variables from the child, so the URL argument is the only carrier — and the clone's `origin` is rewritten to the plain remote before `provision` returns, so no credential stays at rest in the working copy. The caller registers the returned path as a [workspace](workspace.md), passing the origin as its recorded source; this domain creates no workspace and no session of its own.

`pull({ fullName, path })` fast-forwards a working copy that already exists: it reads the repo first (so a revoked token or a repository out of reach is reported before git runs), refuses a path that holds no checkout, and runs `git pull --ff-only` with the token-bearing URL as an explicit argument — `origin` deliberately carries no credential. Only a fast-forward is attempted, so a diverged branch or a dirty working copy is reported as `GITHUB_PULL_FAILED` instead of being merged or discarded.

## Failures

Every rejection is a `GithubError` carrying a stable code: `GITHUB_NOT_CONFIGURED` (no client id, device flow only), `GITHUB_MISSING_TOKEN` (no connected account), `GITHUB_TOKEN_INVALID` (a blank or refused supplied token), `GITHUB_REPO_NOT_FOUND` (a `fullName` that is not exactly `owner/name`, a repository GitHub answers 404 for, or a pull path holding no checkout), `GITHUB_REPO_FORBIDDEN` (403 — in reach but denied), `GITHUB_API_ERROR` (transport failure, other non-2xx, or a malformed body), `GITHUB_CLONE_CONFLICT` (the target directory is occupied by something else), `GITHUB_CLONE_FAILED` (a non-zero `git clone`, or a failed `origin` rewrite), and `GITHUB_PULL_FAILED` (a refused fast-forward). A repository refusal reaches the operator as one actionable sentence naming the repository and the token's permissions, because 404 covers both "does not exist" and "your token may not see it" and the two are indistinguishable from here. Device-flow rejections are not errors: they are the `expired` and `error` phases of a poll, because a person declining or waiting too long is an ordinary outcome of the flow.

## Web surface

[dsh-client-ui-github](../../packages/client/ui-github) contributes two surfaces. The `github` entry of the `settings.section` list slot offers both connect routes — the device code with its verification link, and a token field — then shows the connected account with its repositories and a disconnect action. The repository chooser occupies [ui-workspace](../../packages/client/ui-workspace)'s two GitHub-flow holes and owns the whole path from "add a workspace from GitHub" to a provisioned working copy: connecting if needed, listing and filtering repositories, cloning the chosen one, and handing back the path with the origin to record for it. The same occupant serves the refresh a Workspace row requests. `@deepseek-ai/dsh-api-remotes` mounts the generated `github` contribution, so the browser half calls `ctx.remote.github` and never touches the transport. All polling state is component-local, shared through one hook by both connecting surfaces; the Remote is the only authority for connection facts.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — this section is byte-identical in both language sides of the page. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxgithub--githubservice"></a>

### `ctx.github` — `GithubService`

GitHub service (`ctx.github`): device-flow connection, repo listing, and provisioning, all root-scoped (shared across every session). The device tracker is process-local and never persisted; a host restart drops an in-flight flow without touching a stored token.

```ts cordis-catalog
/**
 * Whether an OAuth client id is configured (the feature's opt-in).
 * @returns true once a non-empty client id is configured.
 */
configured(): boolean

/**
 * Read the current connection facts for a configuration UI: connected with
 * the stored account, disconnected with an in-flight device flow, or plain
 * disconnected.
 * @returns the connection status.
 */
@Remote('status') async status(): Promise<GithubConnectionStatus>

/**
 * Begin one OAuth device flow. Any prior in-flight flow is replaced.
 * @returns the user-facing device-code facts.
 * @throws {@link GithubError} `GITHUB_NOT_CONFIGURED` when no client id is configured.
 */
@Remote('startDeviceFlow') async startDeviceFlow(): Promise<GithubDeviceFlowStart>

/**
 * Advance the in-flight device flow one step. On authorization the access
 * token is stored through the credential seam and the account is read back.
 * A `slow_down` refusal widens this flow's poll interval and reports it, so
 * the caller backs off instead of being refused forever.
 * @returns the flow phase.
 */
@Remote('pollDeviceFlow') async pollDeviceFlow(): Promise<GithubDevicePollResult>

/**
 * Disconnect the current account: drop any in-flight flow and remove the
 * stored token.
 * @returns success acknowledgement.
 */
@Remote('disconnect') async disconnect(): Promise<GithubDisconnectResult>

/**
 * Connect an account from a token the operator supplies directly, the route
 * a deployment with no OAuth App has. The token is validated against
 * `GET /user` before it is stored, so a typo is rejected here instead of
 * failing every later operation.
 * @param request - the supplied token.
 * @returns the account the token belongs to.
 * @throws {@link GithubError} `GITHUB_TOKEN_INVALID` when the token is blank
 * or GitHub refuses it as unauthorized.
 */
@Remote('connectToken') async connectToken(request: GithubConnectTokenRequest): Promise<GithubConnectTokenResult>

/**
 * List the repos the connected account can see.
 * @returns the repo list.
 * @throws {@link GithubError} `GITHUB_MISSING_TOKEN` when no account is connected.
 */
@Remote('listRepos') async listRepos(): Promise<GithubListReposResult>

/**
 * List branches of one repo the connected account can access.
 * @param request - the repository fullName (e.g. `owner/repo`).
 * @returns list of branch names.
 */
@Remote('listBranches') async listBranches(request: GithubListBranchesRequest): Promise<GithubListBranchesResult>

/**
 * Create a Pull Request directly on GitHub, initializing main on empty repos if needed
 * and committing generated files to the story branch.
 * @param request - Pull request creation parameters including repo, branches, and files.
 * @returns Created pull request details with URL and PR number.
 */
@Remote('createPullRequest') async createPullRequest(request: CreateGithubPullRequestRequest): Promise<CreateGithubPullRequestResult>

/**
 * Provision one repo as a local working copy: clone it under the configured
 * clone root and return the absolute path for the client to register as a
 * workspace. An existing checkout of the same repo is reused, so provisioning
 * is idempotent; any other directory already occupying that path fails with
 * `GITHUB_CLONE_CONFLICT` rather than being cloned into or replaced.
 * @param request - the repo to provision.
 * @returns the working-copy path, its plain remote, and its branch.
 * @throws {@link GithubError} on an absent or unreachable repo, an occupied
 * target directory, or a failed clone.
 */
@Remote('provision') async provision(request: ProvisionGithubRepoRequest): Promise<ProvisionGithubRepoResult>

/**
 * Fast-forward one provisioned working copy from its GitHub remote. The repo
 * is read first, so a revoked token or a repository that moved out of reach
 * is reported before git runs.
 * @param request - the repo identity and the working copy to refresh.
 * @returns the refreshed path and the branch that moved.
 * @throws {@link GithubError} `GITHUB_REPO_NOT_FOUND` when the path holds no
 * git checkout, or `GITHUB_PULL_FAILED` when git refuses the fast-forward.
 */
@Remote('pull') async pull(request: PullGithubRepoRequest): Promise<PullGithubRepoResult>

/**
 * The credential and remote facts a host consumer needs to clone one
 * repository on a machine THIS process does not own — a sandbox checkout,
 * where `provision` cannot help because it clones locally.
 *
 * Deliberately not a Remote. The result carries the connected token, and the
 * rule this domain keeps is that the token never leaves the host: a browser
 * caller gets `provision`, which hands back a path and no credential.
 * @param fullName - the `owner/name` repository to read.
 * @returns the token plus that repository's plain remote and default branch.
 * @throws {@link GithubError} `GITHUB_MISSING_TOKEN` when no account is
 * connected, or `GITHUB_REPO_NOT_FOUND` when the repository is out of reach.
 */
async checkoutCredentials(fullName: string): Promise<GithubCheckoutCredentials>
```

Source: [`packages/github/github/src/index.ts:148`](../../packages/github/github/src/index.ts)
<!-- END GENERATED cordis-surface -->
