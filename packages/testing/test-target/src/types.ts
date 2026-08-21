/**
 * Public type vocabulary of the test-target seam: the addresses one run needs
 * answering, and what a lease over them owns.
 *
 * Types only — this module carries no runtime code, so a package can name what
 * the seam returns without importing the runtime or merging its `Context` key.
 *
 * @module @deepseek-ai/dsh-test-target/src/types
 */

/** What one address serves, which is what a reader is told when it never answers. */
export type TestTargetRole = 'app' | 'api'

/** One address the tested application must answer at for a run to mean anything. */
export interface TestTargetAddress {
  /** What this address serves. */
  readonly role: TestTargetRole
  /** Absolute base URL, e.g. `http://localhost:3000`. */
  readonly url: string
}

/**
 * One service a lease started and therefore owns.
 *
 * A lease never holds a service it did not start: the whole point of the seam
 * is that a person's own dev server survives a test run, so a target that was
 * already answering contributes nothing here.
 */
export interface StartedTestService {
  /** One line naming what was started, shown as run progress. */
  readonly description: string
  /** The command as it was run, for the message a readiness failure carries. */
  readonly command: string
  /**
   * Whether the process stopped without succeeding.
   *
   * Readiness polling watches this so a service that dies on startup fails the
   * run immediately instead of holding it until the readiness deadline. A
   * command that exited `0` is deliberately not this: a start step is allowed
   * to be a launcher that returns — `docker compose up -d` is the ordinary
   * case — and only a nonzero exit or a kill means the thing it was supposed
   * to start is not coming.
   */
  readonly failed: boolean
  /**
   * What the service has printed so far, bounded by the provider's own limit.
   * It is the only account of a startup failure a reader will get.
   * @returns the retained output.
   */
  output(): string
  /**
   * Stop this service and everything it spawned. Idempotent, and never throws:
   * a stop that failed must not cost the caller the results it already has.
   * @returns when the process tree is gone or was already gone.
   */
  stop(): Promise<void>
}

/**
 * One run's hold on the tested application.
 *
 * The lease is the record of what this run is responsible for undoing. An
 * address that was already answering appears in {@link alreadyServing} and is
 * never touched — this seam stops only what it started.
 */
export interface TestTargetLease {
  /** Addresses that answered before this lease started anything. */
  readonly alreadyServing: readonly TestTargetAddress[]
  /** Services this lease started, in start order. */
  readonly started: readonly StartedTestService[]
  /**
   * Stop what this lease started. Idempotent, so a caller releasing in a
   * `finally` after an aborted run cannot double-stop a process tree.
   * @returns when every service this lease owns has exited.
   */
  release(): Promise<void>
}
