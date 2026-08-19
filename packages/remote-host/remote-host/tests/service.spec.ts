/**
 * RemoteHostService behavior against a doubled SSH server: what it stores and
 * refuses to store, where the credential goes, how a connection test reports
 * each refusal, and which session a routed command belongs to.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import RemoteHostService, { RemoteHostId, secretRefFor } from '../src/index.ts'

/** How the doubled server answers the next connection and probe. */
const server = vi.hoisted(() => ({
  failure: undefined as { level?: string; code?: string } | undefined,
  hostKey: 'primary-host-key',
  probeExitCode: 0,
  probeStdout: 'Linux 6.1.0',
  probeStderr: '',
  /** Every connection config the double received, for asserting what was negotiated. */
  connects: [] as Array<Record<string, unknown>>,
  /** Every remote script the double was asked to run. */
  scripts: [] as string[],
}))

vi.mock('ssh2', async () => {
  const { EventEmitter } = await import('node:events')

  class FakeChannel extends EventEmitter {
    readonly stderr = new EventEmitter()
    end(): void {
      setTimeout(() => {
        if (server.probeStdout !== '') this.emit('data', Buffer.from(server.probeStdout))
        if (server.probeStderr !== '') this.stderr.emit('data', Buffer.from(server.probeStderr))
        this.emit('exit', server.probeExitCode, undefined)
        this.emit('close')
      }, 0)
    }

    signal(): void {}
    close(): void {}
  }

  class FakeClient extends EventEmitter {
    connect(config: Record<string, unknown>): void {
      server.connects.push(config)
      setTimeout(() => {
        const verifier = config.hostVerifier as ((key: Buffer) => boolean) | undefined
        const accepted = verifier?.(Buffer.from(server.hostKey)) ?? true
        if (!accepted) {
          this.emit('error', Object.assign(new Error('handshake failed'), { level: 'client-protocol' }))
          return
        }
        if (server.failure !== undefined) {
          this.emit('error', Object.assign(new Error('refused'), server.failure))
          return
        }
        this.emit('ready')
      }, 0)
    }

    exec(command: string, callback: (error: Error | undefined, channel: FakeChannel) => void): void {
      server.scripts.push(command)
      callback(undefined, new FakeChannel())
    }

    end(): void {}
  }

  return { Client: FakeClient }
})

/** A credential seam double that records what the domain stored. */
function makeCredentials(writable = true) {
  const values = new Map<string, string>()
  return {
    values,
    resolve: vi.fn(async (ref: string) => {
      const value = values.get(ref)
      return value === undefined ? undefined : { value, source: 'file' }
    }),
    describe: vi.fn(async (ref: string) => ({
      configured: values.has(ref),
      source: values.has(ref) ? 'file' : undefined,
      writable,
    })),
    set: vi.fn(async (ref: string, value: string) => { values.set(ref, value) }),
    unset: vi.fn(async (ref: string) => { values.delete(ref) }),
  }
}

const contexts: Context[] = []

/**
 * A medium already holding one configuration, in the spelling a document
 * written before host-key pinning and verification stamps carried.
 */
function legacyPool(): MemoryMediaPool {
  const pool = new MemoryMediaPool()
  pool.versions.set('remote_host', 0)
  pool.media.set('remote_host', {
    tables: new Map(),
    global: {
      hosts: [{
        id: 'rhlegacy',
        name: 'Legacy VM',
        host: '10.0.0.7',
        port: 22,
        username: 'ubuntu',
        authKind: 'password',
        createdAt: 1,
        updatedAt: 1,
      }],
    },
  })
  return pool
}

async function harness(
  credentials = makeCredentials(),
  config: Record<string, unknown> = {},
  pool = new MemoryMediaPool(),
) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend(pool))
  const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  ctx.provide('credentials', credentials)
  await ctx.plugin(RemoteHostService, config)
  return { ctx, credentials, service: ctx.remoteHosts }
}

const DRAFT = {
  name: 'Dev EC2',
  host: '10.0.0.5',
  port: 22,
  username: 'ubuntu',
  secret: { kind: 'password' as const, password: 'hunter2' },
}

beforeEach(() => {
  server.failure = undefined
  server.hostKey = 'primary-host-key'
  server.probeExitCode = 0
  server.probeStdout = 'Linux 6.1.0'
  server.probeStderr = ''
  server.connects = []
  server.scripts = []
})

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

describe('connection tests', () => {
  it('reports the remote identification and its host key on success', async () => {
    const { service } = await harness()
    const result = await service.test({ kind: 'draft', draft: DRAFT })
    expect(result.ok).toBe(true)
    expect(result.banner).toBe('Linux 6.1.0')
    expect(result.hostKeyFingerprint?.startsWith('SHA256:')).toBe(true)
    expect(server.scripts).toEqual(['uname -sr'])
  })

  it('reports a refusal as a value naming the cause, never as a rejection', async () => {
    server.failure = { level: 'client-authentication' }
    const { service } = await harness()
    const result = await service.test({ kind: 'draft', draft: DRAFT })
    expect(result).toMatchObject({ ok: false, code: 'REMOTE_HOST_AUTH_FAILED' })
    expect(result.error).not.toContain('hunter2')
  })

  it('reports an unreachable host as its own classification', async () => {
    server.failure = { code: 'ECONNREFUSED' }
    const { service } = await harness()
    expect(await service.test({ kind: 'draft', draft: DRAFT }))
      .toMatchObject({ ok: false, code: 'REMOTE_HOST_UNREACHABLE', error: 'Host unreachable' })
  })

  it('negotiates only the fixed modern algorithm allowlist', async () => {
    const { service } = await harness()
    await service.test({ kind: 'draft', draft: DRAFT })
    const algorithms = server.connects[0]?.algorithms as { cipher: string[]; serverHostKey: string[] }
    expect(algorithms.cipher).not.toContain('3des-cbc')
    expect(algorithms.cipher).toContain('aes256-gcm@openssh.com')
    expect(algorithms.serverHostKey).not.toContain('ssh-dss')
  })
})

describe('storing a configuration', () => {
  it('stores the record and puts the credential in the credential seam, not the record', async () => {
    const { service, credentials } = await harness()
    const { host } = await service.create(DRAFT)
    expect(host.name).toBe('Dev EC2')
    expect(host.authKind).toBe('password')
    expect(host.verifiedAt).toBeTypeOf('number')
    expect(JSON.stringify(host)).not.toContain('hunter2')
    expect(credentials.values.get(secretRefFor(host.id))).toContain('hunter2')
    expect((await service.list()).hosts.map(entry => entry.name)).toEqual(['Dev EC2'])
  })

  it('pins the host key the test observed', async () => {
    const { service } = await harness()
    const { host } = await service.create(DRAFT)
    expect(host.hostKeyFingerprint?.startsWith('SHA256:')).toBe(true)
  })

  it('refuses to store a configuration whose machine refused the connection', async () => {
    server.failure = { level: 'client-authentication' }
    const { service, credentials } = await harness()
    await expect(service.create(DRAFT)).rejects.toMatchObject({ code: 'REMOTE_HOST_AUTH_FAILED' })
    expect((await service.list()).hosts).toEqual([])
    expect(credentials.values.size).toBe(0)
  })

  it('refuses a second configuration claiming a name already in use', async () => {
    const { service } = await harness()
    await service.create(DRAFT)
    await expect(service.create({ ...DRAFT, host: '10.0.0.6' }))
      .rejects.toMatchObject({ code: 'REMOTE_HOST_NAME_CONFLICT' })
  })

  it.each([
    [{ name: '  ' }, 'REMOTE_HOST_INVALID_NAME'],
    [{ name: 7 as unknown as string }, 'REMOTE_HOST_INVALID_NAME'],
    [{ host: '' }, 'REMOTE_HOST_INVALID_ENDPOINT'],
    [{ host: 7 as unknown as string }, 'REMOTE_HOST_INVALID_ENDPOINT'],
    [{ username: '  ' }, 'REMOTE_HOST_INVALID_ENDPOINT'],
    [{ username: 7 as unknown as string }, 'REMOTE_HOST_INVALID_ENDPOINT'],
    [{ port: 0 }, 'REMOTE_HOST_INVALID_ENDPOINT'],
    [{ port: 1.5 }, 'REMOTE_HOST_INVALID_ENDPOINT'],
    [{ port: 70_000 }, 'REMOTE_HOST_INVALID_ENDPOINT'],
    [{ secret: { kind: 'password' as const, password: '' } }, 'REMOTE_HOST_INVALID_SECRET'],
  ])('refuses an unusable field before reaching the network', async (patch, code) => {
    const { service } = await harness()
    await expect(service.create({ ...DRAFT, ...patch })).rejects.toMatchObject({ code })
    expect(server.connects).toEqual([])
  })
})

describe('revising and removing', () => {
  it('re-tests a moved endpoint and drops the old host-key pin with it', async () => {
    const { service } = await harness()
    const { host } = await service.create(DRAFT)
    server.hostKey = 'replacement-host-key'
    const updated = await service.update({ id: host.id, host: '10.0.0.9' })
    expect(updated.host.host).toBe('10.0.0.9')
    expect(updated.host.hostKeyFingerprint).not.toBe(host.hostKeyFingerprint)
  })

  it('refuses a connection to a machine presenting a different host key', async () => {
    const { service } = await harness()
    const { host } = await service.create(DRAFT)
    server.hostKey = 'substituted-host-key'
    expect(await service.test({ kind: 'stored', id: host.id }))
      .toMatchObject({ ok: false, code: 'REMOTE_HOST_AUTH_FAILED' })
  })

  it('stores a rename without reconnecting', async () => {
    const { service } = await harness()
    const { host } = await service.create(DRAFT)
    server.connects = []
    const updated = await service.update({ id: host.id, name: 'Staging VM' })
    expect(updated.host.name).toBe('Staging VM')
    expect(server.connects).toEqual([])
  })

  it('deletes the record together with its credential', async () => {
    const { service, credentials } = await harness()
    const { host } = await service.create(DRAFT)
    expect(await service.delete({ id: host.id })).toEqual({ deleted: true })
    expect((await service.list()).hosts).toEqual([])
    expect(credentials.values.size).toBe(0)
  })

  it('reports removing an unknown configuration as no removal', async () => {
    const { service } = await harness()
    expect(await service.delete({ id: RemoteHostId('rhmissing') })).toEqual({ deleted: false })
  })
})

describe('a record written before pinning existed', () => {
  it('lists without inventing a pin or a verification stamp', async () => {
    const { service } = await harness(makeCredentials(), {}, legacyPool())
    const [host] = (await service.list()).hosts
    expect(host).toMatchObject({ id: 'rhlegacy', name: 'Legacy VM' })
    expect(host?.hostKeyFingerprint).toBeUndefined()
    expect(host?.verifiedAt).toBeUndefined()
    expect(host?.workdir).toBeUndefined()
  })

  it('keeps a rename free of a pin the record never had', async () => {
    const credentials = makeCredentials()
    credentials.values.set(secretRefFor(RemoteHostId('rhlegacy')), JSON.stringify({
      kind: 'password', password: 'hunter2',
    }))
    const { service } = await harness(credentials, {}, legacyPool())
    const updated = await service.update({ id: RemoteHostId('rhlegacy'), name: 'Renamed VM' })
    expect(updated.host.name).toBe('Renamed VM')
    expect(updated.host.hostKeyFingerprint).toBeUndefined()
    expect(updated.host.verifiedAt).toBeUndefined()
  })
})

describe('deployment bounds', () => {
  it('applies configured connection bounds instead of the defaults', async () => {
    const { service } = await harness(makeCredentials(), { connectTimeoutMs: 5_000, keepaliveMs: 1_000 })
    await service.test({ kind: 'draft', draft: DRAFT })
    expect(server.connects[0]).toMatchObject({ readyTimeout: 5_000 })
  })

  it('refuses every operation before its durable domain is open', () => {
    const ctx = new Context()
    contexts.push(ctx)
    const service = new RemoteHostService(ctx, {})
    expect(() => service.list()).toThrow('durable domain is not initialized')
  })
})

describe('credentials at the durable boundary', () => {
  it('stores and reads back a private key with its passphrase', async () => {
    const { service } = await harness()
    const { host } = await service.create({
      ...DRAFT,
      workdir: '  /srv/app  ',
      secret: { kind: 'privateKey', privateKey: 'PEM', passphrase: 'phrase' },
    })
    expect(host.authKind).toBe('privateKey')
    expect(host.workdir).toBe('/srv/app')
    // The stored draft is read back on the next operation, which is the only
    // path that parses it.
    expect(await service.test({ kind: 'stored', id: host.id })).toMatchObject({ ok: true })
  })

  it('stores a private key with no passphrase', async () => {
    const { service } = await harness()
    const { host } = await service.create({
      ...DRAFT,
      secret: { kind: 'privateKey', privateKey: 'PEM', passphrase: '' },
    })
    expect(await service.test({ kind: 'stored', id: host.id })).toMatchObject({ ok: true })
  })

  it('clears a working directory supplied as blank', async () => {
    const { service } = await harness()
    const { host } = await service.create({ ...DRAFT, workdir: '   ' })
    expect(host.workdir).toBeUndefined()
  })

  it('refuses a blank private key before reaching the network', async () => {
    const { service } = await harness()
    await expect(service.create({ ...DRAFT, secret: { kind: 'privateKey', privateKey: '  ' } }))
      .rejects.toMatchObject({ code: 'REMOTE_HOST_INVALID_SECRET' })
  })

  it.each([
    ['unreadable', 'not json'],
    ['a non-object', '"scalar"'],
    ['an unknown credential kind', JSON.stringify({ kind: 'kerberos' })],
  ])('refuses a stored credential that is %s', async (_label, stored) => {
    const { service, credentials } = await harness()
    const { host } = await service.create(DRAFT)
    credentials.values.set(secretRefFor(host.id), stored)
    expect(await service.test({ kind: 'stored', id: host.id }))
      .toMatchObject({ ok: false, code: 'REMOTE_HOST_INVALID_SECRET' })
  })

  it('refuses an operation on a configuration whose credential vanished', async () => {
    const { service, credentials } = await harness()
    const { host } = await service.create(DRAFT)
    credentials.values.clear()
    expect(await service.test({ kind: 'stored', id: host.id }))
      .toMatchObject({ ok: false, code: 'REMOTE_HOST_INVALID_SECRET' })
  })

  it('leaves a credential its provider reports read-only in place', async () => {
    const { service, credentials } = await harness(makeCredentials(false))
    const { host } = await service.create(DRAFT)
    await service.delete({ id: host.id })
    expect(credentials.unset).not.toHaveBeenCalled()
    expect(credentials.values.size).toBe(1)
  })

  it('refuses a stored configuration id that no record holds', async () => {
    const { service } = await harness()
    expect(await service.test({ kind: 'stored', id: RemoteHostId('rhmissing') }))
      .toMatchObject({ ok: false, code: 'REMOTE_HOST_NOT_FOUND' })
  })
})

describe('probing a machine', () => {
  it('reports a probe the machine ran but refused, quoting its stderr', async () => {
    server.probeExitCode = 1
    server.probeStderr = 'uname: command not found'
    const { service } = await harness()
    expect(await service.test({ kind: 'draft', draft: DRAFT })).toMatchObject({
      ok: false,
      code: 'REMOTE_HOST_CONNECTION_FAILED',
      error: 'connected, but the probe command failed: uname: command not found',
    })
  })

  it('reports a silently failing probe without inventing a cause', async () => {
    server.probeExitCode = 1
    server.probeStdout = ''
    const { service } = await harness()
    expect(await service.test({ kind: 'draft', draft: DRAFT }))
      .toMatchObject({ ok: false, error: 'connected, but the probe command failed' })
  })

  it('reports a machine that answered nothing as connected without a banner', async () => {
    server.probeStdout = ''
    const { service } = await harness()
    expect(await service.test({ kind: 'draft', draft: DRAFT })).toMatchObject({ ok: true, banner: '' })
  })

  it('enters the draft working directory while probing', async () => {
    const { service } = await harness()
    await service.test({ kind: 'draft', draft: { ...DRAFT, workdir: '/srv/app' } })
    expect(server.scripts[0]).toContain("cd '/srv/app'")
  })

  it('applies the default SSH port to a draft that omits one', async () => {
    const { service } = await harness()
    const { port: _omitted, ...draft } = DRAFT
    await service.test({ kind: 'draft', draft })
    expect(server.connects[0]?.port).toBe(22)
  })
})

describe('revising every field', () => {
  it('carries an unchanged field forward and re-tests a changed username', async () => {
    const { service } = await harness()
    const { host } = await service.create({ ...DRAFT, workdir: '/srv/app' })
    server.connects = []
    const updated = await service.update({ id: host.id, username: 'deploy' })
    expect(updated.host).toMatchObject({
      name: 'Dev EC2', host: '10.0.0.5', port: 22, username: 'deploy', workdir: '/srv/app',
    })
    expect(server.connects).toHaveLength(1)
  })

  it('clears a working directory revised to blank', async () => {
    const { service } = await harness()
    const { host } = await service.create({ ...DRAFT, workdir: '/srv/app' })
    expect((await service.update({ id: host.id, workdir: '  ', port: 2222 })).host.workdir).toBeUndefined()
  })

  it('re-stores a replaced credential and keeps the pin for the same endpoint', async () => {
    const { service, credentials } = await harness()
    const { host } = await service.create(DRAFT)
    const updated = await service.update({
      id: host.id,
      secret: { kind: 'privateKey', privateKey: 'PEM' },
    })
    expect(updated.host.authKind).toBe('privateKey')
    expect(updated.host.hostKeyFingerprint).toBe(host.hostKeyFingerprint)
    expect(credentials.values.get(secretRefFor(host.id))).toContain('PEM')
  })

  it('refuses revising a configuration no record holds', async () => {
    const { service } = await harness()
    await expect(service.update({ id: RemoteHostId('rhmissing'), name: 'x' }))
      .rejects.toMatchObject({ code: 'REMOTE_HOST_NOT_FOUND' })
  })

  it('refuses a rename onto a name another configuration already carries', async () => {
    const { service } = await harness()
    await service.create(DRAFT)
    const { host } = await service.create({ ...DRAFT, name: 'Staging VM', host: '10.0.0.6' })
    await expect(service.update({ id: host.id, name: 'Dev EC2' }))
      .rejects.toMatchObject({ code: 'REMOTE_HOST_NAME_CONFLICT' })
  })

  it('revises one configuration and leaves every other row as stored', async () => {
    const { service } = await harness()
    const first = (await service.create(DRAFT)).host
    const second = (await service.create({ ...DRAFT, name: 'Staging VM', host: '10.0.0.6' })).host
    await service.update({ id: second.id, name: 'Staging Box' })
    expect((await service.list()).hosts.map(entry => entry.name)).toEqual(['Dev EC2', 'Staging Box'])
    expect((await service.list()).hosts[0]).toEqual(first)
  })

  it('accepts a rename to the name the configuration already carries', async () => {
    const { service } = await harness()
    const { host } = await service.create(DRAFT)
    expect((await service.update({ id: host.id, name: 'Dev EC2' })).host.name).toBe('Dev EC2')
  })
})

describe('resolving where a session runs', () => {
  it('runs locally when no workspace registry is composed', async () => {
    const { service } = await harness()
    expect(service.resolveForSession({ id: 'session-1' } as never)).toBeUndefined()
  })

  it('runs locally for a session no workspace accounts', async () => {
    const { ctx, service } = await harness()
    ctx.provide('workspaceRegistry', { list: () => [] } as never)
    expect(service.resolveForSession({ id: 'session-1' } as never)).toBeUndefined()
  })

  it('routes a session whose workspace targets a sandbox, skipping the workspaces that do not account it', async () => {
    const { ctx, service } = await harness()
    ctx.provide('workspaceRegistry', {
      list: () => [{
        sessionIds: ['session-other'],
        executionTarget: { kind: 'sandbox', sandboxId: 'rh9', sandboxName: 'Other' },
      }, {
        sessionIds: ['session-1'],
        executionTarget: { kind: 'sandbox', sandboxId: 'rh1', sandboxName: 'Dev EC2' },
      }],
    } as never)
    expect(service.resolveForSession({ id: 'session-1' } as never))
      .toEqual({ id: 'rh1', name: 'Dev EC2' })
  })

  it('runs locally for a session whose workspace targets the local machine', async () => {
    const { ctx, service } = await harness()
    ctx.provide('workspaceRegistry', {
      list: () => [{ sessionIds: ['session-1'], executionTarget: { kind: 'local' } }],
    } as never)
    expect(service.resolveForSession({ id: 'session-1' } as never)).toBeUndefined()
  })

  it('runs locally for a call with no session at all', async () => {
    const { service } = await harness()
    expect(service.resolveForSession(undefined)).toBeUndefined()
  })
})

describe('connecting for a routed command', () => {
  it('reports a missing configuration as a connection failure naming the recovery', async () => {
    const { service } = await harness()
    await expect(service.connect({ id: 'rhmissing', name: 'Dev EC2' })).rejects.toMatchObject({
      code: 'REMOTE_HOST_CONNECTION_FAILED',
      message: expect.stringContaining('test the connection in Settings') as unknown as string,
    })
  })

  it('lets a failure that is not a domain refusal through unchanged', async () => {
    const credentials = makeCredentials()
    credentials.resolve.mockRejectedValueOnce(new TypeError('credential provider is broken'))
    const { service } = await harness(credentials)
    const { host } = await service.create(DRAFT)
    credentials.resolve.mockRejectedValueOnce(new TypeError('credential provider is broken'))
    await expect(service.connect({ id: host.id, name: host.name })).rejects.toBeInstanceOf(TypeError)
  })

  it('lets a non-domain failure out of a connection test unchanged', async () => {
    const credentials = makeCredentials()
    const { service } = await harness(credentials)
    const { host } = await service.create(DRAFT)
    credentials.resolve.mockRejectedValueOnce(new TypeError('credential provider is broken'))
    await expect(service.test({ kind: 'stored', id: host.id })).rejects.toBeInstanceOf(TypeError)
  })

  it('opens and reuses one connection for a stored configuration', async () => {
    const { service } = await harness()
    const { host } = await service.create(DRAFT)
    server.connects = []
    const first = await service.connect({ id: host.id, name: host.name })
    const second = await service.connect({ id: host.id, name: host.name })
    expect(second.connection).toBe(first.connection)
    expect(server.connects).toHaveLength(1)
  })
})
