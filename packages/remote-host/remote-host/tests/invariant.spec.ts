import { describe, expect, it, vi } from 'vitest'
import { apply } from '../src/invariant.ts'

describe('remote-host invariant companion', () => {
  it('registers the package owner with a disposer', async () => {
    const register = vi.fn(() => () => {})
    const ctx = { invariants: { register } }
    const dispose = await apply(ctx as never)
    expect(register).toHaveBeenCalledWith('@deepseek-ai/dsh-remote-host', expect.any(Function))
    expect(dispose).toBeTypeOf('function')
  })
})
