/**
 * The generator and runner Service Provider roles: what each execution is
 * handed, what it returns, and the interfaces providers implement.
 *
 * Separate from `./types.ts` because a request names the delegation parent
 * {@link Agent} and the {@link SandboxExecutionPolicy} it runs under, whose
 * declaring modules merge the host `Context`. The client face reaches
 * `./types.ts` through the generated Remote declarations and merges the same
 * `Context` keys with its own services, so a host root reached from there
 * collides. Nothing on these roles crosses the wire.
 *
 * @module @deepseek-ai/dsh-test-run/provider
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import type { SessionChangeset } from '@deepseek-ai/dsh-session-changeset'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  TestCase,
  TestCaseResult,
  TestEnvironment,
  TestKind,
  TestProviderProgress,
} from './types.ts'

/**
 * What a generator is asked to write cases for. The changeset and criteria are
 * the generator's ONLY view of the work, on the same rule the review seam
 * follows: the development agent's reasoning never reaches the thing checking
 * whether the result behaves.
 */
export interface TestGeneratorRequest {
  /** The tested Session's agent; a provider uses it as the delegation parent. */
  readonly parent: Agent
  readonly sessionId: SessionId
  /** The file operations the tests should cover, folded from the Session's log. */
  readonly changeset: SessionChangeset
  /**
   * The acceptance criteria the work claims to satisfy, when the caller knows
   * them. Absent, the generator writes cases from the changes alone.
   */
  readonly acceptanceCriteria: string | null
  /** Kinds a runner is registered for; a case outside them cannot be executed. */
  readonly kinds: readonly TestKind[]
  /** Where the generated cases will point when they run. */
  readonly environment: TestEnvironment
  /** Cases the generator should not exceed. */
  readonly maxCases: number
  /** Cancellation from the caller, which fires on request or on the deadline. */
  readonly signal: AbortSignal
}

/** What a generator returns for one generation. */
export interface TestGeneratorResult {
  /** The cases to store as the Session's suite, in the order they should run. */
  readonly cases: readonly Omit<TestCase, 'caseId' | 'origin'>[]
}

/**
 * A Service Provider that writes test cases. Providers register under a unique
 * name; a deployment composes exactly the generator it wants and the Service
 * Definition picks by configured name.
 */
export interface TestGenerator {
  /** Registry name a deployment selects this generator by. */
  readonly name: string
  /**
   * Write cases covering one changeset's acceptance criteria.
   * @param request - the work to cover and the bounds to cover it under.
   * @returns the cases to store as the Session's suite.
   * @throws when generation cannot be completed; the seam records the run as `failed`.
   */
  generate(request: TestGeneratorRequest): Promise<TestGeneratorResult>
}

/** What a runner is asked to execute. */
export interface TestRunnerRequest {
  readonly sessionId: SessionId
  /** Absolute workspace directory the suite is materialized under and runs in. */
  readonly cwd: string
  /** The cases to execute, all of this runner's own kind, in run order. */
  readonly cases: readonly TestCase[]
  /** Where the cases point and how the browser runs them. */
  readonly environment: TestEnvironment
  /** Maximum UTF-8 bytes retained for one case's logs or one response body. */
  readonly maxEvidenceBytes: number
  /**
   * The run's whole budget in whole milliseconds, stated so an executor cannot
   * cap this execution below it. A shell executor applies its own default
   * command timeout to a call that names none — two minutes in the shipped one
   * — which would kill a long suite mid-flight and leave no report to read,
   * reporting the run as "the executor wrote nothing" rather than as the
   * deadline it actually hit. A runner passes it to every foreground command
   * it runs; {@link signal} remains the authority the seam enforces.
   */
  readonly timeoutMs: number
  /** Cancellation from the caller, which fires on request or on the run deadline. */
  readonly signal: AbortSignal
  /**
   * The file policy this execution runs under, resolved from the tested Session
   * so the materialized suite is fenced by that Session's own workspace rather
   * than by whatever root an agentless call would fall back to. A runner passes
   * it to every filesystem and shell call it makes; an unfenced backend ignores
   * it. `undefined` when the composition mounts no policy owner, which leaves
   * each backend its own default.
   */
  readonly sandboxPolicy: SandboxExecutionPolicy | undefined
  /**
   * Publish what this execution is doing now. Best-effort and unordered with
   * respect to settlement: the seam keeps only the latest report and drops it
   * when the run settles, so a late call after settlement is ignored rather
   * than resurrecting a finished run.
   * @param progress - the runner's current activity.
   */
  readonly report: (progress: TestProviderProgress) => void
}

/** What a runner returns for one execution. */
export interface TestRunnerResult {
  /**
   * One result per requested case. A runner that could not attempt a case
   * returns it as `error` rather than omitting it: a missing case would read as
   * a case that was never asked for.
   */
  readonly results: readonly TestCaseResult[]
}

/**
 * A Service Provider that executes cases of one kind. Exactly one runner is
 * registered per kind; a second registration for a kind already taken is a
 * composition mistake, not a fallback.
 */
export interface TestRunner {
  /** Registry name, recorded on results so a reader can tell which executor ran. */
  readonly name: string
  /** The kind of case this runner executes. */
  readonly kind: TestKind
  /**
   * Execute one set of cases and report what happened to each.
   * @param request - the cases to execute and the bounds to execute them under.
   * @returns one result per requested case.
   * @throws when the executor itself could not run; the seam records the run as `failed`.
   */
  run(request: TestRunnerRequest): Promise<TestRunnerResult>
}
