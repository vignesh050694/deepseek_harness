// @vitest-environment jsdom
/**
 * Registration: one apply contributes the GitHub settings section and the
 * repository chooser, defers until the settings shell and ui-workspace declare
 * their slots, and hands each surface a face whose verbs are exactly the github
 * Remote's.
 */

import { Context, Service } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-runtime/client'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots'
import { usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { apply, inject, NS } from '../src/client/index.ts'
import { GithubSettingsSection } from '../src/client/GithubSettingsSection.tsx'
import { GithubRepoFlow } from '../src/client/GithubRepoFlow.tsx'
import type { GithubRepoFlowInjected, GithubSettingsInjected } from '../src/client/slots.ts'

// The section's label is asserted in the shipped Chinese copy, so the specs
// state the browser locale they assume.
usePinnedBrowserLanguages('zh-CN')
afterEach(cleanup)

const ACCOUNT = { login: 'octocat', htmlUrl: 'https://github.com/octocat' }
const REPOS = {
  repos: [{
    fullName: 'octocat/hello',
    name: 'hello',
    owner: 'octocat',
    cloneUrl: 'https://github.com/octocat/hello.git',
    defaultBranch: 'main',
    isPrivate: false,
  }],
}

async function bench() {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  // The generated Remote namespaces mount as dotted cordis sub-services under
  // a 'remote' Service base, so the dotted inject name resolves structurally.
  class RemoteService extends Service {
    constructor(serviceCtx: Context) {
      super(serviceCtx, 'remote')
    }
  }
  new RemoteService(ctx)
  const github = {
    status: vi.fn(async () => ({ ok: true as const, value: { connected: true as const, account: ACCOUNT } })),
    startDeviceFlow: vi.fn(async () => ({
      ok: true as const,
      value: { userCode: 'ABC-123', verificationUri: 'https://github.com/login/device', expiresInSeconds: 900, intervalSeconds: 5 },
    })),
    pollDeviceFlow: vi.fn(async () => ({ ok: true as const, value: { phase: 'pending' as const } })),
    connectToken: vi.fn(async () => ({ ok: true as const, value: { account: ACCOUNT } })),
    disconnect: vi.fn(async () => ({ ok: true as const, value: { ok: true as const } })),
    listRepos: vi.fn(async () => ({ ok: true as const, value: REPOS })),
    provision: vi.fn(async () => ({
      ok: true as const,
      value: {
        fullName: 'octocat/hello',
        path: '/repos/octocat/hello',
        remoteUrl: 'https://github.com/octocat/hello.git',
        defaultBranch: 'main',
      },
    })),
    pull: vi.fn(async () => ({
      ok: true as const,
      value: { fullName: 'octocat/hello', path: '/repos/octocat/hello', branch: 'main' },
    })),
  }
  ctx.provide('remote.github', github)
  return { ctx, slots: ctx.get('slots') as SlotRegistry, locale, github }
}

/** Declare the settings shell's section list the way ui-settings-general does. */
function declare(slots: SlotRegistry): () => void {
  return slots.register({
    name: 'root',
    children: { 'settings.section': { kind: 'list', scope: 'root' } },
  } as never, () => null)
}

/**
 * Declare the settings section list and the two GitHub-flow holes together —
 * one declaring registration, because `root` is a single slot.
 */
function declareFlows(slots: SlotRegistry): () => void {
  return slots.register({
    name: 'root',
    children: {
      'settings.section': { kind: 'list', scope: 'root' },
      'sidebar.workspaces.githubFlow': { kind: 'single', scope: 'root' },
      'conversation.hero.workspace.githubFlow': { kind: 'single', scope: 'root' },
    },
  } as never, () => null)
}

describe('ui-github apply', () => {
  it('declares the services the settings section drives', () => {
    expect(inject).toEqual(['slots', 'remote', 'remote.github', 'locale'])
  })

  it('registers a localized section without reading the Remote eagerly', async () => {
    const b = await bench()
    declare(b.slots)

    await b.ctx.plugin({ inject: [...inject], apply }).await()

    const entry = b.slots.entries('settings.section')[0]!
    expect(entry.component).toBe(GithubSettingsSection)
    expect(entry.options).toMatchObject({ id: 'github', order: 60 })
    expect(entry.locale).toBe(NS)
    expect(resolveSlotLabel(entry.options.label)).toBe('GitHub 集成')
    expect(b.github.status).not.toHaveBeenCalled()

    const injected = (entry.inject as unknown as () => GithubSettingsInjected)()
    await expect(injected.onStatus()).resolves.toMatchObject({ ok: true })
    await expect(injected.onStartDeviceFlow()).resolves.toMatchObject({ ok: true })
    await expect(injected.onPollDeviceFlow()).resolves.toMatchObject({ ok: true })
    await expect(injected.onConnectToken({ token: 'ghp_live' })).resolves.toMatchObject({ ok: true })
    await expect(injected.onDisconnect()).resolves.toMatchObject({ ok: true })
    await expect(injected.onListRepos()).resolves.toMatchObject({ ok: true })
    for (const verb of [b.github.status, b.github.startDeviceFlow, b.github.pollDeviceFlow,
      b.github.connectToken, b.github.disconnect, b.github.listRepos]) {
      expect(verb).toHaveBeenCalledOnce()
    }

    await b.ctx.fiber.dispose()
  })

  it('fills both GitHub-flow holes with one chooser and its Remote face', async () => {
    const b = await bench()
    const stop = declareFlows(b.slots)

    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()

    for (const hole of ['sidebar.workspaces.githubFlow', 'conversation.hero.workspace.githubFlow'] as const) {
      const entry = b.slots.entries(hole)[0]!
      expect(entry.component).toBe(GithubRepoFlow)
    }
    const injected = (b.slots.entries('sidebar.workspaces.githubFlow')[0]!.inject as unknown as () => GithubRepoFlowInjected)()
    await expect(injected.onStatus()).resolves.toMatchObject({ ok: true })
    await expect(injected.onStartDeviceFlow()).resolves.toMatchObject({ ok: true })
    await expect(injected.onPollDeviceFlow()).resolves.toMatchObject({ ok: true })
    await expect(injected.onConnectToken({ token: 'ghp_live' })).resolves.toMatchObject({ ok: true })
    await expect(injected.onListRepos()).resolves.toMatchObject({ ok: true })
    await expect(injected.onProvision({ fullName: 'octocat/hello' })).resolves.toMatchObject({ ok: true })
    await expect(injected.onPull({ fullName: 'octocat/hello', path: '/repos/octocat/hello' })).resolves.toMatchObject({ ok: true })
    // The occupant renders inside another package's slot, so its copy arrives
    // through the face rather than a locale declaration of its own.
    expect(injected.t('repos.dialog')).toBe('从 GitHub Add workspace')

    // Losing the declaration withdraws both registrations, and re-declaring
    // reinstalls the pair.
    stop()
    expect(b.slots.entries('sidebar.workspaces.githubFlow')).toHaveLength(0)
    expect(b.slots.entries('conversation.hero.workspace.githubFlow')).toHaveLength(0)
    declareFlows(b.slots)
    await vi.waitFor(() => {
      expect(b.slots.entries('sidebar.workspaces.githubFlow')[0]?.component).toBe(GithubRepoFlow)
    })

    await fiber.dispose()
    expect(b.slots.entries('sidebar.workspaces.githubFlow')).toHaveLength(0)
    await b.ctx.fiber.dispose()
  })

  it('follows locale and recovers across late declaration and declarer reload', async () => {
    const b = await bench()
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    expect(b.slots.entries('settings.section')).toHaveLength(0)

    const stop = declare(b.slots)
    await vi.waitFor(() => { expect(b.slots.entries('settings.section')).toHaveLength(1) })
    b.locale.setLocale('en')
    expect(resolveSlotLabel(b.slots.entries('settings.section')[0]!.options.label)).toBe('GitHub integration')

    stop()
    expect(b.slots.entries('settings.section')).toHaveLength(0)
    declare(b.slots)
    await vi.waitFor(() => {
      expect(b.slots.entries('settings.section')[0]?.component).toBe(GithubSettingsSection)
    })

    await fiber.dispose()
    expect(b.slots.entries('settings.section')).toHaveLength(0)
    // The dictionaries unregister with the fiber, so the namespace is free again.
    expect(() => b.locale.register(NS, 'zh', {})).not.toThrow()
    await b.ctx.fiber.dispose()
  })
})
