/**
 * The scheduled half of project memory: a settings-driven sweep that keeps
 * every registered workspace's digest current, and re-arms itself when a
 * person changes the cadence without the server restarting.
 * @module @deepseek-ai/dsh-project-memory-refresh
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { installSettingsSection, settingsNamespace } from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-project-memory'
import type {} from '@deepseek-ai/dsh-workspace'
import { RefreshScheduler } from './scheduler.ts'

export { RefreshScheduler } from './scheduler.ts'
export { FREQUENCY_INTERVALS, intervalOf } from './frequency.ts'
export type { Frequency } from './frequency.ts'

/** The settings namespace this plugin owns; the browser card edits the same key. */
export const PROJECT_MEMORY_NAMESPACE = settingsNamespace('project-memory')

/** Cordis plugin name. */
export const name = 'project-memory-refresh'
/** The sweep drives the project-memory runtime over the workspace registry. */
export const inject = ['projectMemory', 'workspaceRegistry']

/** How often the sweep runs, as a person chooses it in Settings. */
export const FREQUENCIES = ['off', '6h', '12h', '24h', '48h'] as const

/** Plugin configuration. */
export interface Config {
  /**
   * How often every registered workspace is re-scanned. `off` leaves refresh
   * entirely manual, which is the setting for a deployment with many
   * workspaces or a metered model budget.
   */
  frequency?: (typeof FREQUENCIES)[number]
  /**
   * Delay before the first sweep after start. It exists so a harness booting
   * several workspaces does not begin scanning while the person is still
   * opening one.
   */
  startupDelayMs?: number
}

/** Schemastery validator for {@link Config}. */
export const Config: z<Config> = z.object({
  frequency: z.union([...FREQUENCIES]).default('24h'),
  startupDelayMs: z.number().step(1).min(0).default(60_000),
})

/**
 * Install the scheduled sweep and the settings section that drives it.
 * @param ctx - Plugin context (must inject `projectMemory` and `workspaceRegistry`).
 * @param config - Validated plugin configuration, used as the settings base layer.
 */
export function apply(ctx: Context, config: Config): void {
  const scheduler = new RefreshScheduler(ctx)
  let source = (): Config => config
  ctx.effect(() => {
    installSettingsSection(ctx, PROJECT_MEMORY_NAMESPACE, Config, config, {
      setSource: (current) => { source = current },
      // Re-arming on every committed change is what makes the cadence take
      // effect without restarting the server: the scheduler cancels its
      // pending wake and computes the next one from the new frequency.
      onChange: () => { scheduler.reconfigure(source() as Required<Config>) },
    })
    // A refresh a person asked for restarts the clock: the next scheduled
    // sweep counts from that moment, so pressing Refresh does not leave a
    // redundant automatic scan due minutes later.
    const stop = ctx.on('project-memory/changed', ({ reason }) => {
      if (reason === 'manual') scheduler.noteManualRefresh()
    })
    return async () => {
      stop()
      await scheduler.dispose()
    }
  }, 'project-memory-refresh.scheduler')
}
