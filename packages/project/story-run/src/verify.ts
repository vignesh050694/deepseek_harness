/**
 * Machine checks a run runs against its own work before anyone reads it.
 *
 * The pipeline used to go straight from a commit to two agents reading a
 * DIFF. Nothing compiled the change, installed it, or loaded it, so a run
 * could — and did — publish a pull request whose project did not build, whose
 * lockfile could not be installed, and whose main screen rendered nothing. Two
 * reviewers read that diff and neither caught any of it, because none of it is
 * visible in a diff.
 *
 * Two checks close that, and they catch different classes:
 *
 * **The build check** runs the project's own install and build. It catches
 * what a compiler catches: a brace, an import path, a type. A clean install is
 * part of it deliberately — an incrementally-grown `node_modules` hides a
 * lockfile that no fresh clone can reproduce.
 *
 * **The runtime check** starts the dev server, loads one URL in a headless
 * browser, and reads the console. It catches what compiles and still does not
 * work: a component that throws on construction and leaves an empty page. That
 * failure is invisible to both the compiler and the diff, and the dev server's
 * own log says "bundle generation complete" while it happens.
 *
 * Everything here is a pure string composed from facts, so what a machine is
 * asked to run is testable without a machine — and, unlike the last shell this
 * package grew, the tests are expected to RUN the rendered script rather than
 * assert on its text, because a text assertion cannot catch a syntax error.
 *
 * @module @deepseek-ai/dsh-story-run/src/verify
 */

import { shellQuote } from '@deepseek-ai/dsh-remote-host'
import type { StoryRunCheck } from './types.ts'

/** Marker the scripts print so their verdict is read, never inferred. */
export const CHECK_PREFIX = 'dsh-check:'

/** What one check concluded. */
export type CheckVerdict = 'passed' | 'failed' | 'skipped'

/** What a checkout says about how to build and run it. */
export interface VerifyFacts {
  /** `package.json` script names present. */
  readonly scripts: readonly string[]
  /** Dependency names declared, runtime and dev alike. */
  readonly dependencies: readonly string[]
  /** Whether an npm lockfile is committed, which decides `ci` against `install`. */
  readonly hasNpmLock: boolean
}

/** One command a check runs, and what it is for. */
export interface CheckCommand {
  /** The shell to run, `{{port}}` already substituted where it applies. */
  readonly command: string
  /** Why this command was chosen, for the operator reading a failed check. */
  readonly evidence: string
}

/** A runtime check's command and the address it should answer on. */
export interface RuntimeCheckCommand extends CheckCommand {
  /** Loopback port the dev server binds. */
  readonly port: number
  /** Path to load, always rooted. */
  readonly path: string
}

/** Port the runtime check uses unless a rule names another. */
export const DEFAULT_CHECK_PORT = 4321

/**
 * Read the facts a detection needs out of a `package.json`.
 *
 * Total: an absent, empty or malformed manifest yields empty facts rather than
 * raising, because a checkout this cannot read is one to skip the check on,
 * not one to fail the run over.
 *
 * @param manifest - the raw `package.json` text, if the checkout had one.
 * @param lockfileListing - names found at the checkout root.
 * @returns what the detectors below read.
 */
export function verifyFactsFrom(
  manifest: string | undefined,
  lockfileListing: readonly string[] = [],
): VerifyFacts {
  const hasNpmLock = lockfileListing.includes('package-lock.json')
  if (manifest === undefined || manifest.trim().length === 0) {
    return { scripts: [], dependencies: [], hasNpmLock }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(manifest)
  } catch {
    return { scripts: [], dependencies: [], hasNpmLock }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { scripts: [], dependencies: [], hasNpmLock }
  }
  const record = parsed as Record<string, unknown>
  const names = (key: string): string[] => {
    const block = record[key]
    if (typeof block !== 'object' || block === null || Array.isArray(block)) return []
    return Object.keys(block)
  }
  const scripts = names('scripts').filter((name) => {
    const block = record['scripts'] as Record<string, unknown>
    return typeof block[name] === 'string'
  })
  return {
    scripts,
    dependencies: [...names('dependencies'), ...names('devDependencies')].sort(),
    hasNpmLock,
  }
}

/** Whether a script name is present. */
function hasScript(facts: VerifyFacts, name: string): boolean {
  return facts.scripts.includes(name)
}

/**
 * The command that installs and builds this checkout.
 *
 * `npm ci` when a lockfile is committed, because that is the command a fresh
 * clone runs and the one that fails on a lockfile nobody can reproduce —
 * which is exactly the defect this check exists to surface. `npm install`
 * otherwise, since `ci` refuses without a lockfile.
 *
 * @param facts - what the checkout declares.
 * @returns the command and why, or nothing when the checkout has no build.
 */
export function detectVerifyCommand(facts: VerifyFacts): CheckCommand | undefined {
  if (!hasScript(facts, 'build')) return undefined
  const install = facts.hasNpmLock
    ? 'npm ci --no-audit --no-fund'
    : 'npm install --no-audit --no-fund'
  return {
    command: `${install} && npm run build`,
    evidence: facts.hasNpmLock
      ? 'package-lock.json is committed, so the check installs the way a fresh clone does'
      : 'no lockfile is committed, so the check resolves dependencies as npm would',
  }
}

/** One runtime rule: what claims a checkout, and what it proposes. */
interface RuntimeRule {
  readonly claims: (facts: VerifyFacts) => boolean
  readonly propose: (facts: VerifyFacts) => RuntimeCheckCommand
}

/** The first present script from an ordered preference list, `''` when none. */
function firstScript(facts: VerifyFacts, names: readonly string[]): string {
  return names.find(name => facts.scripts.includes(name)) ?? ''
}

/**
 * Rules for starting the app, most specific first.
 *
 * Deliberately narrower than the table `dsh-story-preview` keeps for the
 * operator-facing proposal: that one carries evidence and a confidence a
 * person reads before accepting it, and it may propose a command whose port is
 * a guess. This one may not — a check that loads the wrong port reports a
 * failure the change did not cause — so a framework it cannot pin the port on
 * is left unclaimed and the check skips.
 *
 * The duplication is deliberate and one-directional: `story-preview` already
 * depends on this package, so the shared knowledge cannot live there.
 */
const RUNTIME_RULES: readonly RuntimeRule[] = [
  {
    // Angular: `ng serve` reads neither a PORT variable nor --strictPort.
    claims: facts => facts.dependencies.includes('@angular/core')
      && firstScript(facts, ['start', 'serve', 'dev']).length > 0,
    propose: (facts) => {
      const script = firstScript(facts, ['start', 'serve', 'dev'])
      return {
        command: `npm run ${script} -- --host 127.0.0.1 --port {{port}}`,
        port: DEFAULT_CHECK_PORT,
        path: '/',
        evidence: `@angular/core and a "${script}" script`,
      }
    },
  },
  {
    // Vite: --strictPort matters, or it walks to the next free port and the
    // check loads nothing.
    claims: facts => facts.dependencies.includes('vite')
      && firstScript(facts, ['dev', 'start']).length > 0,
    propose: (facts) => {
      const script = firstScript(facts, ['dev', 'start'])
      return {
        command: `npm run ${script} -- --host 127.0.0.1 --port {{port}} --strictPort`,
        port: DEFAULT_CHECK_PORT,
        path: '/',
        evidence: `vite and a "${script}" script`,
      }
    },
  },
  {
    // Next: -H/-p, and the script is conventionally `dev`.
    claims: facts => facts.dependencies.includes('next') && hasScript(facts, 'dev'),
    propose: () => ({
      command: 'npm run dev -- -H 127.0.0.1 -p {{port}}',
      port: DEFAULT_CHECK_PORT,
      path: '/',
      evidence: 'next and a "dev" script',
    }),
  },
]

/**
 * The command that starts this checkout for the runtime check.
 * @param facts - what the checkout declares.
 * @returns the command, port and path, or nothing when no rule can pin a port.
 */
export function detectRuntimeCheck(facts: VerifyFacts): RuntimeCheckCommand | undefined {
  const rule = RUNTIME_RULES.find(candidate => candidate.claims(facts))
  return rule?.propose(facts)
}

/** Substitute the port placeholder a runtime command carries. */
export function renderCheckCommand(template: string, port: number): string {
  return template.replaceAll('{{port}}', String(port))
}

/**
 * Compose the build check.
 *
 * Runs under the caller's own deadline rather than a `timeout` binary, because
 * a sandbox is not guaranteed to have one and a check that fails for a missing
 * coreutil blames the change for the machine.
 *
 * @param workdir - the checkout to build.
 * @param command - the install-and-build command.
 * @returns the script, printing a `dsh-check:` verdict as its last line.
 */
export function buildCheckScript(workdir: string, command: string): string {
  return [
    `cd ${shellQuote(workdir)} || { printf '%s skipped no-checkout\\n' ${shellQuote(CHECK_PREFIX)}; exit 0; }`,
    `if ! sh -c ${shellQuote(command)}; then printf '%s failed\\n' ${shellQuote(CHECK_PREFIX)}; exit 0; fi`,
    `printf '%s passed\\n' ${shellQuote(CHECK_PREFIX)}`,
  ].join('\n')
}

/** What {@link runtimeCheckScript} needs to load one page. */
export interface RuntimeProbeRequest {
  /** The checkout the dev server runs in. */
  readonly workdir: string
  /** The dev command, port already substituted. */
  readonly command: string
  /** Loopback port to wait for and load. */
  readonly port: number
  /** Path to load, rooted. */
  readonly path: string
  /** How long to wait for the port to accept before giving up. */
  readonly waitSeconds: number
}

/** Browser binaries to try, in the order a Debian-family sandbox tends to have them. */
export const BROWSER_CANDIDATES: readonly string[] = [
  'google-chrome',
  'google-chrome-stable',
  'chromium',
  'chromium-browser',
]

/**
 * Compose the runtime check: start the app, load one page, read the console.
 *
 * Skips rather than fails on a machine with no browser. A missing binary is
 * not evidence the change is broken, and a check that reported one would make
 * every run on such a sandbox unpublishable — the same rule the port probes in
 * `dsh-story-preview` follow.
 *
 * The dev server is always killed, tree first: it is a shell that spawned the
 * real server, and killing only the recorded pid orphans the child holding the
 * port, so the next run's check finds it occupied and blames the wrong change.
 *
 * @param request - the checkout, command and address to probe.
 * @returns the script, printing a `dsh-check:` verdict then any console errors.
 */
export function runtimeCheckScript(request: RuntimeProbeRequest): string {
  const dir = shellQuote(request.workdir)
  const port = String(Math.trunc(request.port))
  const wait = String(Math.trunc(request.waitSeconds))
  const url = shellQuote(`http://127.0.0.1:${port}${request.path}`)
  const candidates = BROWSER_CANDIDATES.map(name => shellQuote(name)).join(' ')

  return [
    `cd ${dir} || { printf '%s skipped no-checkout\\n' ${shellQuote(CHECK_PREFIX)}; exit 0; }`,
    'dsh_browser=""',
    `for dsh_candidate in ${candidates}; do`,
    '  if command -v "$dsh_candidate" >/dev/null 2>&1; then dsh_browser="$dsh_candidate"; break; fi',
    'done',
    `if [ -z "$dsh_browser" ]; then printf '%s skipped no-browser\\n' ${shellQuote(CHECK_PREFIX)}; exit 0; fi`,
    'mkdir -p .dsh',
    ': > .dsh/runtime-server.log',
    // Detached from this channel, or the exec never returns while the server runs.
    `nohup sh -c ${shellQuote(request.command)} < /dev/null >> .dsh/runtime-server.log 2>&1 &`,
    'dsh_server=$!',
    'dsh_ready=0',
    'dsh_waited=0',
    `while [ "$dsh_waited" -lt ${wait} ]; do`,
    '  if command -v curl >/dev/null 2>&1; then',
    `    if curl -s -o /dev/null "http://127.0.0.1:${port}/"; then dsh_ready=1; break; fi`,
    '  elif command -v wget >/dev/null 2>&1; then',
    `    if wget -q -O /dev/null "http://127.0.0.1:${port}/"; then dsh_ready=1; break; fi`,
    '  else',
    // No way to ask, so give the server the whole budget and let the browser
    // be the judge of whether anything is listening.
    '    dsh_ready=2; break',
    '  fi',
    '  dsh_waited=$((dsh_waited + 1))',
    '  sleep 1',
    'done',
    'if [ "$dsh_ready" = "0" ]; then',
    '  pkill -TERM -P "$dsh_server" 2>/dev/null || true',
    '  kill -TERM "$dsh_server" 2>/dev/null || true',
    `  printf '%s failed no-listener\\n' ${shellQuote(CHECK_PREFIX)}`,
    '  tail -c 4000 .dsh/runtime-server.log',
    '  exit 0',
    'fi',
    '"$dsh_browser" --headless=new --disable-gpu --no-sandbox --hide-scrollbars'
      + ' --enable-logging=stderr --log-level=0 --virtual-time-budget=15000'
      + ` --dump-dom ${url} > .dsh/runtime-dom.html 2> .dsh/runtime-console.log || true`,
    'pkill -TERM -P "$dsh_server" 2>/dev/null || true',
    'kill -TERM "$dsh_server" 2>/dev/null || true',
    'sleep 1',
    'pkill -KILL -P "$dsh_server" 2>/dev/null || true',
    'kill -KILL "$dsh_server" 2>/dev/null || true',
    // Chrome writes page console messages to stderr as CONSOLE lines. Only the
    // error-shaped ones matter; everything else is the app talking.
    'dsh_errors=$(grep -E "CONSOLE" .dsh/runtime-console.log 2>/dev/null'
      + ' | grep -E "ERROR|Uncaught|NG0[0-9]+" | head -20 || true)',
    'if [ -n "$dsh_errors" ]; then',
    `  printf '%s failed console\\n' ${shellQuote(CHECK_PREFIX)}`,
    '  printf \'%s\\n\' "$dsh_errors"',
    '  exit 0',
    'fi',
    `printf '%s passed\\n' ${shellQuote(CHECK_PREFIX)}`,
    // Reported on a pass too: a page that renders almost nothing is worth a
    // reviewer's eye even when it logged no error.
    'printf \'rendered-bytes: %s\\n\' "$(wc -c < .dsh/runtime-dom.html 2>/dev/null || echo 0)"',
  ].join('\n')
}

/**
 * Read a check script's verdict off its output.
 * @param stdout - everything the script printed.
 * @returns the verdict, and the reason token when it carried one.
 */
export function readCheckVerdict(stdout: string): { verdict: CheckVerdict; reason?: string } {
  const line = stdout.split('\n').find(candidate => candidate.startsWith(CHECK_PREFIX))
  if (line === undefined) return { verdict: 'failed', reason: 'no-verdict' }
  const [, verdict, reason] = line.trim().split(/\s+/)
  const known: readonly string[] = ['passed', 'failed', 'skipped']
  if (verdict === undefined || !known.includes(verdict)) return { verdict: 'failed', reason: 'no-verdict' }
  return {
    verdict: verdict as CheckVerdict,
    ...reason === undefined ? {} : { reason },
  }
}

/**
 * The checks from the most recent round, empty when none have run.
 *
 * Rounds matter because a run reaches the coding phase for two different
 * reasons — a failed check, or a review finding — and only the newest round
 * says which. Reading every check ever recorded would re-send a failure that a
 * later round already cleared, or one the pass ceiling deliberately gave up on.
 *
 * @param checks - every check recorded on the run, in order.
 * @returns the checks sharing the highest pass number.
 */
export function latestCheckRound(checks: readonly StoryRunCheck[]): readonly StoryRunCheck[] {
  if (checks.length === 0) return []
  const highest = checks.reduce((top, check) => Math.max(top, check.pass), 0)
  return checks.filter(check => check.pass === highest)
}

/**
 * The round number the next set of checks belongs to.
 * @param checks - every check recorded on the run.
 * @returns 1 when none have run, otherwise one past the highest round.
 */
export function nextCheckPass(checks: readonly StoryRunCheck[]): number {
  const round = latestCheckRound(checks)
  return round.length === 0 ? 1 : (round[0]?.pass ?? 0) + 1
}
