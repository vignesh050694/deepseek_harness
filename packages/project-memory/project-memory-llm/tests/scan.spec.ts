import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import {
  PRIORITY_PATTERNS,
  SECRET_EXCLUDE_GLOBS,
  VCS_EXCLUDE_GLOBS,
  buildEnumerationArgv,
  enumerateFiles,
  fingerprint,
  priorityRank,
  sampleFiles,
} from '../src/scan.ts'

const roots: string[] = []
const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

/**
 * A workspace ripgrep will treat as a git checkout, so its default ignore
 * rules apply exactly as they do for a real one.
 */
async function seedWorkspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-project-memory-scan-'))
  roots.push(root)
  await mkdir(join(root, '.git'), { recursive: true })
  await mkdir(join(root, 'src'), { recursive: true })
  await mkdir(join(root, 'node_modules'), { recursive: true })
  await writeFile(join(root, '.gitignore'), 'node_modules/\nbuild/\n')
  await writeFile(join(root, 'README.md'), '# Demo')
  await writeFile(join(root, 'package.json'), '{"name":"demo"}')
  await writeFile(join(root, 'src', 'index.ts'), 'export const a = 1')
  await writeFile(join(root, '.env'), 'POSTGRES_PASSWORD=hunter2')
  await writeFile(join(root, '.env.local'), 'API_KEY=sk-secret')
  await writeFile(join(root, 'server.pem'), '-----BEGIN PRIVATE KEY-----')
  await writeFile(join(root, 'node_modules', 'dep.js'), 'module.exports = {}')
  return root
}

async function subprocessContext(): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LocalSubprocessRuntime)
  return ctx
}

const ALL_EXCLUDES = [...VCS_EXCLUDE_GLOBS, ...SECRET_EXCLUDE_GLOBS]

describe('enumeration arguments', () => {
  it('excludes each glob at the root and at every depth', () => {
    const argv = buildEnumerationArgv(['.env', '.git'])
    expect(argv.slice(0, 3)).toEqual(['--files', '--hidden', '--sort=path'])
    expect(argv).toContain('--glob=!.env')
    expect(argv).toContain('--glob=!**/.env')
    expect(argv).toContain('--glob=!.git')
    expect(argv).toContain('--glob=!**/.git')
  })
})

describe('workspace enumeration', () => {
  it('honours .gitignore without parsing it', async () => {
    const root = await seedWorkspace()
    const ctx = await subprocessContext()

    const found = await enumerateFiles(ctx, root, ALL_EXCLUDES, 1000, AbortSignal.timeout(30_000))

    expect(found.paths).toContain('README.md')
    expect(found.paths).toContain('src/index.ts')
    expect(found.paths.some(path => path.includes('node_modules'))).toBe(false)
  })

  it('never lists a secret file, so its contents cannot be read', async () => {
    const root = await seedWorkspace()
    const ctx = await subprocessContext()

    const found = await enumerateFiles(ctx, root, ALL_EXCLUDES, 1000, AbortSignal.timeout(30_000))

    expect(found.paths).not.toContain('.env')
    expect(found.paths).not.toContain('.env.local')
    expect(found.paths).not.toContain('server.pem')
    expect(found.paths.some(path => path.startsWith('.git/'))).toBe(false)
  })

  it('reports the count found before the ceiling cut the list', async () => {
    const root = await seedWorkspace()
    const ctx = await subprocessContext()

    const found = await enumerateFiles(ctx, root, ALL_EXCLUDES, 2, AbortSignal.timeout(30_000))

    expect(found.paths).toHaveLength(2)
    expect(found.totalFiles).toBeGreaterThan(2)
  })
})

describe('sampling order', () => {
  it('reads the files that describe the project before the rest', () => {
    const sampled = sampleFiles(
      ['src/deep/helper.ts', 'zoo.txt', 'package.json', 'README.md', 'src/index.ts'],
      10,
    )
    expect(sampled[0]).toBe('README.md')
    expect(sampled[1]).toBe('package.json')
    expect(sampled.indexOf('src/index.ts')).toBeLessThan(sampled.indexOf('zoo.txt'))
  })

  it('keeps only the configured number of files', () => {
    expect(sampleFiles(['a.ts', 'b.ts', 'c.ts'], 2)).toHaveLength(2)
  })

  it('ranks an unmatched path last', () => {
    expect(priorityRank('README.md')).toBe(0)
    expect(priorityRank('unrelated/file.txt')).toBe(PRIORITY_PATTERNS.length)
  })
})

describe('scan fingerprint', () => {
  it('is stable across ordering and changes with content, additions and count', () => {
    const base = fingerprint([{ path: 'a', version: '1' }, { path: 'b', version: '2' }], 2)

    expect(fingerprint([{ path: 'b', version: '2' }, { path: 'a', version: '1' }], 2)).toBe(base)
    expect(fingerprint([{ path: 'a', version: '9' }, { path: 'b', version: '2' }], 2)).not.toBe(base)
    expect(fingerprint([{ path: 'a', version: '1' }], 2)).not.toBe(base)
    expect(fingerprint([{ path: 'a', version: '1' }, { path: 'b', version: '2' }], 3)).not.toBe(base)
  })
})
