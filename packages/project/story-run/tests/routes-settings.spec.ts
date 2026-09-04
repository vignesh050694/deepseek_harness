/** Per-phase routing layered over a real settings provider. */

import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import { SettingsProvider } from '@deepseek-ai/dsh-settings'
import type { SettingsNamespace } from '@deepseek-ai/dsh-settings'
import { STORY_RUN_AGENT_PHASES, STORY_RUN_ROUTES_SETTINGS_NAMESPACE, routeFor } from '../src/routes.ts'
import { STORY_RUN_ROUTES_SETTINGS_SCHEMA, installStoryRunRoutes } from '../src/routes-settings.ts'

/** The smallest real provider: one in-memory document, always writable. */
class MemorySettings extends SettingsProvider {
  doc: Record<string, unknown> = {}

  get writable(): boolean {
    return true
  }

  protected load(): Promise<Record<string, unknown>> {
    return Promise.resolve(structuredClone(this.doc))
  }

  protected persist(ns: SettingsNamespace, section: Record<string, unknown>): Promise<void> {
    this.doc = { ...this.doc, [ns]: structuredClone(section) }
    return Promise.resolve()
  }
}

async function boot() {
  const ctx = new Context()
  await ctx.plugin(MemorySettings).await()
  const read = installStoryRunRoutes(ctx)
  await vi.waitFor(() => { expect(ctx.get('settings')).toBeDefined() })
  return { ctx, read }
}

describe('installStoryRunRoutes', () => {
  it('starts with nothing pinned, which is what leaves every phase as it was', async () => {
    const bench = await boot()

    // The schema materialises every phase, so the document is not empty; what
    // matters is that no phase resolves to a route.
    for (const phase of STORY_RUN_AGENT_PHASES) {
      expect(routeFor(bench.read(), phase)).toBeUndefined()
    }

    await bench.ctx.fiber.dispose()
  })

  it('reads a route saved after installation, without being reinstalled', async () => {
    const bench = await boot()

    await bench.ctx.get('settings')?.replace(STORY_RUN_ROUTES_SETTINGS_NAMESPACE as SettingsNamespace, {
      code: { provider: 'openrouter', model: 'poolside/laguna-s-2.1:free' },
    })

    await vi.waitFor(() => {
      expect(routeFor(bench.read(), 'code'))
        .toEqual({ provider: 'openrouter', model: 'poolside/laguna-s-2.1:free' })
    })
    expect(routeFor(bench.read(), 'plan')).toBeUndefined()

    await bench.ctx.fiber.dispose()
  })

  it('routes the two reviewers apart when both are pinned', async () => {
    const bench = await boot()

    await bench.ctx.get('settings')?.replace(STORY_RUN_ROUTES_SETTINGS_NAMESPACE as SettingsNamespace, {
      review: { provider: 'openrouter', model: 'minimax/minimax-m3:free' },
      adversarial: { provider: 'openrouter', model: 'nvidia/nemotron-3-ultra-550b-a55b:free' },
    })

    await vi.waitFor(() => {
      expect(routeFor(bench.read(), 'adversarial')?.model)
        .toBe('nvidia/nemotron-3-ultra-550b-a55b:free')
    })
    expect(routeFor(bench.read(), 'review')?.model).toBe('minimax/minimax-m3:free')

    await bench.ctx.fiber.dispose()
  })

  it('answers nothing pinned in a deployment that composes no settings provider', async () => {
    // The composition entry stays usable: a harness with no settings document
    // must still run every phase, on the routing it already had.
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry, { enabled: true })

    const read = installStoryRunRoutes(ctx)

    expect(read()).toEqual({})
    expect(routeFor(read(), 'plan')).toBeUndefined()
    await ctx.fiber.dispose()
  })

  it('declares a field per routable phase, so one write cannot disturb another', () => {
    const shape = STORY_RUN_ROUTES_SETTINGS_SCHEMA.dict ?? {}

    expect(Object.keys(shape).sort()).toEqual(['adversarial', 'code', 'plan', 'review'])
  })
})
