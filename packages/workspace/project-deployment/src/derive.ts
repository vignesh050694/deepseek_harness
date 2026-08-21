/**
 * Turning one service's manifests into the commands that deploy it, and the
 * whole derivation into the fingerprint a stored list is compared against.
 * @module @deepseek-ai/dsh-project-deployment/src/derive
 */

import { createHash } from 'node:crypto'
import { detectTechnologies } from '@deepseek-ai/dsh-project-info'
import { ROOT_DIRECTORY } from './services.ts'
import type { DeploymentStep, DeploymentStepKind } from './types.ts'

/** One discovered service: where it lives, and the manifests found at that root. */
export interface ServiceManifests {
  /** Workspace-relative directory; `.` is the workspace root. */
  readonly directory: string
  /** Manifest content keyed by the name relative to {@link directory}. */
  readonly files: ReadonlyMap<string, string>
}

/** Node package managers in the order their lockfiles are checked. */
const NODE_LOCKFILES: ReadonlyArray<readonly [file: string, manager: string]> = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm'],
]

/** Python installers in the order their evidence is checked. */
const PYTHON_INSTALLS: ReadonlyArray<readonly [file: string, command: string]> = [
  ['uv.lock', 'uv sync'],
  ['poetry.lock', 'poetry install'],
  ['Pipfile.lock', 'pipenv install --deploy'],
  ['Pipfile', 'pipenv install'],
  ['requirements.txt', 'pip install -r requirements.txt'],
  ['pyproject.toml', 'pip install -e .'],
]

/** Compose files a workspace can declare its services in. */
const COMPOSE_FILES: readonly string[] = ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml']

/** Workspace-relative path of one manifest inside one service directory. */
function evidencePath(directory: string, file: string): string {
  return directory === ROOT_DIRECTORY ? file : `${directory}/${file}`
}

/** The `scripts` map of one `package.json`, empty when its content states none. */
function packageScripts(raw: string): Map<string, string> {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    // A `package.json` the project cannot parse states no scripts; the stack
    // detection reaches the same conclusion from the same file.
    return new Map()
  }
  const scripts = (parsed as { scripts?: unknown } | null)?.scripts
  if (typeof scripts !== 'object' || scripts === null) return new Map()
  return new Map(
    Object.entries(scripts as Record<string, unknown>)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  )
}

/** Append one step, with its evidence attached. */
function push(
  steps: DeploymentStep[],
  directory: string,
  kind: DeploymentStepKind,
  description: string,
  command: string,
  evidence: string,
): void {
  steps.push({ kind, description, command, workingDirectory: directory, evidence: evidencePath(directory, evidence) })
}

/** The Node half of one service: install, build, migrate, and start from its scripts. */
function nodeSteps(service: ServiceManifests, technologies: ReadonlySet<string>): DeploymentStep[] {
  const { directory, files } = service
  const manifest = files.get('package.json')
  if (manifest === undefined) return []
  const steps: DeploymentStep[] = []
  const lockfile = NODE_LOCKFILES.find(([file]) => files.has(file))
  const manager = lockfile?.[1] ?? 'npm'
  push(steps, directory, 'install', 'Install dependencies', `${manager} install`, lockfile?.[0] ?? 'package.json')
  const scripts = packageScripts(manifest)
  if (scripts.has('build')) {
    push(steps, directory, 'build', 'Build the project', `${manager} run build`, 'package.json')
  }
  if (scripts.has('migrate')) {
    push(steps, directory, 'migrate', 'Apply database migrations', `${manager} run migrate`, 'package.json')
  } else if (technologies.has('prisma')) {
    push(steps, directory, 'migrate', 'Apply database migrations', 'npx prisma migrate deploy', 'package.json')
  }
  const start = ['start', 'serve', 'dev'].find(name => scripts.has(name))
  if (start !== undefined) {
    push(steps, directory, 'start', 'Start the application', `${manager} run ${start}`, 'package.json')
  }
  return steps
}

/** The Python half of one service: its installer, its migration tool, and its server. */
function pythonSteps(service: ServiceManifests, technologies: ReadonlySet<string>): DeploymentStep[] {
  const { directory, files } = service
  const install = PYTHON_INSTALLS.find(([file]) => files.has(file))
  if (install === undefined) return []
  const steps: DeploymentStep[] = []
  push(steps, directory, 'install', 'Install dependencies', install[1], install[0])
  if (files.has('alembic.ini')) {
    push(steps, directory, 'migrate', 'Apply database migrations', 'alembic upgrade head', 'alembic.ini')
  } else if (files.has('manage.py')) {
    push(steps, directory, 'migrate', 'Apply database migrations', 'python manage.py migrate', 'manage.py')
  }
  if (files.has('manage.py')) {
    push(steps, directory, 'start', 'Start the application', 'python manage.py runserver 0.0.0.0:8000', 'manage.py')
  } else if (technologies.has('fastapi') || technologies.has('litestar')) {
    push(steps, directory, 'start', 'Start the application', 'uvicorn app.main:app --host 0.0.0.0 --port 8000', install[0])
  } else if (technologies.has('flask')) {
    push(steps, directory, 'start', 'Start the application', 'flask run --host 0.0.0.0', install[0])
  }
  return steps
}

/** The compiled-language half of one service, where the manifest alone states both commands. */
function compiledSteps(service: ServiceManifests): DeploymentStep[] {
  const { directory, files } = service
  const steps: DeploymentStep[] = []
  if (files.has('go.mod')) {
    push(steps, directory, 'build', 'Build the project', 'go build ./...', 'go.mod')
    push(steps, directory, 'start', 'Start the application', 'go run .', 'go.mod')
  }
  if (files.has('Cargo.toml')) {
    push(steps, directory, 'build', 'Build the project', 'cargo build --release', 'Cargo.toml')
    push(steps, directory, 'start', 'Start the application', 'cargo run --release', 'Cargo.toml')
  }
  return steps
}

/** The compose step one service's own compose file states. */
function composeSteps(service: ServiceManifests): DeploymentStep[] {
  const { directory, files } = service
  const compose = COMPOSE_FILES.find(file => files.has(file))
  return compose === undefined
    ? []
    : [{
      kind: 'start',
      description: 'Start the declared services',
      command: 'docker compose up -d',
      workingDirectory: directory,
      evidence: evidencePath(directory, compose),
    }]
}

/**
 * Derive one service's steps from its manifests.
 *
 * A service is described by whichever ecosystems its manifests prove, in a
 * fixed order — install, build, migrate, start — so a directory holding both a
 * `package.json` and a `pyproject.toml` reports both halves rather than
 * whichever one was checked first. A step nothing states is omitted: a wrong
 * command costs more than a missing one, and the surface can add what the
 * project never wrote down.
 * @param service - One discovered service and its manifests.
 * @returns the steps that deploy it, in run order.
 */
export function deriveServiceSteps(service: ServiceManifests): DeploymentStep[] {
  const technologies = new Set(detectTechnologies(service.files).map(entry => entry.id))
  return [
    ...nodeSteps(service, technologies),
    ...pythonSteps(service, technologies),
    ...compiledSteps(service),
    ...composeSteps(service),
  ]
}

/**
 * Derive the whole workspace's steps, service by service.
 * @param services - Every discovered service, root first.
 * @returns the steps that deploy the workspace, in run order.
 */
export function deriveSteps(services: readonly ServiceManifests[]): DeploymentStep[] {
  return services.flatMap(service => deriveServiceSteps(service))
}

/**
 * Fingerprint one derivation.
 *
 * A saved list is stored beside the fingerprint of the derivation it was saved
 * against, so a later read can say whether the project's manifests now imply
 * something else without comparing a person's edits against a machine's guess
 * field by field.
 * @param steps - The derived steps to fingerprint.
 * @returns a hex digest of the derivation.
 */
export function fingerprintSteps(steps: readonly DeploymentStep[]): string {
  const canonical = steps.map(step => [step.kind, step.command, step.workingDirectory].join(' ')).join('')
  return createHash('sha256').update(canonical).digest('hex')
}

/**
 * Render steps as one copyable shell block.
 *
 * Each step's working directory is folded back into a `cd` so the block can be
 * pasted into a terminal, and every `$NAME` stays as written: the whole point
 * of the block is that it can be read and kept, and a substituted secret in it
 * would be a secret in the reader's clipboard.
 * @param steps - The steps in force, in run order.
 * @param variables - Environment-variable names the workspace holds.
 * @returns the block, with a leading comment naming the variables when there are any.
 */
export function renderPreview(steps: readonly DeploymentStep[], variables: readonly string[]): string {
  const lines: string[] = []
  if (variables.length > 0) {
    lines.push(`# Requires: ${variables.map(key => `$${key}`).join(' ')}`)
  }
  for (const step of steps) {
    lines.push(`# ${step.description}`)
    lines.push(step.workingDirectory === ROOT_DIRECTORY
      ? step.command
      : `cd ${step.workingDirectory} && ${step.command}`)
  }
  return lines.join('\n')
}
