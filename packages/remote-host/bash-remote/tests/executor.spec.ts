/**
 * RemoteBashExecutor routing: a spec with no target keeps the inherited local
 * path (a real process on this machine), one with a target runs on the doubled
 * remote and reports its exit facts, and a sandbox that cannot be reached fails
 * the call terminally with the recovery a person has.
 */

import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { LocalSandboxProvider } from '@deepseek-ai/dsh-sandbox-local'
import { SandboxPolicyService } from '@deepseek-ai/dsh-sandbox-policy'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import { sandboxConnectionError } from '@deepseek-ai/dsh-remote-host'
import { RemoteBashExecutor, RemoteStreamBuffer, nodeSignal } from '../src/index.ts'

const contexts: Context[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

/** One doubled remote channel: it replays a scripted answer when its stdin closes. */
class FakeChannel extends EventEmitter {
  readonly stderr = new EventEmitter()
  readonly stdinWrites: Array<string | undefined> = []
  killed = false

  constructor(private readonly answer: {
    stdout?: string
    stderr?: string
    exitCode?: number | null
    signal?: string
    hold?: boolean
  }) {
    super()
  }

  end(payload?: string): void {
    this.stdinWrites.push(payload)
    if (this.answer.hold === true) return
    setTimeout(() => { this.settle() }, 0)
  }

  /** Emit the scripted output and close, as a remote shell would. */
  settle(): void {
    if (this.answer.stdout !== undefined) this.emit('data', Buffer.from(this.answer.stdout))
    if (this.answer.stderr !== undefined) this.stderr.emit('data', Buffer.from(this.answer.stderr))
    this.emit('exit', this.answer.exitCode ?? 0, this.answer.signal)
    this.emit('close')
  }

  signal(): void { this.killed = true }

  close(): void {
    // A closed channel settles like a killed remote command would.
    this.emit('exit', null, 'KILL')
    this.emit('close')
  }
}

/** A remote-host service double: one configuration, one scripted channel per exec. */
function makeRemoteHosts(answer: ConstructorParameters<typeof FakeChannel>[0], workdir?: string) {
  const channels: FakeChannel[] = []
  const scripts: string[] = []
  const state = { refuseChannel: undefined as Error | undefined }
  const client = {
    exec: (command: string, callback: (error: Error | undefined, channel: FakeChannel) => void) => {
      scripts.push(command)
      const channel = new FakeChannel(answer)
      channels.push(channel)
      callback(state.refuseChannel, channel)
    },
  }
  return {
    channels,
    scripts,
    /** Set to make the doubled machine refuse the next channel it is asked for. */
    set refuseChannel(error: Error | undefined) {
      state.refuseChannel = error
    },
    get stdinWrites(): Array<string | undefined> {
      return channels.flatMap(channel => channel.stdinWrites)
    },
    service: {
      connect: vi.fn(async () => ({
        host: { id: 'rh1', name: 'Dev EC2', workdir },
        connection: { client, hostKeyFingerprint: 'SHA256:abc' },
      })),
    },
  }
}

async function setup(remoteHosts: unknown) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LocalSandboxProvider, {})
  await ctx.plugin(SandboxPolicyService, { mode: 'danger-full-access', workspaceRoot: process.cwd() })
  await ctx.plugin(LocalSubprocessRuntime)
  ctx.provide('remoteHosts', remoteHosts)
  await ctx.plugin(RemoteBashExecutor, { cwd: process.cwd(), timeoutMs: 5_000 })
  return ctx.shell as RemoteBashExecutor
}

const TARGET = { id: 'rh1', name: 'Dev EC2' }

describe('routing', () => {
  it('advertises that it honors a resolved remote target', async () => {
    const executor = await setup(makeRemoteHosts({}).service)
    expect(executor.remoteCapable).toBe(true)
  })

  it('carries a resolved target through onto the spec', async () => {
    const executor = await setup(makeRemoteHosts({}).service)
    expect(executor.resolve({ command: 'true', remote: TARGET }).remote).toEqual(TARGET)
  })

  it('starts a background spec with no target on this machine', async () => {
    const remote = makeRemoteHosts({})
    const executor = await setup(remote.service)
    const proc = executor.start(executor.resolve({ command: 'printf local' }))
    await proc.done
    expect(proc.status).toBe('completed')
    expect(remote.service.connect).not.toHaveBeenCalled()
  })

  it('runs a spec with no target on this machine, never touching the remote', async () => {
    const remote = makeRemoteHosts({})
    const executor = await setup(remote.service)
    const result = await executor.run(executor.resolve({ command: 'printf local' }))
    expect(result.stdout.text).toBe('local')
    expect(remote.service.connect).not.toHaveBeenCalled()
  })
})

describe('running on the remote', () => {
  it('reports the remote command output and exit code', async () => {
    const remote = makeRemoteHosts({ stdout: 'ubuntu\n', exitCode: 0 })
    const executor = await setup(remote.service)
    const result = await executor.run(executor.resolve({ command: 'whoami', remote: TARGET }))
    expect(result.stdout.text).toBe('ubuntu\n')
    expect(result.exitCode).toBe(0)
    expect(result.timedOut).toBe(false)
    expect(result.sandbox).toBeUndefined()
  })

  it('reports a nonzero exit and stderr as a result, not a rejection', async () => {
    const remote = makeRemoteHosts({ stderr: 'no such file\n', exitCode: 2 })
    const executor = await setup(remote.service)
    const result = await executor.run(executor.resolve({ command: 'cat missing', remote: TARGET }))
    expect(result.exitCode).toBe(2)
    expect(result.stderr.text).toBe('no such file\n')
  })

  it('projects a remote signal onto the seam vocabulary', async () => {
    const remote = makeRemoteHosts({ exitCode: null, signal: 'KILL' })
    const executor = await setup(remote.service)
    const result = await executor.run(executor.resolve({ command: 'sleep 60', remote: TARGET }))
    expect(result.signal).toBe('SIGKILL')
  })

  it('enters the configuration working directory, never the local workdir', async () => {
    const remote = makeRemoteHosts({ stdout: 'ok' }, '/srv/app')
    const executor = await setup(remote.service)
    await executor.run(executor.resolve({ command: 'pwd', workdir: '/Users/dev/project', remote: TARGET }))
    expect(remote.scripts[0]).toContain("cd '/srv/app'")
    expect(remote.scripts[0]).not.toContain('/Users/dev/project')
  })

  it('runs in the login shell directory when the configuration names none', async () => {
    const remote = makeRemoteHosts({ stdout: 'ok' })
    const executor = await setup(remote.service)
    await executor.run(executor.resolve({ command: 'pwd', workdir: '/Users/dev/project', remote: TARGET }))
    expect(remote.scripts[0]).not.toContain('cd ')
  })

  it('writes the caller stdin to the remote command', async () => {
    const remote = makeRemoteHosts({ stdout: 'ok' })
    const executor = await setup(remote.service)
    await executor.run(executor.resolve({ command: 'cat', stdin: 'payload', remote: TARGET }))
    expect(remote.stdinWrites).toEqual(['payload'])
  })

  it('reports a routed command its own deadline cut short', async () => {
    const remote = makeRemoteHosts({ hold: true })
    const executor = await setup(remote.service)
    const result = await executor.run(executor.resolve({ command: 'sleep 600', timeoutMs: 1, remote: TARGET }))
    expect(result.timedOut).toBe(true)
    expect(result.aborted).toBe(false)
  })

  it('reports a routed command the caller aborted', async () => {
    const remote = makeRemoteHosts({ hold: true })
    const executor = await setup(remote.service)
    const controller = new AbortController()
    const settled = executor.run(executor.resolve({ command: 'sleep 600', signal: controller.signal, remote: TARGET }))
    controller.abort()
    const result = await settled
    expect(result.aborted).toBe(true)
    expect(result.timedOut).toBe(false)
  })

  it('exports the same model-friendly terminal environment local commands get', async () => {
    const remote = makeRemoteHosts({ stdout: 'ok' })
    const executor = await setup(remote.service)
    await executor.run(executor.resolve({ command: 'echo hi', remote: TARGET }))
    expect(remote.scripts[0]).toContain("export TERM='dumb'")
  })

  it('fails a routed call whose channel the machine refused to open', async () => {
    const remote = makeRemoteHosts({})
    remote.refuseChannel = new Error('channel open failure')
    const executor = await setup(remote.service)
    await expect(executor.run(executor.resolve({ command: 'whoami', remote: TARGET }))).rejects.toMatchObject({
      code: 'REMOTE_HOST_CONNECTION_FAILED',
      message: expect.stringContaining('channel open failure') as unknown as string,
    })
  })

  it('fails a routed call terminally when the sandbox cannot be reached', async () => {
    const service = {
      connect: vi.fn(async () => { throw sandboxConnectionError('Dev EC2', 'Host unreachable') }),
    }
    const executor = await setup(service)
    await expect(executor.run(executor.resolve({ command: 'whoami', remote: TARGET }))).rejects.toMatchObject({
      code: 'REMOTE_HOST_CONNECTION_FAILED',
      message: expect.stringContaining('Host unreachable') as unknown as string,
    })
  })
})

describe('background runs on the remote', () => {
  it('settles the handle and delivers the remote output through the read path', async () => {
    const remote = makeRemoteHosts({ stdout: 'line one\n', exitCode: 0 })
    const executor = await setup(remote.service)
    const proc = executor.start(executor.resolve({ command: 'tail -f log', remote: TARGET }))
    await proc.done
    expect(proc.status).toBe('completed')
    expect(proc.readOutput().delta).toBe('line one\n')
  })

  it('enters the configuration working directory for a background command', async () => {
    const remote = makeRemoteHosts({ stdout: 'ok' }, '/srv/app')
    const executor = await setup(remote.service)
    const proc = executor.start(executor.resolve({ command: 'pwd', remote: TARGET }))
    await proc.done
    expect(remote.scripts[0]).toContain("cd '/srv/app'")
  })

  it('reports a background start that failed with something other than an error', async () => {
    const service = { connect: vi.fn(async () => { throw 'the pool is gone' }) }
    const executor = await setup(service)
    const proc = executor.start(executor.resolve({ command: 'tail -f log', remote: TARGET }))
    await proc.done
    expect(proc.readOutput().delta).toContain('the pool is gone')
  })

  it('reports a connection that failed before the command started', async () => {
    const service = {
      connect: vi.fn(async () => { throw sandboxConnectionError('Dev EC2', 'Host unreachable') }),
    }
    const executor = await setup(service)
    const proc = executor.start(executor.resolve({ command: 'tail -f log', remote: TARGET }))
    await proc.done
    expect(proc.status).toBe('killed')
    expect(proc.readOutput().delta).toContain('Host unreachable')
  })

  it('appends a stderr section after stdout that did not end in a newline', async () => {
    const remote = makeRemoteHosts({ stdout: 'no newline', stderr: 'warning', exitCode: 0 })
    const executor = await setup(remote.service)
    const proc = executor.start(executor.resolve({ command: 'noisy', remote: TARGET }))
    await proc.done
    expect(proc.readOutput().delta).toBe('no newline\n[stderr]\nwarning')
  })

  it('writes the caller stdin to a background command', async () => {
    const remote = makeRemoteHosts({ stdout: 'ok' })
    const executor = await setup(remote.service)
    const proc = executor.start(executor.resolve({ command: 'cat', stdin: 'payload', remote: TARGET }))
    await proc.done
    expect(remote.stdinWrites).toEqual(['payload'])
  })

  it('runs in the login shell directory when the configuration names none', async () => {
    const remote = makeRemoteHosts({ stdout: 'ok' })
    const executor = await setup(remote.service)
    const proc = executor.start(executor.resolve({ command: 'pwd', remote: TARGET }))
    await proc.done
    expect(remote.scripts[0]).not.toContain('cd ')
  })

  it('settles a background command the remote signalled as killed', async () => {
    const remote = makeRemoteHosts({ exitCode: null, signal: 'KILL' })
    const executor = await setup(remote.service)
    const proc = executor.start(executor.resolve({ command: 'sleep 600', remote: TARGET }))
    await proc.done
    expect(proc.status).toBe('killed')
    expect(proc.signal).toBe('SIGKILL')
  })

  it('kills a remote command whose channel was still opening', async () => {
    const remote = makeRemoteHosts({ hold: true })
    const executor = await setup(remote.service)
    const proc = executor.start(executor.resolve({ command: 'sleep 600', remote: TARGET }))
    // The kill lands before `connect` resolves, so the pump honors it as soon
    // as the channel exists rather than leaking a live remote command.
    expect(proc.kill()).toBe(true)
    await proc.done
    expect(remote.channels[0]?.killed).toBe(true)
    expect(proc.status).toBe('killed')
  })

  it('kills a running remote command through the channel', async () => {
    const remote = makeRemoteHosts({ hold: true })
    const executor = await setup(remote.service)
    const proc = executor.start(executor.resolve({ command: 'sleep 600', remote: TARGET }))
    // The channel opens on a later microtask, so the kill lands once it exists.
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(proc.kill()).toBe(true)
    expect(remote.channels[0]?.killed).toBe(true)
    expect(proc.kill()).toBe(false)
  })
})

describe('bounded background buffers', () => {
  it('drains only what arrived since the previous read', () => {
    const buffer = new RemoteStreamBuffer(64)
    buffer.push(Buffer.from('first'))
    expect(buffer.drain()).toEqual({ text: 'first', lossy: false })
    buffer.push(Buffer.from('second'))
    expect(buffer.drain()).toEqual({ text: 'second', lossy: false })
  })

  it('flags a read that lost output to the retained-tail budget', () => {
    const buffer = new RemoteStreamBuffer(4)
    buffer.push(Buffer.from('abcdef'))
    expect(buffer.drain()).toEqual({ text: 'abcd', lossy: true })
    expect(buffer.drain()).toEqual({ text: '', lossy: false })
  })

  it('drops everything that arrives once the budget is already full', () => {
    const buffer = new RemoteStreamBuffer(2)
    buffer.push(Buffer.from('ab'))
    buffer.push(Buffer.from('cd'))
    expect(buffer.drain()).toEqual({ text: 'ab', lossy: true })
  })
})

describe('signal projection', () => {
  it.each([
    [null, null],
    ['KILL', 'SIGKILL'],
    ['SIGTERM', 'SIGTERM'],
  ])('projects %s', (input, expected) => {
    expect(nodeSignal(input)).toBe(expected)
  })
})
