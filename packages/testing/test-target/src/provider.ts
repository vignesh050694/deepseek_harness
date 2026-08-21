/**
 * The Service Provider role of the test-target seam: what a provider is asked
 * to start, and what it hands back.
 *
 * Separate from `./types.ts` because a start request names the
 * {@link SandboxExecutionPolicy} the tested Session runs under, whose declaring
 * module merges the host `Context`. Nothing on this role crosses the wire.
 *
 * @module @deepseek-ai/dsh-test-target/src/provider
 */

import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { StartedTestService, TestTargetAddress } from './types.ts'

/** What a provider is asked to bring up. */
export interface TestTargetStartRequest {
  /** The tested Session, which is what names the workspace whose deployment applies. */
  readonly sessionId: SessionId
  /** Absolute workspace directory the deployment's commands run under. */
  readonly cwd: string
  /**
   * The addresses that did not answer, which is exactly what this start has to
   * make answer. An address already serving is never in this list, so a
   * provider cannot be asked to start something a person is already running.
   */
  readonly addresses: readonly TestTargetAddress[]
  /**
   * The file policy the tested Session runs under, so a started service is
   * confined the same way the suite that exercises it is. `undefined` when the
   * composition mounts no policy owner.
   */
  readonly sandboxPolicy: SandboxExecutionPolicy | undefined
  /** Cancellation from the caller, which fires on request or on the run deadline. */
  readonly signal: AbortSignal
  /**
   * Publish what the start is doing now. Best-effort: the caller keeps only the
   * latest line and drops it when the run settles.
   * @param detail - one line naming the current activity.
   */
  readonly report: (detail: string) => void
}

/** What a provider returns for one start. */
export interface TestTargetStartResult {
  /**
   * The services started, in start order. A provider that ran preparatory
   * commands reports only the long-lived ones: a command that exited is not
   * something the lease has to stop.
   */
  readonly services: readonly StartedTestService[]
}

/**
 * A Service Provider that brings one workspace's application up.
 *
 * Exactly one provider is registered; a second registration is a composition
 * mistake, not a fallback, because two providers would each start their own
 * copy of the same application on the same port.
 */
export interface TestTargetProvider {
  /** Registry name, reported in the message a start failure carries. */
  readonly name: string
  /**
   * Start whatever the workspace needs for the requested addresses to answer.
   *
   * Readiness is not this call's to decide: it returns as soon as the processes
   * are launched, and the Service Definition polls the addresses until they
   * answer or its deadline passes.
   * @param request - the addresses to make answer and the bounds to do it under.
   * @returns the long-lived services the caller now owns.
   * @throws when the workspace states no way to start itself, or a preparatory command failed.
   */
  start(request: TestTargetStartRequest): Promise<TestTargetStartResult>
}
