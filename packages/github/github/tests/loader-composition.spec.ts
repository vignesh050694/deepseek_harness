/**
 * REAL-composition tier (packages/AGENTS.md): assemble the domain the way a
 * deployment does — a `cordis.yml` mounted through the Loader over the
 * file-backed credential provider and the local subprocess runtime — and drive
 * one whole connection from disconnected to a provisioned working copy. Only
 * GitHub's HTTPS endpoints are doubled; the token is stored in a real
 * credentials document, and `provision` runs a real `git clone` of a real
 * repository through the subprocess seam. The client id arrives the way the
 * shipped `web-app` bundle layer supplies it: a `!!js process.env` expression
 * the Loader interpolates at mount.
 */

import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import LocalCredentialProvider from '@deepseek-ai/dsh-credentials-local'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import GithubService from '../src/index.ts'

let root: string | undefined
let context: Context | undefined

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

const ENDPOINTS = {
  deviceCodeUrl: 'https://github.test/login/device/code',
  tokenUrl: 'https://github.test/login/oauth/access_token',
  apiBaseUrl: 'https://api.github.test',
}

/** Commit into a fresh repository the clone can really resolve. */
async function seedOriginRepo(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  const git = (...argv: string[]): void => { execFileSync('git', argv, { cwd: dir, stdio: 'ignore' }) }
  git('init', '--initial-branch', 'main')
  git('config', 'user.email', 'octocat@github.test')
  git('config', 'user.name', 'Octocat')
  git('commit', '--allow-empty', '-m', 'origin commit')
}

/**
 * Double GitHub's three endpoints: the device-code request, one authorized
 * token poll, and the REST reads. The repo's clone URL is the seeded local
 * repository, so the clone is real without leaving the temp directory.
 */
function stubGithub(cloneUrl: string): void {
  vi.stubGlobal('fetch', vi.fn(async (url: unknown, init?: RequestInit) => {
    const target = String(url)
    // Proves the `!!js process.env` client id was interpolated, not passed through literally.
    if (target === ENDPOINTS.deviceCodeUrl) expect(init?.body as string).toContain('client_id=loader-client-id')
    const body = target === ENDPOINTS.deviceCodeUrl
      ? {
        device_code: 'device-code',
        user_code: 'ABCD-1234',
        verification_uri: 'https://github.test/login/device',
        expires_in: 900,
        interval: 5,
      }
      : target === ENDPOINTS.tokenUrl
        ? { access_token: 'gho-loader-token' }
        : target === `${ENDPOINTS.apiBaseUrl}/user`
          ? { login: 'octocat', html_url: 'https://github.test/octocat' }
          : target.startsWith(`${ENDPOINTS.apiBaseUrl}/user/repos`)
            ? [{ full_name: 'octocat/hello', name: 'hello', owner: { login: 'octocat' }, clone_url: cloneUrl, default_branch: 'main', private: true }]
            : { full_name: 'octocat/hello', name: 'hello', owner: { login: 'octocat' }, clone_url: cloneUrl, default_branch: 'main', private: true }
    return { ok: true, status: 200, json: async () => body } as unknown as Response
  }))
}

describe('github domain through a real Loader composition', () => {
  it('connects, lists, provisions a working copy, and disconnects', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-github-loader-'))
    const origin = join(root, 'origin')
    const credentials = join(root, '.credentials.yaml')
    const cloneRoot = join(root, 'repos')
    await seedOriginRepo(origin)
    stubGithub(pathToFileURL(origin).href)

    vi.stubEnv('GITHUB_CLIENT_ID', 'loader-client-id')

    const configPath = join(root, 'cordis.yml')
    await writeFile(configPath, [
      "- name: '@deepseek-ai/dsh-credentials-local'",
      '  config:',
      `    path: ${JSON.stringify(credentials)}`,
      '    watch: false',
      "- name: '@deepseek-ai/dsh-subprocess-local'",
      "- name: '@deepseek-ai/dsh-github'",
      '  config:',
      "    clientId: !!js process.env.GITHUB_CLIENT_ID ?? ''",
      `    cloneRoot: ${JSON.stringify(cloneRoot)}`,
      '    endpoints:',
      `      deviceCodeUrl: ${JSON.stringify(ENDPOINTS.deviceCodeUrl)}`,
      `      tokenUrl: ${JSON.stringify(ENDPOINTS.tokenUrl)}`,
      `      apiBaseUrl: ${JSON.stringify(ENDPOINTS.apiBaseUrl)}`,
      '',
    ].join('\n'))

    context = new Context()
    context.baseUrl = pathToFileURL(root).href + '/'
    await context.plugin(Loader)
    context.loader.builtins.include = Include
    const modules = new Map<string, unknown>([
      ['@deepseek-ai/dsh-credentials-local', LocalCredentialProvider],
      ['@deepseek-ai/dsh-subprocess-local', LocalSubprocessRuntime],
      ['@deepseek-ai/dsh-github', GithubService],
    ])
    context.loader.internal = {
      version: 'v2',
      async import(specifier: string) {
        if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
        return modules.get(specifier)
      },
    } as unknown as NonNullable<typeof context.loader.internal>
    await context.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
    await context.loader.await()

    expect(await context.github.status()).toEqual({ connected: false, configured: true })

    const flow = await context.github.startDeviceFlow()
    expect(flow).toEqual({
      userCode: 'ABCD-1234',
      verificationUri: 'https://github.test/login/device',
      expiresInSeconds: 900,
      intervalSeconds: 5,
    })
    expect(await context.github.status()).toMatchObject({ connected: false, deviceUserCode: 'ABCD-1234' })

    const poll = await context.github.pollDeviceFlow()
    expect(poll).toEqual({ phase: 'authorized', account: { login: 'octocat', htmlUrl: 'https://github.test/octocat' } })
    // The token reached the deployment's own credentials document.
    expect(await readFile(credentials, 'utf8')).toContain('gho-loader-token')
    expect(await context.github.status()).toMatchObject({ connected: true, account: { login: 'octocat' } })

    expect(await context.github.listRepos()).toEqual({
      repos: [expect.objectContaining({ fullName: 'octocat/hello', isPrivate: true })],
    })

    const provisioned = await context.github.provision({ fullName: 'octocat/hello' })
    expect(provisioned).toEqual({
      fullName: 'octocat/hello',
      path: join(cloneRoot, 'octocat', 'hello'),
      remoteUrl: pathToFileURL(origin).href,
      defaultBranch: 'main',
    })
    // A real checkout, on the requested branch.
    expect(execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: provisioned.path, encoding: 'utf8' }).trim()).toBe('main')
    // The checkout's own origin carries no credential: the token-bearing clone
    // URL is replaced with the plain remote before provisioning returns.
    expect(execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: provisioned.path, encoding: 'utf8' }).trim()).toBe(pathToFileURL(origin).href)

    // A pull over the same checkout fast-forwards it through the same seam.
    execFileSync('git', ['commit', '--allow-empty', '-m', 'later'], { cwd: origin, encoding: 'utf8' })
    expect(await context.github.pull({ fullName: 'octocat/hello', path: provisioned.path })).toEqual({
      fullName: 'octocat/hello', path: provisioned.path, branch: 'main',
    })
    expect(execFileSync('git', ['log', '-1', '--format=%s'], { cwd: provisioned.path, encoding: 'utf8' }).trim()).toBe('later')

    // A second provision reuses the checkout instead of cloning again.
    expect(await context.github.provision({ fullName: 'octocat/hello' })).toEqual(provisioned)

    expect(await context.github.disconnect()).toEqual({ ok: true })
    expect(await context.github.status()).toEqual({ connected: false, configured: true })
    expect(await readFile(credentials, 'utf8')).not.toContain('gho-loader-token')
  })
})
