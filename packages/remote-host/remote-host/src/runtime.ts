/**
 * Runtime constructors and error vocabulary for the remote-host domain.
 * @module @deepseek-ai/dsh-remote-host/runtime
 */

import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { RemoteHostId as RemoteHostIdType } from './types.ts'

/**
 * Stable error codes for rejected remote-host operations.
 *
 * `REMOTE_HOST_CONNECTION_FAILED` is the one a routed command surfaces to the
 * agent. It is deliberately terminal: a machine that refused the connection
 * refuses it again, so the loop must stop rather than spend a turn budget
 * rediscovering that the sandbox is down.
 */
export type RemoteHostErrorCode =
  | 'REMOTE_HOST_INVALID_NAME'
  | 'REMOTE_HOST_INVALID_ENDPOINT'
  | 'REMOTE_HOST_INVALID_SECRET'
  | 'REMOTE_HOST_NAME_CONFLICT'
  | 'REMOTE_HOST_NOT_FOUND'
  | 'REMOTE_HOST_AUTH_FAILED'
  | 'REMOTE_HOST_UNREACHABLE'
  | 'REMOTE_HOST_TIMEOUT'
  | 'REMOTE_HOST_CONNECTION_FAILED'

/**
 * The sentence a routed tool call reports when its sandbox cannot be reached.
 * Fixed copy rather than a config field: it names the one recovery a person
 * has, and the surface that offers that recovery is this product's own
 * Settings page.
 */
export const SANDBOX_CONNECTION_GUIDANCE
  = 'Sandbox connection lost. Please check the host status or test the connection in Settings.'

/**
 * Brand a string as a remote-host id.
 * @param id - raw remote-host identifier.
 * @returns the same string with the compile-time brand.
 */
export function RemoteHostId(id: string): RemoteHostIdType {
  return id as RemoteHostIdType
}

/** Error returned by the remote-host domain boundary. */
export class RemoteHostError extends HarnessError {
  /**
   * @param message - human-readable rejection reason; never carries credential material.
   * @param code - stable machine-routable classification.
   */
  // Keep the constructor to narrow HarnessError's string code at this boundary.
  // oxlint-disable-next-line typescript/no-useless-constructor -- type-only narrowing
  constructor(message: string, code: RemoteHostErrorCode) {
    super(message, code)
  }
}

/**
 * Build the terminal error a routed command fails with, pairing the cause with
 * the one recovery a person has.
 * @param name - display name of the sandbox that could not be reached.
 * @param reason - one sentence naming the transport failure.
 * @returns the connection error to reject the run with.
 */
export function sandboxConnectionError(name: string, reason: string): RemoteHostError {
  return new RemoteHostError(
    `SandboxConnectionError: ${reason} (sandbox "${name}"). ${SANDBOX_CONNECTION_GUIDANCE}`,
    'REMOTE_HOST_CONNECTION_FAILED',
  )
}
