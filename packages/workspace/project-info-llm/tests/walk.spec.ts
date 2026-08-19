/**
 * The manifest walk: what it finds below a workspace root, what it refuses to
 * descend into, and the identity it derives from what it found.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import { MANIFEST_BASENAMES, SKIP_DIRECTORIES, manifestFingerprint, walkManifests } from '../src/walk.ts'

const roots: string[] = []
const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

/** Write a workspace the walk will search. */
async function seed(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-project-info-llm-'))
  roots.push(root)
  for (const [relative, content] of Object.entries(files)) {
    const target = join(root, relative)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, content)
  }
  return root
}

/** Walk one seeded workspace over the real local filesystem provider. */
async function walk(files: Record<string, string>, limits: Partial<{
  maxDepth: number
  maxFiles: number
  maxDirectories: number
}> = {}) {
  const root = await seed(files)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LocalFileSystem, { cwd: '/' })
  const result = await walkManifests(ctx, root, {
    maxDepth: limits.maxDepth ?? 4,
    maxFiles: limits.maxFiles ?? 40,
    maxDirectories: limits.maxDirectories ?? 2000,
    signal: new AbortController().signal,
  })
  return { root, ctx, result }
}

describe('the manifest walk', () => {
  it('looks for the same manifests project info reads', () => {
    expect(MANIFEST_BASENAMES.has('package.json')).toBe(true)
    expect(MANIFEST_BASENAMES.has('pyproject.toml')).toBe(true)
    // A listed path that names a directory contributes its basename, which is
    // what finds the same file under a package directory.
    expect(MANIFEST_BASENAMES.has('schema.prisma')).toBe(true)
    expect(MANIFEST_BASENAMES.has('prisma/schema.prisma')).toBe(false)
  })

  it('finds the manifests a monorepo states its stack in', async () => {
    const { result } = await walk({
      'frontend/package.json': '{}',
      'backend/pyproject.toml': '[project]\n',
      'backend/src/app.py': 'x = 1\n',
    })
    expect(result.files.map(file => file.path).sort())
      .toEqual(['backend/pyproject.toml', 'frontend/package.json'])
    expect(result.truncated).toBe(false)
  })

  it('finds the root manifest before the nested ones', async () => {
    const { result } = await walk({
      'package.json': '{}',
      'apps/web/package.json': '{}',
    })
    expect(result.files[0]?.path).toBe('package.json')
  })

  it('never descends into a dependency tree or a build output', async () => {
    const { result } = await walk({
      'package.json': '{}',
      'node_modules/left-pad/package.json': '{}',
      'dist/package.json': '{}',
      '.git/package.json': '{}',
    })
    expect(result.files.map(file => file.path)).toEqual(['package.json'])
    expect(SKIP_DIRECTORIES.has('node_modules')).toBe(true)
  })

  it('stops at the depth budget', async () => {
    const { result } = await walk({ 'a/b/package.json': '{}' }, { maxDepth: 1 })
    expect(result.files).toEqual([])
  })

  it('reports a walk the file budget cut short', async () => {
    const { result } = await walk({
      'a/package.json': '{}',
      'b/package.json': '{}',
      'c/package.json': '{}',
    }, { maxFiles: 2 })
    expect(result.files.length).toBe(2)
    expect(result.truncated).toBe(true)
  })

  it('reports a walk the directory budget cut short', async () => {
    const { result } = await walk({
      'a/package.json': '{}',
      'b/package.json': '{}',
    }, { maxDirectories: 1 })
    expect(result.truncated).toBe(true)
  })

  it('carries no file when the workspace holds no manifest', async () => {
    const { result } = await walk({ 'src/main.rs': 'fn main() {}\n' })
    expect(result.files).toEqual([])
    expect(result.truncated).toBe(false)
  })
})

describe('the walk identity', () => {
  it('is the same for the same manifests in any order', () => {
    const left = manifestFingerprint([{ path: 'a/package.json', version: '1' }, { path: 'b/go.mod', version: '2' }])
    const right = manifestFingerprint([{ path: 'b/go.mod', version: '2' }, { path: 'a/package.json', version: '1' }])
    expect(left).toBe(right)
  })

  it('moves when a manifest changes, appears, or disappears', () => {
    const base = manifestFingerprint([{ path: 'a/package.json', version: '1' }])
    expect(manifestFingerprint([{ path: 'a/package.json', version: '2' }])).not.toBe(base)
    expect(manifestFingerprint([])).not.toBe(base)
    expect(manifestFingerprint([
      { path: 'a/package.json', version: '1' },
      { path: 'b/go.mod', version: '1' },
    ])).not.toBe(base)
  })

  it('changes when a real workspace manifest is edited', async () => {
    const { ctx, root, result } = await walk({ 'package.json': '{}' })
    const before = manifestFingerprint(result.files)
    await writeFile(join(root, 'package.json'), '{"name":"demo"}')
    const after = await walkManifests(ctx, root, {
      maxDepth: 4,
      maxFiles: 40,
      maxDirectories: 2000,
      signal: new AbortController().signal,
    })
    expect(manifestFingerprint(after.files)).not.toBe(before)
  })
})
