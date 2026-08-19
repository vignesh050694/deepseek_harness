import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import GithubService, {
  GITHUB_TOKEN_REF, SLOW_DOWN_STEP_SECONDS, cloneUrlWithToken, isExistingGitRepo,
} from '../src/index.ts'
import type { GithubEndpoints } from '../src/github-api.ts'

const ENDPOINTS: GithubEndpoints = {
  deviceCodeUrl: 'https://example.test/login/device/code',
  tokenUrl: 'https://example.test/login/oauth/access_token',
  apiBaseUrl: 'https://api.example.test',
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as unknown as Response
}

function makeCredentials(initial: Record<string, string> = {}, writable = true) {
  const values = new Map(Object.entries(initial))
  return {
    resolve: vi.fn(async (ref: string) => {
      const v = values.get(ref)
      return v === undefined ? undefined : { value: v, source: 'file' }
    }),
    describe: vi.fn(async (ref: string) => ({
      configured: values.has(ref),
      source: values.has(ref) ? 'file' : undefined,
      writable,
    })),
    set: vi.fn(async (ref: string, value: string) => { values.set(ref, value) }),
    unset: vi.fn(async (ref: string) => { values.delete(ref) }),
  }
}

function makeSubprocess(exitCode = 0) {
  const spawn = vi.fn(() => ({
    pid: 1,
    stdin: undefined,
    stdout: undefined,
    stderr: undefined,
    collected: {},
    done: Promise.resolve({ exitCode, signal: null }),
    terminate: () => {},
    waitForExit: async () => true,
  }))
  const runtime = {
    resolveExecutable: vi.fn(async () => '/usr/bin/git'),
    spawn,
    spawnTerminal: vi.fn(),
  } as unknown as SubprocessRuntime
  return { runtime, spawn }
}

/** Stub global fetch against a per-URL handler map. */
function stubFetch(handler: (pathname: string) => unknown) {
  const fetchMock = vi.fn(async (url: unknown) => {
    const u = new URL(String(url))
    return jsonResponse(handler(u.pathname + u.search))
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** Stub global fetch with a device-code response on the code endpoint and the given body elsewhere. */
function stubDeviceFlow(tokenBody: unknown) {
  return stubFetch((pathname) => {
    if (pathname === '/login/device/code') {
      return {
        device_code: 'dc', user_code: 'ABC-123',
        verification_uri: 'https://example.test/device', expires_in: 900, interval: 5,
      }
    }
    return tokenBody
  })
}

const REPO_JSON = {
  full_name: 'octo/hello', name: 'hello', owner: { login: 'octo' },
  clone_url: 'https://github.com/octo/hello.git', default_branch: 'main', private: true,
}

afterEach(() => { vi.unstubAllGlobals() })

async function harness(config: Record<string, unknown> = {}, creds = makeCredentials(), sub = makeSubprocess()) {
  const ctx = new Context()
  ctx.provide('credentials', creds)
  ctx.provide('subprocess', sub.runtime)
  await ctx.plugin(GithubService, config)
  return { ctx, creds, sub, service: ctx.github }
}

describe('GithubService lifecycle', () => {
  it('resolves deployment defaults when constructed without them', () => {
    const ctx = new Context()
    const service = new GithubService(ctx, {})
    expect(service.configured()).toBe(false)
  })

  it('clears the device tracker when the plugin fiber disposes', async () => {
    stubDeviceFlow({ error: 'authorization_pending' })
    const ctx = new Context()
    ctx.provide('credentials', makeCredentials())
    ctx.provide('subprocess', makeSubprocess().runtime)
    const fiber = ctx.plugin(GithubService, { clientId: 'CID', endpoints: ENDPOINTS })
    await fiber
    await ctx.github.startDeviceFlow()
    await fiber.dispose()
  })
})

describe('GithubService status', () => {
  it('reports disconnected, not configured, when no client id is set', async () => {
    const { service } = await harness({})
    expect(service.configured()).toBe(false)
    expect(await service.status()).toEqual({ connected: false, configured: false })
  })

  it('reports the connected account of a supplied token in a deployment with no OAuth App', async () => {
    stubFetch(() => ({ login: 'octo', html_url: 'p' }))
    const creds = makeCredentials({ [GITHUB_TOKEN_REF]: 'pat' })
    const { service } = await harness({ endpoints: ENDPOINTS }, creds)
    expect(await service.status()).toEqual({
      connected: true, account: { login: 'octo', htmlUrl: 'p' }, scope: 'repo',
    })
  })

  it('reports connected with the stored account when a token resolves', async () => {
    stubFetch(() => ({ login: 'octo', name: 'Octo', avatar_url: 'a', html_url: 'p' }))
    const creds = makeCredentials({ [GITHUB_TOKEN_REF]: 'tok' })
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS }, creds)
    expect(await service.status()).toEqual({
      connected: true, account: { login: 'octo', name: 'Octo', avatarUrl: 'a', htmlUrl: 'p' }, scope: 'repo',
    })
  })

  it('falls back to the in-flight device flow when disconnected', async () => {
    stubFetch(() => ({
      device_code: 'dc', user_code: 'ABC-123', verification_uri: 'https://example.test/device', expires_in: 900, interval: 5,
    }))
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS })
    await service.startDeviceFlow()
    const status = await service.status()
    expect(status).toEqual({
      connected: false,
      configured: true,
      deviceUserCode: 'ABC-123',
      deviceVerificationUri: 'https://example.test/device',
      deviceExpiresInSeconds: 900,
      deviceIntervalSeconds: 5,
    })
  })

  it('returns plain disconnected when a token is missing and no flow is in flight', async () => {
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS })
    expect(await service.status()).toEqual({ connected: false, configured: true })
  })

  it('swallows an account fetch failure into disconnected', async () => {
    stubFetch(() => { throw new Error('network') })
    const creds = makeCredentials({ [GITHUB_TOKEN_REF]: 'tok' })
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS }, creds)
    expect(await service.status()).toEqual({ connected: false, configured: true })
  })
})

describe('GithubService device flow', () => {
  it('startDeviceFlow fails loud when not configured', async () => {
    const { service } = await harness({})
    await expect(service.startDeviceFlow()).rejects.toMatchObject({ code: 'GITHUB_NOT_CONFIGURED' })
  })

  it('startDeviceFlow requests a device and returns user-facing facts', async () => {
    stubFetch(() => ({
      device_code: 'dc', user_code: 'ABC-123', verification_uri: 'https://example.test/device', expires_in: 900, interval: 5,
    }))
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS })
    expect(await service.startDeviceFlow()).toEqual({
      userCode: 'ABC-123', verificationUri: 'https://example.test/device', expiresInSeconds: 900, intervalSeconds: 5,
    })
  })

  it('pollDeviceFlow stores the token and returns the account on authorization', async () => {
    let userCalls = 0
    stubFetch((pathname) => {
      if (pathname === '/login/device/code') {
        return { device_code: 'dc', user_code: 'ABC-123', verification_uri: 'https://example.test/device', expires_in: 900, interval: 5 }
      }
      if (pathname === '/login/oauth/access_token') return { access_token: 'tok' }
      userCalls += 1
      return { login: 'octo', html_url: 'p' }
    })
    const { service, creds } = await harness({ clientId: 'CID', endpoints: ENDPOINTS })
    await service.startDeviceFlow()
    const out = await service.pollDeviceFlow()
    expect(out.phase).toBe('authorized')
    expect(out.account?.login).toBe('octo')
    expect(userCalls).toBe(1)
    expect(await creds.resolve(GITHUB_TOKEN_REF)).toEqual({ value: 'tok', source: 'file' })
  })

  it('pollDeviceFlow reports pending while the user has not approved', async () => {
    stubDeviceFlow({ error: 'authorization_pending' })
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS })
    await service.startDeviceFlow()
    expect(await service.pollDeviceFlow()).toEqual({ phase: 'pending' })
  })

  it('pollDeviceFlow adopts the interval a slow_down refusal names', async () => {
    stubDeviceFlow({ error: 'slow_down', interval: 20 })
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS })
    await service.startDeviceFlow()
    expect(await service.pollDeviceFlow()).toEqual({ phase: 'pending', retryInSeconds: 20 })
    // The widened interval belongs to the flow, so a surface adopting it later
    // polls at the accepted rate instead of being refused all over again.
    expect(await service.status()).toMatchObject({ deviceIntervalSeconds: 20 })
  })

  it('pollDeviceFlow steps the interval when a slow_down names none', async () => {
    stubDeviceFlow({ error: 'slow_down' })
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS })
    await service.startDeviceFlow()
    expect(await service.pollDeviceFlow()).toEqual({ phase: 'pending', retryInSeconds: 5 + SLOW_DOWN_STEP_SECONDS })
    expect(await service.pollDeviceFlow()).toEqual({ phase: 'pending', retryInSeconds: 15 })
  })

  it('pollDeviceFlow reports expired and claims the flow', async () => {
    stubDeviceFlow({ error: 'expired_token' })
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS })
    await service.startDeviceFlow()
    expect(await service.pollDeviceFlow()).toEqual({ phase: 'expired' })
    expect(await service.pollDeviceFlow()).toEqual({ phase: 'error', error: 'no active device flow' })
  })

  it('pollDeviceFlow reports an OAuth error', async () => {
    stubDeviceFlow({ error: 'bad_verification_code' })
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS })
    await service.startDeviceFlow()
    expect(await service.pollDeviceFlow()).toEqual({ phase: 'error', error: 'bad_verification_code' })
  })

  it('pollDeviceFlow reports expired when the flow lifetime elapsed', async () => {
    stubDeviceFlow({})
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS })
    await service.startDeviceFlow()
    // Expire the GitHub-reported lifetime by stepping past it.
    serviceTracker(service).expire()
    expect(await service.pollDeviceFlow()).toEqual({ phase: 'expired' })
  })

  it('pollDeviceFlow fails when no flow is active', async () => {
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS })
    expect(await service.pollDeviceFlow()).toEqual({ phase: 'error', error: 'no active device flow' })
  })
})

/* v8 ignore next -- test seam */
function serviceTracker(service: GithubService): { expire(): void } {
  const tracker = (service as unknown as { tracker: { flow?: { expiresAtMs: number } } }).tracker
  return {
    expire() {
      if (tracker.flow !== undefined) tracker.flow.expiresAtMs = 0
    },
  }
}

describe('GithubService disconnect', () => {
  it('clears any flow and removes a writable token', async () => {
    const creds = makeCredentials({ [GITHUB_TOKEN_REF]: 'tok' })
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS }, creds)
    expect(await service.disconnect()).toEqual({ ok: true })
    expect(creds.unset).toHaveBeenCalledWith(GITHUB_TOKEN_REF)
  })

  it('leaves a read-only token in place', async () => {
    const creds = makeCredentials({ [GITHUB_TOKEN_REF]: 'tok' }, false)
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS }, creds)
    expect(await service.disconnect()).toEqual({ ok: true })
    expect(creds.unset).not.toHaveBeenCalled()
  })

  it('is a no-op when no token is stored', async () => {
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS })
    expect(await service.disconnect()).toEqual({ ok: true })
  })
})

describe('GithubService listRepos', () => {
  it('lists the connected repos', async () => {
    stubFetch(() => [REPO_JSON])
    const creds = makeCredentials({ [GITHUB_TOKEN_REF]: 'tok' })
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS }, creds)
    const out = await service.listRepos()
    expect(out.repos[0]?.fullName).toBe('octo/hello')
  })

  it('lists for a supplied token without any OAuth App configured', async () => {
    stubFetch(() => [REPO_JSON])
    const creds = makeCredentials({ [GITHUB_TOKEN_REF]: 'pat' })
    const { service } = await harness({ endpoints: ENDPOINTS }, creds)
    expect((await service.listRepos()).repos[0]?.fullName).toBe('octo/hello')
  })

  it('fails loud when no token is stored', async () => {
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS })
    await expect(service.listRepos()).rejects.toMatchObject({ code: 'GITHUB_MISSING_TOKEN' })
  })
})

describe('GithubService provision', () => {
  it('clones a repo into the clone root and returns its path', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gh-'))
    try {
      stubFetch(() => REPO_JSON)
      const creds = makeCredentials({ [GITHUB_TOKEN_REF]: 'tok' })
      const sub = makeSubprocess(0)
      const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS, cloneRoot: root }, creds, sub)
      const out = await service.provision({ fullName: 'octo/hello' })
      expect(out.fullName).toBe('octo/hello')
      expect(out.path).toBe(join(root, 'octo', 'hello'))
      expect(out.remoteUrl).toBe('https://github.com/octo/hello.git')
      expect(out.defaultBranch).toBe('main')
      // The clone itself, then the origin rewrite that removes the token.
      expect(sub.spawn).toHaveBeenCalledTimes(2)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('reuses an existing checkout without re-cloning', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gh-'))
    const dir = join(root, 'octo', 'hello')
    await import('node:fs/promises').then(fs => fs.mkdir(join(dir, '.git'), { recursive: true }))
    try {
      stubFetch(() => REPO_JSON)
      const creds = makeCredentials({ [GITHUB_TOKEN_REF]: 'tok' })
      const sub = makeSubprocess(0)
      const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS, cloneRoot: root }, creds, sub)
      expect((await service.provision({ fullName: 'octo/hello' })).path).toBe(dir)
      expect(sub.spawn).not.toHaveBeenCalled()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects a malformed owner/name', async () => {
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS })
    await expect(service.provision({ fullName: 'no-slash' })).rejects.toMatchObject({ code: 'GITHUB_REPO_NOT_FOUND' })
    await expect(service.provision({ fullName: 'a//b' })).rejects.toMatchObject({ code: 'GITHUB_REPO_NOT_FOUND' })
  })

  it('provisions for a supplied token without any OAuth App configured', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gh-'))
    try {
      stubFetch(() => REPO_JSON)
      const creds = makeCredentials({ [GITHUB_TOKEN_REF]: 'pat' })
      const { service } = await harness({ endpoints: ENDPOINTS, cloneRoot: root }, creds)
      expect((await service.provision({ fullName: 'octo/hello' })).path).toBe(join(root, 'octo', 'hello'))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('refuses a target directory occupied by something that is not this checkout', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gh-'))
    const dir = join(root, 'octo', 'hello')
    await mkdir(dir, { recursive: true })
    try {
      stubFetch(() => REPO_JSON)
      const creds = makeCredentials({ [GITHUB_TOKEN_REF]: 'tok' })
      const sub = makeSubprocess(0)
      const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS, cloneRoot: root }, creds, sub)
      await expect(service.provision({ fullName: 'octo/hello' })).rejects.toMatchObject({
        code: 'GITHUB_CLONE_CONFLICT',
        message: expect.stringContaining('A folder named "hello" already exists') as unknown as string,
      })
      expect(sub.spawn).not.toHaveBeenCalled()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('reports a repository the token cannot reach as an access failure', async () => {
    const creds = makeCredentials({ [GITHUB_TOKEN_REF]: 'tok' })
    vi.stubGlobal('fetch', vi.fn(async () => (
      { ok: false, status: 404, text: async () => JSON.stringify({ message: 'Not Found' }) } as unknown as Response
    )))
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS }, creds)
    await expect(service.provision({ fullName: 'octo/secret' })).rejects.toMatchObject({
      code: 'GITHUB_REPO_NOT_FOUND',
      message: expect.stringContaining('Cannot access repository "octo/secret"') as unknown as string,
    })
  })

  it('surfaces a clone failure', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gh-'))
    try {
      stubFetch(() => REPO_JSON)
      const creds = makeCredentials({ [GITHUB_TOKEN_REF]: 'tok' })
      const sub = makeSubprocess(1)
      const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS, cloneRoot: root }, creds, sub)
      await expect(service.provision({ fullName: 'octo/hello' })).rejects.toMatchObject({ code: 'GITHUB_CLONE_FAILED' })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('GithubService connectToken', () => {
  it('stores a token GitHub accepts and reports its account', async () => {
    stubFetch(() => ({ login: 'octo', html_url: 'p' }))
    const creds = makeCredentials()
    const { service } = await harness({ endpoints: ENDPOINTS }, creds)
    expect(await service.connectToken({ token: '  ghp_live  ' })).toEqual({ account: { login: 'octo', htmlUrl: 'p' } })
    expect(creds.set).toHaveBeenCalledWith(GITHUB_TOKEN_REF, 'ghp_live')
  })

  it('rejects a blank token without touching the credential seam', async () => {
    const creds = makeCredentials()
    const { service } = await harness({ endpoints: ENDPOINTS }, creds)
    await expect(service.connectToken({ token: '   ' })).rejects.toMatchObject({ code: 'GITHUB_TOKEN_INVALID' })
    expect(creds.set).not.toHaveBeenCalled()
  })

  it('keeps a working connection when GitHub refuses the new token', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => (
      { ok: false, status: 401, text: async () => JSON.stringify({ message: 'Bad credentials' }) } as unknown as Response
    )))
    const creds = makeCredentials({ [GITHUB_TOKEN_REF]: 'existing' })
    const { service } = await harness({ endpoints: ENDPOINTS }, creds)
    await expect(service.connectToken({ token: 'ghp_typo' })).rejects.toMatchObject({
      code: 'GITHUB_TOKEN_INVALID',
      message: expect.stringContaining('GitHub rejected this token') as unknown as string,
    })
    expect(creds.set).not.toHaveBeenCalled()
  })

  it('propagates a non-authorization failure unchanged', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => (
      { ok: false, status: 500, text: async () => 'upstream down' } as unknown as Response
    )))
    const { service } = await harness({ endpoints: ENDPOINTS })
    await expect(service.connectToken({ token: 'ghp_live' })).rejects.toMatchObject({ code: 'GITHUB_API_ERROR' })
  })
})

describe('GithubService pull', () => {
  it('fast-forwards an existing checkout on the repo default branch', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gh-'))
    const dir = join(root, 'octo', 'hello')
    await mkdir(join(dir, '.git'), { recursive: true })
    try {
      stubFetch(() => REPO_JSON)
      const creds = makeCredentials({ [GITHUB_TOKEN_REF]: 'tok' })
      const sub = makeSubprocess(0)
      const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS, cloneRoot: root }, creds, sub)
      expect(await service.pull({ fullName: 'octo/hello', path: dir })).toEqual({
        fullName: 'octo/hello', path: dir, branch: 'main',
      })
      expect(sub.spawn).toHaveBeenCalledTimes(1)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects a path that holds no checkout before running git', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gh-'))
    try {
      stubFetch(() => REPO_JSON)
      const creds = makeCredentials({ [GITHUB_TOKEN_REF]: 'tok' })
      const sub = makeSubprocess(0)
      const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS }, creds, sub)
      await expect(service.pull({ fullName: 'octo/hello', path: root })).rejects.toMatchObject({
        code: 'GITHUB_REPO_NOT_FOUND',
        message: expect.stringContaining('is not a git checkout') as unknown as string,
      })
      expect(sub.spawn).not.toHaveBeenCalled()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects a malformed owner/name', async () => {
    const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS })
    await expect(service.pull({ fullName: 'no-slash', path: '/d' })).rejects.toMatchObject({ code: 'GITHUB_REPO_NOT_FOUND' })
  })

  it('surfaces a refused fast-forward', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gh-'))
    const dir = join(root, 'octo', 'hello')
    await mkdir(join(dir, '.git'), { recursive: true })
    try {
      stubFetch(() => REPO_JSON)
      const creds = makeCredentials({ [GITHUB_TOKEN_REF]: 'tok' })
      const { service } = await harness({ clientId: 'CID', endpoints: ENDPOINTS }, creds, makeSubprocess(1))
      await expect(service.pull({ fullName: 'octo/hello', path: dir })).rejects.toMatchObject({ code: 'GITHUB_PULL_FAILED' })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('cloneUrlWithToken', () => {
  it('injects x-access-token credentials into a clone url', () => {
    expect(cloneUrlWithToken('https://github.com/octo/hello.git', 'secret')).toBe(
      'https://x-access-token:secret@github.com/octo/hello.git',
    )
  })
})

describe('isExistingGitRepo', () => {
  it('is false for a missing directory and true for a git checkout', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gh-'))
    try {
      expect(await isExistingGitRepo(join(root, 'nope'))).toBe(false)
      await import('node:fs/promises').then(fs => fs.mkdir(join(root, 'r', '.git'), { recursive: true }))
      expect(await isExistingGitRepo(join(root, 'r'))).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
