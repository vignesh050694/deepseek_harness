import { describe, expect, it } from 'vitest'
import type { SubprocessHandle, SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { observeWorkspace, parsePorcelainStatus } from '../src/git.ts'
import { TEST_CONFIG } from './helpers.ts'

/** One scripted git invocation. */
interface ScriptedRun {
  readonly exitCode: number
  readonly stdout?: string
  /** Omit the collected stdout reader entirely, as a non-collecting spawn would. */
  readonly withoutStdout?: boolean
  /** Settle `done` only when the test resolves this deferred run. */
  readonly deferred?: PromiseWithResolvers<{ exitCode: number }>
}

/** Record the commands a test issued and reply from a script. */
class FakeSubprocess {
  readonly argvs: string[][] = []
  spawnFailure: Error | undefined
  resolveFailure: Error | undefined

  constructor(private readonly script: readonly ScriptedRun[]) {}

  resolveExecutable(name: string): Promise<string> {
    return this.resolveFailure === undefined
      ? Promise.resolve(`/usr/bin/${name}`)
      : Promise.reject(this.resolveFailure)
  }

  spawn(spec: { argv: readonly string[] }): SubprocessHandle {
    this.argvs.push([...spec.argv])
    if (this.spawnFailure !== undefined) throw this.spawnFailure
    const run = this.script[this.argvs.length - 1] ?? { exitCode: 0 }
    return {
      collected: {
        ...(run.withoutStdout === true
          ? {}
          : { stdout: { readFrom: () => ({ text: run.stdout ?? '' }) } }),
        stderr: { readFrom: () => ({ text: '' }) },
      },
      done: run.deferred?.promise ?? Promise.resolve({ exitCode: run.exitCode }),
    } as unknown as SubprocessHandle
  }

  get runtime(): SubprocessRuntime {
    return this as unknown as SubprocessRuntime
  }
}

/** Observe a workspace through a scripted git. */
function observe(subprocess: FakeSubprocess): ReturnType<typeof observeWorkspace> {
  return observeWorkspace({
    subprocess: subprocess.runtime,
    cwd: '/workspace',
    timeoutMs: TEST_CONFIG.gitTimeoutMs,
    outputMaxBytes: TEST_CONFIG.gitOutputMaxBytes,
  })
}

describe('porcelain parsing', () => {
  it('classifies added, modified, deleted, and untracked paths', () => {
    expect(parsePorcelainStatus([
      ' M src/a.ts',
      'A  src/new.ts',
      ' D src/gone.ts',
      'D  src/staged-gone.ts',
      '?? scratch.txt',
      'MM src/both.ts',
      '',
    ].join('\0'))).toEqual([
      { path: 'src/a.ts', operationType: 'modified' },
      { path: 'src/new.ts', operationType: 'created' },
      { path: 'src/gone.ts', operationType: 'deleted' },
      { path: 'src/staged-gone.ts', operationType: 'deleted' },
      { path: 'scratch.txt', operationType: 'created' },
      { path: 'src/both.ts', operationType: 'modified' },
    ])
  })

  it('reports a rename as its origin deleted and its destination created', () => {
    expect(parsePorcelainStatus(
      ['R  src/new.ts', 'src/old.ts', 'C  src/copy.ts', 'src/source.ts', ''].join('\0'),
    )).toEqual([
      { path: 'src/old.ts', operationType: 'deleted' },
      { path: 'src/new.ts', operationType: 'created' },
      { path: 'src/source.ts', operationType: 'deleted' },
      { path: 'src/copy.ts', operationType: 'created' },
    ])
  })

  it('preserves paths containing spaces and skips truncated records', () => {
    expect(parsePorcelainStatus([' M my dir/a b.ts', 'R  x.ts', '', 'xy', ''].join('\0'))).toEqual([
      { path: 'my dir/a b.ts', operationType: 'modified' },
      { path: 'x.ts', operationType: 'created' },
    ])
  })

  it('returns nothing for a clean tree', () => {
    expect(parsePorcelainStatus('')).toEqual([])
  })
})

describe('workspace observation', () => {
  it('reports HEAD and the changed paths of a repository', async () => {
    const subprocess = new FakeSubprocess([
      { exitCode: 0, stdout: 'abc123def\n' },
      { exitCode: 0, stdout: [' D auth.py', '?? notes.md', ''].join('\0') },
    ])
    await expect(observe(subprocess)).resolves.toEqual({
      baseCommitSha: 'abc123def',
      entries: [
        { path: 'auth.py', operationType: 'deleted' },
        { path: 'notes.md', operationType: 'created' },
      ],
    })
    expect(subprocess.argvs[0]).toEqual(['/usr/bin/git', '-C', '/workspace', 'rev-parse', 'HEAD'])
    expect(subprocess.argvs[1]).toEqual([
      '/usr/bin/git', '-C', '/workspace', 'status', '--porcelain=v1', '-z',
    ])
  })

  it('reports the empty observation when git is missing, absent, or failing', async () => {
    const empty = { baseCommitSha: null, entries: [] }

    const missing = new FakeSubprocess([])
    missing.resolveFailure = new Error('git not found on PATH')
    await expect(observe(missing)).resolves.toEqual(empty)
    expect(missing.argvs).toEqual([])

    const notARepo = new FakeSubprocess([{ exitCode: 128 }])
    await expect(observe(notARepo)).resolves.toEqual(empty)
    expect(notARepo.argvs).toHaveLength(1)

    const statusFailed = new FakeSubprocess([{ exitCode: 0, stdout: 'sha' }, { exitCode: 1 }])
    await expect(observe(statusFailed)).resolves.toEqual(empty)

    const unspawnable = new FakeSubprocess([])
    unspawnable.spawnFailure = new Error('EAGAIN')
    await expect(observe(unspawnable)).resolves.toEqual(empty)
  })

  it('reads an empty result from a command that collected no stdout', async () => {
    const subprocess = new FakeSubprocess([{ exitCode: 0, withoutStdout: true }])
    await expect(observe(subprocess)).resolves.toEqual({ baseCommitSha: null, entries: [] })
  })

  it('terminates the running command when the caller aborts mid-observation', async () => {
    const deferred = Promise.withResolvers<{ exitCode: number }>()
    const subprocess = new FakeSubprocess([{ exitCode: 0, deferred }])
    const controller = new AbortController()
    const pending = observeWorkspace({
      subprocess: subprocess.runtime,
      cwd: '/workspace',
      timeoutMs: TEST_CONFIG.gitTimeoutMs,
      outputMaxBytes: TEST_CONFIG.gitOutputMaxBytes,
      signal: controller.signal,
    })
    await Promise.resolve()
    await Promise.resolve()
    controller.abort()
    deferred.resolve({ exitCode: 143 })
    await expect(pending).resolves.toEqual({ baseCommitSha: null, entries: [] })
  })
})
