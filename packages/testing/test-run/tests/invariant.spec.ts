import { describe, expect, it } from 'vitest'
import InvariantRegistry, { InvariantError } from '@deepseek-ai/dsh-invariants'
import * as TestRunInvariant from '../src/invariant.ts'
import type { TestRun } from '../src/index.ts'
import { setupHarness, type TestHarness } from './harness.ts'

/** A settled run whose outcome and results a test can put into disagreement. */
function settled(overrides: Partial<TestRun> = {}): TestRun {
  return {
    runId: 'r1',
    sessionId: 's1',
    status: 'completed',
    outcome: 'failed',
    startedAt: 0,
    endedAt: 1,
    failure: null,
    progress: null,
    results: [{
      caseId: 'c1',
      name: 'Access the Tests tab',
      kind: 'frontend',
      status: 'failed',
      durationMs: 5,
      failure: 'expected 200, got 500',
      evidence: { screenshots: [], exchanges: [], logs: '', stack: null, browser: null },
    }],
    summary: {
      total: 1,
      byStatus: { passed: 0, failed: 1, skipped: 0, error: 0 },
      durationMs: 5,
    },
    ...overrides,
  } as unknown as TestRun
}

/** Compose the service harness with the invariant registry and this package's companion. */
async function setupChecked(): Promise<TestHarness> {
  const harness = await setupHarness()
  await harness.ctx.plugin(InvariantRegistry, { enabled: true })
  await harness.ctx.plugin(TestRunInvariant)
  return harness
}

describe('test-run invariant companion', () => {
  it('removes its registry contribution when its fiber is disposed (HMR safety)', async () => {
    const harness = await setupHarness()
    try {
      await harness.ctx.plugin(InvariantRegistry, { enabled: true })
      const fiber = await harness.ctx.plugin(TestRunInvariant)

      expect(() => {
        harness.ctx.invariants.register('@deepseek-ai/dsh-test-run', () => {})
      }).toThrow(/already registered/u)

      await fiber.dispose()
      await expect(harness.ctx.plugin(TestRunInvariant).await()).resolves.toBeDefined()
    } finally {
      await harness.dispose()
    }
  })

  it('accepts a settled run whose outcome the service itself derived', async () => {
    const harness = await setupChecked()
    try {
      expect(() => { harness.ctx.emit('test-run/settled', settled()) }).not.toThrow()
    } finally {
      await harness.dispose()
    }
  })

  it('accepts a run that executed nothing and reported a pass', async () => {
    const harness = await setupChecked()
    try {
      expect(() => {
        harness.ctx.emit('test-run/settled', settled({ outcome: 'passed', results: [] }))
      }).not.toThrow()
    } finally {
      await harness.dispose()
    }
  })

  it('rejects a completed run that passed while holding a failed case', async () => {
    const harness = await setupChecked()
    try {
      expect(() => {
        harness.ctx.emit('test-run/settled', settled({ outcome: 'passed' }))
      }).toThrow(expect.objectContaining<Partial<InvariantError>>({
        code: 'INVARIANT',
        packageName: '@deepseek-ai/dsh-test-run',
      }))
    } finally {
      await harness.dispose()
    }
  })

  it('names the outcome recorded and the number of cases that contradict it', async () => {
    const harness = await setupChecked()
    try {
      expect(() => {
        harness.ctx.emit('test-run/settled', settled({ outcome: 'passed' }))
      }).toThrow(/records outcome 'passed' while holding 1 failing case\(s\), which imply 'failed'/)
    } finally {
      await harness.dispose()
    }
  })

  it('ignores an unfinished run, which has no outcome to disagree with', async () => {
    const harness = await setupChecked()
    try {
      expect(() => {
        harness.ctx.emit('test-run/settled', settled({
          status: 'in-progress',
          outcome: null,
          endedAt: null,
        }))
      }).not.toThrow()
    } finally {
      await harness.dispose()
    }
  })
})
