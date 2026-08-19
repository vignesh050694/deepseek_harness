import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import { FREQUENCY_INTERVALS, intervalOf } from '../src/frequency.ts'
import { RefreshScheduler } from '../src/scheduler.ts'
import type { SchedulerConfig } from '../src/scheduler.ts'

const HOUR = 3_600_000

/** Workspaces the sweep walks, and the refreshes it asked for. */
interface Recorder {
  readonly ctx: Context
  readonly refreshed: WorkspaceId[]
  /** Resolves each pending refresh; set to hold a sweep open. */
  gate: Promise<void> | undefined
  failNext: boolean
}

function recorder(ids: readonly string[]): Recorder {
  const state: Recorder = {
    refreshed: [],
    gate: undefined,
    failNext: false,
    ctx: undefined as unknown as Context,
  }
  const ctx = {
    workspaceRegistry: { list: () => ids.map(id => ({ id: id as WorkspaceId })) },
    projectMemory: {
      async refresh(workspaceId: WorkspaceId) {
        state.refreshed.push(workspaceId)
        await state.gate
        if (state.failNext) {
          state.failNext = false
          return { ok: false as const, error: { code: 'generate-failed', message: 'nope' } }
        }
        return { ok: true as const, value: { digest: {}, regenerated: true } }
      },
    },
    logger: { info: () => {}, warn: () => {} },
  }
  return Object.assign(state, { ctx: ctx as unknown as Context })
}

const DAILY: SchedulerConfig = { frequency: '24h', startupDelayMs: 1000 }

const schedulers: RefreshScheduler[] = []

beforeEach(() => { vi.useFakeTimers() })
afterEach(async () => {
  for (const scheduler of schedulers.splice(0)) await scheduler.dispose()
  vi.useRealTimers()
})

function scheduler(state: Recorder): RefreshScheduler {
  const created = new RefreshScheduler(state.ctx)
  schedulers.push(created)
  return created
}

describe('cadence vocabulary', () => {
  it('maps each choice to its interval, and off to no schedule at all', () => {
    expect(intervalOf('6h')).toBe(6 * HOUR)
    expect(intervalOf('12h')).toBe(12 * HOUR)
    expect(intervalOf('24h')).toBe(24 * HOUR)
    expect(intervalOf('48h')).toBe(48 * HOUR)
    expect(intervalOf('off')).toBeUndefined()
    expect(Object.keys(FREQUENCY_INTERVALS)).toEqual(['off', '6h', '12h', '24h', '48h'])
  })
})

describe('scheduled sweep', () => {
  it('refreshes every registered workspace once the first delay elapses', async () => {
    const state = recorder(['ws-a', 'ws-b'])
    const sut = scheduler(state)

    sut.reconfigure(DAILY)
    expect(state.refreshed).toEqual([])

    await vi.advanceTimersByTimeAsync(1000)

    expect(state.refreshed).toEqual(['ws-a', 'ws-b'])
  })

  it('sweeps again one interval later, not sooner', async () => {
    const state = recorder(['ws-a'])
    const sut = scheduler(state)
    sut.reconfigure(DAILY)
    await vi.advanceTimersByTimeAsync(1000)

    await vi.advanceTimersByTimeAsync(23 * HOUR)
    expect(state.refreshed).toEqual(['ws-a'])

    await vi.advanceTimersByTimeAsync(1 * HOUR)
    expect(state.refreshed).toEqual(['ws-a', 'ws-a'])
  })

  it('arms nothing at all while the cadence is off', async () => {
    const state = recorder(['ws-a'])
    const sut = scheduler(state)

    sut.reconfigure({ frequency: 'off', startupDelayMs: 0 })
    await vi.advanceTimersByTimeAsync(72 * HOUR)

    expect(state.refreshed).toEqual([])
  })

  it('adopts a new cadence without restarting, and stops when switched off', async () => {
    const state = recorder(['ws-a'])
    const sut = scheduler(state)
    sut.reconfigure(DAILY)
    await vi.advanceTimersByTimeAsync(1000)
    expect(state.refreshed).toHaveLength(1)

    // A person picks "every 6 hours"; the next sweep must follow the new
    // cadence rather than the day the previous one had already scheduled.
    sut.reconfigure({ frequency: '6h', startupDelayMs: 1000 })
    await vi.advanceTimersByTimeAsync(6 * HOUR)
    expect(state.refreshed).toHaveLength(2)

    sut.reconfigure({ frequency: 'off', startupDelayMs: 1000 })
    await vi.advanceTimersByTimeAsync(72 * HOUR)
    expect(state.refreshed).toHaveLength(2)
  })

  it('counts the next sweep from a refresh a person asked for', async () => {
    const state = recorder(['ws-a'])
    const sut = scheduler(state)
    sut.reconfigure(DAILY)
    await vi.advanceTimersByTimeAsync(1000)
    expect(state.refreshed).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(20 * HOUR)
    sut.noteManualRefresh()

    // The four hours that remained of the original day no longer count.
    await vi.advanceTimersByTimeAsync(4 * HOUR)
    expect(state.refreshed).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(20 * HOUR)
    expect(state.refreshed).toHaveLength(2)
  })

  it('keeps sweeping after one workspace refuses', async () => {
    const state = recorder(['ws-a', 'ws-b'])
    state.failNext = true
    const sut = scheduler(state)

    sut.reconfigure(DAILY)
    await vi.advanceTimersByTimeAsync(1000)

    expect(state.refreshed).toEqual(['ws-a', 'ws-b'])
  })
})

describe('disposal', () => {
  it('waits for a sweep in flight instead of leaving it running', async () => {
    const state = recorder(['ws-a', 'ws-b'])
    let release = (): void => {}
    state.gate = new Promise<void>((resolve) => { release = resolve })
    const sut = new RefreshScheduler(state.ctx)

    sut.reconfigure(DAILY)
    await vi.advanceTimersByTimeAsync(1000)
    expect(state.refreshed).toEqual(['ws-a'])

    const disposal = sut.dispose()
    release()
    await disposal

    // The sweep observed the stop between workspaces and did not start ws-b.
    expect(state.refreshed).toEqual(['ws-a'])
  })

  it('arms nothing once disposed', async () => {
    const state = recorder(['ws-a'])
    const sut = new RefreshScheduler(state.ctx)
    await sut.dispose()

    sut.reconfigure(DAILY)
    await vi.advanceTimersByTimeAsync(72 * HOUR)

    expect(state.refreshed).toEqual([])
  })
})
