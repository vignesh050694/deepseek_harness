/**
 * Asking the machine what it actually has installed. Probing is separated
 * from the requirement it answers so the comparison stays pure: this module
 * owns spawning, and {@link module:@deepseek-ai/dsh-project-info/prerequisites}
 * owns what the answer means.
 * @module @deepseek-ai/dsh-project-info/probe
 */

import type { Context } from '@deepseek-ai/cordis'
import { deadline } from '@deepseek-ai/dsh-timeout'
// Type-only: the subprocess seam's `ctx.subprocess` declaration.
import type {} from '@deepseek-ai/dsh-subprocess'
import { parseVersionOutput } from './prerequisites.ts'
import type { PrerequisiteProbe } from './prerequisites.ts'

/** Timeout code carried by a probe that outran its budget. */
const PROBE_TIMEOUT_CODE = 'PROJECT_INFO_PROBE_TIMEOUT'

/**
 * Run one `--version` invocation. A tool that is absent, that refuses to
 * start, or that outruns the budget reports no version rather than failing
 * the read: "not installed" is exactly the answer the surface needs to show.
 * @param ctx - Plugin context carrying the subprocess seam.
 * @param argv - The invocation, binary first.
 * @param cwd - Directory to run it in.
 * @param timeoutMs - Budget for this one invocation.
 * @param signal - Cancellation for the whole read.
 * @returns the reported version, or `undefined`.
 */
export async function probeVersion(
  ctx: Context,
  argv: readonly string[],
  cwd: string,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<string | undefined> {
  using budget = deadline(signal, timeoutMs, PROBE_TIMEOUT_CODE)
  const handle = ctx.subprocess.spawn({
    argv: [...argv],
    cwd,
    stdio: {
      stdin: 'ignore',
      stdout: { maxBytes: 4096 },
      stderr: { maxBytes: 4096 },
    },
    graceMs: 1000,
    signal: budget.signal,
  })
  const outcome = await handle.done.catch(() => undefined)
  if (outcome?.exitCode !== 0) return undefined
  // Tools disagree about which stream carries a version banner, so both are
  // read and the first version-shaped token in either is taken.
  /* v8 ignore start -- the spawn above collects both streams, so each optional
     chain answers the collection type rather than a case that occurs. */
  const stdout = handle.collected.stdout?.readFrom(0).text ?? ''
  const stderr = handle.collected.stderr?.readFrom(0).text ?? ''
  /* v8 ignore stop */
  return parseVersionOutput(`${stdout}\n${stderr}`)
}

/**
 * Probe every requirement, taking each tool's first invocation that answers.
 * Probes run concurrently: they are independent reads of the same machine,
 * and a serial sweep would charge the surface one process start-up after
 * another for no ordering anyone observes.
 * @param ctx - Plugin context carrying the subprocess seam.
 * @param probes - The requirements to probe.
 * @param cwd - Directory to run the probes in.
 * @param timeoutMs - Budget for one invocation.
 * @param signal - Cancellation for the whole read.
 * @returns the version each tool reported, keyed by requirement id; a tool
 * that answered nothing is absent.
 */
export async function probeVersions(
  ctx: Context,
  probes: readonly PrerequisiteProbe[],
  cwd: string,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<Map<string, string>> {
  const answered = await Promise.all(probes.map(async (probe) => {
    for (const argv of probe.argv) {
      const version = await probeVersion(ctx, argv, cwd, timeoutMs, signal)
      if (version !== undefined) return [probe.id, version] as const
    }
    return undefined
  }))
  return new Map(answered.filter((entry): entry is readonly [string, string] => entry !== undefined))
}
