/**
 * Thin GitHub REST/device-flow HTTP client: form posts and JSON reads against
 * the device-code, token, and API endpoints, with explicit timeout and
 * non-ok/error-body classification. Stateless â€” every call takes its endpoint
 * set and credentials explicitly, so one client serves a proxied deployment
 * and a test harness alike. No token is ever cached here.
 * @module @deepseek-ai/dsh-github/github-api
 */

import { GithubError } from './runtime.ts'
import type { GithubAccount, GithubRepo } from './types.ts'

/** The three GitHub endpoints the integration talks to. */
export interface GithubEndpoints {
  /** Device-code request endpoint (`https://github.com/login/device/code`). */
  deviceCodeUrl: string
  /** Token-poll endpoint (`https://github.com/login/oauth/access_token`). */
  tokenUrl: string
  /** REST API base (`https://api.github.com`). */
  apiBaseUrl: string
}

/** Production GitHub endpoints; deployments may override each for a proxy or a test double. */
export const DEFAULT_GITHUB_ENDPOINTS: GithubEndpoints = Object.freeze({
  deviceCodeUrl: 'https://github.com/login/device/code',
  tokenUrl: 'https://github.com/login/oauth/access_token',
  apiBaseUrl: 'https://api.github.com',
})

/** Raw device-code response GitHub returns before any account exists. */
export interface DeviceCodeResponse {
  /** Server-side handle the token poll repeats; never leaves the host. */
  deviceCode: string
  /** The human-typed code shown on the device-verification page. */
  userCode: string
  /** The approval page URL. */
  verificationUri: string
  /** Whole seconds before the flow invalidates. */
  expiresIn: number
  /** Suggested poll interval in seconds. */
  interval: number
}

/** One token-poll settlement. */
export type TokenPollResult =
  | { readonly kind: 'authorized'; readonly token: string }
  | { readonly kind: 'pending' }
  /**
   * GitHub refused the poll cadence. Until the caller waits longer every poll
   * is refused the same way, so the flow can never settle: `retryInSeconds` is
   * the interval GitHub named, absent when the refusal carried none.
   */
  | { readonly kind: 'slow-down'; readonly retryInSeconds?: number }
  | { readonly kind: 'expired' }
  | { readonly kind: 'error'; readonly message: string }

/** The GitHub `error` code as text; a non-string body field has no code to report. */
function oauthErrorText(error: unknown): string {
  return typeof error === 'string' ? error : 'unknown OAuth error'
}

/**
 * Parse one GitHub JSON error body into a stable classification.
 * @param error - the body's `error` field.
 * @param body - the whole body, read for the `slow_down` interval.
 * @returns the settlement this refusal names.
 */
function classifyOAuthError(error: unknown, body: Record<string, unknown>): TokenPollResult {
  switch (error) {
    case 'authorization_pending':
      return { kind: 'pending' }
    case 'slow_down': {
      const interval = body['interval']
      return typeof interval === 'number' && Number.isFinite(interval)
        ? { kind: 'slow-down', retryInSeconds: Math.max(1, Math.round(interval)) }
        : { kind: 'slow-down' }
    }
    case 'expired_token':
      return { kind: 'expired' }
    default:
      return { kind: 'error', message: oauthErrorText(error) }
  }
}

/** The GitHub `error` field of one response body, or undefined when it carries none. */
function oauthErrorMessage(body: Record<string, unknown>): unknown {
  return body['error']
}

/** Cap on the reported error text, so a proxy's HTML page cannot flood a log line. */
const FAILURE_DETAIL_MAX = 200

/**
 * Collapse whitespace and cap one error text for a single-line report.
 * @param text - the raw text to report.
 * @returns the collapsed text, truncated to {@link FAILURE_DETAIL_MAX}.
 */
function truncated(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim()
  return collapsed.length <= FAILURE_DETAIL_MAX ? collapsed : `${collapsed.slice(0, FAILURE_DETAIL_MAX)}â€¦`
}

/**
 * Name the cause of one non-2xx response from its body: GitHub reports OAuth
 * refusals as `error`/`error_description` (a disabled device flow, wrong client
 * credentials) and REST refusals as `message`. Without this the status alone is
 * unactionable â€” every misconfiguration reads as `400`.
 * @param response - the non-2xx response, whose body this consumes.
 * @returns the cause text, or the empty string when the body yields none.
 */
async function failureDetail(response: Response): Promise<string> {
  let text: string
  try {
    text = await response.text()
  } catch {
    // An unreadable body adds nothing the status does not already say.
    return ''
  }
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    // A non-JSON body (a proxy's error page) still names the cause; report it capped.
    return truncated(text)
  }
  if (typeof body !== 'object' || body === null) return truncated(text)
  const fields = body as Record<string, unknown>
  const parts: string[] = []
  for (const field of [fields['error'], fields['error_description'] ?? fields['message']]) {
    if (typeof field === 'string' && field.length > 0) parts.push(field)
  }
  return parts.length === 0 ? truncated(text) : truncated(parts.join(': '))
}

/**
 * One JSON request with a hard timeout. Only 2xx responses parse as success;
 * everything else rejects with {@link GithubError} `GITHUB_API_ERROR` naming
 * the body's reported cause.
 * @param url - request target.
 * @param init - fetch init; `method`, `headers`, and `body` come from the caller.
 * @param timeoutMs - whole-millisecond cap on the request.
 * @returns the parsed JSON body after a 2xx response.
 */
export async function requestJson(url: string, init: RequestInit, timeoutMs: number): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  } catch (error) {
    throw new GithubError(
      error instanceof Error ? error.message : 'GitHub request failed',
      'GITHUB_API_ERROR',
    )
  }
  if (!response.ok) {
    const detail = await failureDetail(response)
    throw new GithubError(
      `GitHub API responded ${response.status}${detail === '' ? '' : `: ${detail}`}`,
      'GITHUB_API_ERROR',
      response.status,
    )
  }
  return await response.json()
}

/**
 * Start one OAuth device flow: POST the client id and scope to the
 * device-code endpoint and read the user-code facts. Rejects on a transport
 * failure or an error body; the returned device code is the server-side
 * handle the token poll repeats.
 * @param clientId - the deployment's GitHub OAuth App client id.
 * @param scope - OAuth scope string (e.g. `repo`).
 * @param endpoints - endpoint set to talk to.
 * @param timeoutMs - request cap.
 * @returns the raw device-flow facts.
 */
export async function requestDeviceCode(
  clientId: string,
  scope: string,
  endpoints: GithubEndpoints,
  timeoutMs: number,
): Promise<DeviceCodeResponse> {
  const body = (await requestJson(endpoints.deviceCodeUrl, {
    method: 'POST',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, scope }).toString(),
  }, timeoutMs)) as Record<string, unknown>
  const oauthError = oauthErrorMessage(body)
  if (oauthError !== undefined) {
    throw new GithubError(oauthErrorText(oauthError), 'GITHUB_API_ERROR')
  }
  const deviceCode = body['device_code']
  const userCode = body['user_code']
  const verificationUri = body['verification_uri']
  const expiresIn = body['expires_in']
  const interval = body['interval']
  if (
    typeof deviceCode !== 'string' || deviceCode.length === 0
    || typeof userCode !== 'string' || userCode.length === 0
    || typeof verificationUri !== 'string' || verificationUri.length === 0
    || typeof expiresIn !== 'number' || !Number.isFinite(expiresIn)
    || typeof interval !== 'number' || !Number.isFinite(interval)
  ) {
    throw new GithubError('GitHub device-code response is malformed', 'GITHUB_API_ERROR')
  }
  return { deviceCode, userCode, verificationUri, expiresIn, interval }
}

/**
 * Poll the in-flight device flow for its access token. `authorization_pending`
 * settles as `pending` (the caller waits its interval), `slow_down` as
 * `slow-down` (the caller must wait longer before the flow can settle at all),
 * `expired_token` as `expired`, and any other error as `error`.
 * @param clientId - the deployment's GitHub OAuth App client id.
 * @param deviceCode - the handle from {@link requestDeviceCode}.
 * @param endpoints - endpoint set to talk to.
 * @param timeoutMs - request cap.
 * @returns the settlement: a token when authorized, otherwise a phase.
 */
export async function pollAccessToken(
  clientId: string,
  deviceCode: string,
  endpoints: GithubEndpoints,
  timeoutMs: number,
): Promise<TokenPollResult> {
  const body = (await requestJson(endpoints.tokenUrl, {
    method: 'POST',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      device_code: deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    }).toString(),
  }, timeoutMs)) as Record<string, unknown>
  const oauthError = oauthErrorMessage(body)
  if (oauthError !== undefined) return classifyOAuthError(oauthError, body)
  const token = body['access_token']
  if (typeof token !== 'string' || token.length === 0) {
    return { kind: 'error', message: 'GitHub token response is malformed' }
  }
  return { kind: 'authorized', token }
}

/**
 * Read the connected account for one access token (`GET /user`).
 * @param token - the connected token.
 * @param endpoints - endpoint set to talk to.
 * @param timeoutMs - request cap.
 * @returns the account summary.
 */
export async function fetchAccount(
  token: string,
  endpoints: GithubEndpoints,
  timeoutMs: number,
): Promise<GithubAccount> {
  const body = (await requestJson(`${endpoints.apiBaseUrl}/user`, {
    method: 'GET',
    headers: { 'Accept': 'application/vnd.github+json', 'Authorization': `Bearer ${token}` },
  }, timeoutMs)) as Record<string, unknown>
  const login = body['login']
  if (typeof login !== 'string' || login.length === 0) {
    throw new GithubError('GitHub account response is malformed', 'GITHUB_API_ERROR')
  }
  const name = body['name']
  const avatarUrl = body['avatar_url']
  const htmlUrl = body['html_url']
  return {
    login,
    ...typeof name === 'string' && name.length > 0 ? { name } : {},
    ...typeof avatarUrl === 'string' && avatarUrl.length > 0 ? { avatarUrl } : {},
    htmlUrl: typeof htmlUrl === 'string' && htmlUrl.length > 0 ? htmlUrl : `https://github.com/${login}`,
  }
}

/** Map one GitHub repo JSON entry into the wire form, rejecting malformed input. */
function repoFromJson(entry: unknown): GithubRepo {
  const item = entry as Record<string, unknown>
  const fullName = item['full_name']
  const name = item['name']
  const ownerLogin = (item['owner'] as Record<string, unknown> | undefined)?.['login']
  const cloneUrl = item['clone_url']
  const defaultBranch = item['default_branch']
  const description = item['description']
  if (
    typeof fullName !== 'string' || fullName.length === 0
    || typeof name !== 'string' || name.length === 0
    || typeof ownerLogin !== 'string' || ownerLogin.length === 0
    || typeof cloneUrl !== 'string' || cloneUrl.length === 0
    || typeof defaultBranch !== 'string' || defaultBranch.length === 0
  ) {
    throw new GithubError('GitHub repo response is malformed', 'GITHUB_API_ERROR')
  }
  return {
    fullName,
    name,
    owner: ownerLogin,
    ...typeof description === 'string' && description.length > 0 ? { description } : {},
    cloneUrl,
    defaultBranch,
    isPrivate: item['private'] === true,
  }
}

/**
 * Classify a repo read that GitHub refused. A token sees only what its scope
 * covers, so GitHub answers 404 for both a repository that does not exist and
 * a private one the token may not read; 403 is the in-scope-but-denied case.
 * Both reach the operator as one actionable sentence, since neither can be
 * told apart from here.
 * @param error - the failure raised by the request.
 * @param fullName - `owner/name` identity that was read.
 * @returns the error to raise in its place.
 */
function repoAccessError(error: unknown, fullName: string): unknown {
  /* v8 ignore next -- requestJson is the only thrower here and wraps every
     failure, transport included, as a GithubError; an alien value would still
     have to travel unchanged rather than be relabelled as an access failure. */
  if (!(error instanceof GithubError)) return error
  if (error.status === 404) {
    return new GithubError(
      `Cannot access repository "${fullName}": it does not exist, or the connected token may not read it. `
      + 'Check the name and the token\'s repository permissions.',
      'GITHUB_REPO_NOT_FOUND',
      error.status,
    )
  }
  if (error.status === 403) {
    return new GithubError(
      `Cannot access repository "${fullName}": the connected token is not permitted to read it. `
      + 'Check the token\'s repository permissions.',
      'GITHUB_REPO_FORBIDDEN',
      error.status,
    )
  }
  return error
}

/**
 * Read one repo by its `owner/name` identity (`GET /repos/:owner/:repo`),
 * which also proves the token can access it. The two segments are encoded
 * separately: encoding the whole identity would escape its separator and
 * address a single path segment GitHub always reports as missing.
 * @param token - the connected token.
 * @param fullName - `owner/name` identity.
 * @param endpoints - endpoint set to talk to.
 * @param timeoutMs - request cap.
 * @returns the repo.
 * @throws {@link GithubError} `GITHUB_REPO_NOT_FOUND` / `GITHUB_REPO_FORBIDDEN`
 * when the repo is absent or out of the token's reach, `GITHUB_API_ERROR` otherwise.
 */
export async function fetchRepo(
  token: string,
  fullName: string,
  endpoints: GithubEndpoints,
  timeoutMs: number,
): Promise<GithubRepo> {
  const path = fullName.split('/').map(segment => encodeURIComponent(segment)).join('/')
  let body: unknown
  try {
    body = await requestJson(`${endpoints.apiBaseUrl}/repos/${path}`, {
      method: 'GET',
      headers: { 'Accept': 'application/vnd.github+json', 'Authorization': `Bearer ${token}` },
    }, timeoutMs)
  } catch (error) {
    throw repoAccessError(error, fullName)
  }
  return repoFromJson(body)
}

/**
 * List the repos the connected account can see (`GET /user/repos`, newest
 * updated first, up to 100).
 * @param token - the connected token.
 * @param endpoints - endpoint set to talk to.
 * @param timeoutMs - request cap.
 * @returns the repo list in GitHub order.
 */
export async function fetchRepos(
  token: string,
  endpoints: GithubEndpoints,
  timeoutMs: number,
): Promise<readonly GithubRepo[]> {
  const body = (await requestJson(
    `${endpoints.apiBaseUrl}/user/repos?per_page=100&sort=updated`,
    { method: 'GET', headers: { 'Accept': 'application/vnd.github+json', 'Authorization': `Bearer ${token}` } },
    timeoutMs,
  )) as unknown[]
  if (!Array.isArray(body)) {
    throw new GithubError('GitHub repo response is malformed', 'GITHUB_API_ERROR')
  }
  return body.map(repoFromJson)
}

/**
 * List branches of a repository (`GET /repos/:owner/:repo/branches`, up to 100).
 * @param token - the connected token.
 * @param fullName - `owner/name` identity.
 * @param endpoints - endpoint set to talk to.
 * @param timeoutMs - request cap.
 * @returns list of branch names.
 */
export async function fetchBranches(
  token: string,
  fullName: string,
  endpoints: GithubEndpoints,
  timeoutMs: number,
): Promise<readonly string[]> {
  const path = fullName.split('/').map(segment => encodeURIComponent(segment)).join('/')
  let body: unknown
  try {
    body = await requestJson(
      `${endpoints.apiBaseUrl}/repos/${path}/branches?per_page=100`,
      { method: 'GET', headers: { 'Accept': 'application/vnd.github+json', 'Authorization': `Bearer ${token}` } },
      timeoutMs,
    )
  } catch (error) {
    throw repoAccessError(error, fullName)
  }
  if (!Array.isArray(body)) {
    throw new GithubError('GitHub branch response is malformed', 'GITHUB_API_ERROR')
  }
  return body.map(item => String((item as Record<string, unknown>)['name'])).filter(b => b.length > 0)
}
