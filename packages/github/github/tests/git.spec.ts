import { describe, expect, it, vi } from 'vitest'
import { cloneRepo, pullRepo, GIT_FAILURE_TAIL_MAX } from '../src/git.ts'
import type { SubprocessRuntime, SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'

/** Per-spawn settlement of the fake: one entry per git command, in call order. */
interface FakeExit {
  exitCode: number | null
  signal?: NodeJS.Signals | null
  stderr?: string
}

/**
 * A fake subprocess service that resolves git and records spawn specs. Each
 * spawn consumes the next settlement, so a two-command helper can fail on
 * either half.
 */
function fakeSubprocess(exits: FakeExit[], cwdSpy?: (cwd: string) => void) {
  let call = 0
  const spawn = vi.fn((spec: SubprocessSpawnSpec) => {
    if (cwdSpy !== undefined) cwdSpy(spec.cwd)
    const exit = exits[Math.min(call, exits.length - 1)]!
    call += 1
    const stderr = exit.stderr
    return {
      pid: 1,
      stdin: undefined,
      stdout: undefined,
      stderr: undefined,
      collected: stderr === undefined
        ? {}
        : { stderr: { readFrom: () => ({ text: stderr, nextOffset: stderr.length, lossy: false }) } },
      done: Promise.resolve({ exitCode: exit.exitCode, signal: exit.signal ?? null }),
      terminate: () => {},
      waitForExit: async () => true,
    }
  })
  const resolveExecutable = vi.fn(async () => '/usr/bin/git')
  return { spawn, resolveExecutable, runtime: { spawn, resolveExecutable } as unknown as SubprocessRuntime }
}

describe('cloneRepo', () => {
  it('resolves git and spawns a shallow clone into the directory', async () => {
    const { spawn, runtime, resolveExecutable } = fakeSubprocess([{ exitCode: 0 }])
    await cloneRepo({ subprocess: runtime, cloneUrl: 'https://x-access-token:t@github.com/o/r.git', remoteUrl: 'https://github.com/o/r.git', dir: '/tmp/repos/o/r', timeoutMs: 1000 })
    expect(resolveExecutable).toHaveBeenCalledWith('git')
    const spec = spawn.mock.calls[0]![0]
    expect(spec.argv[0]).toBe('/usr/bin/git')
    expect(spec.argv).toContain('clone')
    expect(spec.argv).toContain('https://x-access-token:t@github.com/o/r.git')
    expect(spec.argv).toContain('/tmp/repos/o/r')
  })

  it('replaces the token-bearing origin with the plain remote', async () => {
    const { spawn, runtime } = fakeSubprocess([{ exitCode: 0 }])
    await cloneRepo({ subprocess: runtime, cloneUrl: 'https://x-access-token:t@github.com/o/r.git', remoteUrl: 'https://github.com/o/r.git', dir: '/d', timeoutMs: 1000 })
    expect(spawn).toHaveBeenCalledTimes(2)
    expect(spawn.mock.calls[1]![0].argv).toEqual([
      '/usr/bin/git', '-C', '/d', 'remote', 'set-url', 'origin', 'https://github.com/o/r.git',
    ])
  })

  it('passes the requested branch', async () => {
    const { spawn, runtime } = fakeSubprocess([{ exitCode: 0 }])
    await cloneRepo({ subprocess: runtime, cloneUrl: 'u', remoteUrl: 'r', dir: '/d', defaultBranch: 'main', timeoutMs: 1000 })
    const spec = spawn.mock.calls[0]![0]
    expect(spec.argv).toContain('--branch')
    expect(spec.argv).toContain('main')
  })

  it('throws GITHUB_CLONE_FAILED naming git stderr on a non-zero exit', async () => {
    const { runtime } = fakeSubprocess([{ exitCode: 128, stderr: 'fatal: repository\n  not found\n' }])
    await expect(cloneRepo({ subprocess: runtime, cloneUrl: 'u', remoteUrl: 'r', dir: '/d', timeoutMs: 1000 }))
      .rejects.toMatchObject({
        code: 'GITHUB_CLONE_FAILED',
        message: 'git clone failed: fatal: repository not found',
      })
  })

  it('reports the tail of an overlong stderr', async () => {
    const noise = `${'x'.repeat(GIT_FAILURE_TAIL_MAX)}THE-END`
    const { runtime } = fakeSubprocess([{ exitCode: 1, stderr: noise }])
    await expect(cloneRepo({ subprocess: runtime, cloneUrl: 'u', remoteUrl: 'r', dir: '/d', timeoutMs: 1000 }))
      .rejects.toMatchObject({ message: expect.stringContaining('…') as unknown as string })
    await expect(cloneRepo({ subprocess: runtime, cloneUrl: 'u', remoteUrl: 'r', dir: '/d', timeoutMs: 1000 }))
      .rejects.toMatchObject({ message: expect.stringContaining('THE-END') as unknown as string })
  })

  it('reports a failed origin rewrite rather than leaving the token on disk unnoticed', async () => {
    const { runtime } = fakeSubprocess([{ exitCode: 0 }, { exitCode: 1 }])
    await expect(cloneRepo({ subprocess: runtime, cloneUrl: 'u', remoteUrl: 'r', dir: '/d', timeoutMs: 1000 }))
      .rejects.toMatchObject({
        code: 'GITHUB_CLONE_FAILED',
        message: 'cloned "/d" but could not replace the token-bearing origin URL',
      })
  })

  it('aborts the process tree when the timeout elapses', async () => {
    const { spawn, runtime } = fakeSubprocess([{ exitCode: null, signal: 'SIGTERM' }])
    await expect(cloneRepo({ subprocess: runtime, cloneUrl: 'u', remoteUrl: 'r', dir: '/d', timeoutMs: 5000 }))
      .rejects.toMatchObject({ code: 'GITHUB_CLONE_FAILED' })
    const spec = spawn.mock.calls[0]![0]
    expect(spec.signal).toBeInstanceOf(AbortSignal)
  })
})

describe('pullRepo', () => {
  it('fast-forwards the working copy from the supplied URL', async () => {
    const { spawn, runtime } = fakeSubprocess([{ exitCode: 0 }])
    await pullRepo({
      subprocess: runtime,
      dir: '/d',
      pullUrl: 'https://x-access-token:t@github.com/o/r.git',
      branch: 'main',
      timeoutMs: 1000,
    })
    expect(spawn).toHaveBeenCalledTimes(1)
    expect(spawn.mock.calls[0]![0].argv).toEqual([
      '/usr/bin/git', '-C', '/d', 'pull', '--ff-only', 'https://x-access-token:t@github.com/o/r.git', 'main',
    ])
  })

  it('throws GITHUB_PULL_FAILED when git refuses the fast-forward', async () => {
    const { runtime } = fakeSubprocess([{ exitCode: 1, stderr: 'fatal: Not possible to fast-forward' }])
    await expect(pullRepo({ subprocess: runtime, dir: '/d', pullUrl: 'u', branch: 'main', timeoutMs: 1000 }))
      .rejects.toMatchObject({
        code: 'GITHUB_PULL_FAILED',
        message: 'git pull failed: fatal: Not possible to fast-forward',
      })
  })
})
