/**
 * GitHub-integration domain: connect a GitHub account — through the OAuth
 * device flow, or from a personal access token the operator supplies — list its
 * repositories, provision one of them as a local working copy, and fast-forward
 * that copy later. The connected token lives in the credential seam under
 * `GITHUB_TOKEN`; every operation re-resolves it, so a disconnect or external
 * edit reaches the next call without a restart. Cloning and pulling run through
 * the harness subprocess seam; outbound HTTPS through Node's global fetch with a
 * hard timeout. Only the device flow needs deployment configuration: without an
 * OAuth `clientId` it fails loud with `GITHUB_NOT_CONFIGURED`, while the token
 * route stays available.
 * @module @deepseek-ai/dsh-github
 */

import { join } from 'node:path'
import { access, stat } from 'node:fs/promises'
import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
// Type-only: resolves ctx.credentials for the service inject.
import type {} from '@deepseek-ai/dsh-credentials'
// Type-only: resolves ctx.subprocess for the service inject.
import type {} from '@deepseek-ai/dsh-subprocess'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import {
  DEFAULT_GITHUB_ENDPOINTS,
  fetchAccount,
  fetchBranches,
  fetchRepo,
  fetchRepos,
  pollAccessToken,
  requestDeviceCode,
  requestJson,
} from './github-api.ts'
import type { GithubEndpoints } from './github-api.ts'
import { DeviceFlowTracker as DeviceFlowTrackerValue } from './device.ts'
import { cloneRepo, pullRepo } from './git.ts'
import { GithubError } from './runtime.ts'
import type {
  GithubAccount,
  GithubConnectionStatus,
  GithubConnectTokenRequest,
  GithubConnectTokenResult,
  GithubDeviceFlowStart,
  GithubDevicePollResult,
  GithubDisconnectResult,
  GithubListBranchesRequest,
  GithubListBranchesResult,
  GithubListReposResult,
  GithubScope,
  CreateGithubPullRequestRequest,
  CreateGithubPullRequestResult,
  ProvisionGithubRepoRequest,
  ProvisionGithubRepoResult,
  PullGithubRepoRequest,
  PullGithubRepoResult,
} from './types.ts'
export type * from './types.ts'
export { DEFAULT_GITHUB_ENDPOINTS } from './github-api.ts'
export type { GithubEndpoints } from './github-api.ts'
export { cloneRepo, pullRepo } from './git.ts'
export type { CloneRepoOptions, PullRepoOptions } from './git.ts'
export { DeviceFlowTracker } from './device.ts'
export type { DeviceFlowFacts, DeviceFlowHandle } from './device.ts'
export { GithubError } from './runtime.ts'
export type { GithubErrorCode } from './runtime.ts'

/**
 * What {@link GithubService.checkoutCredentials} answers with: one
 * repository's remote facts plus the connected token that reaches it.
 *
 * Host-only by construction. It is declared here rather than in `./types`
 * because that module is the browser's too, and no wire type of this domain
 * may have a field a token could travel in.
 */
export interface GithubCheckoutCredentials {
  /** The connected access token. */
  readonly token: string
  /** `owner/name` identity as GitHub reports it. */
  readonly fullName: string
  /** Plain HTTPS clone URL, never token-bearing. */
  readonly remoteUrl: string
  /** Default branch as GitHub reports it. */
  readonly defaultBranch: string
}

/** Credential reference the connected GitHub token is stored under. */
export const GITHUB_TOKEN_REF = credentialRef('GITHUB_TOKEN')
/** OAuth scope default: full repo read/write, enabling private clones. */
export const DEFAULT_GITHUB_SCOPE = 'repo'
/** Default whole-request HTTP cap for GitHub API calls. */
export const DEFAULT_HTTP_TIMEOUT_MS = 15_000
/** Default whole-command cap for a clone. */
export const DEFAULT_CLONE_TIMEOUT_MS = 120_000
/**
 * Seconds added to the poll interval when GitHub refuses the cadence without
 * naming a new one. Fixed by the device-flow spec, not a deployment choice.
 */
export const SLOW_DOWN_STEP_SECONDS = 5

declare module '@deepseek-ai/cordis' {
  interface Context {
    github: GithubService
  }
}

/** Deployment configuration for the GitHub integration. */
export interface Config {
  /**
   * GitHub OAuth App client id. Absent or empty disables the feature: status
   * reports disconnected and every per-operation call fails with
   * `GITHUB_NOT_CONFIGURED`. Required once a deployment opts in.
   */
  clientId?: string
  /** OAuth scope string; defaults to `repo`. */
  scope?: string
  /** Directory repos are cloned under; defaults to `<harness home>/repos`. */
  cloneRoot?: string
  /** Harness home used when `cloneRoot` is omitted. */
  dshHome?: string
  /** Whole-millisecond cap on one GitHub HTTP request. */
  httpTimeoutMs?: number
  /** Whole-millisecond cap on one clone. */
  cloneTimeoutMs?: number
  /** Endpoint overrides for a proxied deployment or a test double. */
  endpoints?: Partial<GithubEndpoints>
}

/**
 * Inject an access token into a clone URL as `x-access-token` credentials.
 * @param cloneUrl - the repo's plain HTTPS clone URL.
 * @param token - the connected access token.
 * @returns the clone URL carrying the token as basic credentials.
 */
export function cloneUrlWithToken(cloneUrl: string, token: string): string {
  const url = new URL(cloneUrl)
  url.username = 'x-access-token'
  url.password = token
  return url.toString()
}

/**
 * GitHub service (`ctx.github`): device-flow connection, repo listing, and
 * provisioning, all root-scoped (shared across every session). The device
 * tracker is process-local and never persisted; a host restart drops an
 * in-flight flow without touching a stored token.
 */
export class GithubService extends TypertRemoteService {
  static inject = ['credentials', 'subprocess']

  static Config: z<Config> = z.object({
    clientId: z.string(),
    scope: z.string().default(DEFAULT_GITHUB_SCOPE),
    cloneRoot: z.string(),
    dshHome: z.string(),
    httpTimeoutMs: z.number().min(1).default(DEFAULT_HTTP_TIMEOUT_MS),
    cloneTimeoutMs: z.number().min(1).default(DEFAULT_CLONE_TIMEOUT_MS),
    endpoints: z.object({
      deviceCodeUrl: z.string(),
      tokenUrl: z.string(),
      apiBaseUrl: z.string(),
    }),
  })

  private readonly clientId: string | undefined
  private readonly scope: GithubScope
  private readonly endpoints: GithubEndpoints
  private readonly cloneRoot: string
  private readonly httpTimeoutMs: number
  private readonly cloneTimeoutMs: number
  private readonly tracker = new DeviceFlowTrackerValue()

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'github')
    const rawClientId = config.clientId ?? ''
    this.clientId = rawClientId.length > 0 ? rawClientId : undefined
    this.scope = config.scope ?? DEFAULT_GITHUB_SCOPE
    this.endpoints = { ...DEFAULT_GITHUB_ENDPOINTS, ...config.endpoints }
    this.cloneRoot = config.cloneRoot ?? join(resolveDshHome(config.dshHome), 'repos')
    this.httpTimeoutMs = config.httpTimeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS
    this.cloneTimeoutMs = config.cloneTimeoutMs ?? DEFAULT_CLONE_TIMEOUT_MS
    ctx.effect(() => () => { this.tracker.clear() }, 'github: device tracker')
  }

  /**
   * Whether an OAuth client id is configured (the feature's opt-in).
   * @returns true once a non-empty client id is configured.
   */
  configured(): boolean {
    return this.clientId !== undefined
  }

  /**
   * Read the current connection facts for a configuration UI: connected with
   * the stored account, disconnected with an in-flight device flow, or plain
   * disconnected.
   * @returns the connection status.
   */
  @Remote('status')
  async status(): Promise<GithubConnectionStatus> {
    // The stored token is read first with no regard for the client id: a token
    // the operator supplied directly connects an account in a deployment that
    // configured no OAuth App at all.
    const account = await this.currentAccount()
    if (account !== undefined) {
      return { connected: true, account, scope: this.scope }
    }
    const device = this.tracker.current()
    if (device !== undefined) {
      return {
        connected: false,
        configured: true,
        deviceUserCode: device.userCode,
        deviceVerificationUri: device.verificationUri,
        deviceExpiresInSeconds: device.expiresInSeconds,
        deviceIntervalSeconds: device.intervalSeconds,
      }
    }
    return { connected: false, configured: this.clientId !== undefined }
  }

  /**
   * Begin one OAuth device flow. Any prior in-flight flow is replaced.
   * @returns the user-facing device-code facts.
   * @throws {@link GithubError} `GITHUB_NOT_CONFIGURED` when no client id is configured.
   */
  @Remote('startDeviceFlow')
  async startDeviceFlow(): Promise<GithubDeviceFlowStart> {
    this.requireConfigured()
    const device = await requestDeviceCode(this.clientId as string, this.scope, this.endpoints, this.httpTimeoutMs)
    this.tracker.start(device)
    return {
      userCode: device.userCode,
      verificationUri: device.verificationUri,
      expiresInSeconds: device.expiresIn,
      intervalSeconds: Math.max(1, Math.round(device.interval)),
    }
  }

  /**
   * Advance the in-flight device flow one step. On authorization the access
   * token is stored through the credential seam and the account is read back.
   * A `slow_down` refusal widens this flow's poll interval and reports it, so
   * the caller backs off instead of being refused forever.
   * @returns the flow phase.
   */
  @Remote('pollDeviceFlow')
  async pollDeviceFlow(): Promise<GithubDevicePollResult> {
    const handle = this.tracker.get()
    if (handle === undefined) {
      return { phase: 'error', error: 'no active device flow' }
    }
    if (this.tracker.isExpired()) {
      this.tracker.take()
      return { phase: 'expired' }
    }
    const poll = await pollAccessToken(this.clientId as string, handle.deviceCode, this.endpoints, this.httpTimeoutMs)
    switch (poll.kind) {
      case 'authorized': {
        this.tracker.take()
        await this.storeToken(poll.token)
        const account = await fetchAccount(poll.token, this.endpoints, this.httpTimeoutMs)
        return { phase: 'authorized', account }
      }
      case 'pending':
        return { phase: 'pending' }
      case 'slow-down': {
        // GitHub refuses every poll until the cadence widens, so a caller that
        // keeps its old timer never settles the flow. Widen the tracked
        // interval too: a surface adopting this flow polls at the same rate.
        const next = Math.max(
          handle.intervalSeconds,
          poll.retryInSeconds ?? handle.intervalSeconds + SLOW_DOWN_STEP_SECONDS,
        )
        this.tracker.slowDown(next)
        return { phase: 'pending', retryInSeconds: next }
      }
      case 'expired':
        this.tracker.take()
        return { phase: 'expired' }
      case 'error':
        this.tracker.take()
        return { phase: 'error', error: poll.message }
    }
  }

  /**
   * Disconnect the current account: drop any in-flight flow and remove the
   * stored token.
   * @returns success acknowledgement.
   */
  @Remote('disconnect')
  async disconnect(): Promise<GithubDisconnectResult> {
    this.tracker.clear()
    const resolved = await this.ctx.credentials.resolve(GITHUB_TOKEN_REF)
    if (resolved === undefined) return { ok: true }
    const info = await this.ctx.credentials.describe(GITHUB_TOKEN_REF)
    if (info.writable) {
      await this.ctx.credentials.unset(GITHUB_TOKEN_REF)
    }
    return { ok: true }
  }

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
  @Remote('connectToken')
  async connectToken(request: GithubConnectTokenRequest): Promise<GithubConnectTokenResult> {
    const token = request.token.trim()
    if (token.length === 0) {
      throw new GithubError('a GitHub token is required', 'GITHUB_TOKEN_INVALID')
    }
    let account: GithubAccount
    try {
      account = await fetchAccount(token, this.endpoints, this.httpTimeoutMs)
    } catch (error) {
      if (error instanceof GithubError && error.status === 401) {
        throw new GithubError('GitHub rejected this token; check that it is current and has repository access', 'GITHUB_TOKEN_INVALID')
      }
      throw error
    }
    // Stored only after GitHub accepted it: an unusable token must never
    // replace a working connection.
    await this.storeToken(token)
    return { account }
  }

  /**
   * List the repos the connected account can see.
   * @returns the repo list.
   * @throws {@link GithubError} `GITHUB_MISSING_TOKEN` when no account is connected.
   */
  @Remote('listRepos')
  async listRepos(): Promise<GithubListReposResult> {
    const token = await this.requireToken()
    const repos = await fetchRepos(token, this.endpoints, this.httpTimeoutMs)
    return { repos }
  }

  /**
   * List branches of one repo the connected account can access.
   * @param request - the repository fullName (e.g. `owner/repo`).
   * @returns list of branch names.
   */
  @Remote('listBranches')
  async listBranches(request: GithubListBranchesRequest): Promise<GithubListBranchesResult> {
    const fullName = this.validateFullName(request.fullName)
    const token = await this.requireToken()
    const branches = await fetchBranches(token, fullName, this.endpoints, this.httpTimeoutMs)
    return { branches }
  }

  /**
   * Create a Pull Request directly on GitHub, initializing main on empty repos if needed
   * and committing generated files to the story branch.
   * @param request - Pull request creation parameters including repo, branches, and files.
   * @returns Created pull request details with URL and PR number.
   */
  @Remote('createPullRequest')
  async createPullRequest(request: CreateGithubPullRequestRequest): Promise<CreateGithubPullRequestResult> {
    const fullName = this.validateFullName(request.fullName)
    const token = await this.requireToken()
    const baseBranch = request.baseBranch || 'main'
    const path = fullName.split('/').map(segment => encodeURIComponent(segment)).join('/')

    // 1. Get SHA of base branch. If repo is empty, initialize main with README.md first.
    let baseSha: string | undefined
    let authError: string | undefined

    try {
      const refRes = await fetch(`${this.endpoints.apiBaseUrl}/repos/${path}/git/ref/heads/${baseBranch}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
        },
      })
      if (refRes.status === 401) {
        authError = 'GitHub Authentication Error (401 Bad credentials): Your GitHub token has expired or is invalid. Please reconnect your GitHub token in Settings > GitHub integration.'
      } else if (refRes.status === 403) {
        authError = `GitHub Permission Error (403 Forbidden): Token does not have write access to ${fullName}. Ensure your token has the "repo" scope.`
      } else if (refRes.ok) {
        const refData = (await refRes.json()) as { object?: { sha?: string } }
        baseSha = refData.object?.sha
      }
    } catch {
      // Ignored, will initialize below
    }

    if (authError !== undefined) {
      return { ok: false, message: authError }
    }

    if (!baseSha) {
      // Empty repo or baseBranch does not exist: create initial README commit on baseBranch
      const readmeBase64 = Buffer.from(`# ${fullName.split('/')[1] || 'workspace'}\nRepository initialized by Cadence Factory.\n`).toString('base64')
      const initRes = await fetch(`${this.endpoints.apiBaseUrl}/repos/${path}/contents/README.md`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: 'chore: initialize repository with main branch',
          content: readmeBase64,
          branch: baseBranch,
        }),
      })
      if (initRes.status === 401) {
        return { ok: false, message: 'GitHub Authentication Error (401 Bad credentials): Your GitHub token has expired or is invalid. Please reconnect your GitHub token in Settings > GitHub integration.' }
      }
      if (initRes.status === 403) {
        return { ok: false, message: `GitHub Permission Error (403 Forbidden): Token does not have write access to ${fullName}. Ensure your token has the "repo" scope.` }
      }
      if (initRes.ok) {
        const initData = (await initRes.json()) as { commit?: { sha?: string } }
        baseSha = initData.commit?.sha
      }
    }

    if (!baseSha) {
      return { ok: false, message: `Could not resolve base branch '${baseBranch}'. The repository may be empty or require write permissions to initialize.` }
    }

    // 2. Create the feature branch if it doesn't exist
    const branchName = request.branch
    try {
      await fetch(`${this.endpoints.apiBaseUrl}/repos/${path}/git/refs`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ref: `refs/heads/${branchName}`,
          sha: baseSha,
        }),
      })
    } catch {
      // Branch might already exist, continue
    }

    // 3. Commit any files to the branch
    if (Array.isArray(request.files) && request.files.length > 0) {
      const fileList = request.files as readonly { path: string; content: string }[]
      for (const file of fileList) {
        let existingFileSha: string | undefined
        try {
          const checkRes = await fetch(`${this.endpoints.apiBaseUrl}/repos/${path}/contents/${file.path}?ref=${branchName}`, {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'application/vnd.github+json',
            },
          })
          if (checkRes.ok) {
            const checkData = (await checkRes.json()) as { sha?: string }
            existingFileSha = checkData.sha
          }
        } catch {
          // File does not exist yet
        }

        const fileContentBase64 = Buffer.from(file.content).toString('base64')
        await fetch(`${this.endpoints.apiBaseUrl}/repos/${path}/contents/${file.path}`, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: `feat(${branchName}): ${request.title}`,
            content: fileContentBase64,
            branch: branchName,
            ...(existingFileSha ? { sha: existingFileSha } : {}),
          }),
        })
      }
    }

    // 4. Create Pull Request
    const prRes = await fetch(`${this.endpoints.apiBaseUrl}/repos/${path}/pulls`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: request.title,
        head: branchName,
        base: baseBranch,
        body: request.body || `## ${request.title}\n\nAutomated Pull Request generated by Cadence Factory.\n- Feature branch: \`${branchName}\`\n- Merge into: \`${baseBranch}\``,
      }),
    })

    if (!prRes.ok) {
      const errJson = (await prRes.json().catch(() => ({}))) as { message?: string; errors?: readonly { message: string }[] }
      const errMsg = errJson.errors?.[0]?.message || errJson.message || `HTTP ${prRes.status}`
      // If PR already exists, try to find it
      if (errMsg.includes('A pull request already exists') || errMsg.includes('already exists')) {
        const listPrRes = await fetch(`${this.endpoints.apiBaseUrl}/repos/${path}/pulls?head=${fullName.split('/')[0]}:${branchName}&state=open`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
        })
        if (listPrRes.ok) {
          const listData = (await listPrRes.json()) as readonly { html_url: string; number: number }[]
          if (listData[0]) {
            return { ok: true, prUrl: listData[0].html_url, prNumber: listData[0].number }
          }
        }
      }
      if (errMsg.includes('Resource not accessible by integration')) {
        return {
          ok: false,
          message: 'GitHub Permission Restriction: The current OAuth login does not have write permissions for Pull Requests. Please open Settings > GitHub integration and enter a Personal Access Token (Classic PAT with "repo" scope).',
        }
      }
      return { ok: false, message: `GitHub API error: ${errMsg}` }
    }

    const prData = (await prRes.json()) as { html_url?: string; number?: number }
    return {
      ok: true,
      ...prData.html_url !== undefined ? { prUrl: prData.html_url } : {},
      ...prData.number !== undefined ? { prNumber: prData.number } : {},
    }
  }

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
  @Remote('provision')
  async provision(request: ProvisionGithubRepoRequest): Promise<ProvisionGithubRepoResult> {
    const fullName = this.validateFullName(request.fullName)
    const token = await this.requireToken()
    const repo = await fetchRepo(token, fullName, this.endpoints, this.httpTimeoutMs)
    const [owner, name] = fullName.split('/') as [string, string]
    const dir = join(this.cloneRoot, owner, name)
    if (await isExistingGitRepo(dir)) {
      return { fullName, path: dir, remoteUrl: repo.cloneUrl, defaultBranch: repo.defaultBranch }
    }
    if (await pathExists(dir)) {
      throw new GithubError(
        `A folder named "${name}" already exists at "${dir}" and is not a checkout of ${fullName}. `
        + 'Remove it or choose a different repository.',
        'GITHUB_CLONE_CONFLICT',
      )
    }
    await cloneRepo({
      subprocess: this.ctx.subprocess,
      cloneUrl: cloneUrlWithToken(repo.cloneUrl, token),
      remoteUrl: repo.cloneUrl,
      dir,
      defaultBranch: repo.defaultBranch,
      timeoutMs: this.cloneTimeoutMs,
    })
    return { fullName, path: dir, remoteUrl: repo.cloneUrl, defaultBranch: repo.defaultBranch }
  }

  /**
   * Fast-forward one provisioned working copy from its GitHub remote. The repo
   * is read first, so a revoked token or a repository that moved out of reach
   * is reported before git runs.
   * @param request - the repo identity and the working copy to refresh.
   * @returns the refreshed path and the branch that moved.
   * @throws {@link GithubError} `GITHUB_REPO_NOT_FOUND` when the path holds no
   * git checkout, or `GITHUB_PULL_FAILED` when git refuses the fast-forward.
   */
  @Remote('pull')
  async pull(request: PullGithubRepoRequest): Promise<PullGithubRepoResult> {
    const fullName = this.validateFullName(request.fullName)
    const token = await this.requireToken()
    if (!(await isExistingGitRepo(request.path))) {
      throw new GithubError(
        `"${request.path}" is not a git checkout, so there is nothing to pull`,
        'GITHUB_REPO_NOT_FOUND',
      )
    }
    const repo = await fetchRepo(token, fullName, this.endpoints, this.httpTimeoutMs)
    await pullRepo({
      subprocess: this.ctx.subprocess,
      dir: request.path,
      pullUrl: cloneUrlWithToken(repo.cloneUrl, token),
      branch: repo.defaultBranch,
      timeoutMs: this.cloneTimeoutMs,
    })
    return { fullName, path: request.path, branch: repo.defaultBranch }
  }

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
  async checkoutCredentials(fullName: string): Promise<GithubCheckoutCredentials> {
    const validated = this.validateFullName(fullName)
    const token = await this.requireToken()
    const repo = await fetchRepo(token, validated, this.endpoints, this.httpTimeoutMs)
    return {
      token,
      fullName: repo.fullName,
      remoteUrl: repo.cloneUrl,
      defaultBranch: repo.defaultBranch,
    }
  }

  /**
   * Open a pull request for a branch that is ALREADY on the remote.
   *
   * Distinct from `createPullRequest`, which builds a commit out of file
   * contents the caller supplies: this one publishes nothing and assumes the
   * branch and its history are already pushed, which is the case for work done
   * in a sandbox checkout and pushed from there.
   * @param request - the repository, the head and base branches, and the PR text.
   * @returns the opened pull request's number and URL.
   * @throws {@link GithubError} `GITHUB_API_ERROR` when GitHub refuses, carrying
   * the reason it named.
   */
  async openPullRequestForBranch(request: {
    fullName: string
    head: string
    base: string
    title: string
    body: string
  }): Promise<{ url: string; number: number }> {
    const fullName = this.validateFullName(request.fullName)
    const token = await this.requireToken()
    const path = fullName.split('/').map(segment => encodeURIComponent(segment)).join('/')
    // Through the shared helper, which carries the deadline. A bare `fetch`
    // here had none, and this is the ONE call in the domain a story run makes
    // while an operator watches a phase: with no timeout, a stalled connection
    // left `publishing` running forever, reporting neither success nor failure
    // and never releasing the run to its terminal phase.
    const data = await requestJson(
      `${this.endpoints.apiBaseUrl}/repos/${path}/pulls`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/vnd.github+json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: request.title,
          body: request.body,
          head: request.head,
          base: request.base,
        }),
      },
      this.httpTimeoutMs,
    ) as { html_url?: string; number?: number }
    if (typeof data.html_url !== 'string' || typeof data.number !== 'number') {
      throw new GithubError('GitHub accepted the pull request but named neither its URL nor its number', 'GITHUB_API_ERROR')
    }
    return { url: data.html_url, number: data.number }
  }

  /**
   * Reject the device flow when no OAuth client id is configured. Only the
   * device flow needs one: a supplied token connects, lists, and provisions
   * without any OAuth App.
   */
  private requireConfigured(): void {
    if (this.clientId === undefined) {
      throw new GithubError(
        'The GitHub OAuth device flow is not configured; set a GitHub OAuth client id, or connect a personal access token instead',
        'GITHUB_NOT_CONFIGURED',
      )
    }
  }

  /** Reject a `owner/name` that does not parse into exactly two non-empty segments. */
  private validateFullName(fullName: string): string {
    if (typeof fullName !== 'string' || !/^[^/]+\/[^/]+$/.test(fullName)) {
      throw new GithubError('GitHub repo must be the "owner/name" form', 'GITHUB_REPO_NOT_FOUND')
    }
    return fullName
  }

  /** Resolve the stored token or fail with `GITHUB_MISSING_TOKEN`. */
  private async requireToken(): Promise<string> {
    const resolved = await this.ctx.credentials.resolve(GITHUB_TOKEN_REF)
    if (resolved === undefined) {
      throw new GithubError('GitHub is not connected; connect an account first', 'GITHUB_MISSING_TOKEN')
    }
    return resolved.value
  }

  /** The stored account when a viable token exists; undefined otherwise. */
  private async currentAccount(): Promise<GithubAccount | undefined> {
    const resolved = await this.ctx.credentials.resolve(GITHUB_TOKEN_REF)
    if (resolved === undefined) return undefined
    try {
      return await fetchAccount(resolved.value, this.endpoints, this.httpTimeoutMs)
    } catch {
      return undefined
    }
  }

  /** Store a fresh token through the credential seam. */
  private async storeToken(token: string): Promise<void> {
    await this.ctx.credentials.set(GITHUB_TOKEN_REF, token)
  }
}

/**
 * Whether `dir` is an existing git checkout (its `.git` entry exists).
 * @param dir - absolute directory to test.
 * @returns true when the directory holds a `.git` entry.
 */
export async function isExistingGitRepo(dir: string): Promise<boolean> {
  try {
    await access(join(dir, '.git'))
    return true
  } catch {
    return false
  }
}

/**
 * Whether anything already occupies `path`.
 * @param path - absolute path to test.
 * @returns true when the path names an existing entry of any kind.
 */
export async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    // Any stat failure means nothing usable is there to collide with; a clone
    // into the path then either succeeds or fails on its own terms.
    return false
  }
}

export default GithubService
