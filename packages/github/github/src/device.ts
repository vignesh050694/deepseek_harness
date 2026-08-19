/**
 * In-flight device-flow tracker: the one active flow the host is polling.
 * Holds only the host-side handle and public display facts, and answers the
 * lifecycle questions (have one / is it live / hand it over). Expiry is judged
 * from the GitHub-reported lifetime, not a timer, so a paused host resumes the
 * same answer after any idle period.
 * @module @deepseek-ai/dsh-github/device
 */

import type { DeviceCodeResponse } from './github-api.ts'

/** The host-side handle that must never cross the wire. */
export interface DeviceFlowHandle {
  /** Server-side handle the token poll repeats. */
  deviceCode: string
  /** Human-typed code shown to the user. */
  userCode: string
  /** Approval page the user visits. */
  verificationUri: string
  /** Epoch milliseconds after which the flow invalidates. */
  expiresAtMs: number
  /** Suggested poll interval in seconds. */
  intervalSeconds: number
}

/** The installed flow's public facts: everything a surface may show, no device code. */
export interface DeviceFlowFacts {
  /** Human-typed code shown to the user. */
  readonly userCode: string
  /** Approval page the user visits. */
  readonly verificationUri: string
  /** Whole seconds left before the flow invalidates, floored at zero. */
  readonly expiresInSeconds: number
  /** Suggested poll interval in seconds. */
  readonly intervalSeconds: number
}

/** Tracks zero or one in-flight device flow per host process. */
export class DeviceFlowTracker {
  private flow: DeviceFlowHandle | undefined

  /**
   * Begin one flow from the GitHub device-code response.
   * @param device - the raw response.
   * @returns the newly installed handle.
   */
  start(device: DeviceCodeResponse): DeviceFlowHandle {
    this.flow = {
      deviceCode: device.deviceCode,
      userCode: device.userCode,
      verificationUri: device.verificationUri,
      expiresAtMs: Date.now() + device.expiresIn * 1000,
      intervalSeconds: Math.max(1, Math.round(device.interval)),
    }
    return this.flow
  }

  /**
   * Whether a flow is currently installed.
   * @returns true while one flow is installed.
   */
  hasActive(): boolean {
    return this.flow !== undefined
  }

  /**
   * Public display facts of the installed flow, safe for the wire (no device
   * code). `undefined` when none is installed. Expiry is reported from the
   * GitHub lifetime against the supplied clock.
   * @param nowMs - epoch milliseconds of the read; defaults to `Date.now()`.
   * @returns the user-facing facts.
   */
  current(nowMs: number = Date.now()): DeviceFlowFacts | undefined {
    if (this.flow === undefined) return undefined
    return {
      userCode: this.flow.userCode,
      verificationUri: this.flow.verificationUri,
      expiresInSeconds: Math.max(0, Math.ceil((this.flow.expiresAtMs - nowMs) / 1000)),
      intervalSeconds: this.flow.intervalSeconds,
    }
  }

  /**
   * Widen the installed flow's poll interval after GitHub refused the cadence.
   * Every reader of the flow — including a surface that adopts it later — then
   * polls at the accepted rate. No-op when no flow is installed.
   * @param seconds - the new interval, in whole seconds.
   */
  slowDown(seconds: number): void {
    if (this.flow === undefined) return
    this.flow.intervalSeconds = Math.max(this.flow.intervalSeconds, Math.max(1, Math.round(seconds)))
  }

  /**
   * Read the installed flow without claiming it.
   * @returns the installed handle, or undefined when none is installed.
   */
  get(): DeviceFlowHandle | undefined {
    return this.flow
  }

  /**
   * Whether the installed flow has passed its GitHub-reported lifetime.
   * @param nowMs - epoch milliseconds of the read; defaults to `Date.now()`.
   * @returns true once the lifetime has elapsed; false when none is installed.
   */
  isExpired(nowMs: number = Date.now()): boolean {
    return this.flow !== undefined && nowMs >= this.flow.expiresAtMs
  }

  /**
   * Take the installed handle and clear the tracker (claims the flow for a
   * terminal settlement).
   * @returns the handle, or undefined when none is installed.
   */
  take(): DeviceFlowHandle | undefined {
    const flow = this.flow
    this.flow = undefined
    return flow
  }

  /** Drop any installed flow without returning it. */
  clear(): void {
    this.flow = undefined
  }
}
