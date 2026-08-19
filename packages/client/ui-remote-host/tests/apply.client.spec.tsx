// @vitest-environment jsdom
/**
 * Registration: one apply contributes the Sandbox Environments settings
 * section and the execution-target step, defers until the settings shell and
 * ui-workspace declare their slots, hands each surface a face whose verbs are
 * exactly the remoteHosts Remote's, and withdraws both on disposal.
 */

import { Context, Service } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-runtime/client'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots'
import { usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { apply, inject, NS } from '../src/client/index.ts'
import { SandboxSettingsSection } from '../src/client/SandboxSettingsSection.tsx'
import { ExecutionTargetFlow } from '../src/client/ExecutionTargetFlow.tsx'
import type { ExecutionTargetInjected, RemoteHostSettingsInjected } from '../src/client/slots.ts'

// The section's label is asserted in the shipped Chinese copy, so the specs
// state the browser locale they assume.
usePinnedBrowserLanguages('zh-CN')
afterEach(cleanup)

const HOST = {
  id: 'rh1',
  name: 'Dev EC2',
  host: '10.0.0.5',
  port: 22,
  username: 'ubuntu',
  authKind: 'password' as const,
  createdAt: 0,
  updatedAt: 0,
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
  const remoteHosts = {
    list: vi.fn(async () => ({ ok: true as const, value: { hosts: [HOST] } })),
    create: vi.fn(async () => ({ ok: true as const, value: { host: HOST } })),
    delete: vi.fn(async () => ({ ok: true as const, value: { deleted: true } })),
    test: vi.fn(async () => ({ ok: true as const, value: { ok: true, banner: 'Linux' } })),
  }
  ctx.provide('remote.remoteHosts', remoteHosts)
  return { ctx, slots: ctx.get('slots') as SlotRegistry, locale, remoteHosts }
}

/** Declare the settings shell's section list the way ui-settings-general does. */
function declare(slots: SlotRegistry): () => void {
  return slots.register({
    name: 'root',
    children: { 'settings.section': { kind: 'list', scope: 'root' } },
  } as never, () => null)
}

/**
 * Declare the settings section list and the two execution-target holes
 * together — one declaring registration, because `root` is a single slot.
 */
function declareFlows(slots: SlotRegistry): () => void {
  return slots.register({
    name: 'root',
    children: {
      'settings.section': { kind: 'list', scope: 'root' },
      'sidebar.workspaces.executionTarget': { kind: 'single', scope: 'root' },
      'conversation.hero.workspace.executionTarget': { kind: 'single', scope: 'root' },
    },
  } as never, () => null)
}

describe('ui-remote-host apply', () => {
  it('declares the services both surfaces drive', () => {
    expect(inject).toEqual(['slots', 'remote', 'remote.remoteHosts', 'locale'])
  })

  it('registers a localized section without reading the Remote eagerly', async () => {
    const b = await bench()
    declare(b.slots)

    await b.ctx.plugin({ inject: [...inject], apply }).await()

    const entry = b.slots.entries('settings.section')[0]!
    expect(entry.component).toBe(SandboxSettingsSection)
    expect(entry.options).toMatchObject({ id: 'sandboxes', order: 70 })
    expect(entry.locale).toBe(NS)
    expect(resolveSlotLabel(entry.options.label)).toBe('沙箱环境')
    expect(b.remoteHosts.list).not.toHaveBeenCalled()

    const injected = (entry.inject as unknown as () => RemoteHostSettingsInjected)()
    await expect(injected.onList()).resolves.toMatchObject({ ok: true })
    await expect(injected.onCreate({
      name: 'Dev EC2', host: '10.0.0.5', port: 22, username: 'ubuntu',
      secret: { kind: 'password', password: 'hunter2' },
    })).resolves.toMatchObject({ ok: true })
    await expect(injected.onDelete({ id: HOST.id as never })).resolves.toMatchObject({ ok: true })
    await expect(injected.onTest({ kind: 'stored', id: HOST.id as never })).resolves.toMatchObject({ ok: true })
    for (const verb of [b.remoteHosts.list, b.remoteHosts.create, b.remoteHosts.delete, b.remoteHosts.test]) {
      expect(verb).toHaveBeenCalledOnce()
    }

    await b.ctx.fiber.dispose()
  })

  it('fills both execution-target holes with one step and its Remote face', async () => {
    const b = await bench()
    const stop = declareFlows(b.slots)

    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()

    for (const hole of ['sidebar.workspaces.executionTarget', 'conversation.hero.workspace.executionTarget'] as const) {
      const entry = b.slots.entries(hole)[0]!
      expect(entry.component).toBe(ExecutionTargetFlow)
      const injected = (entry.inject as unknown as () => ExecutionTargetInjected)()
      await expect(injected.onList()).resolves.toMatchObject({ ok: true })
      expect(injected.t('nav.label')).toBe('沙箱环境')
    }

    // Both occupancies follow the plugin's lifetime: a composition that drops
    // this package leaves the holes empty, which is what makes the
    // add-workspace flow skip the step entirely.
    await fiber.dispose()
    expect(b.slots.entries('sidebar.workspaces.executionTarget')).toHaveLength(0)
    expect(b.slots.entries('conversation.hero.workspace.executionTarget')).toHaveLength(0)
    stop()
    await b.ctx.fiber.dispose()
  })
})
