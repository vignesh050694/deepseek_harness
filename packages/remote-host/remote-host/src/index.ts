/**
 * Remote-host domain: the sandbox machines a deployment can route agent
 * commands to. One root-scoped store of connection configurations behind the
 * Settings surface, the credential for each one, the connection test that
 * proves a configuration works, and the pooled SSH connections a routed
 * command runs over.
 *
 * Two ownership rules run through the whole package.
 *
 * **A configuration is stored only after it has connected.** `create` and a
 * credential-changing `update` run the connection test themselves and refuse
 * to store a configuration that failed it, so "saved" means "reached that
 * machine at least once" no matter which client wrote it. The test is also
 * where the host key is learned and pinned.
 *
 * **The secret is never part of the record.** The durable document carries
 * `authKind` and nothing else about the credential; the value lives in the
 * [credential seam](../../credentials/credentials/README.md) under a
 * per-configuration reference and is re-resolved at every operation, so a
 * revoked or externally edited secret reaches the next command without a
 * restart. No result type this module returns has a field a secret could
 * travel in.
 *
 * @module @deepseek-ai/dsh-remote-host
 */

import { randomBytes } from 'node:crypto'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { CredentialRef } from '@deepseek-ai/dsh-credentials'
// Type-only: resolves ctx.credentials for the service inject.
import type {} from '@deepseek-ai/dsh-credentials'
import type { DomainGlobal } from '@deepseek-ai/dsh-storage-domain'
// Type-only: resolves ctx.storageDomain for the service inject.
import type {} from '@deepseek-ai/dsh-storage-domain'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
// Type-only: resolves the optional ctx.workspaceRegistry read below.
import type {} from '@deepseek-ai/dsh-workspace'
import { remoteHostDomainSpec } from './spec.ts'
import { RemoteHostError, RemoteHostId, sandboxConnectionError } from './runtime.ts'
import { SshConnectionPool, sshConnect, sshExec } from './ssh.ts'
import type { SshConnection, SshTarget } from './ssh.ts'
import {
  DEFAULT_SSH_PORT,
  type CreateRemoteHostRequest,
  type RemoteHost,
  type RemoteHostDraft,
  type RemoteHostId as RemoteHostIdType,
  type RemoteHostListResult,
  type RemoteHostMutationResult,
  type RemoteHostRef,
  type RemoteHostSecret,
  type DeleteRemoteHostResult,
  type TestRemoteHostRequest,
  type TestRemoteHostResult,
  type UpdateRemoteHostRequest,
} from './types.ts'

// The pure payload outlet (./types.ts) re-exported onto the package root keeps
// the module edge in the emitted index.d.ts, so aggregate programs consuming
// the declarations still receive the request/result vocabulary.
export type * from './types.ts'
export { DEFAULT_SSH_PORT } from './types.ts'
export { remoteHostDomainSpec, remoteHostListSchema, remoteHostSchema } from './spec.ts'
export { RemoteHostError, RemoteHostId, SANDBOX_CONNECTION_GUIDANCE, sandboxConnectionError } from './runtime.ts'
export type { RemoteHostErrorCode } from './runtime.ts'
export {
  BoundedCapture, SSH_ALGORITHMS, SshConnectionPool, classifyConnectFailure, composeRemoteScript,
  endpointKey, fingerprintOf, shellQuote, sshConnect, sshExec, sshOpen,
} from './ssh.ts'
export type {
  SshCapturedStream, SshConnection, SshExecOptions, SshExecResult, SshTarget,
} from './ssh.ts'

/** Default handshake deadline for one connection attempt. */
export const DEFAULT_CONNECT_TIMEOUT_MS = 15_000
/** Default interval between keepalive probes on a pooled connection. */
export const DEFAULT_KEEPALIVE_MS = 15_000
/** Capture budget for the connection test's probe output. */
const PROBE_MAX_BYTES = 4_096
/** Deadline for the connection test's probe command. */
const PROBE_TIMEOUT_MS = 10_000
/**
 * What the connection test asks the remote machine to answer with. Fixed: it
 * exists to prove a command actually ran there and to show the operator which
 * machine answered, not to be a deployment's health check.
 */
const PROBE_COMMAND = 'uname -sr'

declare module '@deepseek-ai/cordis' {
  interface Context {
    remoteHosts: RemoteHostService
  }
}

/** Deployment bounds for reaching a sandbox. */
export interface Config {
  /**
   * Handshake deadline in milliseconds for one connection attempt.
   * @default 15000
   */
  connectTimeoutMs?: number
  /**
   * Interval in milliseconds between keepalive probes on a pooled connection.
   * A dropped link is what makes a routed command fail late instead of at
   * once, so this is the knob a deployment on a lossy network raises or lowers.
   * @default 15000
   */
  keepaliveMs?: number
}

/**
 * The credential reference one configuration's secret is stored under. Derived
 * from the id rather than the name, so renaming a sandbox never orphans its
 * credential.
 * @param id - the configuration's id.
 * @returns the credential reference for that configuration.
 */
export function secretRefFor(id: RemoteHostIdType): CredentialRef {
  return credentialRef(`DSH_REMOTE_HOST_${id.toUpperCase()}`)
}

/** Serialize one secret for the credential seam; the inverse of {@link parseSecret}. */
function serializeSecret(secret: RemoteHostSecret): string {
  return JSON.stringify(secret)
}

/**
 * Parse one stored secret. The value crosses a durable boundary, so an
 * unreadable one is refused rather than guessed at.
 * @param value - the stored credential value.
 * @returns the parsed secret.
 * @throws {@link RemoteHostError} when the stored value is not a usable secret.
 */
function parseSecret(value: string): RemoteHostSecret {
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    throw new RemoteHostError('the stored credential for this sandbox is unreadable', 'REMOTE_HOST_INVALID_SECRET')
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new RemoteHostError('the stored credential for this sandbox is unreadable', 'REMOTE_HOST_INVALID_SECRET')
  }
  const record = parsed as Record<string, unknown>
  if (record.kind === 'password' && typeof record.password === 'string') {
    return { kind: 'password', password: record.password }
  }
  if (record.kind === 'privateKey' && typeof record.privateKey === 'string') {
    return {
      kind: 'privateKey',
      privateKey: record.privateKey,
      ...typeof record.passphrase === 'string' ? { passphrase: record.passphrase } : {},
    }
  }
  throw new RemoteHostError('the stored credential for this sandbox is unreadable', 'REMOTE_HOST_INVALID_SECRET')
}

/** Validate one supplied secret at the domain boundary. */
function resolveSecret(secret: RemoteHostSecret): RemoteHostSecret {
  if (secret.kind === 'password') {
    if (secret.password.length === 0) {
      throw new RemoteHostError('a password is required', 'REMOTE_HOST_INVALID_SECRET')
    }
    return { kind: 'password', password: secret.password }
  }
  if (secret.privateKey.trim().length === 0) {
    throw new RemoteHostError('a private key is required', 'REMOTE_HOST_INVALID_SECRET')
  }
  return {
    kind: 'privateKey',
    privateKey: secret.privateKey,
    ...secret.passphrase !== undefined && secret.passphrase.length > 0 ? { passphrase: secret.passphrase } : {},
  }
}

/** Validate and normalize one display name. */
function resolveName(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new RemoteHostError('a sandbox name is required', 'REMOTE_HOST_INVALID_NAME')
  }
  return value.trim()
}

/** Validate and normalize one hostname or address. */
function resolveHost(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new RemoteHostError('a host or IP address is required', 'REMOTE_HOST_INVALID_ENDPOINT')
  }
  return value.trim()
}

/** Validate and normalize one login user. */
function resolveUsername(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new RemoteHostError('a username is required', 'REMOTE_HOST_INVALID_ENDPOINT')
  }
  return value.trim()
}

/** Validate one optional port, defaulting to the SSH port. */
function resolvePort(value: number | undefined): number {
  const port = value ?? DEFAULT_SSH_PORT
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new RemoteHostError('the port must be between 1 and 65535', 'REMOTE_HOST_INVALID_ENDPOINT')
  }
  return port
}

/** Normalize one optional working directory; a blank one clears the field. */
function resolveWorkdir(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const workdir = value.trim()
  return workdir.length === 0 ? undefined : workdir
}

/**
 * Validate one unsaved form's fields into a connectable draft.
 * @param draft - the endpoint and credential a person typed.
 * @returns the validated draft with its port defaulted.
 * @throws {@link RemoteHostError} naming the field that cannot be used.
 */
function resolveDraft(draft: RemoteHostDraft): ResolvedDraft {
  const workdir = resolveWorkdir(draft.workdir)
  return {
    host: resolveHost(draft.host),
    port: resolvePort(draft.port),
    username: resolveUsername(draft.username),
    secret: resolveSecret(draft.secret),
    ...workdir === undefined ? {} : { workdir },
  }
}

/** Copy and freeze one configuration before it crosses the service boundary. */
function snapshotHost(host: RemoteHost): RemoteHost {
  return Object.freeze({
    id: host.id,
    name: host.name,
    host: host.host,
    port: host.port,
    username: host.username,
    authKind: host.authKind,
    ...host.workdir === undefined ? {} : { workdir: host.workdir },
    ...host.hostKeyFingerprint === undefined ? {} : { hostKeyFingerprint: host.hostKeyFingerprint },
    createdAt: host.createdAt,
    updatedAt: host.updatedAt,
    ...host.verifiedAt === undefined ? {} : { verifiedAt: host.verifiedAt },
  })
}

/**
 * Where one session's commands run, as the shell tool passes it to the
 * executor. Deliberately just an id and a display name: the endpoint and the
 * credential are resolved inside this domain at execution time, so neither
 * travels through the shell seam or through anything that renders it.
 */
export interface RemoteExecutionAddress {
  /** Opaque id of the sandbox configuration to route this call to. */
  readonly id: string
  /** Display name, for the message a failed routed call reports. */
  readonly name: string
  /**
   * Absolute directory on that machine the call starts in, overriding the
   * configuration's own working directory. Present when the calling session
   * was bound to a directory of its own through
   * {@link RemoteHostService.bindSession}; absent inherits the configuration's.
   *
   * Spelled with an explicit `undefined` to match the shell seam's own
   * `ShellRemoteTarget`, which is what a routed call arrives as. That type is
   * named rather than imported: the two packages keep structurally identical
   * projections precisely so neither depends on the other.
   */
  readonly workdir?: string | undefined
}

/**
 * The same address with the id branded — what this domain resolves and hands
 * out. A caller arriving from the shell seam carries the opaque spelling
 * instead, which {@link RemoteHostService.connect} brands as it looks the
 * configuration up.
 */
export interface RemoteExecutionRef extends RemoteExecutionAddress {
  /** The sandbox configuration to route this call to. */
  readonly id: RemoteHostIdType
}

/**
 * One configuration's connectable fields after validation: the same content as
 * a {@link RemoteHostDraft} with its port already defaulted, so nothing below
 * re-defaults it.
 */
interface ResolvedDraft {
  /** Hostname or IP address. */
  readonly host: string
  /** TCP port. */
  readonly port: number
  /** Login user. */
  readonly username: string
  /** The credential to authenticate with. */
  readonly secret: RemoteHostSecret
  /** Absolute remote working directory, absent for the login shell's default. */
  readonly workdir?: string
}

/**
 * Remote-host service (`ctx.remoteHosts`): the durable, root-scoped store of
 * sandbox configurations plus the SSH connections routed commands run over.
 *
 * The Remote surface is session-less — the configurations are a deployment's,
 * not a session's — while {@link resolveForSession} is host-side only: it
 * answers where one session's commands execute, which is a question only the
 * shell tool asks.
 */
export class RemoteHostService extends TypertRemoteService {
  static inject = ['storageDomain', 'credentials']

  static Config: z<Config> = z.object({
    connectTimeoutMs: z.number().min(1).default(DEFAULT_CONNECT_TIMEOUT_MS),
    keepaliveMs: z.number().min(1).default(DEFAULT_KEEPALIVE_MS),
  })

  private readonly pool: SshConnectionPool
  private readonly connectTimeoutMs: number
  private store?: DomainGlobal<RemoteHostListResult>
  private readonly boundSessions = new Map<SessionId, RemoteExecutionRef>()

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'remoteHosts')
    this.connectTimeoutMs = config.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS
    this.pool = new SshConnectionPool(this.connectTimeoutMs, config.keepaliveMs ?? DEFAULT_KEEPALIVE_MS)
    ctx.effect(() => () => { this.pool.dispose() }, 'remote-host: connection pool')
  }

  /** Open and own the one root-scoped remote-host domain global. */
  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(remoteHostDomainSpec)
    this.ctx.effect(() => async () => {
      await domain.close()
    }, 'remote-host.domainClose')
    this.store = domain.global
  }

  /**
   * Read every stored sandbox configuration.
   * @returns the configurations in creation order, credentials excluded.
   */
  @Remote('list')
  list(): Promise<RemoteHostListResult> {
    return Promise.resolve(Object.freeze({
      hosts: Object.freeze(this.requireStore().get().hosts.map(snapshotHost)),
    }))
  }

  /**
   * Store one sandbox configuration, after proving it connects.
   * @param request - endpoint, display name, and credential.
   * @returns the stored configuration.
   * @throws {@link RemoteHostError} for an invalid field, a duplicate name, or
   * a connection the endpoint refused.
   */
  @Remote('create')
  async create(request: CreateRemoteHostRequest): Promise<RemoteHostMutationResult> {
    const name = resolveName(request.name)
    const workdir = resolveWorkdir(request.workdir)
    const draft: ResolvedDraft = {
      host: resolveHost(request.host),
      port: resolvePort(request.port),
      username: resolveUsername(request.username),
      secret: resolveSecret(request.secret),
      ...workdir === undefined ? {} : { workdir },
    }
    const store = this.requireStore()
    if (store.get().hosts.some(existing => existing.name === name)) {
      throw new RemoteHostError(`a sandbox named "${name}" already exists`, 'REMOTE_HOST_NAME_CONFLICT')
    }
    const probe = await this.probe(draft, undefined)
    const now = Date.now()
    const id = RemoteHostId(`rh${randomBytes(12).toString('hex')}`)
    const host: RemoteHost = Object.freeze({
      id,
      name,
      host: draft.host,
      port: draft.port,
      username: draft.username,
      authKind: draft.secret.kind,
      ...draft.workdir === undefined ? {} : { workdir: draft.workdir },
      hostKeyFingerprint: probe.fingerprint,
      createdAt: now,
      updatedAt: now,
      verifiedAt: now,
    })
    // The credential lands before the record: a stored record whose secret is
    // missing would fail every command, while an orphan credential is inert
    // and is overwritten by the next configuration that claims the id.
    await this.ctx.credentials.set(secretRefFor(id), serializeSecret(draft.secret))
    await store.set(Object.freeze({ hosts: Object.freeze([...store.get().hosts, host]) }))
    return { host: snapshotHost(host) }
  }

  /**
   * Revise one stored configuration. A change to the endpoint or the
   * credential is re-tested before it is stored, on the same rule `create`
   * follows; a rename alone is stored without reconnecting.
   * @param request - the configuration id plus the fields to revise.
   * @returns the stored configuration as it now reads.
   * @throws {@link RemoteHostError} for an unknown id, an invalid field, a
   * duplicate name, or a connection the revised endpoint refused.
   */
  @Remote('update')
  async update(request: UpdateRemoteHostRequest): Promise<RemoteHostMutationResult> {
    const store = this.requireStore()
    const current = store.get().hosts.find(entry => entry.id === request.id)
    if (current === undefined) {
      throw new RemoteHostError(`no sandbox configuration with id "${request.id}"`, 'REMOTE_HOST_NOT_FOUND')
    }
    const name = request.name === undefined ? current.name : resolveName(request.name)
    if (name !== current.name && store.get().hosts.some(entry => entry.name === name)) {
      throw new RemoteHostError(`a sandbox named "${name}" already exists`, 'REMOTE_HOST_NAME_CONFLICT')
    }
    const host = request.host === undefined ? current.host : resolveHost(request.host)
    const port = request.port === undefined ? current.port : resolvePort(request.port)
    const username = request.username === undefined ? current.username : resolveUsername(request.username)
    const workdir = request.workdir === undefined ? current.workdir : resolveWorkdir(request.workdir)
    const secret = request.secret === undefined ? undefined : resolveSecret(request.secret)
    const endpointChanged = host !== current.host || port !== current.port || username !== current.username
    const now = Date.now()

    let fingerprint = current.hostKeyFingerprint
    let verifiedAt = current.verifiedAt
    if (endpointChanged || secret !== undefined) {
      const effective = secret ?? await this.storedSecret(current.id)
      // A moved endpoint is a different machine until proven otherwise, so the
      // old pin is not carried onto it.
      const probe = await this.probe(
        { host, port, username, secret: effective, ...workdir === undefined ? {} : { workdir } },
        endpointChanged ? undefined : current.hostKeyFingerprint,
      )
      fingerprint = probe.fingerprint
      verifiedAt = now
      if (secret !== undefined) {
        await this.ctx.credentials.set(secretRefFor(current.id), serializeSecret(secret))
      }
    }
    const updated: RemoteHost = Object.freeze({
      id: current.id,
      name,
      host,
      port,
      username,
      authKind: secret?.kind ?? current.authKind,
      ...workdir === undefined ? {} : { workdir },
      ...fingerprint === undefined ? {} : { hostKeyFingerprint: fingerprint },
      createdAt: current.createdAt,
      updatedAt: now,
      ...verifiedAt === undefined ? {} : { verifiedAt },
    })
    await store.set(Object.freeze({
      hosts: Object.freeze(store.get().hosts.map(entry => entry.id === current.id ? updated : entry)),
    }))
    // A live connection was opened against the superseded endpoint or
    // credential; retiring it here means the next command reconnects rather
    // than keeping the old machine.
    this.pool.release(current.id)
    return { host: snapshotHost(updated) }
  }

  /**
   * Delete one stored configuration and its credential. Workspaces still
   * pointing at it keep the reference: a routed command then fails naming the
   * missing configuration, which is the honest answer — silently demoting
   * those workspaces to local execution would run untrusted work on the
   * operator's own machine.
   *
   * Named `delete` rather than `remove` because the browser-side namespace
   * service that carries a Remote reserves `remove` for un-installing a
   * method, and rejects a colliding endpoint when the client plugin mounts.
   * @param ref - the configuration to delete.
   * @returns whether a configuration was deleted.
   */
  @Remote('delete')
  async delete(ref: RemoteHostRef): Promise<DeleteRemoteHostResult> {
    const store = this.requireStore()
    const current = store.get().hosts.find(entry => entry.id === ref.id)
    if (current === undefined) return { deleted: false }
    this.pool.release(ref.id)
    await store.set(Object.freeze({
      hosts: Object.freeze(store.get().hosts.filter(entry => entry.id !== ref.id)),
    }))
    const info = await this.ctx.credentials.describe(secretRefFor(ref.id))
    if (info.writable) await this.ctx.credentials.unset(secretRefFor(ref.id))
    return { deleted: true }
  }

  /**
   * Test whether a configuration — stored or still on the form — reaches its
   * machine. A refusal is a value, not a rejection: every arm is a normal
   * answer to the question the operator asked.
   * @param request - the stored id or the unsaved draft to test.
   * @returns the outcome, with the remote's identification or one sentence of cause.
   */
  @Remote('test')
  async test(request: TestRemoteHostRequest): Promise<TestRemoteHostResult> {
    try {
      const target = request.kind === 'draft'
        ? { draft: resolveDraft(request.draft), pinned: undefined }
        : await this.storedTarget(request.id)
      const probe = await this.probe(target.draft, target.pinned)
      return { ok: true, banner: probe.banner, hostKeyFingerprint: probe.fingerprint }
    } catch (error) {
      if (error instanceof RemoteHostError) {
        return { ok: false, error: error.message, code: error.code }
      }
      throw error
    }
  }

  /**
   * Route one session's shell commands to a sandbox directory for as long as
   * the caller holds the returned disposer. A binding takes precedence over
   * the session's workspace, which is what lets a caller that owns a checkout
   * on the machine — a story run's per-story clone — put its own agents there
   * without a workspace record for a directory this machine does not have.
   *
   * Binding the same session again replaces the previous target; the disposer
   * of a replaced binding no longer removes anything, so a caller that rebinds
   * keeps only the newest disposer.
   * @param sessionId - the session whose commands route to this directory.
   * @param ref - the sandbox and the absolute directory on it.
   * @returns the disposer that unbinds the session.
   */
  bindSession(sessionId: SessionId, ref: RemoteExecutionRef): () => void {
    // oxlint-disable-next-line typescript/no-misused-promises -- synchronous cleanup; direct return preserves disposer identity
    return this.ctx.effect(() => {
      this.boundSessions.set(sessionId, ref)
      return () => {
        if (this.boundSessions.get(sessionId) === ref) this.boundSessions.delete(sessionId)
      }
    }, 'remoteHosts.bindSession()')
  }

  /**
   * Where one session's shell commands execute: an explicit binding when the
   * session has one, otherwise the workspace registry's durable answer. A
   * deployment that composes no registry and binds nothing — every non-web
   * profile — runs everything locally by construction.
   * @param session - the calling session, absent for a direct non-agent call.
   * @returns the sandbox to route to, or `undefined` for local execution.
   */
  resolveForSession(session: Session | undefined): RemoteExecutionRef | undefined {
    if (session === undefined) return undefined
    const bound = this.boundSessions.get(session.id)
    if (bound !== undefined) return bound
    const registry = this.ctx.get('workspaceRegistry')
    if (registry === undefined) return undefined
    for (const workspace of registry.list()) {
      if (!workspace.sessionIds.includes(session.id)) continue
      const target = workspace.executionTarget
      return target.kind === 'sandbox'
        ? { id: target.sandboxId, name: target.sandboxName }
        : undefined
    }
    return undefined
  }

  /**
   * The live connection for one configuration, opening or reusing it.
   * @param ref - the sandbox to reach, with the name a failure is reported under.
   * @returns the stored configuration and its ready connection.
   * @throws {@link RemoteHostError} `REMOTE_HOST_CONNECTION_FAILED`, carrying
   * the transport cause and the one recovery a person has.
   */
  async connect(ref: RemoteExecutionAddress): Promise<{ host: RemoteHost; connection: SshConnection }> {
    const id = RemoteHostId(ref.id)
    try {
      const target = await this.storedTarget(id)
      const connection = await this.pool.acquire(id, { ...target.draft, hostKeyFingerprint: target.pinned })
      return { host: target.host, connection }
    } catch (error) {
      throw error instanceof RemoteHostError
        ? sandboxConnectionError(ref.name, error.message)
        : error
    }
  }

  /** The stored configuration, its credential, and its host-key pin for one id. */
  private async storedTarget(id: RemoteHostIdType): Promise<{
    host: RemoteHost
    draft: ResolvedDraft
    pinned: string | undefined
  }> {
    const stored = this.requireStore().get().hosts.find(entry => entry.id === id)
    if (stored === undefined) {
      throw new RemoteHostError(`no sandbox configuration with id "${id}"`, 'REMOTE_HOST_NOT_FOUND')
    }
    return {
      host: stored,
      draft: {
        host: stored.host,
        port: stored.port,
        username: stored.username,
        secret: await this.storedSecret(id),
        ...stored.workdir === undefined ? {} : { workdir: stored.workdir },
      },
      pinned: stored.hostKeyFingerprint,
    }
  }

  /** The credential for one configuration, re-resolved at every operation. */
  private async storedSecret(id: RemoteHostIdType): Promise<RemoteHostSecret> {
    const resolved = await this.ctx.credentials.resolve(secretRefFor(id))
    if (resolved === undefined) {
      throw new RemoteHostError('this sandbox has no stored credential', 'REMOTE_HOST_INVALID_SECRET')
    }
    return parseSecret(resolved.value)
  }

  /**
   * Connect once, run the probe command, and close: the whole proof that a
   * configuration works. The connection is deliberately not pooled — a test
   * exists to observe a fresh handshake, and pooling one would let a passing
   * test report a link established before the fields being tested existed.
   */
  private async probe(
    draft: ResolvedDraft,
    pinned: string | undefined,
  ): Promise<{ banner: string; fingerprint: string }> {
    const target: SshTarget = {
      host: draft.host,
      port: draft.port,
      username: draft.username,
      secret: draft.secret,
      hostKeyFingerprint: pinned,
    }
    const connection = await sshConnect(target, this.connectTimeoutMs, 0)
    try {
      const result = await sshExec(connection.client, PROBE_COMMAND, {
        maxBytes: PROBE_MAX_BYTES,
        timeoutMs: PROBE_TIMEOUT_MS,
        ...draft.workdir === undefined ? {} : { workdir: draft.workdir },
      })
      if (result.exitCode !== 0) {
        const detail = result.stderr.text.trim()
        throw new RemoteHostError(
          detail.length > 0
            ? `connected, but the probe command failed: ${detail}`
            : 'connected, but the probe command failed',
          'REMOTE_HOST_CONNECTION_FAILED',
        )
      }
      return { banner: result.stdout.text.trim(), fingerprint: connection.hostKeyFingerprint }
    } finally {
      connection.client.end()
    }
  }

  /** Resolve the initialized store or fail a broken service lifecycle. */
  private requireStore(): DomainGlobal<RemoteHostListResult> {
    if (this.store === undefined) {
      throw new Error('remote-host: durable domain is not initialized')
    }
    return this.store
  }
}

export default RemoteHostService
