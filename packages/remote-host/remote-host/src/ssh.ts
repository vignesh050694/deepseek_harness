/**
 * SSH transport for the remote-host domain: one connection per configuration,
 * pooled and reused, plus the exec primitives the connection test and the
 * routed shell executor both run through.
 *
 * Three rules shape this module.
 *
 * **The algorithm allowlist is fixed.** {@link SSH_ALGORITHMS} is a security
 * invariant, not a deployment tunable: a configuration cannot widen it, so a
 * server offering only legacy ciphers, `ssh-dss` keys, or truncated MACs fails
 * the handshake instead of silently negotiating them.
 *
 * **A host key is trusted once and then pinned.** The connection test records
 * the endpoint's SHA-256 fingerprint; every later connection refuses a key that
 * does not match it, because the credential travelling over that connection is
 * a reusable password.
 *
 * **No credential is ever interpolated into a message.** Every failure here is
 * classified into {@link RemoteHostError} from the transport's own error
 * fields, so nothing a caller renders or logs can carry the secret that
 * produced it.
 *
 * @module @deepseek-ai/dsh-remote-host/src/ssh
 */

import { createHash } from 'node:crypto'
import { Client } from 'ssh2'
import type { Algorithms, ClientChannel, ConnectConfig } from 'ssh2'
import { RemoteHostError } from './runtime.ts'
import type { RemoteHostId, RemoteHostSecret } from './types.ts'

/**
 * The negotiable algorithms this transport accepts, narrowed to modern
 * authenticated-encryption ciphers, ephemeral key exchanges, encrypt-then-MAC
 * integrity, and SHA-2 host-key signatures. Fixed by design — see the module
 * doc.
 */
export const SSH_ALGORITHMS: Algorithms = {
  kex: [
    'curve25519-sha256',
    'curve25519-sha256@libssh.org',
    'ecdh-sha2-nistp256',
    'ecdh-sha2-nistp384',
    'ecdh-sha2-nistp521',
    'diffie-hellman-group-exchange-sha256',
    'diffie-hellman-group16-sha512',
    'diffie-hellman-group18-sha512',
  ],
  cipher: [
    'chacha20-poly1305@openssh.com',
    'aes256-gcm@openssh.com',
    'aes128-gcm@openssh.com',
    'aes256-ctr',
    'aes192-ctr',
    'aes128-ctr',
  ],
  hmac: [
    'hmac-sha2-256-etm@openssh.com',
    'hmac-sha2-512-etm@openssh.com',
    'hmac-sha2-256',
    'hmac-sha2-512',
  ],
  serverHostKey: [
    'ssh-ed25519',
    'ecdsa-sha2-nistp256',
    'ecdsa-sha2-nistp384',
    'ecdsa-sha2-nistp521',
    'rsa-sha2-512',
    'rsa-sha2-256',
  ],
}

/** Where and as whom to connect, plus the credential to authenticate with. */
export interface SshTarget {
  /** Hostname or IP address. */
  host: string
  /** TCP port. */
  port: number
  /** Login user. */
  username: string
  /** The credential to authenticate with. */
  secret: RemoteHostSecret
  /**
   * Pinned SHA-256 host-key fingerprint; a connection to an endpoint
   * presenting a different key is refused. Absent trusts the key this
   * connection observes, which is how the first connection test learns it.
   */
  hostKeyFingerprint?: string | undefined
}

/** One live connection and the host key it was established against. */
export interface SshConnection {
  /** The ready ssh2 client. */
  readonly client: Client
  /** SHA-256 fingerprint of the host key this connection accepted. */
  readonly hostKeyFingerprint: string
}

/** Bounds and inputs for one remote command. */
export interface SshExecOptions {
  /** Absolute remote directory to run in; absent uses the login shell's default. */
  workdir?: string | undefined
  /** Environment entries exported before the command runs. */
  env?: Record<string, string> | undefined
  /** Bytes written to the command's stdin before it is closed. */
  stdin?: string | undefined
  /** Per-stream capture budget; output past it is dropped and flagged. */
  maxBytes: number
  /** Whole-command deadline in milliseconds; absent leaves the command unbounded. */
  timeoutMs?: number | undefined
  /** Kills the command when it fires. */
  signal?: AbortSignal | undefined
}

/** One captured stream. */
export interface SshCapturedStream {
  /** The captured text, truncated at the caller's budget. */
  text: string
  /** Whether output past the budget was dropped. */
  truncated: boolean
}

/** The outcome of one completed (or killed) remote command. */
export interface SshExecResult {
  /** Exit status reported by the remote shell; null when a signal ended it. */
  exitCode: number | null
  /** Terminating signal name reported by the remote shell; null on normal exit. */
  signal: string | null
  /** Captured stdout. */
  stdout: SshCapturedStream
  /** Captured stderr. */
  stderr: SshCapturedStream
}

/**
 * OpenSSH's fingerprint spelling for one host key.
 * @param key - the server's public host key as presented on the wire.
 * @returns the `SHA256:<base64>` fingerprint, padding stripped.
 */
export function fingerprintOf(key: Buffer): string {
  return `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`
}

/**
 * Quote one value for POSIX shell single-quote context.
 * @param value - the raw value to quote.
 * @returns the value as a single shell word.
 */
export function shellQuote(value: string): string {
  const escapedQuote = ['\'', '\\', '\'', '\''].join('')
  return `'${value.split('\'').join(escapedQuote)}'`
}

/**
 * Compose the script a remote login shell runs for one call: the exported
 * environment, then the working-directory change (which aborts the whole
 * script when the directory is unusable, so a command never silently runs in
 * the wrong place), then the caller's command verbatim.
 * @param command - the caller's shell command.
 * @param options - working directory and environment for this call.
 * @returns the remote script text.
 */
export function composeRemoteScript(
  command: string,
  options: Pick<SshExecOptions, 'workdir' | 'env'>,
): string {
  const exports = Object.entries(options.env ?? {})
    .map(([key, value]) => `export ${key}=${shellQuote(value)}\n`)
    .join('')
  const enter = options.workdir === undefined ? '' : `cd ${shellQuote(options.workdir)} || exit 1\n`
  return `${exports}${enter}${command}`
}

/** Read one string-valued property off an unknown rejection without narrowing it. */
function errorField(error: unknown, field: string): string {
  if (typeof error !== 'object' || error === null || !(field in error)) return ''
  return String((error as Record<string, unknown>)[field])
}

/**
 * Classify one transport failure into the domain's vocabulary. The ssh2 error
 * carries a `level` for protocol-stage failures and a Node `code` for socket
 * ones; neither can contain credential material, which is why the reported
 * sentence is rebuilt from them rather than forwarded verbatim.
 * @param error - the rejection ssh2 reported.
 * @returns the classified domain error.
 */
export function classifyConnectFailure(error: unknown): RemoteHostError {
  if (error instanceof RemoteHostError) return error
  const level = errorField(error, 'level')
  const code = errorField(error, 'code')
  if (level === 'client-authentication') {
    return new RemoteHostError('Authentication failed for this user and credential', 'REMOTE_HOST_AUTH_FAILED')
  }
  if (level === 'client-timeout' || code === 'ETIMEDOUT') {
    return new RemoteHostError('Timed out connecting to the host', 'REMOTE_HOST_TIMEOUT')
  }
  if (code === 'ECONNREFUSED' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH'
    || code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'ECONNRESET') {
    return new RemoteHostError('Host unreachable', 'REMOTE_HOST_UNREACHABLE')
  }
  const detail = error instanceof Error && error.message.length > 0 ? error.message : 'connection failed'
  return new RemoteHostError(detail, 'REMOTE_HOST_UNREACHABLE')
}

/** Project one domain secret onto the ssh2 authentication fields. */
function authFields(secret: RemoteHostSecret): Pick<ConnectConfig, 'password' | 'privateKey' | 'passphrase'> {
  if (secret.kind === 'password') return { password: secret.password }
  return {
    privateKey: secret.privateKey,
    ...secret.passphrase === undefined ? {} : { passphrase: secret.passphrase },
  }
}

/**
 * Open one authenticated SSH connection.
 * @param target - endpoint, credential, and any pinned host key.
 * @param readyTimeoutMs - handshake deadline in milliseconds.
 * @param keepaliveMs - interval between keepalive probes on the live connection.
 * @returns the ready client and the fingerprint it accepted.
 * @throws {@link RemoteHostError} classified from the transport failure.
 */
export function sshConnect(
  target: SshTarget,
  readyTimeoutMs: number,
  keepaliveMs: number,
): Promise<SshConnection> {
  return new Promise<SshConnection>((resolve, reject) => {
    const client = new Client()
    let observed = ''
    let pinRejected = false
    let settled = false
    const fail = (error: RemoteHostError): void => {
      if (settled) return
      settled = true
      client.end()
      reject(error)
    }
    client.on('ready', () => {
      if (settled) return
      settled = true
      resolve({ client, hostKeyFingerprint: observed })
    })
    client.on('error', (error: unknown) => {
      // A refused pin surfaces as an ordinary handshake failure, so the
      // mismatch is reported from what this side decided instead.
      fail(pinRejected
        ? new RemoteHostError(
          'The host presented a different SSH host key than the one recorded for this sandbox',
          'REMOTE_HOST_AUTH_FAILED',
        )
        : classifyConnectFailure(error))
    })
    client.connect({
      host: target.host,
      port: target.port,
      username: target.username,
      ...authFields(target.secret),
      algorithms: SSH_ALGORITHMS,
      readyTimeout: readyTimeoutMs,
      keepaliveInterval: keepaliveMs,
      keepaliveCountMax: 3,
      // Checked here rather than after `ready`, so a substituted machine never
      // receives the password: refusing the key aborts the handshake before
      // authentication begins.
      hostVerifier: (key: Buffer): boolean => {
        observed = fingerprintOf(key)
        const accepted = target.hostKeyFingerprint === undefined || target.hostKeyFingerprint === observed
        pinRejected = !accepted
        return accepted
      },
    })
  })
}

/** Accumulate one stream up to a byte budget, flagging what it had to drop. */
export class BoundedCapture {
  private readonly chunks: Buffer[] = []
  private size = 0
  private dropped = false

  /** @param maxBytes - the capture budget; output past it is discarded. */
  constructor(private readonly maxBytes: number) {}

  /**
   * Append one chunk, keeping at most the configured budget.
   * @param chunk - bytes read from the remote stream.
   */
  push(chunk: Buffer): void {
    if (this.size >= this.maxBytes) {
      this.dropped = true
      return
    }
    const room = this.maxBytes - this.size
    if (chunk.length > room) {
      this.chunks.push(chunk.subarray(0, room))
      this.size = this.maxBytes
      this.dropped = true
      return
    }
    this.chunks.push(chunk)
    this.size += chunk.length
  }

  /**
   * The captured text so far.
   * @returns the decoded text and whether anything was dropped.
   */
  take(): SshCapturedStream {
    return { text: Buffer.concat(this.chunks).toString('utf8'), truncated: this.dropped }
  }
}

/**
 * Run one command over an established connection.
 *
 * The remote command always settles the returned promise: a nonzero exit, a
 * signal, a deadline, and a caller abort are all outcomes, not rejections.
 * Only a channel that cannot be opened at all rejects, which is the same
 * infrastructure-failure rule the shell seam states.
 *
 * @param client - a ready client.
 * @param command - the caller's shell command.
 * @param options - working directory, environment, stdin, budgets, and deadline.
 * @returns the settled result with bounded output.
 */
export function sshExec(client: Client, command: string, options: SshExecOptions): Promise<SshExecResult> {
  return new Promise<SshExecResult>((resolve, reject) => {
    client.exec(composeRemoteScript(command, options), (error, stream) => {
      if (error) {
        reject(classifyConnectFailure(error))
        return
      }
      const stdout = new BoundedCapture(options.maxBytes)
      const stderr = new BoundedCapture(options.maxBytes)
      let exitCode: number | null = null
      let exitSignal: string | null = null
      let timer: NodeJS.Timeout | undefined
      // A server may ignore a signal request, so the channel is closed behind
      // it: this side must settle either way.
      const stop = (): void => {
        stream.signal('KILL')
        stream.close()
      }
      if (options.timeoutMs !== undefined) {
        timer = setTimeout(stop, options.timeoutMs)
        timer.unref()
      }
      options.signal?.addEventListener('abort', stop, { once: true })
      stream.on('data', (chunk: Buffer) => { stdout.push(chunk) })
      stream.stderr.on('data', (chunk: Buffer) => { stderr.push(chunk) })
      stream.on('exit', (code: number | null, signalName?: string) => {
        exitCode = code
        exitSignal = signalName ?? null
      })
      stream.on('close', () => {
        if (timer !== undefined) clearTimeout(timer)
        options.signal?.removeEventListener('abort', stop)
        resolve({ exitCode, signal: exitSignal, stdout: stdout.take(), stderr: stderr.take() })
      })
      if (options.stdin !== undefined) stream.end(options.stdin)
      else stream.end()
      // A signal that fired while the channel was still opening never reaches
      // the listener above; without this the command would run to completion
      // after its caller gave up.
      if (options.signal?.aborted === true) stop()
    })
  })
}

/**
 * Open one channel and hand it to the caller, for a background run that owns
 * the stream's lifetime itself.
 * @param client - a ready client.
 * @param command - the caller's shell command.
 * @param options - working directory and environment for this call.
 * @returns the opened channel.
 * @throws {@link RemoteHostError} when the channel cannot be opened.
 */
export function sshOpen(
  client: Client,
  command: string,
  options: Pick<SshExecOptions, 'workdir' | 'env'>,
): Promise<ClientChannel> {
  return new Promise<ClientChannel>((resolve, reject) => {
    client.exec(composeRemoteScript(command, options), (error, stream) => {
      if (error) {
        reject(classifyConnectFailure(error))
        return
      }
      resolve(stream)
    })
  })
}

/**
 * The endpoint identity a pooled connection was opened against. The credential
 * is hashed rather than kept: the key lives for the process lifetime, and a
 * long-lived map key is no place for a password.
 * @param target - the endpoint and credential a connection would use.
 * @returns the comparison key for pool reuse.
 */
export function endpointKey(target: SshTarget): string {
  const credential = target.secret.kind === 'password'
    ? target.secret.password
    : `${target.secret.privateKey} ${target.secret.passphrase ?? ''}`
  const digest = createHash('sha256').update(credential).digest('hex')
  return `${target.username}@${target.host}:${String(target.port)}#${digest}`
}

/**
 * One live connection per configuration, reused across calls.
 *
 * Reuse is what makes a routed tool call cheap — a fresh TCP handshake and key
 * exchange per `ls` would dominate every command — and it is also why the pool
 * must notice a connection dying: an entry is evicted the moment its client
 * emits `close` or `error`, so the next call reconnects instead of writing into
 * a dead socket. Entries are keyed by configuration id AND by the endpoint the
 * entry was opened against, so editing a sandbox's address or credential
 * retires the old connection rather than silently keeping it.
 */
export class SshConnectionPool {
  private readonly entries = new Map<RemoteHostId, { key: string; connection: SshConnection }>()
  private disposed = false

  /**
   * @param readyTimeoutMs - handshake deadline for a new connection.
   * @param keepaliveMs - interval between keepalive probes on a live connection.
   * @param connect - the connector to open new connections with; the default
   *   is {@link sshConnect} and a test supplies its own.
   */
  constructor(
    private readonly readyTimeoutMs: number,
    private readonly keepaliveMs: number,
    private readonly connect: typeof sshConnect = sshConnect,
  ) {}

  /**
   * The live connection for one configuration, opening one when the pool holds
   * none or holds one for a superseded endpoint.
   * @param id - the configuration being addressed.
   * @param target - the endpoint and credential to connect with.
   * @returns the ready connection.
   * @throws {@link RemoteHostError} when the connection cannot be established.
   */
  async acquire(id: RemoteHostId, target: SshTarget): Promise<SshConnection> {
    if (this.disposed) {
      throw new RemoteHostError('the remote-host service is shutting down', 'REMOTE_HOST_CONNECTION_FAILED')
    }
    const key = endpointKey(target)
    const existing = this.entries.get(id)
    if (existing !== undefined) {
      if (existing.key === key) return existing.connection
      this.entries.delete(id)
      existing.connection.client.end()
    }
    const connection = await this.connect(target, this.readyTimeoutMs, this.keepaliveMs)
    // A connection that dies between calls must not be handed out again; the
    // identity guard keeps a later reconnection under the same id from
    // evicting itself.
    const evict = (): void => {
      if (this.entries.get(id)?.connection === connection) this.entries.delete(id)
    }
    connection.client.on('close', evict)
    connection.client.on('error', evict)
    // Disposal can land while the handshake above is in flight; the flag is
    // read again here so a connection opened after teardown began is closed
    // rather than pooled.
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- mutated by dispose() across the await
    if (this.disposed) {
      connection.client.end()
      throw new RemoteHostError('the remote-host service is shutting down', 'REMOTE_HOST_CONNECTION_FAILED')
    }
    this.entries.set(id, { key, connection })
    return connection
  }

  /**
   * Drop one configuration's connection, for a record being removed or
   * re-credentialed.
   * @param id - the configuration to retire.
   */
  release(id: RemoteHostId): void {
    const existing = this.entries.get(id)
    if (existing === undefined) return
    this.entries.delete(id)
    existing.connection.client.end()
  }

  /** Close every pooled connection and refuse further acquisition. */
  dispose(): void {
    this.disposed = true
    for (const entry of this.entries.values()) entry.connection.client.end()
    this.entries.clear()
  }
}
