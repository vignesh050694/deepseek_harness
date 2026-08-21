import { afterEach, describe, expect, it } from 'vitest'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { cleanup, workspaceHarness } from './harness.ts'

afterEach(cleanup)

/** A minimal Node workspace: one install step derives from it and nothing else. */
const NODE_PROJECT = { 'package.json': JSON.stringify({ name: 'demo' }) }

/** A workspace id the registry never holds. */
const MISSING = 'ws-missing' as WorkspaceId

describe('refusing an unknown workspace', () => {
  it('refuses every operation by name', async () => {
    const { deployment } = await workspaceHarness(NODE_PROJECT)

    for (const result of [
      await deployment.saveSteps(MISSING, []),
      await deployment.resetSteps(MISSING),
      await deployment.setVariable(MISSING, 'TOKEN', 'x'),
      await deployment.deleteVariable(MISSING, 'TOKEN'),
      await deployment.importDotenv(MISSING, 'TOKEN=x\n', false),
    ]) {
      expect(result.ok).toBe(false)
      expect(!result.ok && result.error.code).toBe('workspace-not-found')
    }
  })
})

describe('refusing a workspace that cannot be read', () => {
  it('reports a cancelled read rather than an empty project', async () => {
    const { deployment, id } = await workspaceHarness(NODE_PROJECT)

    const read = await deployment.describe(id, AbortSignal.abort())
    const saved = await deployment.saveSteps(id, [], AbortSignal.abort())

    expect(read.ok).toBe(false)
    expect(!read.ok && read.error.code).toBe('read-failed')
    expect(saved.ok).toBe(false)
    expect(!saved.ok && saved.error.code).toBe('read-failed')
  })

  it('describes a workspace whose directory is gone as one with no steps', async () => {
    const { deployment, id, workspaces } = await workspaceHarness(NODE_PROJECT)
    workspaces.add(id, { path: '/nonexistent/dsh-project-deployment', title: 'Gone' })

    const result = await deployment.describe(id)

    expect(result.ok && result.value.steps).toEqual([])
  })
})

describe('refusing a step a surface must fix', () => {
  it('names the field that is missing', async () => {
    const { deployment, id } = await workspaceHarness(NODE_PROJECT)
    const step = { kind: 'custom' as const, description: 'Deploy', command: 'make deploy', workingDirectory: '.' }

    const blankDescription = await deployment.saveSteps(id, [{ ...step, description: ' ' }])
    const blankDirectory = await deployment.saveSteps(id, [{ ...step, workingDirectory: '' }])
    const absolute = await deployment.saveSteps(id, [{ ...step, workingDirectory: '/etc' }])

    expect(!blankDescription.ok && blankDescription.error.message).toContain('has no description')
    expect(!blankDirectory.ok && blankDirectory.error.message).toContain('has no working directory')
    expect(!absolute.ok && absolute.error.message).toContain('inside the workspace')
  })
})

describe('refusing a credential the store will not take', () => {
  it('refuses a name the deletion cannot address', async () => {
    const { deployment, id } = await workspaceHarness(NODE_PROJECT)

    const result = await deployment.deleteVariable(id, '9LIVES')

    expect(!result.ok && result.error.code).toBe('invalid-key')
  })

  it('reports a store that rejects with something other than an error', async () => {
    const harness = await workspaceHarness(NODE_PROJECT)
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- the non-Error rejection is the scenario under test.
    harness.credentials.set = () => Promise.reject('the store is offline')

    const result = await harness.deployment.setVariable(harness.id, 'TOKEN', 'x')

    expect(!result.ok && result.error.code).toBe('credential-rejected')
    expect(!result.ok && result.error.message).toContain('the store is offline')
  })

  it('stops an import at the first key the store refuses', async () => {
    const harness = await workspaceHarness(NODE_PROJECT)
    harness.credentials.set = (ref, value) => {
      if (ref.endsWith('_SECOND')) return Promise.reject(new Error('refused'))
      harness.credentials.values.set(ref, value)
      return Promise.resolve()
    }

    const result = await harness.deployment.importDotenv(harness.id, 'FIRST=1\nSECOND=2\n', false)

    expect(!result.ok && result.error.code).toBe('credential-rejected')
    const config = await harness.deployment.describe(harness.id)
    expect(config.ok && config.value.variables).toEqual([])
  })

  it('reports a variable whose value the store no longer holds as unconfigured', async () => {
    const { credentials, deployment, id } = await workspaceHarness(NODE_PROJECT)
    await deployment.setVariable(id, 'DATABASE_URL', 'postgres://localhost/app')
    credentials.values.clear()

    const result = await deployment.describe(id)

    expect(result.ok && result.value.variables).toEqual([
      { key: 'DATABASE_URL', configured: false, writable: true },
    ])
  })
})

describe('the browser-facing verbs', () => {
  it('run the same operations as the host-facing ones', async () => {
    const { deployment, id } = await workspaceHarness(NODE_PROJECT)

    const imported = await deployment.importDotenvRemote(id, 'API_TOKEN=abc123\n', false)
    const saved = await deployment.saveStepsRemote(id, [{
      kind: 'custom',
      description: 'Deploy',
      command: 'make deploy',
      workingDirectory: '.',
    }])
    const stored = await deployment.setVariableRemote(id, 'DATABASE_URL', 'postgres://localhost/app')
    const read = await deployment.read(id)
    const deleted = await deployment.deleteVariableRemote(id, 'API_TOKEN')
    const reset = await deployment.resetStepsRemote(id)

    expect(imported.ok && imported.value.imported).toEqual(['API_TOKEN'])
    expect(saved.ok && saved.value.stepsSource).toBe('user')
    expect(stored.ok && stored.value.variables.map(variable => variable.key)).toEqual(['API_TOKEN', 'DATABASE_URL'])
    expect(read.ok && read.value.steps.map(step => step.command)).toEqual(['make deploy'])
    expect(deleted.ok && deleted.value.variables.map(variable => variable.key)).toEqual(['DATABASE_URL'])
    expect(reset.ok && reset.value.stepsSource).toBe('derived')
  })
})
