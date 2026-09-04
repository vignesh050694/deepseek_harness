/**
 * The exact shell a sandbox is asked to run to start, stop, and report on one
 * preview.
 *
 * Every script is composed here as a pure string so the text a machine
 * receives is testable without a machine — the same reason
 * `story-run/sandbox.ts` composes its provisioning script separately from
 * running it.
 *
 * Three properties every script in this module keeps:
 *
 * **The operator's command is never interpolated into shell syntax.** It is
 * passed through {@link shellQuote} into a single `sh -c` argument, so a
 * command containing quotes, semicolons or newlines runs as one command
 * instead of becoming several.
 *
 * **The launch survives its SSH channel.** The dev server outlives the exec
 * that started it, so every stream is redirected away from the channel: a
 * process still holding the channel's stdout would keep the exec open and the
 * start call would never return.
 *
 * **Stopping kills the tree, not the pid.** `npm run dev` is a shell that
 * spawns the real server; killing only the recorded pid orphans the child that
 * holds the port, and the next launch then fails to bind.
 *
 * @module @deepseek-ai/dsh-story-preview/src/script
 */

import { shellQuote } from '@deepseek-ai/dsh-remote-host'

/** Directory inside a run's checkout that holds preview bookkeeping. */
export const PREVIEW_DIR = '.dsh'

/** Log file, relative to the checkout root. */
export const PREVIEW_LOG = '.dsh/preview.log'

/** Pid file, relative to the checkout root. */
export const PREVIEW_PID = '.dsh/preview.pid'

/** What one launch needs to know. */
export interface LaunchRequest {
  /**
   * Absolute path of the run's own directory on the sandbox. The log and pid
   * files are written here, which keeps them outside every checkout and so out
   * of the commits a run makes.
   */
  readonly workdir: string
  /**
   * Directory the command runs in, relative to {@link workdir}. Absent runs it
   * in the run directory itself; a run with checkouts names the one whose
   * repository is being previewed, since nothing servable sits at the root.
   */
  readonly directory?: string
  /** The dev command, with placeholders already substituted. */
  readonly command: string
  /** Environment entries exported before the command runs. */
  readonly env?: Readonly<Record<string, string>>
}

/**
 * Compose the launch script.
 *
 * Prints the started pid on stdout as its last line, so the caller records
 * what it must later kill without a second round trip.
 *
 * @param request - the checkout, command, and environment to launch with.
 * @returns the script text, to be run with the checkout as its working directory.
 */
export function launchScript(request: LaunchRequest): string {
  const exports = Object.entries(request.env ?? {})
    .map(([key, value]) => `export ${key}=${shellQuote(value)}`)
    .join('\n')

  return [
    'set -eu',
    `cd ${shellQuote(request.workdir)}`,
    `mkdir -p ${PREVIEW_DIR}`,
    // Truncate rather than append: the log is the account of THIS launch, and
    // a reader handed the previous attempt's failure would chase a fixed bug.
    `: > ${PREVIEW_LOG}`,
    ...exports.length > 0 ? [exports] : [],
    // < /dev/null detaches stdin; both output streams go to the log. Without
    // all three the exec channel stays open for as long as the server runs.
    // The log path stays relative to the run directory while the command runs
    // in its checkout, so a dev server's own files never land in a git tree.
    `nohup sh -c ${shellQuote(request.directory === undefined
      ? request.command
      : `cd ${shellQuote(request.directory)} && ${request.command}`)} < /dev/null >> ${PREVIEW_LOG} 2>&1 &`,
    'preview_pid=$!',
    `printf '%s\\n' "$preview_pid" > ${PREVIEW_PID}`,
    // Give the command a moment to fail outright (a missing binary, a syntax
    // error) so an immediate death is reported as a launch failure here rather
    // than as an unreachable port thirty seconds later.
    'sleep 1',
    'if ! kill -0 "$preview_pid" 2>/dev/null; then',
    '  echo "preview command exited immediately" >&2',
    `  cat ${PREVIEW_LOG} >&2 || true`,
    '  exit 1',
    'fi',
    'printf \'%s\\n\' "$preview_pid"',
  ].join('\n')
}

/**
 * Compose the stop script.
 *
 * Best-effort by design and always exits zero: a preview whose process is
 * already gone is stopped, and reporting that as a failure would leave a
 * session no one can clear.
 *
 * @param workdir - absolute path of the run's checkout on the sandbox.
 * @returns the script text.
 */
export function stopScript(workdir: string): string {
  return [
    `cd ${shellQuote(workdir)} || exit 0`,
    `if [ -f ${PREVIEW_PID} ]; then`,
    `  preview_pid=$(cat ${PREVIEW_PID} 2>/dev/null || true)`,
    '  if [ -n "$preview_pid" ]; then',
    // Children first: killing the shell before its child orphans the process
    // that actually holds the port, and it is then reparented and unkillable
    // by pid file.
    '    pkill -TERM -P "$preview_pid" 2>/dev/null || true',
    '    kill -TERM "$preview_pid" 2>/dev/null || true',
    '    sleep 1',
    '    pkill -KILL -P "$preview_pid" 2>/dev/null || true',
    '    kill -KILL "$preview_pid" 2>/dev/null || true',
    '  fi',
    `  rm -f ${PREVIEW_PID}`,
    'fi',
    'exit 0',
  ].join('\n')
}

/**
 * Compose the script that reads the tail of a preview's log.
 * @param workdir - absolute path of the run's checkout on the sandbox.
 * @param maxBytes - ceiling on what is returned; the newest bytes win.
 * @returns the script text, printing the tail on stdout and nothing on stderr.
 */
export function logScript(workdir: string, maxBytes: number): string {
  return [
    `cd ${shellQuote(workdir)} 2>/dev/null || exit 0`,
    `[ -f ${PREVIEW_LOG} ] || exit 0`,
    `tail -c ${String(maxBytes)} ${PREVIEW_LOG} 2>/dev/null || true`,
  ].join('\n')
}

/**
 * Compose the script that reports whether a recorded pid is still alive.
 * @param workdir - absolute path of the run's checkout on the sandbox.
 * @returns the script text, printing `alive` or `dead` on stdout.
 */
export function livenessScript(workdir: string): string {
  return [
    `cd ${shellQuote(workdir)} 2>/dev/null || { echo dead; exit 0; }`,
    `preview_pid=$(cat ${PREVIEW_PID} 2>/dev/null || true)`,
    '[ -n "$preview_pid" ] || { echo dead; exit 0; }',
    'if kill -0 "$preview_pid" 2>/dev/null; then echo alive; else echo dead; fi',
  ].join('\n')
}
