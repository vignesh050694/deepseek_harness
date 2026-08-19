/**
 * Git observation of the session workspace, spawned through the harness
 * subprocess seam.
 *
 * The file tools report every mutation they perform, but deletions and
 * shell-driven edits (`rm`, `mv`, `sed -i`, a codegen script) never reach
 * `ctx.fs` and therefore never reach the session log. One working-tree sweep
 * at persist time is what makes those changes visible at all.
 * @module @deepseek-ai/dsh-session-changeset/src/git
 */

import type { SubprocessHandle, SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { ChangesetOperationType } from './types.ts'

/** Grace period before the termination escalation force-kills a git command. */
export const GIT_GRACE_MS = 5000

/** One path git reports as changed, classified into the changeset vocabulary. */
export interface GitStatusEntry {
  /** Repository-relative path git reported. */
  readonly path: string
  /** What git says happened to it. */
  readonly operationType: ChangesetOperationType
}

/** What one workspace sweep observed. */
export interface GitObservation {
  /** `HEAD` at sweep time, or `null` when git or the repository is unavailable. */
  readonly baseCommitSha: string | null
  /** Changed paths, empty when git or the repository is unavailable. */
  readonly entries: readonly GitStatusEntry[]
}

/** How to reach git for one observation. */
export interface GitObserveOptions {
  /** The subprocess provider to spawn git through. */
  readonly subprocess: SubprocessRuntime
  /** Working directory to observe. */
  readonly cwd: string
  /** Whole-millisecond cap on one git command. */
  readonly timeoutMs: number
  /** Cap on collected stdout for one git command. */
  readonly outputMaxBytes: number
  /** Optional cancellation for the whole observation. */
  readonly signal?: AbortSignal
}

/**
 * Classify one porcelain status code pair.
 * @param code - the two-character `XY` status field.
 * @returns the changeset operation the code describes.
 */
function classify(code: string): ChangesetOperationType {
  if (code === '??' || code.includes('A')) return 'created'
  if (code.includes('D')) return 'deleted'
  return 'modified'
}

/**
 * Parse `git status --porcelain=v1 -z` output.
 *
 * The NUL-delimited form is the only unambiguous one: paths with spaces,
 * quotes, or newlines travel verbatim, and a rename carries its origin path as
 * a separate following record. A rename is reported as the deletion of its
 * origin plus the creation of its destination, because that is what a reviewer
 * reading the changeset needs to see.
 * @param text - raw porcelain output.
 * @returns one entry per changed path, in git's order.
 */
export function parsePorcelainStatus(text: string): GitStatusEntry[] {
  const records = text.split('\0')
  const entries: GitStatusEntry[] = []
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index]
    if (record === undefined || record.length < 4) continue
    const code = record.slice(0, 2)
    const path = record.slice(3)
    if (code.startsWith('R') || code.startsWith('C')) {
      index += 1
      const origin = records[index]
      if (origin !== undefined && origin !== '') {
        entries.push(Object.freeze({ path: origin, operationType: 'deleted' }))
      }
      entries.push(Object.freeze({ path, operationType: 'created' }))
      continue
    }
    entries.push(Object.freeze({ path, operationType: classify(code) }))
  }
  return entries
}

/** Collected stdout of one settled command. */
function collectedStdout(handle: SubprocessHandle): string {
  return handle.collected.stdout?.readFrom(0).text ?? ''
}

/**
 * Run one git command and return its stdout, or `null` when it did not exit 0.
 *
 * A non-zero exit is an ordinary answer here — it is how git reports "this
 * directory is not a repository" — so it produces absence rather than a throw.
 * A spawn-level rejection resolves the same way: an observation this package
 * could not take is reported as no observation, never as a session failure.
 * @param opts - how to reach git.
 * @param git - resolved git executable path.
 * @param args - arguments after the executable.
 * @returns stdout on success, `null` on a non-zero exit or a failed spawn.
 */
async function capture(
  opts: GitObserveOptions,
  git: string,
  args: readonly string[],
): Promise<string | null> {
  const controller = new AbortController()
  const abort = (): void => { controller.abort() }
  const timer = setTimeout(abort, opts.timeoutMs)
  opts.signal?.addEventListener('abort', abort, { once: true })
  try {
    const handle = opts.subprocess.spawn({
      argv: [git, '-C', opts.cwd, ...args],
      cwd: opts.cwd,
      stdio: {
        stdin: 'ignore',
        stdout: { maxBytes: opts.outputMaxBytes },
        stderr: { maxBytes: opts.outputMaxBytes },
      },
      graceMs: GIT_GRACE_MS,
      signal: controller.signal,
    })
    const outcome = await handle.done
    return outcome.exitCode === 0 ? collectedStdout(handle) : null
  } catch {
    // Spawn-level failure or an aborted command: no observation to report.
    return null
  } finally {
    clearTimeout(timer)
    opts.signal?.removeEventListener('abort', abort)
  }
}

/**
 * Observe `HEAD` and the working tree of one session workspace.
 *
 * Every failure mode — no git on PATH, a directory that is not a repository, a
 * command that times out — resolves to the empty observation rather than
 * throwing. Absent git is a capability the deployment does not have, not a
 * misconfiguration: the fs-tool operations in the changeset remain complete
 * and correct without it.
 * @param opts - how to reach git and what to observe.
 * @returns the observed `HEAD` and changed paths, or the empty observation.
 */
export async function observeWorkspace(opts: GitObserveOptions): Promise<GitObservation> {
  const empty: GitObservation = Object.freeze({ baseCommitSha: null, entries: Object.freeze([]) })
  let git: string
  try {
    git = await opts.subprocess.resolveExecutable('git')
  } catch {
    // No git on PATH. Deployments without it still get the logged operations.
    return empty
  }
  const head = await capture(opts, git, ['rev-parse', 'HEAD'])
  // A repository with no commit yet prints nothing; an empty sha names nothing.
  const baseCommitSha = head?.trim() ?? ''
  if (baseCommitSha === '') return empty
  const status = await capture(opts, git, ['status', '--porcelain=v1', '-z'])
  if (status === null) return empty
  return Object.freeze({
    baseCommitSha,
    entries: Object.freeze(parsePorcelainStatus(status)),
  })
}
