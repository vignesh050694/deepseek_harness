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
  // The whole tree, gathered BEFORE anything is signalled. The recorded pid is
  // a shell; the dev server is its grandchild or deeper — `sh -c` runs `npm run
  // start`, npm runs a shell of its own, and that shell runs the process that
  // holds the port. `pkill -P` reaches exactly one generation, so signalling by
  // parent kills the two shells and leaves the listening process reparented to
  // init: it holds the port against every later launch, and the pid file no
  // longer names anything that can be used to find it. Collecting descendants
  // first means the reparenting each kill causes cannot hide anyone.
  const walk = [
    '    preview_tree=$preview_pid',
    '    preview_frontier=$preview_pid',
    '    preview_depth=0',
    // Bounded: a process table reporting a parent cycle, or a server that
    // spawns as fast as it is killed, must not spin here forever.
    '    while [ -n "$preview_frontier" ] && [ "$preview_depth" -lt 16 ]; do',
    // Read with the shell itself rather than awk: this is one field comparison,
    // and every tool a script reaches for is another machine it can fail on.
    // `$preview_frontier` inside the substitution is still the PREVIOUS
    // generation, since the assignment lands only once the pipeline is done.
    '      preview_next=$(ps -eo pid=,ppid= 2>/dev/null | while read -r probe_pid probe_ppid; do',
    '        case " $preview_frontier " in *" $probe_ppid "*) printf "%s " "$probe_pid" ;; esac',
    '      done)',
    '      [ -n "$preview_next" ] || break',
    '      preview_frontier=$preview_next',
    '      preview_tree="$preview_tree $preview_frontier"',
    '      preview_depth=$((preview_depth + 1))',
    '    done',
    // Reversed, so the deepest process is signalled first. A parent still alive
    // when its child dies may replace it, and npm restarts what it supervises.
    // Assigned bare rather than to an empty pair of quotes: the loop below reads
    // it on its first pass, and a shell run with -u would abort on it unset.
    '    preview_order=',
    '    for preview_target in $preview_tree; do preview_order="$preview_target $preview_order"; done',
    '    for preview_target in $preview_order; do kill -TERM "$preview_target" 2>/dev/null || true; done',
    '    sleep 1',
    '    for preview_target in $preview_order; do kill -KILL "$preview_target" 2>/dev/null || true; done',
  ]

  return [
    `cd ${shellQuote(workdir)} || exit 0`,
    `if [ -f ${PREVIEW_PID} ]; then`,
    `  preview_pid=$(cat ${PREVIEW_PID} 2>/dev/null || true)`,
    '  if [ -n "$preview_pid" ]; then',
    // Probed as the exact invocation rather than with `command -v`: busybox ps
    // is present on machines whose build rejects `-eo`, and a ps that runs but
    // prints nothing usable would collect an empty tree and report a stop that
    // left the server running.
    '    if ps -eo pid=,ppid= >/dev/null 2>&1; then',
    ...walk,
    '    else',
    // No readable process table: one generation is all that is reachable.
    // Children first, since killing the shell first orphans the child that
    // holds the port, and it is then unkillable by pid file.
    '      pkill -TERM -P "$preview_pid" 2>/dev/null || true',
    '      kill -TERM "$preview_pid" 2>/dev/null || true',
    '      sleep 1',
    '      pkill -KILL -P "$preview_pid" 2>/dev/null || true',
    '      kill -KILL "$preview_pid" 2>/dev/null || true',
    '    fi',
    '  fi',
    `  rm -f ${PREVIEW_PID}`,
    'fi',
    'exit 0',
  ].join('\n')
}


/**
 * Compose the script that reclaims a port still held by THIS run's own
 * leftover dev server.
 *
 * {@link stopScript} can only kill what the pid file names, and the pid file
 * names one launch: the last one. A server orphaned by an earlier launch — a
 * harness killed mid-run, or a stop that reached only the first generation
 * before that was fixed — is then unreachable forever. It keeps its port, and
 * every later preview of the same run is refused on a port that its OWN
 * previous self is sitting on, with no way left to ask it to stop.
 *
 * Ownership is decided by the holder's working directory, not by the port. A
 * dev server whose cwd is inside this run's own directory was started by this
 * run and by nothing else, and this run is at that moment asking to start
 * another — so it is reaped. Anything else is left strictly alone: another
 * run's preview on the same sandbox, or an unrelated service, is exactly the
 * thing the caller must refuse on rather than silently take over, since
 * tunnelling to it would show an operator a different story's application as
 * though it were this one.
 *
 * Every way of asking can be absent — no `ss`, no `lsof`, no `/proc` — and each
 * absence answers "not mine" rather than "kill it". Reclaiming is a repair, and
 * a repair that guesses is worse than the fault.
 *
 * @param workdir - absolute path of the run's own directory on the sandbox.
 * @param port - the loopback port to reclaim.
 * @returns the script text, printing `reclaimed`, `foreign`, or `none` on stdout.
 */
export function reclaimPortScript(workdir: string, port: number): string {
  return [
    `reclaim_root=${shellQuote(workdir)}`,
    `reclaim_port=${shellQuote(String(port))}`,
    'reclaim_pids=',
    // `ss -p` names the holder inline; grep for the field rather than parsing
    // the socket line, whose columns differ between builds.
    'if command -v ss >/dev/null 2>&1; then',
    '  reclaim_pids=$(ss -ltnpH "sport = :$reclaim_port" 2>/dev/null | grep -o "pid=[0-9]*" | cut -d= -f2)',
    'fi',
    'if [ -z "$reclaim_pids" ] && command -v lsof >/dev/null 2>&1; then',
    '  reclaim_pids=$(lsof -t -i "TCP:$reclaim_port" -s TCP:LISTEN 2>/dev/null)',
    'fi',
    'if [ -z "$reclaim_pids" ]; then echo none; exit 0; fi',
    'reclaim_mine=',
    'reclaim_foreign=',
    'for reclaim_pid in $reclaim_pids; do',
    // An unreadable cwd is not evidence of ownership, so it counts as foreign.
    '  reclaim_cwd=$(readlink "/proc/$reclaim_pid/cwd" 2>/dev/null || true)',
    '  case "$reclaim_cwd" in',
    // The quoted halves are literal, so a path holding a glob character cannot
    // widen the match; only the trailing /* is a pattern.
    '    "$reclaim_root"|"$reclaim_root"/*)',
    '      kill -TERM "$reclaim_pid" 2>/dev/null || true',
    '      reclaim_mine="$reclaim_mine $reclaim_pid"',
    '      ;;',
    '    *)',
    '      reclaim_foreign=yes',
    '      ;;',
    '  esac',
    'done',
    'if [ -z "$reclaim_mine" ]; then',
    '  if [ -n "$reclaim_foreign" ]; then echo foreign; else echo none; fi',
    '  exit 0',
    'fi',
    'sleep 1',
    'for reclaim_pid in $reclaim_mine; do kill -KILL "$reclaim_pid" 2>/dev/null || true; done',
    'echo reclaimed',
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
 * Compose the script that reports whether anything is already listening on the
 * port a preview is about to bind.
 *
 * This exists because the preview port is chosen per DEPLOYMENT while the
 * cleanup before a launch is per RUN: `stopScript` can only kill what the pid
 * file in *this* run's directory names. Two runs on one sandbox are therefore
 * handed the same port, and a dev server another run left behind keeps it. The
 * tunnel would then connect happily, and the operator would be shown a
 * different story's application with nothing to say it was the wrong one —
 * which is worse than any error, because it looks like it worked.
 *
 * Answers `unknown` rather than guessing when the machine has no tool to ask
 * with. A missing `ss` is not evidence that a port is free, and it is not a
 * reason to refuse a preview either; the caller proceeds, as it did before this
 * check existed.
 *
 * @param port - the loopback port the command is about to bind.
 * @returns the script text, printing `busy`, `free`, or `unknown` on stdout.
 */
export function portProbeScript(port: number): string {
  const value = shellQuote(String(port))
  return [
    `probe_port=${value}`,
    'if command -v ss >/dev/null 2>&1; then',
    '  if ss -ltnH "sport = :$probe_port" 2>/dev/null | grep -q .; then echo busy; else echo free; fi',
    'elif command -v netstat >/dev/null 2>&1; then',
    // The address column ends at the port, so anchor on the separator before it
    // and the whitespace after: `:5173 ` must not match `:51730 ` or `:15173 `.
    '  if netstat -ltn 2>/dev/null | grep -qE "[:.]${probe_port}[[:space:]]"; then echo busy; else echo free; fi',
    'else',
    '  echo unknown',
    'fi',
  ].join('\n')
}

/**
 * Compose the script that finds the first free port at or above a base.
 *
 * Used when the port was NOT pinned by a person — it came from a detection
 * proposal or from this package's own default — in which case the exact number
 * carries no intent and moving it costs nothing. A pinned port is never moved:
 * an operator who typed one is answering a question about their application,
 * and quietly serving somewhere else would make that answer a lie.
 *
 * Prints the port it settled on, `none` when the whole span is occupied, or the
 * base unchanged when the machine has no tool to ask with — the same
 * "absence of evidence is not evidence" rule {@link portProbeScript} follows.
 *
 * @param base - the first port to consider.
 * @param span - how many consecutive ports to try before giving up.
 * @returns the script text, printing one port number or `none` on stdout.
 */
export function freePortScript(base: number, span: number): string {
  // Bare integers, deliberately NOT shell-quoted. `$(( … ))` is arithmetic
  // context, where a quoted operand is a syntax error and not a safer literal:
  // `$((probe_port + '64'))` aborts the assignment, leaves `probe_end` unset,
  // and the comparison below then fails every time — so the loop never runs and
  // a sandbox with sixty free ports reports none. Truncated here so nothing but
  // digits can reach the shell.
  const first = Math.trunc(base)
  const end = first + Math.trunc(span)
  return [
    `probe_port=${String(first)}`,
    `probe_end=${String(end)}`,
    'if command -v ss >/dev/null 2>&1; then probe_tool=ss',
    'elif command -v netstat >/dev/null 2>&1; then probe_tool=netstat',
    // No tool, no evidence: hand back what was asked for and let the launch
    // proceed exactly as it did before this search existed.
    'else printf \'%s\\n\' "$probe_port"; exit 0; fi',
    'while [ "$probe_port" -lt "$probe_end" ]; do',
    '  if [ "$probe_tool" = ss ]; then',
    '    ss -ltnH "sport = :$probe_port" 2>/dev/null | grep -q . || { printf \'%s\\n\' "$probe_port"; exit 0; }',
    '  else',
    '    netstat -ltn 2>/dev/null | grep -qE "[:.]${probe_port}[[:space:]]" || { printf \'%s\\n\' "$probe_port"; exit 0; }',
    '  fi',
    '  probe_port=$((probe_port + 1))',
    'done',
    'printf \'none\\n\'',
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
