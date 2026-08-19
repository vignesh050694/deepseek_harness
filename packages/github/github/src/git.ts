/**
 * Git working-copy helpers: provision one repo as a local checkout and refresh
 * an existing one, both through the harness subprocess seam. The child
 * environment is scrubbed by the seam, so the token travels only inside the
 * URL argument of one command — never env, never argv beyond that URL, and
 * never `.git/config`: a fresh clone's `origin` is rewritten to the plain
 * remote before this module returns, so no credential stays at rest in the
 * working copy. A caller that must avoid even the argv exposure embeds its own
 * helper.
 * @module @deepseek-ai/dsh-github/git
 */

import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { SubprocessHandle, SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { GithubError } from './runtime.ts'
import type { GithubErrorCode } from './runtime.ts'

/** Default grace period for the subprocess termination escalation. */
export const CLONE_GRACE_MS = 5000
/** Whole-command cap on one clone. */
export const DEFAULT_CLONE_TIMEOUT_MS = 120_000
/** Cap on the git stderr tail reported in a failure message. */
export const GIT_FAILURE_TAIL_MAX = 400

/** Options for {@link cloneRepo}. */
export interface CloneRepoOptions {
  /** The subprocess provider to spawn git through. */
  subprocess: SubprocessRuntime
  /** Clone URL (token-bearing, when the repo is private). */
  cloneUrl: string
  /** Plain remote URL to leave in `origin`, so no token stays on disk. */
  remoteUrl: string
  /** Absolute directory to clone into; its parent is created. */
  dir: string
  /** Branch to check out; omitted uses the remote default. */
  defaultBranch?: string
  /** Whole-millisecond cap on the clone; aborts the process tree on expiry. */
  timeoutMs: number
}

/** Options for {@link pullRepo}. */
export interface PullRepoOptions {
  /** The subprocess provider to spawn git through. */
  subprocess: SubprocessRuntime
  /** Existing working copy to refresh. */
  dir: string
  /** Pull URL (token-bearing, when the repo is private). */
  pullUrl: string
  /** Branch to fast-forward. */
  branch: string
  /** Whole-millisecond cap on the pull; aborts the process tree on expiry. */
  timeoutMs: number
}

/** The git stderr tail of one settled command, collapsed and capped for a message. */
function failureTail(handle: SubprocessHandle): string {
  const text = handle.collected.stderr?.readFrom(0).text ?? ''
  const collapsed = text.replace(/\s+/g, ' ').trim()
  if (collapsed.length === 0) return ''
  return collapsed.length <= GIT_FAILURE_TAIL_MAX
    ? collapsed
    : `…${collapsed.slice(collapsed.length - GIT_FAILURE_TAIL_MAX)}`
}

/**
 * Run one git command to completion, rejecting a non-zero exit with git's own
 * stderr tail. Without that tail every failure reads as an exit code, which
 * names no cause an operator can act on.
 * @param opts - the command to run and how to report its failure.
 * @returns resolution once git exited 0.
 * @throws {@link GithubError} carrying `code` on a non-zero exit.
 */
async function runGit(opts: {
  subprocess: SubprocessRuntime
  argv: readonly string[]
  cwd: string
  timeoutMs: number
  code: GithubErrorCode
  failure: string
}): Promise<void> {
  const controller = new AbortController()
  /* v8 ignore next -- the command deadline exceeds any fast unit test; the abort
     escalation is the seam's own contract, exercised through the timeoutMs cap */
  const timer = setTimeout(() => { controller.abort() }, opts.timeoutMs)
  const handle = opts.subprocess.spawn({
    argv: [...opts.argv],
    cwd: opts.cwd,
    stdio: {
      stdin: 'ignore',
      stdout: { maxBytes: 64 * 1024 },
      stderr: { maxBytes: 64 * 1024 },
    },
    graceMs: CLONE_GRACE_MS,
    signal: controller.signal,
  })
  try {
    const outcome = await handle.done
    if (outcome.exitCode !== 0) {
      const tail = failureTail(handle)
      throw new GithubError(`${opts.failure}${tail === '' ? '' : `: ${tail}`}`, opts.code)
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Clone one repo, then rewrite `origin` to the plain remote. Missing parents of
 * `dir` are created first, so a fresh per-repo workspace subtree can appear
 * under a root that does not exist yet.
 * @param opts - clone parameters.
 * @returns resolution once the working copy exists with a token-free `origin`.
 * @throws {@link GithubError} `GITHUB_CLONE_FAILED` when git or the `origin`
 * rewrite fails; a failed rewrite is reported rather than swallowed, because
 * the token would otherwise stay in the working copy unnoticed.
 */
export async function cloneRepo(opts: CloneRepoOptions): Promise<void> {
  await mkdir(dirname(opts.dir), { recursive: true })
  const git = await opts.subprocess.resolveExecutable('git')
  const argv: string[] = [git, 'clone', '--depth', '1']
  if (opts.defaultBranch !== undefined) argv.push('--branch', opts.defaultBranch)
  argv.push(opts.cloneUrl, opts.dir)
  await runGit({
    subprocess: opts.subprocess,
    argv,
    cwd: dirname(opts.dir),
    timeoutMs: opts.timeoutMs,
    code: 'GITHUB_CLONE_FAILED',
    failure: 'git clone failed',
  })
  await runGit({
    subprocess: opts.subprocess,
    argv: [git, '-C', opts.dir, 'remote', 'set-url', 'origin', opts.remoteUrl],
    cwd: opts.dir,
    timeoutMs: opts.timeoutMs,
    code: 'GITHUB_CLONE_FAILED',
    failure: `cloned "${opts.dir}" but could not replace the token-bearing origin URL`,
  })
}

/**
 * Fast-forward one existing working copy from its remote. The pull URL is
 * passed as an argument rather than read from `origin`, because a clone this
 * module made carries no credential there.
 * @param opts - pull parameters.
 * @returns resolution once git exited 0.
 * @throws {@link GithubError} `GITHUB_PULL_FAILED` on a non-zero exit — a
 * diverged branch and local modifications both land here, since `--ff-only`
 * refuses to merge or discard anything.
 */
export async function pullRepo(opts: PullRepoOptions): Promise<void> {
  const git = await opts.subprocess.resolveExecutable('git')
  await runGit({
    subprocess: opts.subprocess,
    argv: [git, '-C', opts.dir, 'pull', '--ff-only', opts.pullUrl, opts.branch],
    cwd: opts.dir,
    timeoutMs: opts.timeoutMs,
    code: 'GITHUB_PULL_FAILED',
    failure: 'git pull failed',
  })
}
