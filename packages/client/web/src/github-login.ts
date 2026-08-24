/**
 * The login screen's real GitHub connection: drive the host's OAuth device
 * flow over the session-less github Remote and read back an already-connected
 * account for boot-time auto sign-in. The remote face here is structural —
 * the kernel must not value-import a plugin package (shell self-sufficiency),
 * so these interfaces restate the wire payloads of `@deepseek-ai/dsh-github`
 * exactly; a drift fails loudly at the first rejected call.
 * @module @deepseek-ai/dsh-client-web/src/github-login
 */
import type { Context } from '@deepseek-ai/cordis'

/** A connected GitHub identity as the wire carries it. */
export interface GithubAccountInfo {
  readonly login: string
  readonly name?: string
  readonly avatarUrl?: string
}

/** The facts a fresh device flow hands the user. */
export interface GithubDeviceFlowStart {
  readonly userCode: string
  readonly verificationUri: string
  readonly expiresInSeconds: number
  readonly intervalSeconds: number
}

/** One settled or advancing poll of the in-flight flow. */
export interface GithubDevicePollResult {
  readonly phase: 'pending' | 'authorized' | 'expired' | 'error'
  /** The connected account, present only when the phase is `authorized`. */
  readonly account?: GithubAccountInfo
  /** Human-readable rejection reason, present only when the phase is `error`. */
  readonly error?: string
  /** Adopted cadence after a `slow_down`, in whole seconds. */
  readonly retryInSeconds?: number
}

/** The Typert result envelope every verb answers with. */
export type GithubCall<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: { readonly message: string } }

/** The subset of the github Remote the login flow drives. */
export interface GithubLoginRemote {
  status(): Promise<GithubCall<{ readonly connected: boolean; readonly account?: GithubAccountInfo }>>
  startDeviceFlow(): Promise<GithubCall<GithubDeviceFlowStart>>
  pollDeviceFlow(): Promise<GithubCall<GithubDevicePollResult>>
  disconnect?(): Promise<unknown>
}

/**
 * Soft-resolve the github Remote from the live context. Undefined in
 * deployments whose graph ships no github plugin; callers keep working
 * through their fallback instead of failing the shell.
 * @param ctx - the booted client context.
 * @returns the github Remote face, or undefined when absent.
 */
export function githubRemoteOf(ctx: Context): GithubLoginRemote | undefined {
  const remotes = ctx.get('remote') as { github?: GithubLoginRemote } | undefined
  return remotes?.github
}

/** Settlement callbacks of {@link runGithubDeviceFlow}. */
export interface DeviceFlowCallbacks {
  /**
   * The flow started; show the code and verification link.
   * @param start - the user code, verification page, and cadence.
   */
  onCode: (start: GithubDeviceFlowStart) => void
  /**
   * GitHub authorized the device.
   * @param account - the connected identity.
   */
  onAuthorized: (account: GithubAccountInfo) => void
  /**
   * The flow ended without an account.
   * @param message - human-readable reason (start refusal, expiry, rejection).
   */
  onError: (message: string) => void
}

/** Wait one interval, rejecting early on abort. */
function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolveDelay, rejectDelay) => {
    if (signal.aborted) {
      rejectDelay(new DOMException('aborted', 'AbortError'))
      return
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolveDelay()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      rejectDelay(new DOMException('aborted', 'AbortError'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Drive one OAuth device flow to settlement: request a code, surface it, then
 * poll at the widest cadence GitHub has asked for (adopting `slow_down`)
 * until the account connects or the flow ends. Aborting the signal stops the
 * loop silently between polls — the caller owns what cancellation means for
 * its UI.
 * @param remote - the github Remote face.
 * @param signal - cancellation for the wait loop.
 * @param callbacks - settlement sinks.
 */
export async function runGithubDeviceFlow(
  remote: GithubLoginRemote,
  signal: AbortSignal,
  callbacks: DeviceFlowCallbacks,
): Promise<void> {
  const start = await remote.startDeviceFlow()
  if (!start.ok) {
    callbacks.onError(start.error.message)
    return
  }
  callbacks.onCode(start.value)

  let intervalMs = Math.max(1, start.value.intervalSeconds) * 1000
  try {
    for (;;) {
      await delay(intervalMs, signal)
      const poll = await remote.pollDeviceFlow()
      if (!poll.ok) {
        // A lost poll says nothing about the connection; only the host's
        // status could, so report the transport failure and stop.
        callbacks.onError(poll.error.message)
        return
      }
      const value = poll.value
      if (value.phase === 'pending') {
        if (value.retryInSeconds !== undefined) intervalMs = Math.max(1, value.retryInSeconds) * 1000
        continue
      }
      if (value.phase === 'authorized') {
        if (value.account === undefined) {
          // Authorized but unreadable: recover the identity from status.
          const status = await remote.status()
          if (status.ok && status.value.connected && status.value.account !== undefined) {
            callbacks.onAuthorized(status.value.account)
            return
          }
          callbacks.onError('GitHub authorized this device, but the account could not be read.')
          return
        }
        callbacks.onAuthorized(value.account)
        return
      }
      callbacks.onError(value.phase === 'expired'
        ? 'That code expired before it was entered. Start again for a fresh one.'
        : value.error ?? 'GitHub rejected the connection.')
      return
    }
  } catch {
    // AbortError only: the caller cancelled the wait loop and already owns
    // the UI transition; nothing else can interrupt the delay.
  }
}

/** What a status read established about the deployment's GitHub connection. */
export type GithubConnectionRead =
  | { readonly kind: 'connected'; readonly account: GithubAccountInfo }
  /** The host answered: no account is connected right now. */
  | { readonly kind: 'disconnected' }
  /** The read itself failed (transport, absent seam); nothing can be concluded. */
  | { readonly kind: 'unknown' }

/**
 * Read the deployment's GitHub connection state (boot-time session sync).
 * Never rejects.
 * @param remote - the github Remote face.
 * @returns the connection facts, or `unknown` when the status read failed.
 */
export async function readGithubConnection(remote: GithubLoginRemote): Promise<GithubConnectionRead> {
  try {
    const status = await remote.status()
    if (!status.ok) return { kind: 'unknown' }
    if (status.value.connected && status.value.account !== undefined) {
      return { kind: 'connected', account: status.value.account }
    }
    return { kind: 'disconnected' }
  } catch {
    return { kind: 'unknown' }
  }
}
