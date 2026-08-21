import { Context, Service } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { SlotRegistry } from '@deepseek-ai/dsh-client-runtime/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { apply, inject } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { WorkspaceBrowserInjected, WorkspacePickerInjected } from '@deepseek-ai/dsh-client-ui-workspace/client'
import { WorkspaceBrowser } from '../src/client/WorkspaceBrowser.tsx'
import { WorkspacePicker } from '../src/client/WorkspacePicker.tsx'

// The service reads its initial locale from the browser; these specs assert
// the shipped Chinese copy, so they state the browser they assume.
usePinnedBrowserLanguages('zh-CN')

async function bench() {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  const create = vi.fn(async (input: { name: string } | { path: string }) => ({
    workspaceId: 'ws-new' as never,
    path: 'name' in input ? `/projects/${input.name}` : input.path,
    title: 'new', sessionIds: [], createdAt: '0', updatedAt: '0',
  }))
  const startSession = vi.fn()
  const rename = vi.fn(async () => ({}))
  const insertSessionBefore = vi.fn(async () => ({}))
  const open = vi.fn()
  const clear = vi.fn()
  const search = vi.fn(async () => ({
    ok: true as const,
    value: { items: [{ sessionId: 'session' as never, snippet: 'match' }], hasMore: false },
  }))
  const renameSession = vi.fn(async (title: string) => ({ ok: true, value: { title, seq: 1 } }))
  const binding = vi.fn(() => ({ session: { rename: renameSession } }))
  const fork = vi.fn(async () => 'forked' as never)
  ctx.provide('workspaces', {
    create, startSession, rename, insertSessionBefore,
  } as never)
  ctx.provide('sessions', { open, clear, search, searchResultLimit: 20, binding, fork } as never)
  // The generated Remote namespaces mount as dotted cordis sub-services under
  // a 'remote' Service base, so the dotted inject name resolves structurally.
  class RemoteService extends Service {
    constructor(serviceCtx: Context) {
      super(serviceCtx, 'remote')
    }
  }
  new RemoteService(ctx)
  const digest = {
    workspaceId: 'ws', digest: '# Memory', status: 'ok' as const,
    generatedAt: '2026-08-19T00:00:00.000Z', checkedAt: '2026-08-19T00:00:00.000Z',
    scanFingerprint: 'scan-1', sampledFiles: 4, totalFiles: 9, source: 'generated' as const,
  }
  const memoryRead = vi.fn(async () => ({ ok: true as const, value: { ok: true as const, value: digest } }))
  const memorySave = vi.fn(async (_id: string, text: string) => ({
    ok: true as const,
    value: { ok: true as const, value: { ...digest, digest: text, source: 'user' as const } },
  }))
  const memoryRefresh = vi.fn(async () => ({
    ok: true as const,
    value: { ok: true as const, value: { digest, regenerated: true } },
  }))
  ctx.provide('remote.projectMemory', { read: memoryRead, save: memorySave, refresh: memoryRefresh })
  const info = {
    workspaceId: 'ws', path: '/projects/demo', title: 'Demo',
    generatedAt: '2026-08-19T00:00:00.000Z',
    executionTarget: { kind: 'local' as const },
    technologies: [{
      id: 'react', name: 'React', category: 'frontend' as const, role: 'framework',
      version: '18.2.0', evidence: 'package.json',
    }],
    prerequisites: [{
      id: 'node', name: 'Node.js', constraint: '>=18.0.0', evidence: 'package.json',
      detectedVersion: '22.19.0', status: 'satisfied' as const,
    }],
    setup: {
      source: { kind: 'derived' as const },
      steps: [{ id: 'install', title: 'Install dependencies', commands: ['pnpm install'] }],
      quickStart: '# Install dependencies\npnpm install',
    },
  }
  const infoRead = vi.fn(async () => ({ ok: true as const, value: { ok: true as const, value: info } }))
  ctx.provide('remote.projectInfo', { read: infoRead })
  const deploymentConfig = {
    workspaceId: 'ws', path: '/projects/demo', title: 'Demo',
    generatedAt: '2026-08-20T00:00:00.000Z',
    steps: [{
      kind: 'install' as const, description: 'Install dependencies',
      command: 'pnpm install', workingDirectory: '.', evidence: 'pnpm-lock.yaml',
    }],
    stepsSource: 'derived' as const,
    stale: false,
    variables: [{ key: 'DATABASE_URL', configured: true, source: 'file', writable: true }],
    preview: '# Requires: $DATABASE_URL\n# Install dependencies\npnpm install',
  }
  const carried = <T>(value: T) => ({ ok: true as const, value: { ok: true as const, value } })
  const deploymentRead = vi.fn(async () => carried(deploymentConfig))
  const deploymentSaveSteps = vi.fn(async (_id: string, steps: unknown[]) =>
    carried({ ...deploymentConfig, steps, stepsSource: 'user' as const }))
  const deploymentResetSteps = vi.fn(async () => carried(deploymentConfig))
  const deploymentSetVariable = vi.fn(async () => carried(deploymentConfig))
  const deploymentDeleteVariable = vi.fn(async () => carried({ ...deploymentConfig, variables: [] }))
  const deploymentImportDotenv = vi.fn(async () =>
    carried({ imported: ['API_TOKEN'], skipped: [], config: deploymentConfig }))
  ctx.provide('remote.projectDeployment', {
    read: deploymentRead,
    saveSteps: deploymentSaveSteps,
    resetSteps: deploymentResetSteps,
    setVariable: deploymentSetVariable,
    deleteVariable: deploymentDeleteVariable,
    importDotenv: deploymentImportDotenv,
  })
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  return {
    ctx, slots: ctx.get('slots') as SlotRegistry, locale, create, startSession, rename,
    insertSessionBefore, open, clear, search, renameSession, binding, fork,
    memoryRead, memorySave, memoryRefresh, infoRead, info,
    deploymentConfig, deploymentRead, deploymentSaveSteps, deploymentResetSteps,
    deploymentSetVariable, deploymentDeleteVariable, deploymentImportDotenv,
  }
}

type HoleName = 'sidebar.workspaces' | 'conversation.hero.workspace' | 'conversation.empty.workspace'

/** Declare any subset of the holes with a single root registration ('root' is a single slot). */
function declare(slots: SlotRegistry, ...names: HoleName[]): () => void {
  const children = Object.fromEntries(names.map(name => [name, { kind: 'single', scope: 'root' }]))
  return slots.register({ name: 'root', children } as never, () => null)
}

describe('ui-workspace apply', () => {
  it('declares the services it drives', () => {
    expect(inject).toEqual([
      'slots', 'sessions', 'workspaces', 'locale', 'remote', 'remote.projectMemory', 'remote.projectInfo',
      'remote.projectDeployment',
    ])
  })

  it('registers browser and pickers for declarations arriving before or after apply', async () => {
    const before = await bench()
    declare(before.slots, 'sidebar.workspaces')
    await before.ctx.plugin({ inject: [...inject], apply }).await()
    expect(before.slots.entries('sidebar.workspaces')[0]!.component).toBe(WorkspaceBrowser)
    // Copy rides the standard locale seat: the entry declares the namespace
    // and apply registered both dictionaries.
    expect(before.slots.entries('sidebar.workspaces')[0]!.locale).toBe('workspace')
    expect(before.locale.bind('workspace')('session.new')).toBe('New Session')

    const after = await bench()
    await after.ctx.plugin({ inject: [...inject], apply }).await()
    declare(after.slots, 'conversation.hero.workspace', 'conversation.empty.workspace')
    await Promise.resolve()
    expect(after.slots.entries('conversation.hero.workspace')[0]!.component).toBe(WorkspacePicker)
    // expect(after.slots.entries('conversation.empty.workspace')[0]!.component).toBe(WorkspacePicker)
  })

  it('routes browser actions and picker creation to the services', async () => {
    const b = await bench()
    declare(b.slots, 'sidebar.workspaces', 'conversation.hero.workspace')
    await b.ctx.plugin({ inject: [...inject], apply }).await()

    const browser = (b.slots.entries('sidebar.workspaces')[0]!.inject as () => WorkspaceBrowserInjected)()
    // Both arms delegate to the runtime's shared New Session action.
    browser.startSession('ws' as never)
    expect(b.startSession).toHaveBeenCalledWith('ws')
    browser.startSession()
    expect(b.startSession).toHaveBeenLastCalledWith(undefined)
    browser.open('session' as never)
    expect(b.open).toHaveBeenCalledWith('session')
    const signal = new AbortController().signal
    await expect(browser.searchSessions('match', signal)).resolves.toEqual({
      items: [{ sessionId: 'session', snippet: 'match' }],
      hasMore: false,
    })
    expect(b.search).toHaveBeenCalledWith('match', signal)
    expect(browser.searchResultLimit).toBe(20)
    await browser.renameSession('session' as never, 'renamed session')
    expect(b.binding).toHaveBeenCalledWith('session')
    expect(b.renameSession).toHaveBeenCalledWith('renamed session')
    browser.forkSession('session' as never)
    await vi.waitFor(() => {
      expect(b.open).toHaveBeenCalledWith('forked')
    })
    expect(b.fork).toHaveBeenCalledWith({ sessionId: 'session', increaseTitle: true })
    await browser.renameWorkspace('ws' as never, 'renamed')
    expect(b.rename).toHaveBeenCalledWith('ws', 'renamed')
    await browser.insertSessionBefore('ws' as never, 's1' as never, 's2' as never)
    expect(b.insertSessionBefore).toHaveBeenCalledWith('ws', 's1', 's2')
    await browser.createWorkspace({ path: '/tmp/browser-project' })
    expect(b.create).toHaveBeenCalledWith({ path: '/tmp/browser-project' })

    const picker = (b.slots.entries('conversation.hero.workspace')[0]!.inject as () => WorkspacePickerInjected)()
    await picker.createWorkspace({ path: '/tmp/project' })
    expect(b.create).toHaveBeenCalledWith({ path: '/tmp/project' })
  })

  it('declares the two GitHub-flow holes and reports their occupancy per surface', async () => {
    const b = await bench()
    declare(b.slots, 'sidebar.workspaces', 'conversation.hero.workspace')
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    expect(b.slots.spec('sidebar.workspaces.githubFlow')).toMatchObject({ kind: 'single' })
    expect(b.slots.spec('conversation.hero.workspace.githubFlow')).toMatchObject({ kind: 'single' })

    const browser = (b.slots.entries('sidebar.workspaces')[0]!.inject as () => WorkspaceBrowserInjected)()
    const picker = (b.slots.entries('conversation.hero.workspace')[0]!.inject as () => WorkspacePickerInjected)()
    expect(browser.hooks.githubFlow.getSnapshot()).toBe(false)
    const dispose = b.slots.register({ name: 'sidebar.workspaces.githubFlow' } as never, () => null)
    // Each surface reports only its own hole, and the two sources stay
    // independent of each other.
    expect(browser.hooks.githubFlow.getSnapshot()).toBe(true)
    expect(browser.hooks.directoryFlow.getSnapshot()).toBe(false)
    expect(picker.hooks.githubFlow.getSnapshot()).toBe(false)
    dispose()
    expect(browser.hooks.githubFlow.getSnapshot()).toBe(false)
  })

  it('sends a provisioned origin through the create callback of either surface', async () => {
    const b = await bench()
    declare(b.slots, 'sidebar.workspaces', 'conversation.hero.workspace')
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const source = {
      kind: 'github' as const,
      fullName: 'octocat/hello',
      remoteUrl: 'https://github.com/octocat/hello.git',
      defaultBranch: 'main',
    }

    const browser = (b.slots.entries('sidebar.workspaces')[0]!.inject as () => WorkspaceBrowserInjected)()
    await browser.createWorkspace({ path: '/repos/octocat/hello', source })
    expect(b.create).toHaveBeenCalledWith({ path: '/repos/octocat/hello', source })
  })

  it('declares the two directory-flow holes and reports their occupancy per surface', async () => {
    const b = await bench()
    declare(b.slots, 'sidebar.workspaces', 'conversation.hero.workspace')
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    // Registration declared the child holes (declaration = render authorization).
    expect(b.slots.spec('sidebar.workspaces.directoryFlow')).toMatchObject({ kind: 'single' })
    expect(b.slots.spec('conversation.hero.workspace.directoryFlow')).toMatchObject({ kind: 'single' })

    const browser = (b.slots.entries('sidebar.workspaces')[0]!.inject as () => WorkspaceBrowserInjected)()
    const picker = (b.slots.entries('conversation.hero.workspace')[0]!.inject as () => WorkspacePickerInjected)()
    expect(browser.hooks.directoryFlow.getSnapshot()).toBe(false)
    expect(picker.hooks.directoryFlow.getSnapshot()).toBe(false)
    // A flow occupant flips exactly its own surface, and the source notifies.
    const notified = vi.fn()
    const unsubscribe = browser.hooks.directoryFlow.subscribe(notified)
    const dispose = b.slots.register({ name: 'sidebar.workspaces.directoryFlow' } as never, () => null)
    expect(browser.hooks.directoryFlow.getSnapshot()).toBe(true)
    expect(picker.hooks.directoryFlow.getSnapshot()).toBe(false)
    await Promise.resolve()
    expect(notified).toHaveBeenCalled()
    dispose()
    expect(browser.hooks.directoryFlow.getSnapshot()).toBe(false)
    unsubscribe()
  })

  it('rejects the browser search callback on a runtime business error', async () => {
    const b = await bench()
    b.search.mockImplementationOnce(async () => ({
      ok: false,
      error: { code: 'internal', message: 'index unavailable', details: {} },
    }) as never)
    declare(b.slots, 'sidebar.workspaces')
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const browser = (b.slots.entries('sidebar.workspaces')[0]!.inject as () => WorkspaceBrowserInjected)()
    await expect(browser.searchSessions('needle', new AbortController().signal))
      .rejects.toThrow('index unavailable')
  })

  it('unregisters every entry on teardown', async () => {
    const b = await bench()
    declare(b.slots, 'sidebar.workspaces', 'conversation.hero.workspace', 'conversation.empty.workspace')
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    await fiber.dispose()
    expect(b.slots.entries('sidebar.workspaces')).toHaveLength(0)
    expect(b.slots.entries('conversation.hero.workspace')).toHaveLength(0)
    // expect(b.slots.entries('conversation.empty.workspace')).toHaveLength(0)
  })
})

describe('ui-workspace project-memory actions', () => {
  it('flattens the Remote reply into the dialog view', async () => {
    const b = await bench()
    declare(b.slots, 'sidebar.workspaces')
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const browser = (b.slots.entries('sidebar.workspaces')[0]!.inject as () => WorkspaceBrowserInjected)()

    const view = await browser.projectMemory?.read('ws' as never)

    expect(b.memoryRead).toHaveBeenCalledWith('ws')
    expect(view).toEqual({
      digest: '# Memory',
      generatedAt: '2026-08-19T00:00:00.000Z',
      source: 'generated',
      sampledFiles: 4,
      totalFiles: 9,
    })
  })

  it('routes every deployment verb to its Remote and returns the configuration in force', async () => {
    const b = await bench()
    declare(b.slots, 'sidebar.workspaces')
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const browser = (b.slots.entries('sidebar.workspaces')[0]!.inject as () => WorkspaceBrowserInjected)()
    const step = { kind: 'custom' as const, description: 'Deploy', command: 'make deploy', workingDirectory: '.' }

    const read = await browser.deployment?.read('ws' as never)
    const saved = await browser.deployment?.saveSteps('ws' as never, [step])
    const reset = await browser.deployment?.resetSteps('ws' as never)
    const stored = await browser.deployment?.setVariable('ws' as never, 'API_TOKEN', 'abc123')
    const deleted = await browser.deployment?.deleteVariable('ws' as never, 'DATABASE_URL')
    const imported = await browser.deployment?.importDotenv('ws' as never, 'API_TOKEN=abc123\n', true)

    expect(read).toEqual(b.deploymentConfig)
    expect(b.deploymentSaveSteps).toHaveBeenCalledWith('ws', [step])
    expect(saved?.stepsSource).toBe('user')
    expect(reset?.stepsSource).toBe('derived')
    expect(b.deploymentSetVariable).toHaveBeenCalledWith('ws', 'API_TOKEN', 'abc123')
    expect(stored?.variables).toEqual(b.deploymentConfig.variables)
    expect(deleted?.variables).toEqual([])
    expect(b.deploymentImportDotenv).toHaveBeenCalledWith('ws', 'API_TOKEN=abc123\n', true)
    expect(imported?.imported).toEqual(['API_TOKEN'])
  })

  it('reads a workspace with no digest as absence', async () => {
    const b = await bench()
    b.memoryRead.mockResolvedValue({ ok: true as const, value: { ok: true as const, value: null } } as never)
    declare(b.slots, 'sidebar.workspaces')
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const browser = (b.slots.entries('sidebar.workspaces')[0]!.inject as () => WorkspaceBrowserInjected)()

    await expect(browser.projectMemory?.read('ws' as never)).resolves.toBeNull()
  })

  it('sends the edited text and returns the digest now in force', async () => {
    const b = await bench()
    declare(b.slots, 'sidebar.workspaces')
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const browser = (b.slots.entries('sidebar.workspaces')[0]!.inject as () => WorkspaceBrowserInjected)()

    const view = await browser.projectMemory?.save('ws' as never, '# Written by hand')

    expect(b.memorySave).toHaveBeenCalledWith('ws', '# Written by hand')
    expect(view?.digest).toBe('# Written by hand')
    expect(view?.source).toBe('user')
  })

  it('unwraps the regenerated digest out of the refresh result', async () => {
    const b = await bench()
    declare(b.slots, 'sidebar.workspaces')
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const browser = (b.slots.entries('sidebar.workspaces')[0]!.inject as () => WorkspaceBrowserInjected)()

    const view = await browser.projectMemory?.regenerate('ws' as never)

    expect(b.memoryRefresh).toHaveBeenCalledWith('ws')
    expect(view?.digest).toBe('# Memory')
  })

  it('rejects with the business message when the service refuses', async () => {
    const b = await bench()
    b.memoryRefresh.mockResolvedValue({
      ok: true as const,
      value: { ok: false as const, error: { code: 'provider-unavailable', message: 'no summarizer provider is composed' } },
    } as never)
    declare(b.slots, 'sidebar.workspaces')
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const browser = (b.slots.entries('sidebar.workspaces')[0]!.inject as () => WorkspaceBrowserInjected)()

    await expect(browser.projectMemory?.regenerate('ws' as never))
      .rejects.toThrow('no summarizer provider is composed')
  })

  it('rejects with the carrier message when the wire refuses', async () => {
    const b = await bench()
    b.memoryRead.mockResolvedValue({
      ok: false as const, error: { code: 'TRANSPORT', message: 'connection lost' },
    } as never)
    declare(b.slots, 'sidebar.workspaces')
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const browser = (b.slots.entries('sidebar.workspaces')[0]!.inject as () => WorkspaceBrowserInjected)()

    await expect(browser.projectMemory?.read('ws' as never)).rejects.toThrow('connection lost')
  })
})
