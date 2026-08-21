import { describe, expect, it } from 'vitest'
import { deriveServiceSteps, fingerprintSteps, renderPreview } from '../src/derive.ts'
import { parseDotenv } from '../src/dotenv.ts'
import { credentialRefFor, isValidKey } from '../src/ref.ts'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'

/** Derive one root service from the manifests it holds. */
function derive(files: Record<string, string>, directory = '.') {
  return deriveServiceSteps({ directory, files: new Map(Object.entries(files)) })
}

describe('deriving one service', () => {
  it('states an install step for a package.json whose scripts cannot be read', () => {
    expect(derive({ 'package.json': '{ not json' }).map(step => step.command)).toEqual(['npm install'])
    expect(derive({ 'package.json': '"a string"' }).map(step => step.command)).toEqual(['npm install'])
    expect(derive({ 'package.json': JSON.stringify({ scripts: { build: 42 } }) }).map(step => step.command))
      .toEqual(['npm install'])
  })

  it('prefers a migrate script over the schema tool it would otherwise call', () => {
    const scripted = derive({
      'package.json': JSON.stringify({ scripts: { migrate: 'prisma migrate deploy' }, dependencies: { prisma: '^5' } }),
      'yarn.lock': '',
    })
    const inferred = derive({
      'package.json': JSON.stringify({ dependencies: { prisma: '^5' } }),
    })

    expect(scripted.map(step => step.command)).toEqual(['yarn install', 'yarn run migrate'])
    expect(inferred.map(step => step.command)).toEqual(['npm install', 'npx prisma migrate deploy'])
  })

  it('reads each Python installer from the evidence that names it', () => {
    expect(derive({ 'requirements.txt': 'flask>=3\n' }).map(step => step.command))
      .toEqual(['pip install -r requirements.txt', 'flask run --host 0.0.0.0'])
    expect(derive({ 'pyproject.toml': '[project]\nname = "x"\n' }).map(step => step.command))
      .toEqual(['pip install -e .'])
    expect(derive({ 'Pipfile': '[packages]\n' }).map(step => step.command)).toEqual(['pipenv install'])
    expect(derive({ 'Pipfile': '[packages]\n', 'Pipfile.lock': '{}' }).map(step => step.command))
      .toEqual(['pipenv install --deploy'])
    expect(derive({ 'pyproject.toml': '[tool.poetry]\n', 'poetry.lock': '' }).map(step => step.command))
      .toEqual(['poetry install'])
  })

  it('states both commands a compiled project\'s manifest implies', () => {
    expect(derive({ 'go.mod': 'module demo\n\ngo 1.22\n' }).map(step => step.command))
      .toEqual(['go build ./...', 'go run .'])
    expect(derive({ 'Cargo.toml': '[package]\nname = "demo"\n' }).map(step => step.command))
      .toEqual(['cargo build --release', 'cargo run --release'])
  })

  it('starts the services a compose file declares', () => {
    const steps = derive({ 'compose.yaml': 'services:\n  db:\n    image: postgres:16\n' }, 'ops')

    expect(steps).toEqual([{
      kind: 'start',
      description: 'Start the declared services',
      command: 'docker compose up -d',
      workingDirectory: 'ops',
      evidence: 'ops/compose.yaml',
    }])
  })

  it('reports nothing for a directory holding no manifest it knows', () => {
    expect(derive({ 'README.md': '# demo\n' })).toEqual([])
  })
})

describe('fingerprinting a derivation', () => {
  it('changes with the commands and not with their descriptions', () => {
    const base = derive({ 'package.json': JSON.stringify({ scripts: { start: 'node .' } }) })
    const relabeled = base.map(step => ({ ...step, description: 'Something else' }))
    const moved = base.map(step => ({ ...step, workingDirectory: 'apps/web' }))

    expect(fingerprintSteps(relabeled)).toBe(fingerprintSteps(base))
    expect(fingerprintSteps(moved)).not.toBe(fingerprintSteps(base))
  })
})

describe('rendering the preview', () => {
  it('names the variables the commands need and leaves every reference unexpanded', () => {
    const block = renderPreview(
      [{ kind: 'start', description: 'Start the application', command: 'node . --db=$DATABASE_URL', workingDirectory: '.' }],
      ['DATABASE_URL'],
    )

    expect(block).toBe('# Requires: $DATABASE_URL\n# Start the application\nnode . --db=$DATABASE_URL')
  })

  it('omits the requirements line when the workspace has no variables', () => {
    expect(renderPreview([], [])).toBe('')
  })
})

describe('reading a .env document', () => {
  it('refuses a name outside the environment-variable grammar', () => {
    const parsed = parseDotenv('9LIVES=cat\n')

    expect(parsed).toEqual({
      ok: false,
      problems: [{ line: 1, message: '"9LIVES" is not a valid environment-variable name' }],
    })
  })

  it('keeps an unquoted value whole when nothing separates it from a hash', () => {
    expect(parseDotenv('URL=https://example.com/#anchor\n')).toEqual({
      ok: true,
      entries: [{ key: 'URL', value: 'https://example.com/#anchor' }],
    })
  })

  it('reads a single-quoted value literally', () => {
    expect(parseDotenv('TOKEN=\'a b\'\n')).toEqual({ ok: true, entries: [{ key: 'TOKEN', value: 'a b' }] })
  })
})

describe('the credential reference of one variable', () => {
  it('refuses a name no reference can be derived from', () => {
    expect(isValidKey('DATABASE_URL')).toBe(true)
    expect(isValidKey('DATABASE URL')).toBe(false)
    expect(() => credentialRefFor('ws-1' as WorkspaceId, 'DATABASE URL')).toThrow(/must match/)
  })

  it('derives the same reference for the same workspace and name', () => {
    const first = credentialRefFor('ws-1' as WorkspaceId, 'DATABASE_URL')

    expect(credentialRefFor('ws-1' as WorkspaceId, 'DATABASE_URL')).toBe(first)
    expect(credentialRefFor('ws-2' as WorkspaceId, 'DATABASE_URL')).not.toBe(first)
    expect(first).toMatch(/^DSH_WSVAR_[0-9A-F]{8}_DATABASE_URL$/)
  })
})
