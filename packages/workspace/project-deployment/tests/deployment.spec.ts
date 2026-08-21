import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { credentialRefFor } from '../src/ref.ts'
import type { DeploymentStepInput } from '../src/types.ts'
import { cleanup, workspaceHarness } from './harness.ts'

afterEach(cleanup)

/** A minimal Node workspace: one install step derives from it and nothing else. */
const NODE_PROJECT = { 'package.json': JSON.stringify({ name: 'demo' }) }

/** One step a person authored. */
function authored(command: string, workingDirectory = '.'): DeploymentStepInput {
  return { kind: 'custom', description: `Run ${command}`, command, workingDirectory }
}

describe('editing deployment steps', () => {
  it('returns the saved list in the order it was saved', async () => {
    const { deployment, id } = await workspaceHarness(NODE_PROJECT)

    const saved = await deployment.saveSteps(id, [authored('make deploy'), authored('make smoke', 'ops')])
    const reread = await deployment.describe(id)

    expect(saved.ok && saved.value.stepsSource).toBe('user')
    expect(reread.ok && reread.value.steps.map(step => step.command)).toEqual(['make deploy', 'make smoke'])
    expect(reread.ok && reread.value.steps[1]?.workingDirectory).toBe('ops')
  })

  it('keeps a reordered list in its new order', async () => {
    const { deployment, id } = await workspaceHarness(NODE_PROJECT)
    await deployment.saveSteps(id, [authored('first'), authored('second')])

    await deployment.saveSteps(id, [authored('second'), authored('first')])
    const result = await deployment.describe(id)

    expect(result.ok && result.value.steps.map(step => step.command)).toEqual(['second', 'first'])
  })

  it('refuses a step with no command and one that leaves the workspace', async () => {
    const { deployment, id } = await workspaceHarness(NODE_PROJECT)

    const blank = await deployment.saveSteps(id, [{ ...authored('x'), command: '  ' }])
    const escaping = await deployment.saveSteps(id, [authored('make', '../elsewhere')])

    expect(!blank.ok && blank.error.code).toBe('invalid-step')
    expect(!blank.ok && blank.error.message).toContain('step 1')
    expect(escaping.ok).toBe(false)
    expect(!escaping.ok && escaping.error.message).toContain('inside the workspace')
  })

  it('reverts to the derived steps on reset and keeps the variables', async () => {
    const { deployment, id } = await workspaceHarness(NODE_PROJECT)
    await deployment.setVariable(id, 'DATABASE_URL', 'postgres://localhost/app')
    await deployment.saveSteps(id, [authored('make deploy')])

    const result = await deployment.resetSteps(id)

    expect(result.ok && result.value.stepsSource).toBe('derived')
    expect(result.ok && result.value.steps.map(step => step.command)).toEqual(['npm install'])
    expect(result.ok && result.value.variables.map(variable => variable.key)).toEqual(['DATABASE_URL'])
  })

  it('reports a saved list as stale once the manifests derive something else', async () => {
    const { deployment, id, path } = await workspaceHarness(NODE_PROJECT)
    await deployment.saveSteps(id, [authored('make deploy')])
    const fresh = await deployment.describe(id)
    expect(fresh.ok && fresh.value.stale).toBe(false)

    await writeFile(join(path, 'package.json'), JSON.stringify({ scripts: { build: 'tsc' } }))
    const result = await deployment.describe(id)

    expect(result.ok && result.value.stale).toBe(true)
    expect(result.ok && result.value.steps.map(step => step.command)).toEqual(['make deploy'])
  })
})

describe('environment variables', () => {
  it('stores the value in the credential store and reports only the name', async () => {
    const { credentials, deployment, id } = await workspaceHarness(NODE_PROJECT)

    const result = await deployment.setVariable(id, 'DATABASE_URL', 'postgres://localhost/app')

    expect(result.ok && result.value.variables).toEqual([
      { key: 'DATABASE_URL', configured: true, source: 'file', writable: true },
    ])
    expect(credentials.values.get(credentialRefFor(id, 'DATABASE_URL'))).toBe('postgres://localhost/app')
    expect(JSON.stringify(result)).not.toContain('postgres://localhost/app')
  })

  it('keeps two workspaces\' variables of the same name apart', async () => {
    const { credentials, deployment, id, workspaces } = await workspaceHarness(NODE_PROJECT)
    const other = 'ws-2' as WorkspaceId
    workspaces.add(other, { path: '/tmp', title: 'Other' })

    await deployment.setVariable(id, 'DATABASE_URL', 'first')
    await deployment.setVariable(other, 'DATABASE_URL', 'second')

    expect(credentials.values.get(credentialRefFor(id, 'DATABASE_URL'))).toBe('first')
    expect(credentials.values.get(credentialRefFor(other, 'DATABASE_URL'))).toBe('second')
  })

  it('refuses a name outside the environment-variable grammar', async () => {
    const { credentials, deployment, id } = await workspaceHarness(NODE_PROJECT)

    const result = await deployment.setVariable(id, 'DATABASE-URL', 'postgres://localhost/app')

    expect(!result.ok && result.error.code).toBe('invalid-key')
    expect(credentials.values.size).toBe(0)
  })

  it('reports a credential store that will not hold the value', async () => {
    const { credentials, deployment, id } = await workspaceHarness(NODE_PROJECT)
    credentials.shadowed.add(credentialRefFor(id, 'DATABASE_URL'))

    const result = await deployment.setVariable(id, 'DATABASE_URL', 'postgres://localhost/app')

    expect(result.ok).toBe(false)
    expect(!result.ok && result.error.code).toBe('credential-rejected')
    const reread = await deployment.describe(id)
    expect(reread.ok && reread.value.variables).toEqual([])
  })

  it('replaces the value of a name the workspace already holds', async () => {
    const { credentials, deployment, id } = await workspaceHarness(NODE_PROJECT)
    await deployment.setVariable(id, 'API_TOKEN', 'original')

    const result = await deployment.setVariable(id, 'API_TOKEN', 'rotated')

    expect(result.ok && result.value.variables.map(variable => variable.key)).toEqual(['API_TOKEN'])
    expect(credentials.values.get(credentialRefFor(id, 'API_TOKEN'))).toBe('rotated')
  })

  it('reports a store that will not release a value', async () => {
    const { credentials, deployment, id } = await workspaceHarness(NODE_PROJECT)
    await deployment.setVariable(id, 'API_TOKEN', 'original')
    credentials.shadowed.add(credentialRefFor(id, 'API_TOKEN'))

    const result = await deployment.deleteVariable(id, 'API_TOKEN')

    expect(!result.ok && result.error.code).toBe('credential-rejected')
    expect(credentials.values.size).toBe(1)
  })

  it('removes the name and the value together', async () => {
    const { credentials, deployment, id } = await workspaceHarness(NODE_PROJECT)
    await deployment.setVariable(id, 'DATABASE_URL', 'postgres://localhost/app')

    const result = await deployment.deleteVariable(id, 'DATABASE_URL')

    expect(result.ok && result.value.variables).toEqual([])
    expect(credentials.values.size).toBe(0)
  })
})

describe('importing a .env document', () => {
  it('reads assignments, exports, quotes, and comments', async () => {
    const { credentials, deployment, id } = await workspaceHarness(NODE_PROJECT)

    const result = await deployment.importDotenv(
      id,
      '# database\nDATABASE_URL="postgres://localhost/app"\nexport API_TOKEN=abc123 # inline\n\n',
      false,
    )

    expect(result.ok && result.value.imported).toEqual(['DATABASE_URL', 'API_TOKEN'])
    expect(credentials.values.get(credentialRefFor(id, 'DATABASE_URL'))).toBe('postgres://localhost/app')
    expect(credentials.values.get(credentialRefFor(id, 'API_TOKEN'))).toBe('abc123')
  })

  it('skips a key the workspace already holds unless asked to overwrite', async () => {
    const { credentials, deployment, id } = await workspaceHarness(NODE_PROJECT)
    await deployment.setVariable(id, 'API_TOKEN', 'original')

    const skipped = await deployment.importDotenv(id, 'API_TOKEN=replacement\n', false)
    expect(skipped.ok && skipped.value.skipped).toEqual(['API_TOKEN'])
    expect(credentials.values.get(credentialRefFor(id, 'API_TOKEN'))).toBe('original')

    const overwritten = await deployment.importDotenv(id, 'API_TOKEN=replacement\n', true)
    expect(overwritten.ok && overwritten.value.imported).toEqual(['API_TOKEN'])
    expect(credentials.values.get(credentialRefFor(id, 'API_TOKEN'))).toBe('replacement')
  })

  it('stores nothing from a document holding a line it cannot read', async () => {
    const { credentials, deployment, id } = await workspaceHarness(NODE_PROJECT)

    const result = await deployment.importDotenv(id, 'GOOD=1\nrm -rf /\nALSO_GOOD=2\n', false)

    expect(result.ok).toBe(false)
    expect(!result.ok && result.error.code).toBe('invalid-document')
    expect(!result.ok && result.error.message).toContain('line 2')
    expect(credentials.values.size).toBe(0)
  })

  it('never expands a value it reads', async () => {
    const { credentials, deployment, id } = await workspaceHarness(NODE_PROJECT)

    await deployment.importDotenv(id, 'GREETING="$(whoami) at $HOME"\n', false)

    expect(credentials.values.get(credentialRefFor(id, 'GREETING'))).toBe('$(whoami) at $HOME')
  })
})

describe('resolving the command environment', () => {
  it('returns every configured value keyed by the name the command sees', async () => {
    const { deployment, id } = await workspaceHarness(NODE_PROJECT)
    await deployment.setVariable(id, 'DATABASE_URL', 'postgres://localhost/app')
    await deployment.setVariable(id, 'API_TOKEN', 'abc123')

    expect(await deployment.resolveEnvironment(id)).toEqual({
      DATABASE_URL: 'postgres://localhost/app',
      API_TOKEN: 'abc123',
    })
  })

  it('omits a name whose credential no longer resolves', async () => {
    const { credentials, deployment, id } = await workspaceHarness(NODE_PROJECT)
    await deployment.setVariable(id, 'DATABASE_URL', 'postgres://localhost/app')
    credentials.values.clear()

    expect(await deployment.resolveEnvironment(id)).toEqual({})
  })

  it('returns nothing for a workspace that stored no variables', async () => {
    const { deployment, id } = await workspaceHarness(NODE_PROJECT)

    expect(await deployment.resolveEnvironment(id)).toEqual({})
  })
})
