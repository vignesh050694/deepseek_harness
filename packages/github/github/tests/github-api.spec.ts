import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_GITHUB_ENDPOINTS,
  fetchAccount,
  fetchRepo,
  fetchRepos,
  pollAccessToken,
  requestDeviceCode,
} from '../src/github-api.ts'
import type { GithubEndpoints } from '../src/github-api.ts'

const ENDPOINTS: GithubEndpoints = {
  deviceCodeUrl: 'https://example.test/login/device/code',
  tokenUrl: 'https://example.test/login/oauth/access_token',
  apiBaseUrl: 'https://api.example.test',
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok, status, json: async () => body, text: async () => JSON.stringify(body),
  } as unknown as Response
}

/** A refusal whose body is not JSON, as a proxy or an error page returns it. */
function textResponse(text: string, status: number): Response {
  return { ok: false, status, text: async () => text } as unknown as Response
}

afterEach(() => { vi.unstubAllGlobals() })

describe('requestDeviceCode', () => {
  it('posts form data and returns the device facts', async () => {
    const fetchMock = vi.fn(async (_url: unknown, init: RequestInit) => {
      const body = init.body as string
      expect(body).toContain('client_id=CID')
      expect(body).toContain('scope=repo')
      return jsonResponse({
        device_code: 'dc',
        user_code: 'ABC-123',
        verification_uri: 'https://github.com/login/device',
        expires_in: 900,
        interval: 5,
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const out = await requestDeviceCode('CID', 'repo', ENDPOINTS, 1000)
    expect(out).toEqual({ deviceCode: 'dc', userCode: 'ABC-123', verificationUri: 'https://github.com/login/device', expiresIn: 900, interval: 5 })
    expect(fetchMock).toHaveBeenCalledWith(ENDPOINTS.deviceCodeUrl, expect.objectContaining({ method: 'POST' }))
  })

  it('rejects on an OAuth error body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'invalid_client' })))
    await expect(requestDeviceCode('CID', 'repo', ENDPOINTS, 1000)).rejects.toMatchObject({ code: 'GITHUB_API_ERROR' })
  })

  it('rejects on a malformed success body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ device_code: 'dc' })))
    await expect(requestDeviceCode('CID', 'repo', ENDPOINTS, 1000)).rejects.toMatchObject({ code: 'GITHUB_API_ERROR' })
  })
})

describe('pollAccessToken', () => {
  it.each([
    ['authorization_pending', { kind: 'pending' }],
    ['slow_down', { kind: 'slow-down' }],
    ['expired_token', { kind: 'expired' }],
    ['bad_verification_code', { kind: 'error', message: 'bad_verification_code' }],
  ])('classifies error %s as %o', async (error, expected) => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error })))
    const out = await pollAccessToken('CID', 'dc', ENDPOINTS, 1000)
    expect(out).toEqual(expected)
  })

  it('reports the interval a slow_down refusal names', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'slow_down', interval: 12.4 })))
    expect(await pollAccessToken('CID', 'dc', ENDPOINTS, 1000)).toEqual({ kind: 'slow-down', retryInSeconds: 12 })
  })

  it('reports no interval when a slow_down refusal names an unusable one', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'slow_down', interval: 'soon' })))
    expect(await pollAccessToken('CID', 'dc', ENDPOINTS, 1000)).toEqual({ kind: 'slow-down' })
  })

  it('returns the token when authorized', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ access_token: 'tok', token_type: 'bearer' })))
    expect(await pollAccessToken('CID', 'dc', ENDPOINTS, 1000)).toEqual({ kind: 'authorized', token: 'tok' })
  })

  it('returns error on a malformed success body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({})))
    expect(await pollAccessToken('CID', 'dc', ENDPOINTS, 1000)).toMatchObject({ kind: 'error' })
  })

  it('classifies a non-string OAuth error as a generic error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 42 })))
    expect(await pollAccessToken('CID', 'dc', ENDPOINTS, 1000)).toEqual({ kind: 'error', message: 'unknown OAuth error' })
  })
})

describe('fetchAccount', () => {
  it('maps the account and drops empty optionals', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ login: 'octo', name: 'Octo Cat', avatar_url: 'a', html_url: 'p' })))
    expect(await fetchAccount('t', ENDPOINTS, 1000)).toEqual({
      login: 'octo', name: 'Octo Cat', avatarUrl: 'a', htmlUrl: 'p',
    })
  })

  it('falls back the profile url to the login page', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ login: 'octo' })))
    expect(await fetchAccount('t', ENDPOINTS, 1000)).toEqual({ login: 'octo', htmlUrl: 'https://github.com/octo' })
  })

  it('rejects a malformed account response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({})))
    await expect(fetchAccount('t', ENDPOINTS, 1000)).rejects.toMatchObject({ code: 'GITHUB_API_ERROR' })
  })
})

describe('fetchRepo / fetchRepos', () => {
  const repoJson = {
    full_name: 'octo/hello', name: 'hello', owner: { login: 'octo' },
    clone_url: 'https://github.com/octo/hello.git', default_branch: 'main', private: true, description: 'db',
  }

  it('fetchRepo reads one repo and proves access', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(repoJson)))
    expect(await fetchRepo('t', 'octo/hello', ENDPOINTS, 1000)).toEqual({
      fullName: 'octo/hello', name: 'hello', owner: 'octo',
      cloneUrl: 'https://github.com/octo/hello.git', defaultBranch: 'main', isPrivate: true, description: 'db',
    })
  })

  it('fetchRepo addresses owner and name as separate path segments', async () => {
    let requested = ''
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
      requested = String(url)
      return jsonResponse(repoJson)
    }))
    await fetchRepo('t', 'octo/hello world', ENDPOINTS, 1000)
    // The separator survives; only the segments themselves are escaped. An
    // encoded separator would address one segment GitHub always reports missing.
    expect(requested).toBe('https://api.example.test/repos/octo/hello%20world')
  })

  it('fetchRepo reports a 404 as an actionable access failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ message: 'Not Found' }, false, 404)))
    await expect(fetchRepo('t', 'octo/secret', ENDPOINTS, 1000)).rejects.toMatchObject({
      code: 'GITHUB_REPO_NOT_FOUND',
      status: 404,
      message: 'Cannot access repository "octo/secret": it does not exist, or the connected token may not read it. '
        + "Check the name and the token's repository permissions.",
    })
  })

  it('fetchRepo reports a 403 as a permission failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ message: 'Forbidden' }, false, 403)))
    await expect(fetchRepo('t', 'octo/secret', ENDPOINTS, 1000)).rejects.toMatchObject({
      code: 'GITHUB_REPO_FORBIDDEN',
      status: 403,
      message: expect.stringContaining('not permitted to read it') as unknown as string,
    })
  })

  it('fetchRepo leaves any other refusal as the API error it is', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => textResponse('bad gateway', 502)))
    await expect(fetchRepo('t', 'octo/hello', ENDPOINTS, 1000)).rejects.toMatchObject({
      code: 'GITHUB_API_ERROR',
      message: 'GitHub API responded 502: bad gateway',
    })
  })

  it('fetchRepo propagates a transport failure that carries no status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('socket closed') }))
    await expect(fetchRepo('t', 'octo/hello', ENDPOINTS, 1000)).rejects.toMatchObject({
      code: 'GITHUB_API_ERROR',
      message: 'socket closed',
    })
  })

  it('fetchRepos lists many and drops empty descriptions', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse([
      repoJson, { ...repoJson, full_name: 'octo/world', name: 'world', private: false, description: '' },
    ])))
    const out = await fetchRepos('t', ENDPOINTS, 1000)
    expect(out).toHaveLength(2)
    expect(out[1]).not.toHaveProperty('description')
    expect(out[1]?.isPrivate).toBe(false)
  })

  it('fetchRepos rejects a non-array body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ nope: true })))
    await expect(fetchRepos('t', ENDPOINTS, 1000)).rejects.toMatchObject({ code: 'GITHUB_API_ERROR' })
  })

  it('rejects a malformed repo entry', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse([{ full_name: 'x' }])))
    await expect(fetchRepos('t', ENDPOINTS, 1000)).rejects.toMatchObject({ code: 'GITHUB_API_ERROR' })
  })
})

describe('requestJson error handling', () => {
  it('wraps a transport failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('boom') }))
    await expect(fetchAccount('t', ENDPOINTS, 1000)).rejects.toMatchObject({ code: 'GITHUB_API_ERROR' })
  })

  it('wraps a non-Error transport failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw { ka: 'boom' } }))
    await expect(fetchAccount('t', ENDPOINTS, 1000)).rejects.toMatchObject({ code: 'GITHUB_API_ERROR' })
  })

  it('names the REST refusal reason on a non-ok status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ message: 'Bad credentials' }, false, 401)))
    await expect(fetchAccount('t', ENDPOINTS, 1000)).rejects.toMatchObject({
      code: 'GITHUB_API_ERROR',
      message: 'GitHub API responded 401: Bad credentials',
    })
  })

  it('names the OAuth error code and description on a non-ok status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({
      error: 'device_flow_disabled',
      error_description: 'Device Flow has not been enabled for this app.',
    }, false, 400)))
    await expect(requestDeviceCode('CID', 'repo', ENDPOINTS, 1000)).rejects.toMatchObject({
      message: 'GitHub API responded 400: device_flow_disabled: Device Flow has not been enabled for this app.',
    })
  })

  it('skips an empty error code and reports the remaining reason', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: '', message: 'nope' }, false, 422)))
    await expect(fetchAccount('t', ENDPOINTS, 1000)).rejects.toMatchObject({
      message: 'GitHub API responded 422: nope',
    })
  })

  it('reports a JSON refusal body that names no reason verbatim', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 42 }, false, 400)))
    await expect(fetchAccount('t', ENDPOINTS, 1000)).rejects.toMatchObject({
      message: 'GitHub API responded 400: {"error":42}',
    })
  })

  it('reports a non-JSON refusal body verbatim', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => textResponse('<html>\n  Bad gateway\n</html>', 502)))
    await expect(fetchAccount('t', ENDPOINTS, 1000)).rejects.toMatchObject({
      message: 'GitHub API responded 502: <html> Bad gateway </html>',
    })
  })

  it('reports a JSON scalar refusal body verbatim', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => textResponse('"boom"', 500)))
    await expect(fetchAccount('t', ENDPOINTS, 1000)).rejects.toMatchObject({
      message: 'GitHub API responded 500: "boom"',
    })
  })

  it('truncates an oversized refusal body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => textResponse('x'.repeat(400), 500)))
    await expect(fetchAccount('t', ENDPOINTS, 1000)).rejects.toMatchObject({
      message: `GitHub API responded 500: ${'x'.repeat(200)}\u2026`,
    })
  })

  it('reports the status alone when the refusal body cannot be read', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false, status: 503, text: async () => { throw new Error('stream closed') },
    } as unknown as Response)))
    await expect(fetchAccount('t', ENDPOINTS, 1000)).rejects.toMatchObject({
      message: 'GitHub API responded 503',
    })
  })
})

describe('DEFAULT_GITHUB_ENDPOINTS', () => {
  it('points at the production GitHub endpoints', () => {
    expect(DEFAULT_GITHUB_ENDPOINTS).toEqual({
      deviceCodeUrl: 'https://github.com/login/device/code',
      tokenUrl: 'https://github.com/login/oauth/access_token',
      apiBaseUrl: 'https://api.github.com',
    })
  })
})
