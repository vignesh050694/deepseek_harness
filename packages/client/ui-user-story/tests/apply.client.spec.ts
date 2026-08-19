/**
 * ui-user-story apply: the Develop flow's session orchestration. One recorded
 * story must spin a fresh development conversation out of the owning workspace
 * — connect the workspace's blank session, reveal it in the chat, and send the
 * story as the opening prompt — then close the page. These specs drive the
 * registered inject face against slots/locale runtimes plus recording
 * workspaces/sessions doubles, and pin the workspace-resolution order and each
 * failure arm.
 */
import { Context, Service } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { SlotRegistry } from '@deepseek-ai/dsh-client-runtime/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionId, WorkspaceId } from '@deepseek-ai/dsh-client-runtime/client'
import type { CreateUserStoryRequest, UserStory, UserStoryId } from '@deepseek-ai/dsh-user-story/client'
import { apply, inject } from '@deepseek-ai/dsh-client-ui-user-story/client'
import type { UserStoryInjected, UserStoryPageInjected } from '@deepseek-ai/dsh-client-ui-user-story/client'

// The develop copy is locale-resolved; these specs assert behavior, not copy,
// so they pin the browser language the locale seat reads.
usePinnedBrowserLanguages('zh-CN')

const WS = 'ws-1' as WorkspaceId
const SESSION = 'session-new' as SessionId

function story(overrides: Partial<UserStory> = {}): UserStory {
  return {
    id: 'us-1' as UserStoryId,
    title: 'Add login',
    description: 'Users need to sign in.',
    acceptanceCriteria: 'A user can log in with email and password.',
    priority: 'high',
    status: 'open',
    createdAt: 1,
    ...overrides,
  }
}

/** The failure arm every remote face in this bench shares. */
type Fail = { ok: false; error: { code: string; message: string } }

/** One repository row as the github face reports it. */
type GithubRepo = { fullName: string; name: string; owner: string; cloneUrl: string; defaultBranch: string; isPrivate: boolean }

interface BenchOptions {
  /** Snapshot the workspaces list reports (drives target resolution). */
  workspace?: {
    items?: readonly { workspaceId: WorkspaceId; sessionIds: readonly SessionId[] }[]
    recentWorkspaceId?: WorkspaceId | undefined
  }
  /** Current session the sessions list reports. */
  current?: SessionId | undefined
  /** connectWorkspace behavior (default resolves the fresh session id). */
  connect?: (workspaceId: WorkspaceId) => Promise<SessionId>
  /** Whether the fresh session's binding resolves (default true). */
  bindingResolves?: boolean
  /** prompt result (default accepted). */
  promptResult?: { ok: true; value: { accepted: true } } | Fail
  /** github.provision result (default: a provisioned clone path). */
  provisionResult?: { ok: true; value: { fullName: string; path: string; defaultBranch: string } } | Fail
  /** github.status result (default connected). */
  githubStatus?: { ok: true; value: { connected: true; account: { login: string } } } | Fail
  /** github.listRepos result (default one repo). */
  githubRepos?: { ok: true; value: { repos: readonly GithubRepo[] } } | Fail
  /** workspaces.create result (default resolves the provisioned path). */
  create?: (request: { path: string }) => Promise<{
    workspaceId: WorkspaceId
    path: string
    title: string
    sessionIds: readonly SessionId[]
    createdAt: string
    updatedAt: string
  }>
}

async function bench(options: BenchOptions = {}) {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()

  const prompt = vi.fn(async () => options.promptResult ?? { ok: true as const, value: { accepted: true as const } })
  const session = { prompt }
  const binding = vi.fn((id: SessionId) =>
    (options.bindingResolves === false ? undefined : { session, sessionId: id }))
  const open = vi.fn()
  const sessionsList = {
    getSnapshot: () => ({ current: options.current }),
  }
  ctx.provide('sessions', { list: sessionsList, open, binding } as never)

  const connectWorkspace = vi.fn(options.connect ?? (async () => SESSION))
  const workspaceSnapshot = options.workspace ?? {}
  const workspacesList = {
    getSnapshot: () => ({
      items: workspaceSnapshot.items ?? [],
      recentWorkspaceId: workspaceSnapshot.recentWorkspaceId,
    }),
  }
  // ctx.workspaces.create resolves to the registered WorkspaceView itself and
  // throws when the Host refuses, so the double answers in that shape.
  const create = vi.fn(options.create ?? (async ({ path }: { path: string }) => ({
    workspaceId: 'ws-provisioned' as WorkspaceId,
    path,
    title: path,
    sessionIds: [],
    createdAt: '0',
    updatedAt: '0',
  })))
  ctx.provide('workspaces', { list: workspacesList, connectWorkspace, create } as never)

  // The generated Remote namespaces mount as dotted cordis sub-services under
  // a 'remote' Service base, so the dotted inject name resolves structurally.
  // The develop path only touches the github namespace for the GitHub
  // destination, so inert stubs script the answers each spec drives.
  class RemoteService extends Service {
    constructor(serviceCtx: Context) {
      super(serviceCtx, 'remote')
    }
  }
  new RemoteService(ctx)
  const remoteUserStories = { list: vi.fn(), create: vi.fn() }
  ctx.provide('remote.userStories', remoteUserStories)
  const githubStatus = vi.fn(async () => options.githubStatus ?? { ok: true as const, value: { connected: true as const, account: { login: 'octocat' } } })
  const githubRepos = vi.fn(async () => options.githubRepos ?? {
    ok: true as const,
    value: { repos: [{ fullName: 'octocat/hello', name: 'hello', owner: 'octocat', cloneUrl: 'https://github.com/octocat/hello.git', defaultBranch: 'main', isPrivate: false }] },
  })
  const githubProvision = vi.fn(async () => options.provisionResult ?? {
    ok: true as const,
    value: { fullName: 'octocat/hello', path: '/tmp/repos/octocat/hello', defaultBranch: 'main' },
  })
  ctx.provide('remote.github', { status: githubStatus, listRepos: githubRepos, provision: githubProvision })

  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)

  const slots = ctx.get('slots') as SlotRegistry
  return {
    ctx, slots, locale, connectWorkspace, open, binding, prompt,
    remoteUserStories, githubStatus, githubRepos, githubProvision, create,
  }
}

/** Declare the two holes the plugin contributes into, then run apply. */
async function boot(b: Awaited<ReturnType<typeof bench>>) {
  // Mirror the real composition path: shell.overlay is a direct child of the
  // root frame; sidebar.footer.action sits under the sidebar child entry.
  b.slots.register({
    name: 'root',
    children: {
      'sidebar': { kind: 'single', scope: 'root' },
      'shell.overlay': { kind: 'list', scope: 'root' },
    },
  } as never, () => null)
  b.slots.register({
    name: 'sidebar',
    children: { 'sidebar.footer.action': { kind: 'list', scope: 'root' } },
  } as never, () => null)
  await b.ctx.plugin({ inject: [...inject], apply }).await()
}

/** Resolve the page entry's injected face (drives the Develop verb). */
function pageInjected(
  b: Awaited<ReturnType<typeof bench>>,
): UserStoryPageInjected & { __actions: { close: ReturnType<typeof vi.fn>; open: ReturnType<typeof vi.fn> } } {
  const entry = b.slots.entries('shell.overlay')[0]
  const actions = { close: vi.fn(), open: vi.fn() }
  const face = (entry!.inject as unknown as (a: unknown) => UserStoryPageInjected)(actions)
  return Object.assign(face, { __actions: actions })
}

describe('ui-user-story apply', () => {
  it('declares the services the Develop flow drives', () => {
    expect(inject).toEqual(['slots', 'remote', 'remote.userStories', 'remote.github', 'locale', 'workspaces', 'sessions'])
  })

  it('connects the current session workspace, reveals the fresh session, sends the story, and closes', async () => {
    const b = await bench({
      workspace: { items: [{ workspaceId: WS, sessionIds: ['session-current' as SessionId] }] },
      current: 'session-current' as SessionId,
    })
    await boot(b)
    const face = pageInjected(b)

    const result = await face.onDevelop(story())

    expect(result).toEqual({ ok: true })
    expect(b.connectWorkspace).toHaveBeenCalledWith(WS)
    expect(b.binding).toHaveBeenCalledWith(SESSION)
    expect(b.open).toHaveBeenCalledWith(SESSION)
    const [content, mode] = b.prompt.mock.calls[0]! as unknown as [readonly { type: string; text: string }[], string]
    expect(mode).toBe('queue')
    expect(content[0]!.text).toContain('# Add login')
    expect(face.__actions.close).toHaveBeenCalled()
  })

  it('falls back to the most recent workspace when there is no current session', async () => {
    const b = await bench({
      workspace: { recentWorkspaceId: WS },
      current: undefined,
    })
    await boot(b)
    const face = pageInjected(b)

    await face.onDevelop(story())

    expect(b.connectWorkspace).toHaveBeenCalledWith(WS)
  })

  it('sends the story formatted as the opening development prompt', async () => {
    const b = await bench({ workspace: { recentWorkspaceId: WS } })
    await boot(b)
    const face = pageInjected(b)

    await face.onDevelop(story())

    const [content, mode] = b.prompt.mock.calls[0]! as unknown as [readonly { type: string; text: string }[], string]
    expect(mode).toBe('queue')
    expect(content[0]!.text).toContain('Implement the following user story.')
    expect(content[0]!.text).toContain('## Acceptance criteria')
    expect(content[0]!.text).toContain('Priority: high')
  })

  it('provisions a GitHub repo, registers it as a workspace, and develops into it', async () => {
    const b = await bench({})
    await boot(b)
    const face = pageInjected(b)

    const result = await face.onDevelop(story(), { kind: 'github', fullName: 'octocat/hello' })

    expect(result).toEqual({ ok: true })
    expect(b.githubProvision).toHaveBeenCalledWith({ fullName: 'octocat/hello' })
    expect(b.create).toHaveBeenCalledWith({ path: '/tmp/repos/octocat/hello' })
    expect(b.connectWorkspace).toHaveBeenCalledWith('ws-provisioned')
    expect(b.prompt).toHaveBeenCalled()
    expect(face.__actions.close).toHaveBeenCalled()
  })

  it('settles a GitHub provision failure without touching sessions', async () => {
    const b = await bench({ provisionResult: { ok: false, error: { code: 'GITHUB_CLONE_FAILED', message: 'clone failed' } } })
    await boot(b)
    const face = pageInjected(b)

    const result = await face.onDevelop(story(), { kind: 'github', fullName: 'octocat/hello' })

    expect(result).toMatchObject({ ok: false, error: { code: 'NO_WORKSPACE' } })
    expect(b.create).not.toHaveBeenCalled()
    expect(b.connectWorkspace).not.toHaveBeenCalled()
    expect(face.__actions.close).not.toHaveBeenCalled()
  })

  it('settles a workspace-create failure on the GitHub path without touching sessions', async () => {
    // The real service throws WorkspaceCreateError rather than returning a
    // rejected envelope, so a refused registration rejects the create call.
    const b = await bench({
      create: () => Promise.reject(new Error('path outside roots')),
    })
    await boot(b)
    const face = pageInjected(b)

    const result = await face.onDevelop(story(), { kind: 'github', fullName: 'octocat/hello' })

    expect(result).toMatchObject({ ok: false, error: { code: 'NO_WORKSPACE' } })
    expect(b.connectWorkspace).not.toHaveBeenCalled()
  })

  it('exposes the GitHub connection and repo facts through the injected helpers', async () => {
    const b = await bench({})
    await boot(b)
    const face = pageInjected(b)

    const status = await face.onGithubStatus()
    const repos = await face.onGithubRepos()

    expect(status).toMatchObject({ ok: true, value: { connected: true, account: { login: 'octocat' } } })
    expect(repos).toMatchObject({ ok: true, value: { repos: [{ fullName: 'octocat/hello' }] } })
    expect(b.githubStatus).toHaveBeenCalledTimes(1)
    expect(b.githubRepos).toHaveBeenCalledTimes(1)
  })

  it('propagates GitHub Remote failures through the injected helpers', async () => {
    const b = await bench({
      githubStatus: { ok: false, error: { code: 'GITHUB_NOT_CONFIGURED', message: 'not configured' } },
      githubRepos: { ok: false, error: { code: 'GITHUB_MISSING_TOKEN', message: 'no token' } },
    })
    await boot(b)
    const face = pageInjected(b)

    expect(await face.onGithubStatus()).toEqual({ ok: false, error: { code: 'GITHUB_NOT_CONFIGURED', message: 'not configured' } })
    expect(await face.onGithubRepos()).toEqual({ ok: false, error: { code: 'GITHUB_MISSING_TOKEN', message: 'no token' } })
  })

  it('fails without a workspace to develop against and touches no session', async () => {
    const b = await bench({ workspace: {}, current: undefined })
    await boot(b)
    const face = pageInjected(b)

    const result = await face.onDevelop(story())

    expect(result).toMatchObject({ ok: false, error: { code: 'NO_WORKSPACE' } })
    expect(b.connectWorkspace).not.toHaveBeenCalled()
    expect(b.open).not.toHaveBeenCalled()
    expect(b.prompt).not.toHaveBeenCalled()
    expect(face.__actions.close).not.toHaveBeenCalled()
  })

  it('settles a connect failure as a result without revealing a session', async () => {
    const b = await bench({
      workspace: { recentWorkspaceId: WS },
      connect: async () => { throw new Error('unknown workspace') },
    })
    await boot(b)
    const face = pageInjected(b)

    const result = await face.onDevelop(story())

    expect(result).toMatchObject({ ok: false, error: { code: 'CONNECT_FAILED' } })
    expect(b.open).not.toHaveBeenCalled()
    expect(face.__actions.close).not.toHaveBeenCalled()
  })

  it('fails when the fresh session cannot be resolved', async () => {
    const b = await bench({ workspace: { recentWorkspaceId: WS }, bindingResolves: false })
    await boot(b)
    const face = pageInjected(b)

    const result = await face.onDevelop(story())

    expect(result).toMatchObject({ ok: false, error: { code: 'NO_SESSION' } })
    expect(b.prompt).not.toHaveBeenCalled()
    expect(face.__actions.close).not.toHaveBeenCalled()
  })

  it('surfaces a rejected prompt and keeps the page open', async () => {
    const b = await bench({
      workspace: { recentWorkspaceId: WS },
      promptResult: { ok: false, error: { code: 'busy', message: 'agent is busy' } },
    })
    await boot(b)
    const face = pageInjected(b)

    const result = await face.onDevelop(story())

    expect(result).toMatchObject({ ok: false, error: { code: 'PROMPT_FAILED', message: 'agent is busy' } })
    // The chat was revealed before the prompt was attempted, but the page stays open.
    expect(b.open).toHaveBeenCalledWith(SESSION)
    expect(face.__actions.close).not.toHaveBeenCalled()
  })

  it('unregisters both entries on teardown', async () => {
    const b = await bench({ workspace: { recentWorkspaceId: WS } })
    b.slots.register({
      name: 'root',
      children: {
        'sidebar': { kind: 'single', scope: 'root' },
        'shell.overlay': { kind: 'list', scope: 'root' },
      },
    } as never, () => null)
    b.slots.register({
      name: 'sidebar',
      children: { 'sidebar.footer.action': { kind: 'list', scope: 'root' } },
    } as never, () => null)
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    await fiber.dispose()
    expect(b.slots.entries('sidebar.footer.action')).toHaveLength(0)
    expect(b.slots.entries('shell.overlay')).toHaveLength(0)
  })

  it('binds sidebar footer action entry', async () => {
    const b = await bench({ workspace: { recentWorkspaceId: WS } })
    await boot(b)

    const entries = b.slots.entries('sidebar.footer.action')
    expect(entries.length).toBeGreaterThan(0)

    // The footer action's inject takes the page store's baked actions, and the
    // renderer composes the returned face under the sidebar's wide owner prop
    // plus the bound useStore/useStories hooks (component props verified in the
    // trigger spec); here the apply-side closure contract is pinned.
    const actions = { open: vi.fn(), close: vi.fn() }
    const face = (entries[0]!.inject as unknown as (actions: { open: () => void; close: () => void }) => UserStoryInjected)(actions)

    expect(face.onCreate).toBeTypeOf('function')
    expect(face.onLoad).toBeTypeOf('function')
    expect(face.onDevelop).toBeTypeOf('function')

    // A cold trigger seeds the shared list through onLoad (the mount seed).
    b.remoteUserStories.list.mockResolvedValue({ ok: true, value: { stories: [story()] } })
    face.onLoad()
    await vi.waitFor(() => { expect(b.remoteUserStories.list).toHaveBeenCalledTimes(1) })

    // onCreate records through the controller, which then re-reads the
    // authoritative list and republishes it as the hooks view the renderer
    // binds to useStories.
    b.remoteUserStories.create.mockResolvedValue({ ok: true, value: { id: 'us-1' as UserStoryId } })
    const request: CreateUserStoryRequest = { title: 'Add login', priority: 'high', status: 'open' }
    const result = await face.onCreate(request)

    expect(result).toEqual({ ok: true })
    expect(b.remoteUserStories.create).toHaveBeenCalledWith(request)
    expect(b.remoteUserStories.list).toHaveBeenCalledTimes(2)
    expect(face.hooks.stories.getSnapshot()).toEqual({ status: 'ready', stories: [story()], error: null })

    // onDevelop runs the Develop flow and closes the page through the injected
    // store actions once the prompt is accepted.
    expect(await face.onDevelop(story())).toEqual({ ok: true })
    expect(b.connectWorkspace).toHaveBeenCalledWith(WS)
    expect(actions.close).toHaveBeenCalledTimes(1)
    expect(actions.open).not.toHaveBeenCalled()
  })
})
