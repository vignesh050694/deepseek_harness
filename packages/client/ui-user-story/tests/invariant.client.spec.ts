import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import { apply, inject, name } from '../src/invariant.ts'

describe('invariant companion', () => {
  it('instantiates the plugin and registers under the package name without throwing', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry, { enabled: true })

    await expect(ctx.plugin({ inject, apply }).await()).resolves.toBeDefined()
    expect(inject).toContain('invariants')
    expect(name).toBe('client-ui-user-story-invariant')
  })
})
