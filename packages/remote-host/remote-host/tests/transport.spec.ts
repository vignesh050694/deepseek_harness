/**
 * The SSH transport itself, against a doubled ssh2 client: what a handshake
 * accepts and refuses, how a command's deadline and cancellation settle it,
 * and how a channel that cannot be opened is reported.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** How the doubled client answers the next connection and the next channel. */
const server = vi.hoisted(() => ({
  /** Handshake failure to emit instead of `ready`. */
  failure: undefined as { level?: string; code?: string } | undefined,
  /** Host key the endpoint presents. */
  hostKey: 'primary-host-key',
  /** Rejection the exec callback reports instead of a channel. */
  execError: undefined as Error | undefined,
  /** Whether an opened channel settles on its own, or waits to be killed. */
  hold: false,
  stdout: '',
  stderr: '',
  exitCode: 0 as number | null,
  exitSignal: undefined as string | undefined,
  /** Every payload written to a channel's stdin. */
  stdinWrites: [] as Array<string | undefined>,
  /** Every signal a channel was sent. */
  signals: [] as string[],
  /** Whether the client was ended. */
  ended: false,
  /** Emit a second failure after the first settlement, to prove it is ignored. */
  doubleFailure: false,
  /** Emit a failure after `ready`, to prove a settled connection is not re-rejected. */
  failAfterReady: false,
  /** Emit `ready` after a failure, to prove a rejected attempt is not resolved. */
  readyAfterFailure: false,
}))

vi.mock('ssh2', async () => {
  const { EventEmitter } = await import('node:events')

  class FakeChannel extends EventEmitter {
    readonly stderr = new EventEmitter()

    end(payload?: string): void {
      server.stdinWrites.push(payload)
      if (server.hold) return
      setTimeout(() => { this.settle() }, 0)
    }

    settle(): void {
      if (server.stdout !== '') this.emit('data', Buffer.from(server.stdout))
      if (server.stderr !== '') this.stderr.emit('data', Buffer.from(server.stderr))
      this.emit('exit', server.exitCode, server.exitSignal)
      this.emit('close')
    }

    signal(name: string): void {
      server.signals.push(name)
    }

    close(): void {
      this.settle()
    }
  }

  class FakeClient extends EventEmitter {
    connect(config: Record<string, unknown>): void {
      setTimeout(() => {
        const verifier = config.hostVerifier as ((key: Buffer) => boolean) | undefined
        if (verifier?.(Buffer.from(server.hostKey)) === false) {
          this.emit('error', Object.assign(new Error('handshake failed'), { level: 'client-protocol' }))
          return
        }
        if (server.failure !== undefined) {
          this.emit('error', Object.assign(new Error('refused'), server.failure))
          if (server.doubleFailure) this.emit('error', Object.assign(new Error('again'), server.failure))
          if (server.readyAfterFailure) this.emit('ready')
          return
        }
        this.emit('ready')
        if (server.failAfterReady) this.emit('error', Object.assign(new Error('late'), { code: 'ECONNRESET' }))
      }, 0)
    }

    exec(_command: string, callback: (error: Error | undefined, channel: FakeChannel) => void): void {
      callback(server.execError, new FakeChannel())
    }

    end(): void {
      server.ended = true
    }
  }

  return { Client: FakeClient }
})

const { sshConnect, sshExec, sshOpen } = await import('../src/ssh.ts')

const TARGET = {
  host: '10.0.0.5',
  port: 22,
  username: 'ubuntu',
  secret: { kind: 'password' as const, password: 'hunter2' },
}

const KEY_TARGET = {
  ...TARGET,
  secret: { kind: 'privateKey' as const, privateKey: 'PEM', passphrase: 'phrase' },
}

beforeEach(() => {
  server.failure = undefined
  server.hostKey = 'primary-host-key'
  server.execError = undefined
  server.hold = false
  server.stdout = ''
  server.stderr = ''
  server.exitCode = 0
  server.exitSignal = undefined
  server.stdinWrites = []
  server.signals = []
  server.ended = false
  server.doubleFailure = false
  server.failAfterReady = false
  server.readyAfterFailure = false
})

afterEach(() => { vi.useRealTimers() })

describe('opening a connection', () => {
  it('reports the fingerprint of the key the endpoint presented', async () => {
    const connection = await sshConnect(TARGET, 1000, 0)
    expect(connection.hostKeyFingerprint.startsWith('SHA256:')).toBe(true)
  })

  it('authenticates with a private key and its passphrase', async () => {
    await expect(sshConnect(KEY_TARGET, 1000, 0)).resolves.toBeDefined()
  })

  it('authenticates with a private key that has no passphrase', async () => {
    const { passphrase: _dropped, ...secret } = KEY_TARGET.secret
    await expect(sshConnect({ ...TARGET, secret }, 1000, 0)).resolves.toBeDefined()
  })

  it('refuses an endpoint presenting a key other than the pinned one', async () => {
    const pinned = (await sshConnect(TARGET, 1000, 0)).hostKeyFingerprint
    server.hostKey = 'substituted-host-key'
    await expect(sshConnect({ ...TARGET, hostKeyFingerprint: pinned }, 1000, 0)).rejects.toMatchObject({
      code: 'REMOTE_HOST_AUTH_FAILED',
      message: expect.stringContaining('different SSH host key') as unknown as string,
    })
  })

  it('accepts an endpoint whose key matches the pin', async () => {
    const pinned = (await sshConnect(TARGET, 1000, 0)).hostKeyFingerprint
    await expect(sshConnect({ ...TARGET, hostKeyFingerprint: pinned }, 1000, 0)).resolves.toBeDefined()
  })

  it('classifies a handshake refusal and ends the client', async () => {
    server.failure = { level: 'client-authentication' }
    await expect(sshConnect(TARGET, 1000, 0)).rejects.toMatchObject({ code: 'REMOTE_HOST_AUTH_FAILED' })
    expect(server.ended).toBe(true)
  })

  it('ignores a second failure after the first has settled the attempt', async () => {
    server.failure = { code: 'ECONNREFUSED' }
    server.doubleFailure = true
    await expect(sshConnect(TARGET, 1000, 0)).rejects.toMatchObject({ code: 'REMOTE_HOST_UNREACHABLE' })
  })

  it('stays rejected when the handshake reports ready after its failure', async () => {
    server.failure = { code: 'ECONNREFUSED' }
    server.readyAfterFailure = true
    await expect(sshConnect(TARGET, 1000, 0)).rejects.toMatchObject({ code: 'REMOTE_HOST_UNREACHABLE' })
  })

  it('keeps a ready connection when a failure arrives after it settled', async () => {
    server.failAfterReady = true
    await expect(sshConnect(TARGET, 1000, 0)).resolves.toBeDefined()
    expect(server.ended).toBe(false)
  })
})

describe('running a command', () => {
  it('captures both streams and the exit status', async () => {
    server.stdout = 'out'
    server.stderr = 'err'
    server.exitCode = 3
    const { client } = await sshConnect(TARGET, 1000, 0)
    const result = await sshExec(client, 'whoami', { maxBytes: 64 })
    expect(result).toMatchObject({
      exitCode: 3,
      signal: null,
      stdout: { text: 'out', truncated: false },
      stderr: { text: 'err', truncated: false },
    })
  })

  it('writes the supplied stdin before closing the channel', async () => {
    const { client } = await sshConnect(TARGET, 1000, 0)
    await sshExec(client, 'cat', { maxBytes: 64, stdin: 'payload' })
    expect(server.stdinWrites).toEqual(['payload'])
  })

  it('closes stdin with nothing when the caller supplies none', async () => {
    const { client } = await sshConnect(TARGET, 1000, 0)
    await sshExec(client, 'true', { maxBytes: 64 })
    expect(server.stdinWrites).toEqual([undefined])
  })

  it('reports a remote signal by the name the shell gave', async () => {
    server.exitCode = null
    server.exitSignal = 'TERM'
    const { client } = await sshConnect(TARGET, 1000, 0)
    expect(await sshExec(client, 'sleep 60', { maxBytes: 64 })).toMatchObject({ exitCode: null, signal: 'TERM' })
  })

  it('kills the command when its deadline elapses', async () => {
    server.hold = true
    const { client } = await sshConnect(TARGET, 1000, 0)
    const settled = sshExec(client, 'sleep 600', { maxBytes: 64, timeoutMs: 1 })
    await expect(settled).resolves.toBeDefined()
    expect(server.signals).toEqual(['KILL'])
  })

  it('kills the command when the caller aborts', async () => {
    server.hold = true
    const controller = new AbortController()
    const { client } = await sshConnect(TARGET, 1000, 0)
    const settled = sshExec(client, 'sleep 600', { maxBytes: 64, signal: controller.signal })
    controller.abort()
    await expect(settled).resolves.toBeDefined()
    expect(server.signals).toEqual(['KILL'])
  })

  it('rejects a channel the server refused to open', async () => {
    server.execError = Object.assign(new Error('channel open failure'), { code: 'ECONNRESET' })
    const { client } = await sshConnect(TARGET, 1000, 0)
    await expect(sshExec(client, 'whoami', { maxBytes: 64 }))
      .rejects.toMatchObject({ code: 'REMOTE_HOST_UNREACHABLE' })
  })
})

describe('opening a background channel', () => {
  it('hands the caller the opened channel', async () => {
    const { client } = await sshConnect(TARGET, 1000, 0)
    const channel = await sshOpen(client, 'tail -f log', {})
    expect(typeof channel.end).toBe('function')
  })

  it('rejects a channel the server refused to open', async () => {
    server.execError = Object.assign(new Error('channel open failure'), { level: 'client-authentication' })
    const { client } = await sshConnect(TARGET, 1000, 0)
    await expect(sshOpen(client, 'tail -f log', {}))
      .rejects.toMatchObject({ code: 'REMOTE_HOST_AUTH_FAILED' })
  })
})
