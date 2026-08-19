/**
 * The device-flow poll loop, shared by every surface that can connect a GitHub
 * account (the settings section and the repository chooser). One owner for the
 * cadence rules: GitHub refuses every poll until a `slow_down` refusal is
 * honored, so a surface that keeps its original timer is never told anything
 * again and the flow silently never settles.
 *
 * The loop reports settlements and leaves their meaning to the caller: the host
 * holds the token, so what a settled flow implies for the connection is the
 * caller's to decide.
 * @module @deepseek-ai/dsh-client-ui-github/client/device-flow
 */

import { useEffect, useRef, useState } from 'react'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  GithubAccount, GithubDeviceFlowStart, GithubDevicePollResult,
} from '@deepseek-ai/dsh-github/client'

/** How one polled device flow ended. */
export type DeviceFlowOutcome =
  /** GitHub authorized the device; `account` is present when the host could read it back. */
  | { readonly kind: 'authorized'; readonly account?: GithubAccount }
  /** The flow passed its lifetime without approval. */
  | { readonly kind: 'expired' }
  /** GitHub rejected the flow (a revoked approval, a disabled app). */
  | { readonly kind: 'error'; readonly message: string }
  /**
   * The poll itself did not arrive (transport failure, a host that dropped the
   * flow). Nothing about the connection follows from it: only the host's status
   * can say whether the account connected anyway.
   */
  | { readonly kind: 'lost'; readonly message: string }

/** Inputs of {@link useDeviceFlowPolling}. */
export interface DeviceFlowPolling {
  /** The flow to advance, or null while none is in flight. */
  flow: GithubDeviceFlowStart | null
  /** Advance the host's in-flight flow one step. */
  poll: () => Promise<RemoteResult<GithubDevicePollResult>>
  /** Called once per settlement; never called for an ordinary pending poll. */
  onSettled: (outcome: DeviceFlowOutcome) => void
}

/**
 * Poll `flow` until it settles, at the widest cadence GitHub has asked for.
 * Unmounting stops the loop and suppresses a late answer.
 * @param params - the flow, the poll verb, and the settlement callback.
 */
export function useDeviceFlowPolling(params: DeviceFlowPolling): void {
  const { flow, poll, onSettled } = params
  const [retrySeconds, setRetrySeconds] = useState<number | null>(null)
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])
  // The callback rides a ref: a caller that rebuilds it every render must not
  // restart the timer, which would reset the interval before it ever elapses.
  const settle = useRef(onSettled)
  useEffect(() => { settle.current = onSettled })

  useEffect(() => {
    if (flow === null) {
      setRetrySeconds(null)
      return
    }
    const interval = Math.max(1, flow.intervalSeconds, retrySeconds ?? 0) * 1000
    const timer = setInterval(() => {
      void poll().then((result) => {
        if (!mounted.current) return
        if (!result.ok) {
          settle.current({ kind: 'lost', message: result.error.message })
          return
        }
        const value = result.value
        if (value.phase === 'pending') {
          if (value.retryInSeconds !== undefined) setRetrySeconds(value.retryInSeconds)
          return
        }
        if (value.phase === 'authorized') {
          settle.current(value.account === undefined ? { kind: 'authorized' } : { kind: 'authorized', account: value.account })
          return
        }
        settle.current(value.phase === 'expired'
          ? { kind: 'expired' }
          : { kind: 'error', message: value.error ?? '' })
      })
    }, interval)
    return () => { clearInterval(timer) }
  }, [flow, retrySeconds, poll])
}
