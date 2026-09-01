/**
 * Pure types of the GitHub-integration domain: the wire payload vocabulary for
 * connecting a GitHub account through the OAuth device flow, listing its
 * repositories, and provisioning one of them as a local working copy. Free of
 * this package's host-side imports (cordis services, subprocess, credentials);
 * the `./client` namespace re-exports it for browser consumers.
 *
 * @module @deepseek-ai/dsh-github/types
 */

/** The OAuth scope granted to the connected access token (a GitHub scope string, e.g. `repo`). */
export type GithubScope = string

/** A GitHub account summary safe to send to a configuration UI. */
export interface GithubAccount {
  /** The account login, also used as the token's owner identity. */
  readonly login: string
  /** Human display name, absent when the profile carries none. */
  readonly name?: string
  /** Profile avatar URL, absent when the profile carries none. */
  readonly avatarUrl?: string
  /** Profile page URL. */
  readonly htmlUrl: string
}

/** One repository read from the connected account, in wire form. */
export interface GithubRepo {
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

/** The connection facts the Settings surface renders when GitHub is connected. */
export interface GithubConnectedStatus {
  readonly connected: true
  /** The account the stored token belongs to. */
  readonly account: GithubAccount
  /** The scope granted, when GitHub echoes one. */
  readonly scope?: GithubScope
}

/** The connection facts the Settings surface renders while a device flow is in flight. */
export interface GithubDevicePendingStatus {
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

/** The connection facts when GitHub is not connected and no flow is in flight. */
export interface GithubDisconnectedStatus {
  readonly connected: false
  /**
   * Whether the deployment configured an OAuth client id, which is what the
   * device flow needs. `false` means only the personal-access-token route can
   * connect, so a surface offers that one instead of a device flow every
   * attempt would reject.
   */
  readonly configured: boolean
}

/** Result of reading the current connection: connected, or disconnected with optional in-flight device flow. */
export type GithubConnectionStatus =
  | GithubConnectedStatus
  | GithubDevicePendingStatus
  | GithubDisconnectedStatus

/** The facts a fresh device flow surfaces to the user, before any account exists. */
export interface GithubDeviceFlowStart {
  /** The human-typed device code. */
  readonly userCode: string
  /** The approval page URL. */
  readonly verificationUri: string
  /** Whole seconds before the flow invalidates. */
  readonly expiresInSeconds: number
  /** Poll interval in seconds the client should wait between polls. */
  readonly intervalSeconds: number
}

/** One poll of the in-flight device flow. */
export type GithubDevicePollPhase = 'pending' | 'authorized' | 'expired' | 'error'

/** Result of one device-flow poll. */
export interface GithubDevicePollResult {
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

/** The whole connected repo list, in GitHub listing order. */
export interface GithubListReposResult {
  /** Every repo the connected account can see, newest-updated first. */
  readonly repos: readonly GithubRepo[]
}

/** Request to connect an account with a token the operator supplies directly. */
export interface GithubConnectTokenRequest {
  /**
   * A GitHub personal access token. The classic form needs the `repo` scope to
   * clone private repositories; a fine-grained token needs read access to the
   * repositories it will provision.
   */
  readonly token: string
}

/** Result of connecting a supplied token. */
export interface GithubConnectTokenResult {
  /** The account the accepted token belongs to. */
  readonly account: GithubAccount
}

/** Request to provision one repo as a local working copy. */
export interface ProvisionGithubRepoRequest {
  /** `owner/name` identity of the repo to provision. */
  readonly fullName: string
}

/** Result of provisioning one repo. */
export interface ProvisionGithubRepoResult {
  /** The provisioned repo's `owner/name` identity. */
  readonly fullName: string
  /** Absolute path of the working copy on the host. */
  readonly path: string
  /** Plain HTTPS remote the working copy was cloned from (never token-bearing). */
  readonly remoteUrl: string
  /** Default branch of the provisioned working copy. */
  readonly defaultBranch: string
}

/** Request to fast-forward one already provisioned working copy. */
export interface PullGithubRepoRequest {
  /** `owner/name` identity of the repo the working copy tracks. */
  readonly fullName: string
  /** Absolute path of the working copy to refresh. */
  readonly path: string
}

/** Result of refreshing one working copy. */
export interface PullGithubRepoResult {
  /** The refreshed repo's `owner/name` identity. */
  readonly fullName: string
  /** Absolute path of the refreshed working copy. */
  readonly path: string
  /** Branch that was fast-forwarded. */
  readonly branch: string
}

/** Result of disconnecting the current account. */
export interface GithubDisconnectResult {
  /** Always success on return; failures throw as {@link GithubError}. */
  readonly ok: true
}

/** Request to list branches of one repository. */
export interface GithubListBranchesRequest {
  /** `owner/name` identity of the repo. */
  readonly fullName: string
}

/** Result of listing branches of one repository. */
export interface GithubListBranchesResult {
  /** Branch names for the repository. */
  readonly branches: readonly string[]
}

/** Request to create a real Pull Request on GitHub. */
export interface CreateGithubPullRequestRequest {
  /** Target repository full name (e.g. `owner/repo`). */
  readonly fullName: string
  /** PR title. */
  readonly title: string
  /** PR description / body. */
  readonly body?: string
  /** Feature branch name. */
  readonly branch: string
  /** Base branch to merge into (defaults to `main`). */
  readonly baseBranch?: string
  /** Files to commit to the branch before raising the PR. */
  readonly files?: readonly { path: string; content: string }[]
}

/** Result of creating a GitHub Pull Request. */
export interface CreateGithubPullRequestResult {
  readonly ok: boolean
  readonly prUrl?: string | undefined
  readonly prNumber?: number | undefined
  readonly message?: string | undefined
}
