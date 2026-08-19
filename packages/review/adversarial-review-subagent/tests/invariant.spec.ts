import { afterEach, describe, expect, it } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import InvariantRegistry, { InvariantError } from '@deepseek-ai/dsh-invariants'
import type { AdversarialReviewer } from '@deepseek-ai/dsh-adversarial-review'
import * as ReviewerInvariant from '../src/invariant.ts'

/** Stands in for the Service Definition; the companion only needs the service to exist. */
class TestReviewRegistry extends Service {
  constructor(ctx: Context) {
    super(ctx, 'adversarialReview')
  }

  registerReviewer(_reviewer: AdversarialReviewer): () => void {
    return () => {}
  }
}

/** Subagent seam whose provider isolation each test controls. */
class TestSubagents extends Service {
  readonly providers = new Map<string, { inheritsParentContext: boolean }>([
    ['spawn', { inheritsParentContext: false }],
    ['fork', { inheritsParentContext: true }],
  ])

  constructor(ctx: Context) {
    super(ctx, 'subagents')
  }

  getProvider(name: string): { inheritsParentContext: boolean } | undefined {
    return this.providers.get(name)
  }
}

const contexts: Context[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

/** Compose the two stubbed seams, the registry, and this package's companion. */
async function setup(): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(TestReviewRegistry)
  await ctx.plugin(TestSubagents)
  await ctx.plugin(InvariantRegistry, { enabled: true })
  await ctx.plugin(ReviewerInvariant)
  return ctx
}

/** One published-child payload, as the subagent seam carries it. */
function started(provider: string) {
  return { runId: 'run-1', provider, id: 'child-1', local: true }
}

describe('reviewer isolation invariant companion', () => {
  it('removes its registry contribution when its fiber is disposed (HMR safety)', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(TestReviewRegistry)
    await ctx.plugin(TestSubagents)
    await ctx.plugin(InvariantRegistry, { enabled: true })
    const fiber = await ctx.plugin(ReviewerInvariant)

    expect(() => {
      ctx.invariants.register('@deepseek-ai/dsh-adversarial-review-subagent', () => {})
    }).toThrow(/already registered/u)

    await fiber.dispose()
    await expect(ctx.plugin(ReviewerInvariant).await()).resolves.toBeDefined()
  })

  it('accepts a child established by an isolating provider', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('subagent/start', started('spawn') as never) }).not.toThrow()
  })

  it('rejects a published child established by a provider that seeds parent history', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('subagent/start', started('fork') as never) })
      .toThrow(expect.objectContaining<Partial<InvariantError>>({
        code: 'INVARIANT',
        packageName: '@deepseek-ai/dsh-adversarial-review-subagent',
      }))
  })

  it('names the run and the provider that established it', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('subagent/start', started('fork') as never) })
      .toThrow(/subagent run run-1 was established by provider 'fork'/)
  })

  it('ignores a child whose provider is no longer registered', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('subagent/start', started('retired') as never) }).not.toThrow()
  })
})
