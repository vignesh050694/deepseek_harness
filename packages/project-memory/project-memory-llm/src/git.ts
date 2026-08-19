/**
 * The recent-commit half of the scan: what a workspace's own history says is
 * being worked on, when it is a git checkout at all.
 * @module @deepseek-ai/dsh-project-memory-llm/git
 */

import type { Context } from '@deepseek-ai/cordis'

/**
 * Read the most recent commit subjects. A workspace that is not a git
 * checkout, or a git that refuses the read, yields no commits rather than a
 * failure: the digest's other sections do not depend on history.
 * @param ctx - Plugin context carrying `ctx.subprocess`.
 * @param path - Canonical workspace directory.
 * @param count - How many subjects to read; zero skips the read entirely.
 * @param signal - Cancellation for the spawned process.
 * @returns the subjects, newest first, or an empty list.
 */
export async function readCommitSubjects(
  ctx: Context,
  path: string,
  count: number,
  signal: AbortSignal,
): Promise<string[]> {
  if (count === 0) return []
  const handle = ctx.subprocess.spawn({
    argv: ['git', 'log', `-${String(count)}`, '--no-color', '--pretty=format:%h %s'],
    cwd: path,
    stdio: {
      stdin: 'ignore',
      stdout: { maxBytes: 16_384 },
      stderr: { maxBytes: 4096 },
    },
    graceMs: 2000,
    signal,
  })
  const outcome = await handle.done.catch(() => undefined)
  if (outcome?.exitCode !== 0) return []
  const stdout = handle.collected.stdout?.readFrom(0).text ?? ''
  return stdout.split('\n').map(line => line.trim()).filter(line => line.length > 0)
}
