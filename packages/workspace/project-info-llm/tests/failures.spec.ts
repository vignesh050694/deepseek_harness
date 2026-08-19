/**
 * What an analysis does when the workspace or the model does not cooperate:
 * a directory it cannot list, a manifest it cannot read, a cancelled run, and
 * every way a stream can end other than with an answer.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { FsDirEntry, FsInfo, FsTarget } from '@deepseek-ai/dsh-fs'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { ProjectAnalysisRequest } from '@deepseek-ai/dsh-project-info/types'
import { LlmStackAnalyzer } from '../src/index.ts'
import { walkManifests } from '../src/walk.ts'

/** One file the stub filesystem serves, and how it behaves when read. */
interface StubFile {
  /** Freshness token the listing reports, absent when only a stat can answer. */
  version?: string
  /** Token a stat answers with, absent when the target has no metadata at all. */
  statVersion?: string
  /** Content a read returns; a read of a file without one is refused. */
  content?: string
}

/**
 * A filesystem the test drives directly: directories that answer, directories
 * that throw, and files whose metadata and readability are stated per entry.
 */
class StubFs {
  /** Directories the listing knows, keyed by workspace-relative prefix (`''` is the root). */
  readonly directories = new Map<string, Map<string, StubFile | 'directory'>>()

  /** Prefixes whose listing throws instead of answering. */
  readonly unlistable = new Set<string>()

  resolve(path: string): Promise<FsTarget> {
    return Promise.resolve({ targetKey: path as never, displayPath: path })
  }

  listDir(target: FsTarget): Promise<FsDirEntry[]> {
    const prefix = target.displayPath === '.' ? '' : target.displayPath
    if (this.unlistable.has(prefix)) throw new Error(`stub: cannot list '${prefix}'`)
    const children = this.directories.get(prefix) ?? new Map<string, StubFile | 'directory'>()
    return Promise.resolve([...children].map(([name, child]) => ({
      name,
      type: child === 'directory' ? 'directory' as const : 'file' as const,
      target: { targetKey: `${prefix}${name}` as never, displayPath: `${prefix}${name}` },
      ...child === 'directory' || child.version === undefined ? {} : { version: child.version as never },
    })))
  }

  stat(target: FsTarget): Promise<FsInfo | undefined> {
    const file = this.file(target.displayPath)
    if (file?.statVersion === undefined) return Promise.resolve(undefined)
    return Promise.resolve({ version: file.statVersion as never, type: 'file' })
  }

  readBytes(target: FsTarget): Promise<Uint8Array> {
    const file = this.file(target.displayPath)
    if (file?.content === undefined) throw new Error(`stub: cannot read '${target.displayPath}'`)
    return Promise.resolve(new TextEncoder().encode(file.content))
  }

  /** The file one workspace-relative path names, when the stub holds it. */
  private file(path: string): StubFile | undefined {
    const cut = path.lastIndexOf('/')
    const children = this.directories.get(cut === -1 ? '' : path.slice(0, cut + 1))
    const child = children?.get(cut === -1 ? path : path.slice(cut + 1))
    return child === undefined || child === 'directory' ? undefined : child
  }
}

/** The llm double: one scripted answer, then whatever finish the test chose. */
class StubLlm {
  constructor(
    private readonly chunks: readonly StreamChunk[],
  ) {}

  async *stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
    for (const chunk of this.chunks) yield chunk
  }
}

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

/** A context serving the two stubs, as the analyzer reads them. */
function stubContext(fs: StubFs, llm?: StubLlm): Context {
  const ctx = new Context()
  contexts.push(ctx)
  ctx.provide('fs', fs as never)
  if (llm !== undefined) ctx.provide('llm', llm as never)
  return ctx
}

/** The analyzer over a stub context, with the shipped defaults. */
function analyzer(ctx: Context): LlmStackAnalyzer {
  return new LlmStackAnalyzer(ctx, {
    provider: 'openrouter',
    model: 'test-model',
    maxDepth: 4,
    maxManifests: 40,
    maxDirectories: 2000,
    maxFileBytes: 65_536,
    maxInputBytes: 200_000,
    timeoutMs: 180_000,
    maxOutputTokens: 2048,
  })
}

/** One request for the workspace the stubs describe. */
function request(signal = new AbortController().signal): ProjectAnalysisRequest {
  return { workspaceId: 'ws-1' as never, path: '/projects/demo', signal }
}

/** A stream that answers with one technology and ends the given way. */
function stream(finish: StreamChunk): StubLlm {
  const answer = JSON.stringify({
    technologies: [{
      id: 'fastapi', name: 'FastAPI', category: 'backend', role: 'server-framework',
      evidence: 'pyproject.toml',
    }],
  })
  return new StubLlm([
    // A block frame and a usage report are chunks the answer is not built
    // from; the reader keeps only the text and the finish.
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text: answer },
    finish,
  ])
}

describe('a workspace that does not fully cooperate', () => {
  it('walks past a directory it cannot list', async () => {
    const fs = new StubFs()
    fs.directories.set('', new Map([['backend', 'directory'], ['frontend', 'directory']]))
    fs.directories.set('frontend/', new Map([['package.json', { version: '1' }]]))
    fs.unlistable.add('backend/')
    const walk = await walkManifests(stubContext(fs), '/projects/demo', {
      maxDepth: 4, maxFiles: 40, maxDirectories: 2000, signal: new AbortController().signal,
    })
    expect(walk.files.map(file => file.path)).toEqual(['frontend/package.json'])
  })

  it('stats a manifest whose listing carried no freshness token', async () => {
    const fs = new StubFs()
    fs.directories.set('', new Map([
      ['package.json', { statVersion: 'v9' }],
      ['go.mod', {}],
    ]))
    const walk = await walkManifests(stubContext(fs), '/projects/demo', {
      maxDepth: 4, maxFiles: 40, maxDirectories: 2000, signal: new AbortController().signal,
    })
    expect(walk.files).toEqual([
      { path: 'package.json', version: 'v9' },
      // A target the provider has no metadata for still belongs in the walk;
      // it simply cannot make the identity move on its own.
      { path: 'go.mod', version: '' },
    ])
  })

  it('leaves out a manifest it cannot read', async () => {
    const fs = new StubFs()
    fs.directories.set('', new Map([
      ['pyproject.toml', { version: '1', content: '[project]\n' }],
      ['package.json', { version: '1' }],
    ]))
    const llm = stream({ type: 'finish', reason: { kind: 'stop' } })
    const draft = await analyzer(stubContext(fs, llm)).analyze(request())
    expect(draft.sampledFiles).toBe(1)
    expect(draft.technologies.map(entry => entry.id)).toEqual(['fastapi'])
  })

  it('stops a walk the caller cancelled rather than reporting a whole workspace', async () => {
    const fs = new StubFs()
    fs.directories.set('', new Map([['package.json', { version: '1' }]]))
    const aborted = AbortSignal.abort(new Error('the reader closed the dialog'))
    await expect(walkManifests(stubContext(fs), '/projects/demo', {
      maxDepth: 4, maxFiles: 40, maxDirectories: 2000, signal: aborted,
    })).rejects.toThrow('the reader closed the dialog')
  })

  it('stops rather than walking on when a listing fails under a cancelled caller', async () => {
    const fs = new StubFs()
    fs.directories.set('', new Map([['frontend', 'directory']]))
    const controller = new AbortController()
    fs.unlistable.add('frontend/')
    // A refused listing under a cancelled caller is not the same as an
    // unlistable directory: the walk stops instead of reporting a workspace
    // it only partly searched.
    const ctx = stubContext(fs)
    const original = fs.listDir.bind(fs)
    fs.listDir = (target) => {
      if (target.displayPath === 'frontend/') controller.abort(new Error('cancelled mid-walk'))
      return original(target)
    }
    await expect(walkManifests(ctx, '/projects/demo', {
      maxDepth: 4, maxFiles: 40, maxDirectories: 2000, signal: controller.signal,
    })).rejects.toThrow(/cannot list/)
  })

  it('stops reading manifests once the caller cancels', async () => {
    const fs = new StubFs()
    fs.directories.set('', new Map([['pyproject.toml', { version: '1', content: '[project]\n' }]]))
    const controller = new AbortController()
    const ctx = stubContext(fs, stream({ type: 'finish', reason: { kind: 'stop' } }))
    fs.readBytes = () => {
      controller.abort(new Error('cancelled mid-read'))
      throw new Error('stub: read interrupted')
    }
    // The read's own failure is what reaches the caller: swallowing it as an
    // unreadable manifest would report a stack derived from nothing.
    await expect(analyzer(ctx).analyze(request(controller.signal))).rejects.toThrow('stub: read interrupted')
  })
})

describe('a stream that ends without an answer', () => {
  const fs = () => {
    const stub = new StubFs()
    stub.directories.set('', new Map([['pyproject.toml', { version: '1', content: '[project]\n' }]]))
    return stub
  }

  it('reports a transport failure with the code the adapter sent', async () => {
    const llm = stream({
      type: 'finish',
      reason: { kind: 'error', failure: { code: 'LLM_TRANSPORT', message: 'connection reset' } },
    })
    await expect(analyzer(stubContext(fs(), llm)).analyze(request())).rejects.toThrow('connection reset')
  })

  it('reports an aborted generation as the failure it is', async () => {
    const llm = stream({
      type: 'finish',
      reason: { kind: 'aborted', failure: { code: 'LLM_ABORTED', message: 'generation aborted' } },
    })
    await expect(analyzer(stubContext(fs(), llm)).analyze(request())).rejects.toThrow('generation aborted')
  })

  it('reports a tool call this request offers no tool for', async () => {
    const llm = stream({ type: 'finish', reason: { kind: 'tool-calls' } as never })
    await expect(analyzer(stubContext(fs(), llm)).analyze(request())).rejects.toThrow(/requested a tool/)
  })

  it('reports a finish reason it does not know', async () => {
    const llm = stream({ type: 'finish', reason: { kind: 'invented' } as never })
    await expect(analyzer(stubContext(fs(), llm)).analyze(request())).rejects.toThrow(/unsupported finish reason/)
  })

  it('reports a stream that ended without finishing at all', async () => {
    const llm = new StubLlm([{ type: 'text-delta', index: 0, text: '{"technologies": []}' }])
    await expect(analyzer(stubContext(fs(), llm)).analyze(request())).rejects.toThrow(/without finishing/)
  })
})
