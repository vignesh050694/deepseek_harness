/**
 * The sweep timer: one armed wake at a time, re-armed on a cadence change,
 * and a disposal that reaches quiescence rather than requesting it.
 * @module @deepseek-ai/dsh-project-memory-refresh/scheduler
 */

import type { Context } from '@deepseek-ai/cordis'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import type {} from '@deepseek-ai/dsh-project-memory'
import type {} from '@deepseek-ai/dsh-workspace'
import { intervalOf } from './frequency.ts'
import type { Frequency } from './frequency.ts'

/** What the scheduler needs from its settings section. */
export interface SchedulerConfig {
  /** How often the sweep runs. */
  frequency: Frequency
  /** Delay before the first sweep after start. */
  startupDelayMs: number
}

/**
 * Drives one sweep of every registered workspace on a cadence. A single
 * `setTimeout` is armed at a time — never `setInterval` — and every wake
 * re-reads the clock, so a suspended host or a stepped clock cannot fire a
 * sweep early or accumulate a backlog of them.
 */
export class RefreshScheduler {
  private timer: ReturnType<typeof setTimeout> | undefined
  private config: SchedulerConfig = { frequency: 'off', startupDelayMs: 0 }
  /** The sweep currently running, awaited by disposal. */
  private running: Promise<void> | undefined
  private stopping = false
  private disposal: Promise<void> | undefined
  /** Epoch milliseconds the next sweep is due at; `undefined` when none is scheduled. */
  private dueAt: number | undefined

  /**
   * @param ctx - Plugin context carrying `projectMemory` and `workspaceRegistry`.
   */
  constructor(private readonly ctx: Context) {}

  /**
   * Adopt a new cadence. The pending wake is cancelled and recomputed, which
   * is how a change in Settings takes effect without restarting the server.
   * @param config - The resolved settings section.
   */
  reconfigure(config: SchedulerConfig): void {
    if (this.stopping) return
    const previous = this.config
    this.config = config
    const interval = intervalOf(config.frequency)
    if (interval === undefined) {
      this.clearTimer()
      this.dueAt = undefined
      return
    }
    // A cadence that did not change keeps its existing due time, so repeated
    // settings writes cannot postpone a sweep indefinitely.
    if (this.dueAt !== undefined && previous.frequency === config.frequency) {
      this.arm()
      return
    }
    this.dueAt = Date.now() + (this.dueAt === undefined ? config.startupDelayMs : interval)
    this.arm()
  }

  /**
   * Record that a workspace was refreshed outside the schedule, so the next
   * sweep counts from that moment rather than from the previous one.
   */
  noteManualRefresh(): void {
    const interval = intervalOf(this.config.frequency)
    if (interval === undefined || this.stopping) return
    this.dueAt = Date.now() + interval
    this.arm()
  }

  /**
   * Stop scheduling and wait for any sweep in flight to finish.
   * @returns resolution once no sweep is running and no wake is armed.
   */
  dispose(): Promise<void> {
    this.disposal ??= this.doDispose()
    return this.disposal
  }

  private async doDispose(): Promise<void> {
    this.stopping = true
    this.clearTimer()
    this.dueAt = undefined
    await this.running
  }

  /** Arm one wake for the current due time, splitting delays a timer cannot hold. */
  private arm(): void {
    this.clearTimer()
    if (this.stopping || this.dueAt === undefined) return
    const delay = Math.max(0, this.dueAt - Date.now())
    this.timer = setTimeout(() => { this.wake() }, Math.min(delay, MAX_TIMER_DELAY_MS))
    // A pending wake must never hold the process open: the sweep is
    // background maintenance, not work the harness owes anyone.
    this.timer.unref()
  }

  /** Run the sweep when it is genuinely due, and re-arm either way. */
  private wake(): void {
    this.timer = undefined
    if (this.stopping || this.dueAt === undefined) return
    if (Date.now() < this.dueAt) {
      // The delay was split, or the clock moved backwards; wait out the rest
      // rather than sweeping early.
      this.arm()
      return
    }
    const interval = intervalOf(this.config.frequency)
    this.dueAt = interval === undefined ? undefined : Date.now() + interval
    this.arm()
    if (this.running !== undefined) return
    this.running = this.sweep()
      .catch((error: unknown) => {
        // The sweep runs detached from any caller, so a throw here has nowhere
        // to surface; leaving it uncaught would take the process down for a
        // failure that costs one stale digest.
        this.ctx.logger.warn('project memory sweep failed: %s', error instanceof Error ? error.message : String(error))
      })
      .finally(() => { this.running = undefined })
  }

  /**
   * Refresh every registered workspace, one at a time. Serial rather than
   * concurrent: each refresh can spend a model request, and a host with many
   * workspaces should not fire them all at once.
   */
  private async sweep(): Promise<void> {
    for (const workspace of this.ctx.workspaceRegistry.list()) {
      if (this.stopping) return
      const result = await this.ctx.projectMemory.refresh(workspace.id, { reason: 'scheduled' })
      if (result.ok) {
        this.ctx.logger.info(
          'project memory %s for workspace %s',
          result.value.regenerated ? 'refreshed' : 'checked, unchanged',
          workspace.id,
        )
      } else {
        this.ctx.logger.warn('project memory refresh failed for workspace %s: %s', workspace.id, result.error.message)
      }
    }
  }

  private clearTimer(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
  }
}
