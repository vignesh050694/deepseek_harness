/**
 * Setup guidance: what a newcomer has to run to get the project working.
 *
 * Guidance has a precedence, and it is the whole design of this module. A
 * setup document the project authored outranks a section of its README, which
 * outranks steps deduced from the detected stack — a project that documents
 * its own setup is never overruled by a guess. The derived steps are built
 * either way, because they are what the copyable Quick Start block is made of
 * and an authored document rarely states the run and test commands in a form
 * a surface can copy.
 * @module @deepseek-ai/dsh-project-info/setup
 */

import type { ProjectSetupGuide, ProjectSetupSource, ProjectSetupStep, ProjectTechnology } from './types.ts'

/** Authored setup documents, in the order they outrank each other. */
export const SETUP_DOCUMENT_PATHS: readonly string[] = [
  'SETUP.md',
  'docs/SETUP.md',
  'docs/setup.md',
  'CONTRIBUTING.md',
]

/** README headings whose section is setup guidance, lowercased for matching. */
export const README_SETUP_HEADINGS: readonly string[] = [
  'getting started',
  'quick start',
  'quickstart',
  'installation',
  'install',
  'setup',
  'development',
]

/** The install command each package manager runs, keyed by its detection id. */
const INSTALL_COMMANDS: Record<string, string> = {
  pnpm: 'pnpm install',
  yarn: 'yarn install',
  npm: 'npm install',
  bun: 'bun install',
  uv: 'uv sync',
  poetry: 'poetry install',
  pipenv: 'pipenv install --dev',
  pip: 'pip install -r requirements.txt',
}

/** How each JavaScript package manager runs a named `package.json` script. */
const SCRIPT_RUNNERS: Record<string, (script: string) => string> = {
  pnpm: script => `pnpm run ${script}`,
  yarn: script => `yarn ${script}`,
  npm: script => `npm run ${script}`,
  bun: script => `bun run ${script}`,
}

/** The leading hashes of an ATX heading line, which are also its depth. */
const HEADING_PREFIX = /^#{1,6}(?=\s)/

/**
 * One README section: its heading and the body beneath it.
 * @param markdown - README content.
 * @returns the first setup section found, or `undefined` when the README has none.
 */
export function extractReadmeSection(markdown: string): { heading: string; body: string } | undefined {
  const lines = markdown.split('\n')
  for (const [index, line] of lines.entries()) {
    const hashes = HEADING_PREFIX.exec(line)?.[0]
    if (hashes === undefined) continue
    const title = line.slice(hashes.length).replace(/[*_`#]/g, '').trim()
    if (!README_SETUP_HEADINGS.includes(title.toLowerCase().replace(/[^a-z ]/g, '').trim())) continue
    const body: string[] = []
    for (const following of lines.slice(index + 1)) {
      // A heading at the same level or above ends the section; a deeper one
      // is part of it, which is how a "Getting Started" with numbered
      // subsections stays whole.
      const depth = HEADING_PREFIX.exec(following)?.[0].length
      if (depth !== undefined && depth <= hashes.length) break
      body.push(following)
    }
    return { heading: title, body: body.join('\n').trim() }
  }
  return undefined
}

/** The authored guidance a workspace carries, and where it came from. */
function authoredGuidance(
  files: ReadonlyMap<string, string>,
): { source: ProjectSetupSource; document: string } | undefined {
  for (const path of SETUP_DOCUMENT_PATHS) {
    const document = files.get(path)
    if (document !== undefined && document.trim() !== '') return { source: { kind: 'file', path }, document }
  }
  const readmePath = files.has('README.md') ? 'README.md' : 'README.rst'
  const readme = files.get(readmePath)
  // Only Markdown headings are recognized, so an reStructuredText README
  // reaches the derived steps rather than a mis-parsed section.
  if (readme === undefined || readmePath !== 'README.md') return undefined
  const section = extractReadmeSection(readme)
  return section === undefined || section.body === ''
    ? undefined
    : { source: { kind: 'readme', path: readmePath, heading: section.heading }, document: section.body }
}

/** The `scripts` a `package.json` declares, or an empty map when it declares none. */
function packageScripts(files: ReadonlyMap<string, string>): Map<string, string> {
  const scripts = new Map<string, string>()
  const text = files.get('package.json')
  if (text === undefined) return scripts
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    // A mid-edit manifest states no scripts; the language fallbacks below
    // still produce a run and a test command.
    return scripts
  }
  const declared = typeof parsed === 'object' && parsed !== null ? (parsed as { scripts?: unknown }).scripts : undefined
  if (typeof declared !== 'object' || declared === null) return scripts
  for (const [name, command] of Object.entries(declared)) {
    if (typeof command === 'string') scripts.set(name, command)
  }
  return scripts
}

/**
 * The directory `git clone` creates for a remote. It is the repository's own
 * name, not the workspace's: a working copy a person later renamed still
 * clones into the name the remote carries.
 * @param remoteUrl - The HTTPS remote the project is cloned from.
 * @returns the directory name the clone lands in.
 */
export function clonedDirectoryName(remoteUrl: string): string {
  const path = remoteUrl.replace(/[?#].*$/, '').replace(/\/+$/, '')
  const segment = /[^/]+$/.exec(path)?.[0]
  // A remote with no path segment at all names no directory; echoing it back
  // keeps the step readable rather than emitting a bare `cd`.
  return segment === undefined ? remoteUrl : segment.replace(/\.git$/, '')
}

/** Append a step only when it carries a command or something to say. */
function push(steps: ProjectSetupStep[], step: ProjectSetupStep): void {
  if (step.commands.length > 0 || step.note !== undefined) steps.push(step)
}

/** What the detected stack implies about how the project is driven. */
interface Toolchain {
  /** Detection id of the package manager that installs dependencies. */
  readonly manager: string | undefined
  /** Detection ids of every technology found, for membership checks. */
  readonly ids: ReadonlySet<string>
}

/** Read the toolchain facts the derived steps branch on. */
function toolchainOf(technologies: readonly ProjectTechnology[]): Toolchain {
  return {
    manager: technologies.find(entry => entry.role === 'package-manager')?.id,
    ids: new Set(technologies.map(entry => entry.id)),
  }
}

/** The install step: one command, from the manager whose lockfile is committed. */
function installStep(toolchain: Toolchain): ProjectSetupStep {
  const command = toolchain.manager === undefined ? undefined : INSTALL_COMMANDS[toolchain.manager]
  return {
    id: 'install',
    title: 'Install dependencies',
    commands: command === undefined ? [] : [command],
    ...command === undefined
      ? { note: 'No lockfile or dependency manifest names a package manager for this project.' }
      : {},
  }
}

/** The database step: the migration each detected schema tool runs. */
function databaseStep(files: ReadonlyMap<string, string>, toolchain: Toolchain): ProjectSetupStep {
  const commands: string[] = []
  if (toolchain.ids.has('docker-compose')) commands.push('docker compose up -d')
  if (files.has('prisma/schema.prisma')) commands.push('npx prisma migrate deploy')
  if (files.has('alembic.ini')) commands.push('alembic upgrade head')
  if (files.has('manage.py')) commands.push('python manage.py migrate')
  if (toolchain.ids.has('rails')) commands.push('bin/rails db:migrate')
  return { id: 'database', title: 'Set up the database', commands }
}

/** The command that starts the project's development server, when one is stated. */
function runCommand(files: ReadonlyMap<string, string>, toolchain: Toolchain): string | undefined {
  const scripts = packageScripts(files)
  const runner = toolchain.manager === undefined ? undefined : SCRIPT_RUNNERS[toolchain.manager]
  const script = ['dev', 'start', 'serve'].find(name => scripts.has(name))
  if (runner !== undefined && script !== undefined) return runner(script)
  if (files.has('manage.py')) return 'python manage.py runserver'
  if (toolchain.ids.has('rails')) return 'bin/rails server'
  if (toolchain.ids.has('go')) return 'go run .'
  if (toolchain.ids.has('rust')) return 'cargo run'
  return undefined
}

/** The command that runs the project's tests, when one is stated. */
function testCommand(files: ReadonlyMap<string, string>, toolchain: Toolchain): string | undefined {
  const scripts = packageScripts(files)
  const runner = toolchain.manager === undefined ? undefined : SCRIPT_RUNNERS[toolchain.manager]
  if (runner !== undefined && scripts.has('test')) return runner('test')
  if (toolchain.ids.has('pytest')) return 'pytest'
  if (toolchain.ids.has('go')) return 'go test ./...'
  if (toolchain.ids.has('rust')) return 'cargo test'
  return undefined
}

/** The environment file a project ships as the template for its own `.env`. */
const ENV_TEMPLATES: readonly string[] = ['.env.example', '.env.sample', '.env.template']

/**
 * The steps deduced from what the workspace's manifests prove. A step whose
 * command nothing states is omitted rather than filled with a plausible
 * default: a wrong command costs a newcomer more than a missing one.
 * @param input - The read workspace, its detected stack, and where it came from.
 * @returns the derived steps, in run order.
 */
export function deriveSetupSteps(input: {
  files: ReadonlyMap<string, string>
  technologies: readonly ProjectTechnology[]
  workspacePath: string
  repositoryUrl?: string | undefined
  prerequisiteNames: readonly string[]
}): ProjectSetupStep[] {
  const toolchain = toolchainOf(input.technologies)
  const steps: ProjectSetupStep[] = []
  push(steps, {
    id: 'prerequisites',
    title: 'Install the prerequisites',
    commands: [],
    ...input.prerequisiteNames.length === 0
      ? { note: 'No manifest in this project states a required tool version.' }
      : { note: `This project needs ${input.prerequisiteNames.join(', ')}.` },
  })
  push(steps, {
    id: 'clone',
    title: input.repositoryUrl === undefined ? 'Open the project' : 'Clone the repository',
    commands: input.repositoryUrl === undefined
      ? [`cd ${input.workspacePath}`]
      : [`git clone ${input.repositoryUrl}`, `cd ${clonedDirectoryName(input.repositoryUrl)}`],
  })
  steps.push(installStep(toolchain))
  const template = ENV_TEMPLATES.find(path => input.files.has(path))
  push(steps, {
    id: 'environment',
    title: 'Configure the environment',
    commands: template === undefined ? [] : [`cp ${template} .env`],
    ...template === undefined
      ? {}
      : { note: `Fill in the values ${template} lists before starting the project.` },
  })
  push(steps, databaseStep(input.files, toolchain))
  const run = runCommand(input.files, toolchain)
  push(steps, {
    id: 'run',
    title: 'Run the development server',
    commands: run === undefined ? [] : [run],
    ...run === undefined ? { note: 'No manifest in this project states a development server command.' } : {},
  })
  const test = testCommand(input.files, toolchain)
  push(steps, {
    id: 'test',
    title: 'Run the tests',
    commands: test === undefined ? [] : [test],
    ...test === undefined ? { note: 'No manifest in this project states a test command.' } : {},
  })
  return steps
}

/**
 * The derived steps as one shell block: each step's title as a comment above
 * the commands it contributes. A step that carries no command contributes
 * nothing, so the block is only what a reader can actually paste.
 * @param steps - The derived steps, in run order.
 * @returns the block, without a trailing newline.
 */
export function renderQuickStart(steps: readonly ProjectSetupStep[]): string {
  return steps
    .filter(step => step.commands.length > 0)
    .map(step => [`# ${step.title}`, ...step.commands].join('\n'))
    .join('\n\n')
}

/**
 * Assemble one workspace's setup guidance: the authored document when the
 * project has one, and the derived steps either way.
 * @param input - The read workspace, its detected stack, and where it came from.
 * @returns the guide the Info surface renders.
 */
export function buildSetupGuide(input: {
  files: ReadonlyMap<string, string>
  technologies: readonly ProjectTechnology[]
  workspacePath: string
  repositoryUrl?: string | undefined
  prerequisiteNames: readonly string[]
}): ProjectSetupGuide {
  const steps = deriveSetupSteps(input)
  const authored = authoredGuidance(input.files)
  return {
    source: authored?.source ?? { kind: 'derived' },
    ...authored === undefined ? {} : { document: authored.document },
    steps,
    quickStart: renderQuickStart(steps),
  }
}
