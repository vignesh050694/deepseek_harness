import { describe, expect, it } from 'vitest'
import {
  derivePrerequisites,
  parseVersionOutput,
  prerequisiteStatus,
  satisfiesConstraint,
} from '../src/prerequisites.ts'

/** Build the manifest map a requirement is read from. */
function workspace(files: Record<string, string>): Map<string, string> {
  return new Map(Object.entries(files))
}

describe('constraint comparison', () => {
  it('compares against each ordering operator', () => {
    expect(satisfiesConstraint('18.17.0', '>=18.0.0')).toBe(true)
    expect(satisfiesConstraint('16.14.0', '>=18.0.0')).toBe(false)
    expect(satisfiesConstraint('18.0.0', '>18.0.0')).toBe(false)
    expect(satisfiesConstraint('18.0.1', '>18.0.0')).toBe(true)
    expect(satisfiesConstraint('18.0.0', '<=18.0.0')).toBe(true)
    expect(satisfiesConstraint('19.0.0', '<20')).toBe(true)
    expect(satisfiesConstraint('20.0.0', '<20')).toBe(false)
  })

  it('pads a shorter version with zeroes rather than failing the comparison', () => {
    expect(satisfiesConstraint('18', '>=18.0.0')).toBe(true)
    expect(satisfiesConstraint('v22.19.0', '>=22')).toBe(true)
  })

  it('reads a caret as the same major at or above the stated version', () => {
    expect(satisfiesConstraint('18.3.1', '^18.2.0')).toBe(true)
    expect(satisfiesConstraint('18.1.0', '^18.2.0')).toBe(false)
    expect(satisfiesConstraint('19.0.0', '^18.2.0')).toBe(false)
  })

  it('reads a tilde as the precision the constraint states', () => {
    expect(satisfiesConstraint('3.11.4', '~3.11')).toBe(true)
    expect(satisfiesConstraint('3.12.0', '~3.11')).toBe(false)
    // PEP 440 compatible release, written by Python projects.
    expect(satisfiesConstraint('3.11.9', '~=3.11')).toBe(true)
    expect(satisfiesConstraint('3.11.4', '~3')).toBe(true)
  })

  it('reads a bare version as the precision it states', () => {
    // A `.python-version` holding `3.11` asks for 3.11.x, not for 3.11.0.
    expect(satisfiesConstraint('3.11.4', '3.11')).toBe(true)
    expect(satisfiesConstraint('3.12.1', '3.11')).toBe(false)
  })

  it('reads an equality as the exact version', () => {
    expect(satisfiesConstraint('3.11.4', '==3.11.4')).toBe(true)
    expect(satisfiesConstraint('3.11.5', '==3.11.4')).toBe(false)
    expect(satisfiesConstraint('3.11.4', '=3.11.4')).toBe(true)
  })

  it('satisfies a constraint when any alternative holds', () => {
    // The repository's own engines field.
    expect(satisfiesConstraint('22.19.0', '^22.19 || >=24')).toBe(true)
    expect(satisfiesConstraint('24.1.0', '^22.19 || >=24')).toBe(true)
    expect(satisfiesConstraint('23.0.0', '^22.19 || >=24')).toBe(false)
  })

  it('requires every term of one alternative to hold', () => {
    expect(satisfiesConstraint('3.11.4', '>=3.11,<4')).toBe(true)
    expect(satisfiesConstraint('4.0.0', '>=3.11,<4')).toBe(false)
    expect(satisfiesConstraint('18.5.0', '>=18.0.0 <20')).toBe(true)
    expect(satisfiesConstraint('21.0.0', '>=18.0.0 <20')).toBe(false)
  })

  it('leaves the comparison unmade rather than guessing at what it cannot read', () => {
    expect(satisfiesConstraint('not-a-version', '>=18')).toBeUndefined()
    expect(satisfiesConstraint('18.0.0', '')).toBeUndefined()
    expect(satisfiesConstraint('18.0.0', 'latest')).toBeUndefined()
    expect(satisfiesConstraint('18.0.0', '*')).toBeUndefined()
  })

  it('ignores an unreadable alternative beside a readable one', () => {
    expect(satisfiesConstraint('18.0.0', 'latest || >=18')).toBe(true)
    expect(satisfiesConstraint('17.0.0', 'latest || >=18')).toBe(false)
  })
})

describe('status', () => {
  it('reports a tool the machine does not have as missing', () => {
    expect(prerequisiteStatus('>=18', undefined)).toBe('missing')
  })

  it('treats an unconstrained requirement as satisfied by the tool being installed', () => {
    expect(prerequisiteStatus(undefined, '27.0.1')).toBe('satisfied')
  })

  it('compares against a constraint it can read', () => {
    expect(prerequisiteStatus('>=18.0.0', '18.17.0')).toBe('satisfied')
    expect(prerequisiteStatus('>=18.0.0', '16.14.0')).toBe('mismatch')
  })

  it('leaves a constraint it cannot read unchecked rather than calling it a mismatch', () => {
    expect(prerequisiteStatus('latest', '18.17.0')).toBe('unchecked')
  })
})

describe('version output reading', () => {
  it('reads the version out of each tool banner', () => {
    expect(parseVersionOutput('v22.19.0\n')).toBe('22.19.0')
    expect(parseVersionOutput('Python 3.11.4\n')).toBe('3.11.4')
    expect(parseVersionOutput('go version go1.22.3 darwin/arm64\n')).toBe('1.22.3')
    expect(parseVersionOutput('Docker version 27.0.1, build a1b2c3\n')).toBe('27.0.1')
    expect(parseVersionOutput('cargo 1.77.0 (3fe68eabf 2024-02-29)\n')).toBe('1.77.0')
  })

  it('reads nothing from output that carries no version', () => {
    expect(parseVersionOutput('command not found')).toBeUndefined()
    expect(parseVersionOutput('')).toBeUndefined()
  })
})

describe('requirement derivation', () => {
  it('reads the Node requirement from the engines field', () => {
    const found = derivePrerequisites(workspace({
      'package.json': JSON.stringify({ engines: { node: '>=18.0.0' } }),
    }))
    expect(found).toStrictEqual([{
      id: 'node',
      name: 'Node.js',
      evidence: 'package.json',
      constraint: '>=18.0.0',
      argv: [['node', '--version']],
    }])
  })

  it('falls back to a pinned version file, and to no constraint at all', () => {
    expect(derivePrerequisites(workspace({ 'package.json': '{}', '.nvmrc': '22.19.0\n' }))[0])
      .toMatchObject({ constraint: '22.19.0', evidence: '.nvmrc' })
    expect(derivePrerequisites(workspace({ 'package.json': '{}', '.node-version': '20.11.1' }))[0])
      .toMatchObject({ constraint: '20.11.1', evidence: '.node-version' })
    expect(derivePrerequisites(workspace({ 'package.json': '{}' }))[0])
      .toStrictEqual({ id: 'node', name: 'Node.js', evidence: 'package.json', argv: [['node', '--version']] })
  })

  it('reads no engine from a manifest it cannot parse or that is not an object', () => {
    expect(derivePrerequisites(workspace({ 'package.json': '{ broken' }))[0]?.constraint).toBeUndefined()
    expect(derivePrerequisites(workspace({ 'package.json': '[]' }))[0]?.constraint).toBeUndefined()
    expect(derivePrerequisites(workspace({ 'package.json': '42' }))[0]?.constraint).toBeUndefined()
    expect(derivePrerequisites(workspace({ 'package.json': '{"engines":{"node":18}}' }))[0]?.constraint)
      .toBeUndefined()
  })

  it('requires Node from a pinned version file with no manifest beside it', () => {
    expect(derivePrerequisites(workspace({ '.nvmrc': '22.19.0\n' }))[0])
      .toStrictEqual({
        id: 'node', name: 'Node.js', evidence: '.nvmrc', constraint: '22.19.0', argv: [['node', '--version']],
      })
  })

  it('reads the Python requirement and tries both interpreter names', () => {
    const found = derivePrerequisites(workspace({
      'pyproject.toml': '[project]\nrequires-python = ">=3.11"\n',
    }))
    expect(found[0]).toStrictEqual({
      id: 'python',
      name: 'Python',
      evidence: 'pyproject.toml',
      constraint: '>=3.11',
      argv: [['python3', '--version'], ['python', '--version']],
    })
  })

  it('falls back through the other Python evidence', () => {
    expect(derivePrerequisites(workspace({ '.python-version': '3.12.2' }))[0])
      .toMatchObject({ constraint: '3.12.2', evidence: '.python-version' })
    expect(derivePrerequisites(workspace({ 'requirements.txt': 'flask' }))[0])
      .toMatchObject({ evidence: 'requirements.txt' })
    expect(derivePrerequisites(workspace({ 'setup.py': 'setup()' }))[0]).toMatchObject({ evidence: 'setup.py' })
    expect(derivePrerequisites(workspace({ 'pyproject.toml': '[project]\nname = "x"\n' }))[0]?.constraint)
      .toBeUndefined()
  })

  it('reads the Go toolchain, Rust and Docker requirements', () => {
    expect(derivePrerequisites(workspace({ 'go.mod': 'module x\n\ngo 1.22\n' }))[0])
      .toStrictEqual({ id: 'go', name: 'Go', evidence: 'go.mod', constraint: '1.22', argv: [['go', 'version']] })
    expect(derivePrerequisites(workspace({ 'Cargo.toml': '[package]' }))[0])
      .toStrictEqual({ id: 'rust', name: 'Rust', evidence: 'Cargo.toml', argv: [['cargo', '--version']] })
    expect(derivePrerequisites(workspace({ 'docker-compose.yml': 'services: {}' }))[0])
      .toMatchObject({ id: 'docker', evidence: 'docker-compose.yml' })
    expect(derivePrerequisites(workspace({ Dockerfile: 'FROM node' }))[0]).toMatchObject({ evidence: 'Dockerfile' })
  })

  it('requires nothing of a workspace whose manifests require nothing', () => {
    expect(derivePrerequisites(workspace({ 'README.md': '# Demo' }))).toStrictEqual([])
  })
})
