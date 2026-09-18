// @vitest-environment jsdom
/**
 * Registration: one apply contributes the Story run agents settings section,
 * defers until the settings shell declares its list, hands the section a face
 * whose writes are one settings field per phase, and takes the section and its
 * locale namespace away again when the fiber is disposed.
 */

import { Context, Service } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-runtime/client'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots'
import { usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { apply, inject, NS } from '../src/client/index.ts'
import { StoryRunAgentsSection } from '../src/client/StoryRunAgentsSection.tsx'
import type { StoryRunAgentsInjected } from '../src/client/slots.ts'

usePinnedBrowserLanguages('en')
afterEach(cleanup)

const NAMESPACES = [
  {
    ns: 'llm-pi-ai',
    value: {
      providers: {
        openrouter: {
          apiKeyEnv: 'OPENROUTER_API_KEY',
          models: [{ id: 'minimax/minimax-m3:free', name: 'MiniMax M3' }],
        },
      },
    },
  },
  { ns: 'agent-default-model', value: { provider: 'openrouter', model: 'minimax/minimax-m3:free' } },
]

const PROVIDERS = [{
  provider: 'openrouter',
  displayName: 'OpenRouter',
  settingsNs: 'llm-pi-ai',
  settingsPath: ['providers', 'openrouter'],
  active: true,
}]

async function bench(overrides: {
  failDirectory?: boolean
  failSettings?: boolean
  status?: 'loading' | 'unavailable' | 'ready'
  value?: unknown
  namespaces?: readonly { ns: string; value: unknown }[]
  keyConfigured?: boolean
  failCredentials?: boolean
} = {}) {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  class RemoteService extends Service {
    constructor(serviceCtx: Context) {
      super(serviceCtx, 'remote')
    }
  }
  new RemoteService(ctx)

  const snapshot = {
    status: overrides.status ?? ('ready' as const),
    value: 'value' in overrides
      ? overrides.value
      : { code: { provider: 'openrouter', model: 'minimax/minimax-m3:free' } },
    writable: true,
  }
  const scope = {
    getSnapshot: vi.fn(() => snapshot),
    subscribe: vi.fn(() => () => {}),
    set: vi.fn(async () => {}),
    unset: vi.fn(async () => {}),
    load: vi.fn(async () => {}),
  }
  ctx.provide('settingsScope', { bind: vi.fn(() => scope) })

  const api = {
    llm: {
      providers: vi.fn(async () => (overrides.failDirectory === true
        ? { result: { ok: false as const, error: { message: 'directory unavailable' } } }
        : { result: { ok: true as const, value: { providers: PROVIDERS } } })),
    },
    settings: {
      describe: vi.fn(async () => (overrides.failSettings === true
        ? { result: { ok: false as const, error: { message: 'settings unreadable' } } }
        : {
          result: { ok: true as const, value: { namespaces: overrides.namespaces ?? NAMESPACES } },
        })),
    },
    credentials: {
      describe: vi.fn(async () => (overrides.failCredentials === true
        ? { result: { ok: false as const, error: { message: 'credentials unreadable' } } }
        : {
          result: {
            ok: true as const,
            value: {
              credentials: {
                OPENROUTER_API_KEY: { configured: overrides.keyConfigured ?? true },
              },
            },
          },
        })),
    },
  }
  ctx.provide('connection', { api })
  return { ctx, slots: ctx.get('slots') as SlotRegistry, locale, scope, api }
}

/**
 * Declare both hosts: the settings shell's section list the way
 * ui-settings-general does, and Cadence Factory's Models tab the way
 * ui-projects does. This surface mounts into both.
 */
function declare(slots: SlotRegistry): () => void {
  return slots.register({
    name: 'root',
    children: {
      'settings.section': { kind: 'list', scope: 'root' },
      'cadence.models.page': { kind: 'list', scope: 'root' },
    },
  } as never, () => null)
}

describe('ui-story-run-agents apply', () => {
  it('declares the services the settings section drives', () => {
    expect(inject).toEqual(['slots', 'remote', 'locale', 'settingsScope', 'connection'])
  })

  it('registers the localized section without reading the directory eagerly', async () => {
    const b = await bench()
    declare(b.slots)

    await b.ctx.plugin({ inject: [...inject], apply }).await()

    const entry = b.slots.entries('settings.section')[0]!
    expect(entry.component).toBe(StoryRunAgentsSection)
    expect(entry.options).toMatchObject({ id: 'story-run-agents', order: 80 })
    expect(entry.locale).toBe(NS)
    expect(resolveSlotLabel(entry.options.label)).toBe('Story run agents')
    expect(b.api.llm.providers).not.toHaveBeenCalled()

    await b.ctx.fiber.dispose()
  })

  it('mounts the same editor into the Cadence Factory Models tab', async () => {
    const b = await bench()
    declare(b.slots)

    await b.ctx.plugin({ inject: [...inject], apply }).await()

    // The Models tab declares this slot and renders whatever arrives; the key
    // and the component are the whole contract between the two plugins.
    const entry = b.slots.entries('cadence.models.page')[0]!
    expect(entry.component).toBe(StoryRunAgentsSection)
    expect(entry.options).toMatchObject({ id: 'story-run-agents' })
    expect(entry.locale).toBe(NS)
    // One editor in two hosts, not two editors: a copy on the Cadence side
    // would drift from the phases the pipeline actually reads.
    expect(b.slots.entries('settings.section')[0]!.component).toBe(entry.component)

    await b.ctx.fiber.dispose()
  })

  it('writes one settings field per phase, so two phases cannot overwrite each other', async () => {
    const b = await bench()
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('settings.section')[0]!.inject as unknown as
      () => StoryRunAgentsInjected)()

    await injected.routes.pin('code', { provider: 'openrouter', model: 'a/b' })
    await injected.routes.clear('review')

    expect(b.scope.set).toHaveBeenCalledWith('code', { provider: 'openrouter', model: 'a/b' })
    expect(b.scope.unset).toHaveBeenCalledWith('review')

    await b.ctx.fiber.dispose()
  })

  it('joins the directory and the settings document into the choices it offers', async () => {
    const b = await bench()
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('settings.section')[0]!.inject as unknown as
      () => StoryRunAgentsInjected)()

    const catalogue = await injected.onCatalogue()

    expect(catalogue.providers).toEqual([{
      provider: 'openrouter',
      displayName: 'OpenRouter',
      active: true,
      apiKeyEnv: 'OPENROUTER_API_KEY',
      models: [{ id: 'minimax/minimax-m3:free', name: 'MiniMax M3' }],
    }])
    expect(catalogue.fallback).toEqual({ provider: 'openrouter', model: 'minimax/minimax-m3:free' })

    await b.ctx.fiber.dispose()
  })

  it('reports a refused directory read rather than offering an empty list as fact', async () => {
    const b = await bench({ failDirectory: true })
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('settings.section')[0]!.inject as unknown as
      () => StoryRunAgentsInjected)()

    await expect(injected.onCatalogue()).rejects.toThrow('directory unavailable')

    await b.ctx.fiber.dispose()
  })

  it('offers no provider whose key is not set, so an unusable route cannot be pinned', async () => {
    const b = await bench({ keyConfigured: false })
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('settings.section')[0]!.inject as unknown as
      () => StoryRunAgentsInjected)()

    await expect(injected.onCatalogue()).resolves.toMatchObject({ providers: [] })

    await b.ctx.fiber.dispose()
  })

  it('offers nothing rather than everything when the credential read is refused', async () => {
    const b = await bench({ failCredentials: true })
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('settings.section')[0]!.inject as unknown as
      () => StoryRunAgentsInjected)()

    await expect(injected.onCatalogue()).resolves.toMatchObject({ providers: [] })

    await b.ctx.fiber.dispose()
  })

  it('skips the credential round trip when no profile names a reference', async () => {
    const b = await bench({ namespaces: [{ ns: 'llm-pi-ai', value: { providers: { openrouter: {} } } }] })
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('settings.section')[0]!.inject as unknown as
      () => StoryRunAgentsInjected)()

    await injected.onCatalogue()

    expect(b.api.credentials.describe).not.toHaveBeenCalled()

    await b.ctx.fiber.dispose()
  })

  it('reports a refused settings read, which is the other half of the join', async () => {
    const b = await bench({ failSettings: true })
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('settings.section')[0]!.inject as unknown as
      () => StoryRunAgentsInjected)()

    await expect(injected.onCatalogue()).rejects.toThrow('settings unreadable')

    await b.ctx.fiber.dispose()
  })

  it('answers one snapshot reference per revision, so the section does not re-render on every read', async () => {
    const b = await bench()
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('settings.section')[0]!.inject as unknown as
      () => StoryRunAgentsInjected)()

    expect(injected.routes.getSnapshot()).toBe(injected.routes.getSnapshot())
    expect(injected.routes.getSnapshot().value).toMatchObject({ code: { provider: 'openrouter' } })

    await b.ctx.fiber.dispose()
  })

  it('passes a subscription straight through to the settings scope', async () => {
    const b = await bench()
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('settings.section')[0]!.inject as unknown as
      () => StoryRunAgentsInjected)()

    injected.routes.subscribe(() => {})

    expect(b.scope.subscribe).toHaveBeenCalledOnce()

    await b.ctx.fiber.dispose()
  })

  it.each([
    ['loading', 'loading'],
    ['unavailable', 'unavailable'],
    ['ready', 'ready'],
  ] as const)('reports the scope status %s as %s', async (raw, expected) => {
    const b = await bench({ status: raw })
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('settings.section')[0]!.inject as unknown as
      () => StoryRunAgentsInjected)()

    expect(injected.routes.getSnapshot().status).toBe(expected)

    await b.ctx.fiber.dispose()
  })

  it('reads an unloaded scope as nothing pinned rather than crashing the section', async () => {
    const b = await bench({ status: 'loading', value: undefined })
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('settings.section')[0]!.inject as unknown as
      () => StoryRunAgentsInjected)()

    expect(injected.routes.getSnapshot().value).toEqual({})

    await b.ctx.fiber.dispose()
  })

  it('omits the fallback when no default selection resolves', async () => {
    const b = await bench({ namespaces: [NAMESPACES[0]!] })
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('settings.section')[0]!.inject as unknown as
      () => StoryRunAgentsInjected)()

    await expect(injected.onCatalogue()).resolves.not.toHaveProperty('fallback')

    await b.ctx.fiber.dispose()
  })

  it('waits for the section list, survives its replacement, and leaves with the fiber', async () => {
    const b = await bench()
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    expect(b.slots.entries('settings.section')).toHaveLength(0)

    const stop = declare(b.slots)
    await vi.waitFor(() => { expect(b.slots.entries('settings.section')).toHaveLength(1) })

    stop()
    expect(b.slots.entries('settings.section')).toHaveLength(0)
    declare(b.slots)
    await vi.waitFor(() => {
      expect(b.slots.entries('settings.section')[0]?.component).toBe(StoryRunAgentsSection)
    })

    await fiber.dispose()
    expect(b.slots.entries('settings.section')).toHaveLength(0)
    // The dictionaries unregister with the fiber, so the namespace is free again.
    expect(() => b.locale.register(NS, 'zh', {})).not.toThrow()
    await b.ctx.fiber.dispose()
  })
})
