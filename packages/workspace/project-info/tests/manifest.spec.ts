/**
 * Manifest reading against a filesystem double. The composition suite proves
 * the read works over the real local provider; these are the arms a real
 * filesystem cannot be made to take on demand — a path that is not a file, a
 * provider that refuses, and a cancellation that lands mid-read.
 */
import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { MANIFEST_PATHS, readManifests } from '../src/manifest.ts'

/** What one path is, as a test states it: file content, a directory, or a refusal. */
type Entry = string | Error | { readonly directory: true }

/** A filesystem seam whose answers each test states directly. */
function fsContext(entries: Record<string, Entry>, onStat?: () => void): Context {
  return {
    fs: {
      resolve: (relative: string) => Promise.resolve(relative),
      stat: (target: string) => {
        onStat?.()
        const entry = entries[target]
        if (entry === undefined) return Promise.resolve(undefined)
        if (typeof entry === 'object' && !(entry instanceof Error)) return Promise.resolve({ type: 'directory' })
        return Promise.resolve({ type: 'file' })
      },
      readBytes: (target: string, _signal: AbortSignal, maxBytes: number) => {
        const entry = entries[target]
        if (entry instanceof Error) return Promise.reject(entry)
        const content = typeof entry === 'string' ? entry : ''
        return Promise.resolve(new TextEncoder().encode(content.slice(0, maxBytes)))
      },
    },
  } as unknown as Context
}

describe('reading a workspace manifest set', () => {
  it('reads every manifest the workspace has and skips the rest', async () => {
    const files = await readManifests(
      fsContext({ 'package.json': '{"name":"demo"}', 'README.md': '# Demo' }),
      '/w',
      1024,
      new AbortController().signal,
    )
    expect([...files.keys()]).toStrictEqual(['package.json', 'README.md'])
    expect(files.get('package.json')).toBe('{"name":"demo"}')
  })

  it('carries the byte ceiling into the read so a long README arrives cut', async () => {
    const files = await readManifests(fsContext({ 'README.md': 'abcdefghij' }), '/w', 4, new AbortController().signal)
    expect(files.get('README.md')).toBe('abcd')
  })

  it('skips a path that exists but is not a file', async () => {
    // `docs/SETUP.md` is a path; a workspace is free to have a directory there.
    const files = await readManifests(
      fsContext({ 'docs/SETUP.md': { directory: true } }), '/w', 1024, new AbortController().signal,
    )
    expect(files.size).toBe(0)
  })

  it('skips a manifest the filesystem policy refuses', async () => {
    const files = await readManifests(
      fsContext({ 'package.json': new Error('denied'), 'README.md': '# Demo' }),
      '/w',
      1024,
      new AbortController().signal,
    )
    // One unreadable manifest never costs the read the rest of them.
    expect([...files.keys()]).toStrictEqual(['README.md'])
  })

  it('rethrows a cancellation that lands mid-read rather than returning a half-read workspace', async () => {
    const controller = new AbortController()
    const failing = vi.fn(() => {
      // Abort after the first stat, then fail the next one the way a
      // cancelled provider does.
      // Cancel and fail inside the same call, the way a provider that was
      // cancelled mid-read behaves.
      controller.abort(new Error('cancelled'))
      throw new Error('aborted')
    })
    await expect(readManifests(
      fsContext({ 'package.json': '{}', 'README.md': '# Demo' }, failing),
      '/w',
      1024,
      controller.signal,
    )).rejects.toThrow()
  })

  it('opens only paths in its fixed list', () => {
    // The read is shallow by design: a project states what it is built from
    // in its manifests, so the cost is a known handful of stats.
    expect(MANIFEST_PATHS).toContain('package.json')
    expect(MANIFEST_PATHS).toContain('prisma/schema.prisma')
    expect(new Set(MANIFEST_PATHS).size).toBe(MANIFEST_PATHS.length)
    expect(MANIFEST_PATHS.every(path => !path.startsWith('/') && !path.includes('..'))).toBe(true)
  })
})
