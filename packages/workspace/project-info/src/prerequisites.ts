/**
 * Environment requirements: which tools a project needs, what version it asks
 * for, and how that compares against the machine the commands will run on.
 *
 * The constraint grammar recognized here is the intersection of what the
 * manifests actually write — `>=`, `>`, `<=`, `<`, `^`, `~`, PEP 440's `~=`,
 * `||` alternatives, and comma- or space-separated conjunctions. No single
 * published range library spans both npm's `^22.19 || >=24` and Python's
 * `>=3.11,<4`, so the subset is owned here and stated rather than approximated
 * by translating one ecosystem into the other. A constraint outside the subset
 * leaves the comparison unmade instead of guessing at it.
 * @module @deepseek-ai/dsh-project-info/prerequisites
 */

import type { ProjectPrerequisiteStatus } from './types.ts'

/** One tool a project can require, and how to ask the machine for its version. */
export interface PrerequisiteProbe {
  /** Stable slug (`node`). */
  readonly id: string
  /** Display name (`Node.js`). */
  readonly name: string
  /** Workspace-relative file the requirement was read from. */
  readonly evidence: string
  /** The version range the project asks for, absent when it requires the tool unconstrained. */
  readonly constraint?: string
  /** Argument vectors that report the installed version; the first that answers wins. */
  readonly argv: readonly (readonly string[])[]
}

/** A single comparison term of a constraint: an operator and the version it bounds. */
interface Term {
  readonly operator: '>=' | '>' | '<=' | '<' | '^' | '~' | '='
  readonly version: readonly number[]
}

/** The numeric release segments of a version, ignoring any pre-release suffix. */
function segments(version: string): number[] | undefined {
  const match = /^v?(\d+(?:\.\d+)*)/.exec(version.trim())
  return match?.[1] === undefined ? undefined : match[1].split('.').map(Number)
}

/** Compare two release segment lists, padding the shorter with zeroes. */
function compare(left: readonly number[], right: readonly number[]): number {
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

/** Parse one comparison term, or `undefined` when it is outside the recognized subset. */
function parseTerm(text: string): Term | undefined {
  const match = /^(>=|<=|==|~=|>|<|\^|~|=)?\s*v?(\d+(?:\.\d+)*)/.exec(text.trim())
  const version = match?.[2] === undefined ? undefined : segments(match[2])
  if (version === undefined) return undefined
  switch (match?.[1]) {
    case '>=':
      return { operator: '>=', version }
    case '>':
      return { operator: '>', version }
    case '<=':
      return { operator: '<=', version }
    case '<':
      return { operator: '<', version }
    case '^':
      return { operator: '^', version }
    // PEP 440's compatible release is npm's tilde: at least this version,
    // within the precision the constraint was written to.
    case '~=':
    case '~':
      return { operator: '~', version }
    default:
      // A bare version pins the precision it states: `3.11` asks for 3.11.x,
      // which is what a `.python-version` file means by it.
      return { operator: match?.[1] === undefined ? '~' : '=', version }
  }
}

/**
 * How each operator decides one term, given the ordering of the installed
 * version against the stated one. A table rather than a switch: the operator
 * union is closed and every member decides for itself, so there is no default
 * arm for a future operator to inherit by accident.
 */
const TERM_RULES: Record<Term['operator'], (order: number, installed: readonly number[], term: Term) => boolean> = {
  '>=': order => order >= 0,
  '>': order => order > 0,
  '<=': order => order <= 0,
  '<': order => order < 0,
  '=': order => order === 0,
  // Same major, at or above the stated version.
  '^': (order, installed, term) => order >= 0 && compare(installed.slice(0, 1), term.version.slice(0, 1)) === 0,
  // At or above the stated version, without moving past the precision it
  // states: `~3.11` allows 3.11.x, `~3` allows 3.x. Major and minor are what
  // a tilde fixes, so a constraint stating both fixes both, and one stating
  // only a major fixes only that.
  '~': (order, installed, term) => {
    const fixed = Math.min(2, term.version.length)
    return order >= 0 && compare(installed.slice(0, fixed), term.version.slice(0, fixed)) === 0
  },
}

/** Whether one installed version satisfies one term. */
function satisfiesTerm(installed: readonly number[], term: Term): boolean {
  return TERM_RULES[term.operator](compare(installed, term.version), installed, term)
}

/**
 * Whether an installed version satisfies a declared constraint. Alternatives
 * separated by `||` each stand alone; terms inside one alternative must all
 * hold.
 * @param installed - The version the machine reported (`v22.19.0`, `3.11.4`).
 * @param constraint - The declared range (`>=18.0.0`, `^22.19 || >=24`).
 * @returns true when it satisfies, false when it does not, `undefined` when
 * either side is outside the recognized subset and no comparison can be made.
 */
export function satisfiesConstraint(installed: string, constraint: string): boolean | undefined {
  const version = segments(installed)
  if (version === undefined) return undefined
  const alternatives = constraint.split('||').map(part => part.trim()).filter(part => part !== '')
  if (alternatives.length === 0) return undefined
  let comparable = false
  for (const alternative of alternatives) {
    const terms = alternative.split(/[,\s]+/).filter(part => part !== '').map(parseTerm)
    if (terms.some(term => term === undefined) || terms.length === 0) continue
    comparable = true
    if (terms.every(term => satisfiesTerm(version, term as Term))) return true
  }
  return comparable ? false : undefined
}

/**
 * The status one probe result earns. An unconstrained requirement is
 * satisfied by the tool merely being installed, and a constraint this module
 * cannot read leaves the status unchecked rather than claiming a mismatch.
 * @param constraint - The declared range, when the project states one.
 * @param installed - The version the probe read, absent when the tool did not answer.
 * @returns how the machine compares against the requirement.
 */
export function prerequisiteStatus(
  constraint: string | undefined,
  installed: string | undefined,
): ProjectPrerequisiteStatus {
  if (installed === undefined) return 'missing'
  if (constraint === undefined) return 'satisfied'
  const satisfied = satisfiesConstraint(installed, constraint)
  return satisfied === undefined ? 'unchecked' : satisfied ? 'satisfied' : 'mismatch'
}

/**
 * The version a `--version` invocation reported. Tools print it in prose
 * (`go version go1.22.3 darwin/arm64`, `Python 3.11.4`), so the first
 * version-shaped token is what is read.
 * @param output - The tool's combined output.
 * @returns the version, or `undefined` when the output carries none.
 */
export function parseVersionOutput(output: string): string | undefined {
  return /(\d+\.\d+(?:\.\d+)?)/.exec(output)?.[1]
}

/** Read `engines.node` from a `package.json`, when it declares one. */
function nodeEngine(text: string): string | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    // A mid-edit manifest states no engine; the pinned-version files below
    // still supply one when the project has them.
    return undefined
  }
  const engines = typeof parsed === 'object' && parsed !== null ? (parsed as { engines?: unknown }).engines : undefined
  const node = typeof engines === 'object' && engines !== null ? (engines as { node?: unknown }).node : undefined
  return typeof node === 'string' ? node : undefined
}

/** Read `requires-python` from a `pyproject.toml` without parsing the whole document. */
function requiresPython(text: string): string | undefined {
  return /^\s*requires-python\s*=\s*["']([^"']+)["']/m.exec(text)?.[1]
}

/** Build a probe, omitting the constraint key when the project states none. */
function probe(
  base: Omit<PrerequisiteProbe, 'constraint'>,
  constraint: string | undefined,
): PrerequisiteProbe {
  return constraint === undefined ? base : { ...base, constraint }
}

/**
 * Every tool this workspace requires, with where the requirement was read and
 * how to ask the machine for its version. A tool appears only when a manifest
 * proves the project uses it: an unrequired tool missing from the machine is
 * not a problem worth reporting.
 * @param files - Manifest content keyed by workspace-relative path.
 * @returns the requirements, in the order the setup steps need them.
 */
export function derivePrerequisites(files: ReadonlyMap<string, string>): PrerequisiteProbe[] {
  const found: PrerequisiteProbe[] = []
  const packageJson = files.get('package.json')
  const nvmrc = files.get('.nvmrc') ?? files.get('.node-version')
  if (packageJson !== undefined || nvmrc !== undefined) {
    const engine = packageJson === undefined ? undefined : nodeEngine(packageJson)
    found.push(probe(
      {
        id: 'node',
        name: 'Node.js',
        evidence: engine !== undefined
          ? 'package.json'
          : nvmrc === undefined ? 'package.json' : files.has('.nvmrc') ? '.nvmrc' : '.node-version',
        argv: [['node', '--version']],
      },
      engine ?? nvmrc?.trim(),
    ))
  }
  const pyproject = files.get('pyproject.toml')
  const pythonVersion = files.get('.python-version')
  if (pyproject !== undefined || pythonVersion !== undefined || files.has('requirements.txt') || files.has('setup.py')) {
    const stated = pyproject === undefined ? undefined : requiresPython(pyproject)
    found.push(probe(
      {
        id: 'python',
        name: 'Python',
        evidence: stated !== undefined
          ? 'pyproject.toml'
          : pythonVersion !== undefined
            ? '.python-version'
            : files.has('requirements.txt') ? 'requirements.txt' : 'setup.py',
        // A machine may carry either name; the first that answers is the one
        // the project's own commands will find.
        argv: [['python3', '--version'], ['python', '--version']],
      },
      stated ?? pythonVersion?.trim(),
    ))
  }
  const goMod = files.get('go.mod')
  if (goMod !== undefined) {
    found.push(probe(
      { id: 'go', name: 'Go', evidence: 'go.mod', argv: [['go', 'version']] },
      /^go\s+(\d+(?:\.\d+)*)/m.exec(goMod)?.[1],
    ))
  }
  if (files.has('Cargo.toml')) {
    found.push({ id: 'rust', name: 'Rust', evidence: 'Cargo.toml', argv: [['cargo', '--version']] })
  }
  const compose = ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml']
    .find(path => files.has(path))
  const dockerEvidence = compose ?? (files.has('Dockerfile') ? 'Dockerfile' : undefined)
  if (dockerEvidence !== undefined) {
    found.push({ id: 'docker', name: 'Docker', evidence: dockerEvidence, argv: [['docker', '--version']] })
  }
  return found
}
