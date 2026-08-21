import { afterEach, describe, expect, it } from 'vitest'
import type { DeploymentStep } from '../src/types.ts'
import { cleanup, workspaceHarness } from './harness.ts'

afterEach(cleanup)

/** The step of one kind in one directory, for a suite that asserts one command at a time. */
function step(steps: readonly DeploymentStep[], kind: string, directory = '.'): DeploymentStep | undefined {
  return steps.find(entry => entry.kind === kind && entry.workingDirectory === directory)
}

describe('deriving deployment steps', () => {
  it('reads a Node project\'s package manager and scripts', async () => {
    const { deployment, id } = await workspaceHarness({
      'package.json': JSON.stringify({ scripts: { build: 'tsc', start: 'node .' }, dependencies: { next: '^14.0.0' } }),
      'pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
    })

    const result = await deployment.describe(id)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.stepsSource).toBe('derived')
    expect(result.value.steps.map(entry => entry.command)).toEqual([
      'pnpm install',
      'pnpm run build',
      'pnpm run start',
    ])
    expect(step(result.value.steps, 'install')?.workingDirectory).toBe('.')
    expect(result.value.steps[0]?.evidence).toBe('pnpm-lock.yaml')
  })

  it('reads a Python project\'s installer, migration tool, and server', async () => {
    const { deployment, id } = await workspaceHarness({
      'pyproject.toml': '[project]\nname = "api"\ndependencies = ["fastapi>=0.110"]\n',
      'uv.lock': 'version = 1\n',
      'alembic.ini': '[alembic]\nscript_location = migrations\n',
    })

    const result = await deployment.describe(id)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.steps.map(entry => entry.command)).toEqual([
      'uv sync',
      'alembic upgrade head',
      'uvicorn app.main:app --host 0.0.0.0 --port 8000',
    ])
    expect(step(result.value.steps, 'migrate')?.workingDirectory).toBe('.')
  })

  it('derives one group per service of a monorepo', async () => {
    const { deployment, id } = await workspaceHarness({
      'frontend/package.json': JSON.stringify({ scripts: { build: 'vite build', dev: 'vite' } }),
      'backend/pyproject.toml': '[project]\nname = "api"\ndependencies = ["django>=5"]\n',
      'backend/manage.py': 'import django\n',
      'backend/node_modules/vendored/package.json': JSON.stringify({ scripts: { build: 'never' } }),
    })

    const result = await deployment.describe(id)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(new Set(result.value.steps.map(entry => entry.workingDirectory))).toEqual(new Set(['backend', 'frontend']))
    expect(step(result.value.steps, 'install', 'frontend')?.command).toBe('npm install')
    expect(step(result.value.steps, 'start', 'frontend')?.command).toBe('npm run dev')
    expect(step(result.value.steps, 'migrate', 'backend')?.command).toBe('python manage.py migrate')
    expect(step(result.value.steps, 'install', 'backend')?.evidence).toBe('backend/pyproject.toml')
  })

  it('folds the working directory back into the copyable preview', async () => {
    const { deployment, id } = await workspaceHarness({
      'frontend/package.json': JSON.stringify({ scripts: { build: 'vite build' } }),
    })

    const result = await deployment.describe(id)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.preview).toContain('cd frontend && npm install')
    expect(result.value.preview).toContain('# Install dependencies')
  })

  it('omits a start step no manifest states', async () => {
    const { deployment, id } = await workspaceHarness({
      'package.json': JSON.stringify({ name: 'library', scripts: { test: 'vitest' } }),
    })

    const result = await deployment.describe(id)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.steps.map(entry => entry.kind)).toEqual(['install'])
  })

  it('refuses a workspace the registry does not hold', async () => {
    const { deployment } = await workspaceHarness({ 'package.json': '{}' })

    const result = await deployment.describe('ws-missing' as never)

    expect(result.ok).toBe(false)
    expect(!result.ok && result.error.code).toBe('workspace-not-found')
  })
})

describe('scanning a workspace for services', () => {
  it('reports the shallowest services once the cap is reached', async () => {
    const { deployment, id } = await workspaceHarness({
      'package.json': JSON.stringify({ name: 'root' }),
      'apps/web/package.json': JSON.stringify({ name: 'web' }),
      'apps/api/package.json': JSON.stringify({ name: 'api' }),
    }, { maxServices: 1 })

    const result = await deployment.describe(id)

    expect(result.ok && result.value.steps.map(entry => entry.workingDirectory)).toEqual(['.'])
  })

  it('does not descend below the configured depth', async () => {
    const { deployment, id } = await workspaceHarness({
      'apps/web/package.json': JSON.stringify({ name: 'web' }),
    }, { maxDepth: 1 })

    const result = await deployment.describe(id)

    expect(result.ok && result.value.steps).toEqual([])
  })
})
