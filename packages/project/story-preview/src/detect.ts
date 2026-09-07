/**
 * Proposing a dev command from what a checkout contains.
 *
 * Detection PROPOSES and never starts: every function here is pure over
 * {@link PreviewCheckoutFacts}, so what a sandbox would be asked to run is
 * decided — and tested — without a machine. The service reads the facts off
 * the checkout, calls this, and shows the proposal to a person.
 *
 * The order of the rules is the order of specificity, not popularity: a
 * repository that is both a Django project and an npm workspace is a Django
 * project whose npm scripts build assets, and previewing it means running
 * Django. A rule claims a repository only when it can also name the port,
 * because a preview whose port is a guess is a preview that silently shows
 * nothing.
 *
 * @module @deepseek-ai/dsh-story-preview/src/detect
 */

import type { DetectedPreviewCommand, PreviewCheckoutFacts } from './types.ts'

/** The port a proposal falls back to when nothing in the checkout names one. */
export const DEFAULT_PREVIEW_PORT = 5173

/** The token a command carries where the resolved port belongs. */
export const PORT_PLACEHOLDER = '{{port}}'

/**
 * Substitute the placeholders a command template may carry.
 * @param template - the command, possibly containing `{{port}}`.
 * @param port - the loopback port the command must bind.
 * @returns the command with every placeholder replaced.
 */
export function renderCommand(template: string, port: number): string {
  return template.replaceAll(PORT_PLACEHOLDER, String(port))
}

/**
 * Whether this service may move a command's port to dodge a collision.
 *
 * Two things have to be true, and the second is the one that bites. A port a
 * person pinned is theirs to keep. And a command with no `{{port}}` in it names
 * its port in its own text: choosing a different one would point the tunnel at
 * a port the server was never told to bind, which is a preview that starts,
 * reports itself healthy, and serves nothing.
 *
 * That case is reached by an ordinary path, not a strange one — a surface that
 * shows the last RENDERED command for editing hands it straight back with the
 * placeholder already substituted, so the second launch silently has a hard
 * port where the first had a template.
 *
 * @param template - the command as it will be rendered.
 * @param pinned - whether a person named the port explicitly.
 * @returns whether a free-port search may replace the resolved port.
 */
export function portIsMovable(template: string, pinned: boolean): boolean {
  return !pinned && template.includes(PORT_PLACEHOLDER)
}

/**
 * The patterns that reveal the port a command names in its own text, in
 * descending order of how firmly each states one. An explicit flag is an
 * answer; a bind address carries the port beside the host it belongs to; a
 * `PORT=` prefix is only the convention this pipeline writes.
 *
 * Anchored on whitespace at both ends so a number is read whole: without the
 * trailing guard `--port 5173` matches inside `--port 51730`, and the tunnel
 * then waits on a port a digit away from the one that is listening.
 */
const PORT_PATTERNS: readonly RegExp[] = [
  /(?:^|\s)--port[=\s]\s*(\d{1,5})(?=\s|$)/g,
  /(?:^|\s)-p[=\s]\s*(\d{1,5})(?=\s|$)/g,
  /(?:^|\s)(?:\d{1,3}(?:\.\d{1,3}){3}|localhost):(\d{1,5})(?=\s|$)/g,
  /(?:^|\s)PORT=(\d{1,5})(?=\s|$)/g,
]

/**
 * The port a command binds according to its own text.
 *
 * Exists because the port this service waits on and the port the dev server
 * actually binds are two different numbers the moment a command stops carrying
 * {@link PORT_PLACEHOLDER}. The service would otherwise fall back to a default
 * nobody chose, probe it, find it free — free because nothing is there — and
 * then wait out the whole readiness deadline on a port the command was never
 * told to bind, reporting a dead server when the server is alive on a port next
 * door.
 *
 * A command still carrying the placeholder names no port yet: the resolved one
 * is about to be substituted in, and reading a number out of it now would read
 * the wrong thing.
 *
 * The LAST match of the strongest pattern present wins. Preview commands are
 * routinely compound — a fetch, a checkout, an install, and then the server —
 * and it is the final stanza that starts the thing being previewed.
 *
 * @param template - the command as it will be rendered.
 * @returns the port the command names, or `undefined` when it names none.
 */
export function portInCommand(template: string): number | undefined {
  if (template.includes(PORT_PLACEHOLDER)) return undefined
  for (const pattern of PORT_PATTERNS) {
    const matches = [...template.matchAll(pattern)]
    const last = matches.at(-1)?.[1]
    if (last === undefined) continue
    const port = Number.parseInt(last, 10)
    if (Number.isInteger(port) && port >= 1 && port <= 65_535) return port
  }
  return undefined
}

/** One detection rule: a predicate over the facts, and the command it proposes. */
interface Rule {
  /** Whether this rule claims the checkout. */
  readonly claims: (facts: PreviewCheckoutFacts) => boolean
  /** The proposal this rule makes for a checkout it claimed. */
  readonly propose: (facts: PreviewCheckoutFacts) => DetectedPreviewCommand
}

/** Whether a dependency is declared, matched on the exact package name. */
function has(facts: PreviewCheckoutFacts, dependency: string): boolean {
  return facts.dependencies.includes(dependency)
}

/** Whether a root entry exists, compared as the filesystem stores it. */
function entry(facts: PreviewCheckoutFacts, name: string): boolean {
  return facts.entries.includes(name)
}

/**
 * The `<package>/main.py` or `<package>/__main__.py` a Python module entry lives
 * at, when the listing found one.
 *
 * A root listing cannot see it and no manifest names it, so the listing carries
 * these two names from one level down for this reader alone. The first match
 * wins on the listing's own order; a checkout with two module entries is a
 * choice the operator makes, not one to guess at.
 * Answers the empty string rather than `undefined` so the rule can both claim
 * and propose from one total function, with no unreachable fallback between
 * them.
 * @param facts - what the checkout contains.
 * @returns the entry path, or the empty string when the listing found none.
 */
export function moduleEntryOf(facts: PreviewCheckoutFacts): string {
  return facts.entries.find(name => name.endsWith('/main.py') || name.endsWith('/__main__.py')) ?? ''
}

/**
 * The first script name present from an ordered preference list.
 *
 * Total, like {@link moduleEntryOf}: the empty string when none is present, so
 * a rule that claims on a script can name it again in its proposal without an
 * unreachable fallback standing between the two.
 * @param facts - what the checkout contains.
 * @param names - script names in preference order.
 * @returns the first present name, or the empty string when none is.
 */
function firstScript(facts: PreviewCheckoutFacts, names: readonly string[]): string {
  return names.find(name => facts.scripts[name] !== undefined) ?? ''
}

/**
 * The rules, most specific first.
 *
 * Each binds the server to `127.0.0.1` explicitly rather than accepting a
 * framework default: several of these bind `0.0.0.0` when left alone, which
 * would publish a run's in-progress code to every machine that can reach the
 * sandbox. The tunnel needs no routable bind, and this domain offers none.
 */
const RULES: readonly Rule[] = [
  {
    // Django: manage.py is definitive, and runserver takes addr:port directly.
    claims: facts => entry(facts, 'manage.py'),
    propose: () => ({
      command: 'python manage.py runserver 127.0.0.1:{{port}}',
      remotePort: 8000,
      evidence: 'manage.py at the repository root (Django)',
      confidence: 'high',
    }),
  },
  {
    // Angular: `ng serve` reads NEITHER a PORT variable nor --strictPort. It
    // takes --host and --port after the `--` split and nothing else, so an
    // Angular checkout left to the generic script rule below gets `PORT=<n> npm
    // run start`, silently ignores it, binds its own 4200, and the tunnel then
    // waits on a port nothing is listening to — a failure that looks like a
    // dead server rather than a wrong flag.
    //
    // Ahead of Vite because Angular's own builder runs Vite underneath: a
    // project that also declares `vite` directly is still an Angular project,
    // and --strictPort would abort the very server it is meant to pin.
    //
    // NG_FORCE_TTY=false because `ng serve` PROMPTS on a taken port ("Would
    // you like to use a different port?"). A launched preview has no stdin, so
    // the prompt reads EOF and the CLI dies with an unhandled exception after
    // writing its cursor-control escapes into the log a person then has to
    // read. Forcing non-interactive turns that into the one line that says
    // what is actually wrong.
    claims: facts => has(facts, '@angular/core') && firstScript(facts, ['start', 'serve', 'dev']).length > 0,
    propose: (facts) => {
      const script = firstScript(facts, ['start', 'serve', 'dev'])
      return {
        command: `NG_FORCE_TTY=false npm run ${script} -- --host 127.0.0.1 --port {{port}}`,
        remotePort: DEFAULT_PREVIEW_PORT,
        evidence: `@angular/core dependency and a "${script}" script in package.json`,
        confidence: 'high',
      }
    },
  },
  {
    // Vite: --host/--port/--strictPort are honoured after the `--` split.
    // strictPort matters most: without it Vite silently walks to the next free
    // port and the tunnel lands on nothing.
    claims: facts => has(facts, 'vite') && firstScript(facts, ['dev', 'start']).length > 0,
    propose: (facts) => {
      const script = firstScript(facts, ['dev', 'start'])
      return {
        command: `npm run ${script} -- --host 127.0.0.1 --port {{port}} --strictPort`,
        remotePort: DEFAULT_PREVIEW_PORT,
        evidence: `vite dependency and a "${script}" script in package.json`,
        confidence: 'high',
      }
    },
  },
  {
    // Next: `next dev` takes -H/-p; the script name is conventionally `dev`.
    claims: facts => has(facts, 'next') && firstScript(facts, ['dev']).length > 0,
    propose: () => ({
      command: 'npm run dev -- -H 127.0.0.1 -p {{port}}',
      remotePort: 3000,
      evidence: 'next dependency and a "dev" script in package.json',
      confidence: 'high',
    }),
  },
  {
    // Flask: the app factory is conventional but the entry file name is not,
    // so this claims only the two names that are.
    claims: facts => entry(facts, 'app.py') || entry(facts, 'wsgi.py'),
    propose: facts => ({
      command: `flask --app ${entry(facts, 'app.py') ? 'app' : 'wsgi'} run --host 127.0.0.1 --port {{port}}`,
      remotePort: 5000,
      evidence: `${entry(facts, 'app.py') ? 'app.py' : 'wsgi.py'} at the repository root (Flask)`,
      confidence: 'low',
    }),
  },
  {
    // A dev script with no framework fingerprint: runnable, but the port is
    // whatever the script hard-codes, so this cannot promise the tunnel lands
    // on it. Offered at low confidence for a person to correct.
    claims: facts => firstScript(facts, ['dev', 'start', 'serve']).length > 0,
    propose: (facts) => {
      const script = firstScript(facts, ['dev', 'start', 'serve'])
      return {
        command: `PORT={{port}} npm run ${script}`,
        remotePort: DEFAULT_PREVIEW_PORT,
        evidence: `a "${script}" script in package.json, with no recognised framework`,
        confidence: 'low',
      }
    },
  },
  {
    // A Python package run as a module. Last because it is the weakest claim in
    // the set: it rests on a file name rather than a framework, and nothing in
    // the checkout says which environment variable the app reads its port from.
    // `PORT` is the convention this pipeline's own packets are written to, and
    // the low confidence is what tells the operator to check that before
    // starting rather than discovering it from a server on the wrong port.
    claims: facts => moduleEntryOf(facts).length > 0,
    propose: (facts) => {
      const found = moduleEntryOf(facts)
      const pkg = found.slice(0, found.indexOf('/'))
      const module = found.endsWith('/__main__.py') ? pkg : `${pkg}.main`
      return {
        command: `PORT={{port}} python3 -m ${module}`,
        remotePort: DEFAULT_PREVIEW_PORT,
        evidence: `${found}, run as a module`,
        confidence: 'low',
      }
    },
  },
]

/**
 * Propose the command that would preview this checkout.
 * @param facts - what the checkout contains.
 * @returns the proposal, or `undefined` when nothing in the checkout is runnable.
 */
export function detectPreviewCommand(facts: PreviewCheckoutFacts): DetectedPreviewCommand | undefined {
  return RULES.find(rule => rule.claims(facts))?.propose(facts)
}

/**
 * Read the facts detection needs out of a repository listing and a
 * `package.json` text.
 *
 * Split from the reading of those two so the parse is testable, and so a
 * malformed manifest degrades to "no scripts, no dependencies" instead of
 * failing a preview: a repository whose `package.json` does not parse can
 * still be the Django project this detector recognises.
 *
 * @param entries - repository-root entry names, plus any `<dir>/main.py` or
 * `<dir>/__main__.py` one level down, which the root listing cannot show and
 * the Python module rule needs.
 * @param packageJson - the raw `package.json` text, absent when there is none.
 * @returns the facts, with empty script and dependency sets when the manifest is unusable.
 */
export function checkoutFacts(
  entries: readonly string[],
  packageJson: string | undefined,
): PreviewCheckoutFacts {
  const bare: PreviewCheckoutFacts = { entries, scripts: {}, dependencies: [] }
  if (packageJson === undefined || packageJson.trim().length === 0) return bare

  let parsed: unknown
  try {
    parsed = JSON.parse(packageJson)
  } catch {
    return bare
  }
  if (typeof parsed !== 'object' || parsed === null) return bare

  const record = parsed as Record<string, unknown>
  const scripts: Record<string, string> = {}
  const rawScripts = record['scripts']
  if (typeof rawScripts === 'object' && rawScripts !== null) {
    for (const [key, value] of Object.entries(rawScripts as Record<string, unknown>)) {
      if (typeof value === 'string') scripts[key] = value
    }
  }

  const dependencies: string[] = []
  for (const field of ['dependencies', 'devDependencies'] as const) {
    const block = record[field]
    if (typeof block !== 'object' || block === null) continue
    dependencies.push(...Object.keys(block))
  }

  return { entries, scripts, dependencies }
}
