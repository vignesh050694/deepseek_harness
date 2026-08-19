import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type { Client } from 'ssh2'
import {
  BoundedCapture, SshConnectionPool, classifyConnectFailure, composeRemoteScript, endpointKey,
  fingerprintOf, shellQuote,
} from '../src/ssh.ts'
import type { SshConnection, SshTarget } from '../src/ssh.ts'
import { RemoteHostError, RemoteHostId } from '../src/runtime.ts'

const ID = RemoteHostId('rhtest')

function target(overrides: Partial<SshTarget> = {}): SshTarget {
  return {
    host: 'sandbox.test',
    port: 22,
    username: 'dev',
    secret: { kind: 'password', password: 'hunter2' },
    ...overrides,
  }
}

/** A connection whose client only has to emit lifecycle events and be endable. */
function fakeConnection(): SshConnection & { ended: () => boolean } {
  const emitter = new EventEmitter()
  let ended = false
  const client = Object.assign(emitter, { end: () => { ended = true } }) as unknown as Client
  return { client, hostKeyFingerprint: 'SHA256:abc', ended: () => ended }
}

describe('remote command composition', () => {
  it('quotes a value containing single quotes so the remote shell reads one word', () => {
    expect(shellQuote("it's")).toBe('\'it\'\\\'\'s\'')
  })

  it('exports the environment, enters the working directory, and aborts when it cannot', () => {
    const script = composeRemoteScript('whoami', { workdir: '/srv/app', env: { TERM: 'dumb' } })
    expect(script).toBe("export TERM='dumb'\ncd '/srv/app' || exit 1\nwhoami")
  })

  it('leaves the working directory to the login shell when none is configured', () => {
    expect(composeRemoteScript('whoami', {})).toBe('whoami')
  })
})

describe('connection failure classification', () => {
  it.each([
    ['client-authentication', undefined, 'REMOTE_HOST_AUTH_FAILED'],
    ['client-timeout', undefined, 'REMOTE_HOST_TIMEOUT'],
    [undefined, 'ECONNREFUSED', 'REMOTE_HOST_UNREACHABLE'],
    [undefined, 'ENOTFOUND', 'REMOTE_HOST_UNREACHABLE'],
  ])('classifies level %s / code %s', (level, code, expected) => {
    const error = Object.assign(new Error('boom'), level === undefined ? { code } : { level })
    expect(classifyConnectFailure(error).code).toBe(expected)
  })

  it('passes a domain error through rather than reclassifying it', () => {
    const original = new RemoteHostError('already classified', 'REMOTE_HOST_NOT_FOUND')
    expect(classifyConnectFailure(original)).toBe(original)
  })

  it('reports an unrecognized failure by its own message', () => {
    expect(classifyConnectFailure(new Error('protocol error'))).toMatchObject({
      code: 'REMOTE_HOST_UNREACHABLE',
      message: 'protocol error',
    })
  })

  it('reports a failure with nothing to say as a bare connection failure', () => {
    expect(classifyConnectFailure({}).message).toBe('connection failed')
  })

  it('never carries the credential into the reported sentence', () => {
    const error = Object.assign(new Error('auth failed'), { level: 'client-authentication' })
    expect(classifyConnectFailure(error).message).not.toContain('hunter2')
  })
})

describe('bounded capture', () => {
  it('keeps output up to the budget and flags what it dropped', () => {
    const capture = new BoundedCapture(4)
    capture.push(Buffer.from('ab'))
    capture.push(Buffer.from('cdef'))
    capture.push(Buffer.from('gh'))
    expect(capture.take()).toEqual({ text: 'abcd', truncated: true })
  })

  it('reports untruncated output that fits', () => {
    const capture = new BoundedCapture(8)
    capture.push(Buffer.from('ok'))
    expect(capture.take()).toEqual({ text: 'ok', truncated: false })
  })
})

describe('host key fingerprints', () => {
  it('spells a key the way OpenSSH does, without base64 padding', () => {
    const printed = fingerprintOf(Buffer.from('key-material'))
    expect(printed.startsWith('SHA256:')).toBe(true)
    expect(printed.endsWith('=')).toBe(false)
  })
})

describe('endpoint identity', () => {
  it('separates two configurations whose credential differs', () => {
    const left = endpointKey(target())
    const right = endpointKey(target({ secret: { kind: 'password', password: 'other' } }))
    expect(left).not.toBe(right)
  })

  it('never spells the credential into the key', () => {
    expect(endpointKey(target())).not.toContain('hunter2')
  })

  it('separates two key credentials whose passphrase differs', () => {
    const withPhrase = endpointKey(target({ secret: { kind: 'privateKey', privateKey: 'PEM', passphrase: 'a' } }))
    const withoutPhrase = endpointKey(target({ secret: { kind: 'privateKey', privateKey: 'PEM' } }))
    expect(withPhrase).not.toBe(withoutPhrase)
  })
})

describe('connection pool', () => {
  it('reuses one connection for repeated calls to the same endpoint', async () => {
    const connection = fakeConnection()
    const connect = vi.fn(async () => connection)
    const pool = new SshConnectionPool(1000, 0, connect)
    expect(await pool.acquire(ID, target())).toBe(connection)
    expect(await pool.acquire(ID, target())).toBe(connection)
    expect(connect).toHaveBeenCalledOnce()
  })

  it('retires a connection opened against a superseded credential', async () => {
    const first = fakeConnection()
    const second = fakeConnection()
    const connect = vi.fn(async () => (connect.mock.calls.length === 1 ? first : second))
    const pool = new SshConnectionPool(1000, 0, connect)
    await pool.acquire(ID, target())
    const next = await pool.acquire(ID, target({ secret: { kind: 'password', password: 'rotated' } }))
    expect(next).toBe(second)
    expect(first.ended()).toBe(true)
  })

  it('reconnects after a pooled connection dies', async () => {
    const first = fakeConnection()
    const second = fakeConnection()
    const connect = vi.fn(async () => (connect.mock.calls.length === 1 ? first : second))
    const pool = new SshConnectionPool(1000, 0, connect)
    await pool.acquire(ID, target())
    first.client.emit('close')
    expect(await pool.acquire(ID, target())).toBe(second)
  })

  it('refuses to hand out a connection once disposed', async () => {
    const connection = fakeConnection()
    const pool = new SshConnectionPool(1000, 0, (async () => connection))
    await pool.acquire(ID, target())
    pool.dispose()
    expect(connection.ended()).toBe(true)
    await expect(pool.acquire(ID, target())).rejects.toMatchObject({ code: 'REMOTE_HOST_CONNECTION_FAILED' })
  })

  it('leaves a reconnected entry alone when a superseded connection dies', async () => {
    const first = fakeConnection()
    const second = fakeConnection()
    const connect = vi.fn(async () => (connect.mock.calls.length === 1 ? first : second))
    const pool = new SshConnectionPool(1000, 0, connect)
    await pool.acquire(ID, target())
    await pool.acquire(ID, target({ secret: { kind: 'password', password: 'rotated' } }))
    // The retired connection's own close fires after the replacement is
    // pooled; evicting on it would drop a live entry.
    first.client.emit('close')
    expect(await pool.acquire(ID, target({ secret: { kind: 'password', password: 'rotated' } }))).toBe(second)
    expect(connect).toHaveBeenCalledTimes(2)
  })

  it('closes a connection that finished its handshake after disposal began', async () => {
    const connection = fakeConnection()
    const pool: SshConnectionPool = new SshConnectionPool(1000, 0, vi.fn(async () => {
      pool.dispose()
      return connection
    }))
    await expect(pool.acquire(ID, target())).rejects.toMatchObject({ code: 'REMOTE_HOST_CONNECTION_FAILED' })
    expect(connection.ended()).toBe(true)
  })

  it('closes one configuration on release without touching the rest', async () => {
    const connection = fakeConnection()
    const pool = new SshConnectionPool(1000, 0, (async () => connection))
    await pool.acquire(ID, target())
    pool.release(ID)
    expect(connection.ended()).toBe(true)
    pool.release(ID)
  })
})
