import { describe, expect, it } from 'vitest'
import { buildSetupGuide, clonedDirectoryName, extractReadmeSection, renderQuickStart } from '../src/setup.ts'
import { detectTechnologies } from '../src/detect.ts'
import type { ProjectSetupStep } from '../src/types.ts'

/** Build the manifest map a guide is derived from. */
function workspace(files: Record<string, string>): Map<string, string> {
  return new Map(Object.entries(files))
}

/** Build a guide over the stack the same files detect. */
function guideFor(files: Record<string, string>, repositoryUrl?: string) {
  const manifests = workspace(files)
  return buildSetupGuide({
    files: manifests,
    technologies: detectTechnologies(manifests),
    workspacePath: '/home/dev/projects/demo',
    repositoryUrl,
    prerequisiteNames: ['Node.js >=18.0.0'],
  })
}

/** One step of a guide, by id. */
function step(steps: readonly ProjectSetupStep[], id: string): ProjectSetupStep | undefined {
  return steps.find(candidate => candidate.id === id)
}

describe('README section extraction', () => {
  it('takes the section under a setup heading, deeper headings included', () => {
    const section = extractReadmeSection([
      '# Demo',
      '',
      'Intro prose.',
      '',
      '## Getting Started',
      '',
      'Run this:',
      '',
      '### Install',
      '',
      '`npm install`',
      '',
      '## License',
      '',
      'MIT',
    ].join('\n'))
    expect(section?.heading).toBe('Getting Started')
    expect(section?.body).toContain('Run this:')
    expect(section?.body).toContain('### Install')
    expect(section?.body).not.toContain('MIT')
  })

  it('matches a heading regardless of case, decoration or trailing punctuation', () => {
    expect(extractReadmeSection('## 🚀 Quick Start\n\nbody')?.heading).toBe('🚀 Quick Start')
    expect(extractReadmeSection('## **Installation**\n\nbody')?.heading).toBe('Installation')
  })

  it('finds no section when the README has no setup heading', () => {
    expect(extractReadmeSection('# Demo\n\nJust prose.\n')).toBeUndefined()
    expect(extractReadmeSection('plain text with no headings')).toBeUndefined()
  })
})

describe('guidance precedence', () => {
  const readme = '# Demo\n\n## Getting Started\n\nRun `make dev`.\n'

  it('lets an authored setup document outrank a README section', () => {
    const guide = guideFor({ 'SETUP.md': '# Setup\n\nAsk the team.\n', 'README.md': readme })
    expect(guide.source).toStrictEqual({ kind: 'file', path: 'SETUP.md' })
    expect(guide.document).toContain('Ask the team.')
  })

  it('falls back through the authored documents in order', () => {
    expect(guideFor({ 'docs/SETUP.md': 'body' }).source).toStrictEqual({ kind: 'file', path: 'docs/SETUP.md' })
    expect(guideFor({ 'CONTRIBUTING.md': 'body' }).source).toStrictEqual({ kind: 'file', path: 'CONTRIBUTING.md' })
  })

  it('takes the README section when no setup document exists', () => {
    const guide = guideFor({ 'README.md': readme })
    expect(guide.source).toStrictEqual({ kind: 'readme', path: 'README.md', heading: 'Getting Started' })
    expect(guide.document).toBe('Run `make dev`.')
  })

  it('derives the guidance when nothing authored says how to set the project up', () => {
    const guide = guideFor({ 'README.md': '# Demo\n\nProse only.\n' })
    expect(guide.source).toStrictEqual({ kind: 'derived' })
    expect(guide.document).toBeUndefined()
  })

  it('ignores an empty authored document and a README it cannot read headings from', () => {
    expect(guideFor({ 'SETUP.md': '   \n' }).source).toStrictEqual({ kind: 'derived' })
    expect(guideFor({ 'README.rst': 'Getting Started\n===============\n' }).source).toStrictEqual({ kind: 'derived' })
  })

  it('derives the steps even beside an authored document', () => {
    // The Quick Start block is built from the derived steps, and an authored
    // document rarely states the run and test commands in a copyable form.
    const guide = guideFor({ 'SETUP.md': 'Ask the team.', 'package.json': JSON.stringify({ scripts: { dev: 'vite' } }), 'pnpm-lock.yaml': '' })
    expect(step(guide.steps, 'run')?.commands).toStrictEqual(['pnpm run dev'])
  })
})

describe('derived steps', () => {
  it('states the install, run and test commands the manifests prove', () => {
    const guide = guideFor({
      'package.json': JSON.stringify({ scripts: { dev: 'vite', test: 'vitest run' } }),
      'pnpm-lock.yaml': '',
    })
    expect(step(guide.steps, 'install')?.commands).toStrictEqual(['pnpm install'])
    expect(step(guide.steps, 'run')?.commands).toStrictEqual(['pnpm run dev'])
    expect(step(guide.steps, 'test')?.commands).toStrictEqual(['pnpm run test'])
  })

  it('uses the way each package manager runs a script', () => {
    const scripts = JSON.stringify({ scripts: { dev: 'x', test: 'y' } })
    expect(step(guideFor({ 'package.json': scripts, 'yarn.lock': '' }).steps, 'run')?.commands).toStrictEqual(['yarn dev'])
    expect(step(guideFor({ 'package.json': scripts, 'package-lock.json': '' }).steps, 'run')?.commands)
      .toStrictEqual(['npm run dev'])
    expect(step(guideFor({ 'package.json': scripts, 'bun.lockb': '' }).steps, 'run')?.commands)
      .toStrictEqual(['bun run dev'])
  })

  it('names the clone when the workspace came from a repository', () => {
    const guide = guideFor({ 'package.json': '{}' }, 'https://github.com/acme/demo.git')
    expect(step(guide.steps, 'clone')).toMatchObject({
      title: 'Clone the repository',
      commands: ['git clone https://github.com/acme/demo.git', 'cd demo'],
    })
  })

  it('names the directory when the workspace is a local one', () => {
    expect(step(guideFor({ 'package.json': '{}' }).steps, 'clone')).toMatchObject({
      title: 'Open the project',
      commands: ['cd /home/dev/projects/demo'],
    })
  })

  it('copies the environment template the project ships', () => {
    const guide = guideFor({ 'package.json': '{}', '.env.example': 'DATABASE_URL=' })
    expect(step(guide.steps, 'environment')).toMatchObject({ commands: ['cp .env.example .env'] })
    expect(step(guide.steps, 'environment')?.note).toContain('.env.example')
  })

  it('omits the environment step when the project ships no template', () => {
    expect(step(guideFor({ 'package.json': '{}' }).steps, 'environment')).toBeUndefined()
  })

  it('states each migration the detected schema tools run', () => {
    const guide = guideFor({
      'package.json': JSON.stringify({ dependencies: { '@prisma/client': '5.12.0' } }),
      'prisma/schema.prisma': 'datasource db {\n  provider = "postgresql"\n}\n',
      'docker-compose.yml': 'services:\n  db:\n    image: postgres:16\n',
    })
    expect(step(guide.steps, 'database')?.commands).toStrictEqual(['docker compose up -d', 'npx prisma migrate deploy'])
  })

  it('states the Python and Django commands their files prove', () => {
    const guide = guideFor({
      'requirements.txt': 'django==5.0.4\npytest\n',
      'manage.py': 'import django',
      'alembic.ini': '[alembic]',
    })
    expect(step(guide.steps, 'install')?.commands).toStrictEqual(['pip install -r requirements.txt'])
    expect(step(guide.steps, 'database')?.commands).toStrictEqual(['alembic upgrade head', 'python manage.py migrate'])
    expect(step(guide.steps, 'run')?.commands).toStrictEqual(['python manage.py runserver'])
    expect(step(guide.steps, 'test')?.commands).toStrictEqual(['pytest'])
  })

  it('states the Go and Rust commands', () => {
    const go = guideFor({ 'go.mod': 'module x\n\ngo 1.22\n' })
    expect(step(go.steps, 'run')?.commands).toStrictEqual(['go run .'])
    expect(step(go.steps, 'test')?.commands).toStrictEqual(['go test ./...'])
    const rust = guideFor({ 'Cargo.toml': '[package]\nname = "x"\n' })
    expect(step(rust.steps, 'run')?.commands).toStrictEqual(['cargo run'])
    expect(step(rust.steps, 'test')?.commands).toStrictEqual(['cargo test'])
  })

  it('says so rather than guessing when a manifest states no command', () => {
    const guide = guideFor({ 'README.md': '# Demo\n' })
    expect(step(guide.steps, 'install')).toMatchObject({ commands: [] })
    expect(step(guide.steps, 'install')?.note).toContain('No lockfile')
    expect(step(guide.steps, 'run')?.note).toContain('No manifest')
    expect(step(guide.steps, 'test')?.note).toContain('No manifest')
  })

  it('states the Rails commands a Gemfile proves', () => {
    const guide = guideFor({ Gemfile: 'ruby "3.3.0"\ngem "rails", "~> 7.1"\n' })
    expect(step(guide.steps, 'database')?.commands).toStrictEqual(['bin/rails db:migrate'])
    expect(step(guide.steps, 'run')?.commands).toStrictEqual(['bin/rails server'])
  })

  it('reads no script from a manifest that declares none the shell can run', () => {
    // A manifest that parses to something other than an object, and one whose
    // script entry is not a command string.
    expect(step(guideFor({ 'package.json': '[]', 'pnpm-lock.yaml': '' }).steps, 'run')?.commands).toStrictEqual([])
    expect(step(guideFor({ 'package.json': '42', 'pnpm-lock.yaml': '' }).steps, 'run')?.commands).toStrictEqual([])
    expect(step(guideFor({
      'package.json': JSON.stringify({ scripts: { dev: { run: 'vite' } } }),
      'pnpm-lock.yaml': '',
    }).steps, 'run')?.commands).toStrictEqual([])
  })

  it('states no script command for a package manager that runs none', () => {
    // pip installs Python distributions; it does not run package.json scripts.
    const guide = guideFor({
      'requirements.txt': 'flask\n',
      'package.json': JSON.stringify({ scripts: { dev: 'vite' } }),
    })
    expect(step(guide.steps, 'install')?.commands).toStrictEqual(['pip install -r requirements.txt'])
    expect(step(guide.steps, 'run')?.commands).toStrictEqual([])
  })

  it('reads no script from a manifest it cannot parse', () => {
    const guide = guideFor({ 'package.json': '{ broken', 'pnpm-lock.yaml': '' })
    expect(step(guide.steps, 'run')?.commands).toStrictEqual([])
  })

  it('lists the prerequisites the read resolved', () => {
    expect(step(guideFor({ 'package.json': '{}' }).steps, 'prerequisites')?.note)
      .toBe('This project needs Node.js >=18.0.0.')
    const none = buildSetupGuide({
      files: workspace({}),
      technologies: [],
      workspacePath: '/w',
      prerequisiteNames: [],
    })
    expect(step(none.steps, 'prerequisites')?.note).toContain('No manifest')
  })
})

describe('the directory a clone lands in', () => {
  it('takes the repository name, not the workspace name', () => {
    expect(clonedDirectoryName('https://github.com/acme/demo.git')).toBe('demo')
    expect(clonedDirectoryName('https://github.com/acme/demo')).toBe('demo')
    expect(clonedDirectoryName('https://github.com/acme/demo/')).toBe('demo')
    expect(clonedDirectoryName('git@github.com:acme/demo.git')).toBe('demo')
    expect(clonedDirectoryName('https://example.test/r/demo.git?ref=main')).toBe('demo')
  })

  it('echoes back a remote that names no directory', () => {
    expect(clonedDirectoryName('')).toBe('')
    expect(clonedDirectoryName('/')).toBe('/')
  })
})

describe('quick start block', () => {
  it('carries only the steps that have a command, each under its title', () => {
    const guide = guideFor({
      'package.json': JSON.stringify({ scripts: { dev: 'vite', test: 'vitest' } }),
      'pnpm-lock.yaml': '',
      '.env.example': '',
    }, 'https://github.com/acme/demo.git')
    expect(guide.quickStart).toBe([
      '# Clone the repository',
      'git clone https://github.com/acme/demo.git',
      'cd demo',
      '',
      '# Install dependencies',
      'pnpm install',
      '',
      '# Configure the environment',
      'cp .env.example .env',
      '',
      '# Run the development server',
      'pnpm run dev',
      '',
      '# Run the tests',
      'pnpm run test',
    ].join('\n'))
  })

  it('is empty when no step carries a command', () => {
    expect(renderQuickStart([{ id: 'run', title: 'Run', commands: [], note: 'nothing states one' }])).toBe('')
  })
})
