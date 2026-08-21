/**
 * The test-run seam's consumer-facing contracts: the durable suite and run
 * vocabularies, the generator and runner interfaces every Service Provider
 * implements, and the request/result unions the Remote face returns.
 *
 * A test run is NOT a session event. The chat log records what the development
 * agent did; a run records what an executor observed when it exercised the
 * result, and the two are kept apart for the same reason a review is: the
 * evidence a run captures must stay readable after the conversation that
 * produced the code is compacted, forked, or archived.
 *
 * @module @deepseek-ai/dsh-test-run/types
 */

import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TestCaseId, TestRunId } from './brand.ts'

export type { TestCaseId, TestRunId } from './brand.ts'

/**
 * Which half of the application a case exercises, and therefore which runner
 * executes it. The kind is assigned at generation and never inferred from the
 * code, so a deployment composing one runner can say exactly which cases it
 * cannot execute instead of failing them for the wrong reason.
 */
export type TestKind = 'frontend' | 'backend'

/**
 * Where a case came from. `generated` is the generator's output; `authored`
 * marks a case a person wrote or edited, which is what stops a regeneration
 * from silently discarding human work.
 */
export type TestCaseOrigin = 'generated' | 'authored'

/**
 * How one case ended. `error` is separate from `failed` because they are
 * different instructions to the reader: `failed` means the application did not
 * behave as the case asserts, `error` means the case never got to find out.
 */
export type TestCaseStatus = 'passed' | 'failed' | 'skipped' | 'error'

/**
 * Lifecycle of one run. `in-progress` is durable rather than in-memory so a run
 * interrupted by a host restart stays visible as unfinished rather than
 * silently absent.
 */
export type TestRunStatus = 'in-progress' | 'completed' | 'failed' | 'timeout'

/**
 * What a completed run says about the work as a whole, derived from its case
 * results rather than chosen: any failed or errored case makes a run `failed`.
 * Only a `completed` run carries one.
 */
export type TestOutcome = 'passed' | 'failed'

/**
 * Which phase of one run is under way, as the runner reports it. Only an
 * execution has stages: a generation writes no run record, so it has nowhere
 * durable to publish progress onto and the caller's own in-flight state is what
 * says it is working.
 */
export type TestProgressStage = 'preparing' | 'running' | 'collecting'

/**
 * What a runner says it is doing right now.
 *
 * Progress is IN-MEMORY and belongs to the process running the operation: it is
 * not part of the durable record, is absent from every settled run, and is lost
 * with the host that was producing it. A runner that reports none is not
 * degraded — the run's own `in-progress` status is the durable fact.
 */
export interface TestProviderProgress {
  readonly stage: TestProgressStage
  /** The last activity the runner named, or null before it named one. */
  readonly detail: string | null
  /** Cases finished so far, for the progress bar the panel draws. */
  readonly completed: number
  /** Cases this operation will attempt in total, or null while not yet known. */
  readonly total: number | null
}

/** A {@link TestProviderProgress} report plus the time the seam received it. */
export interface TestProgress extends TestProviderProgress {
  readonly updatedAt: number
}

/**
 * Where the tests point and how the browser runs them: the user-editable half
 * of test policy, resolved from the `tests` settings namespace over the values
 * the deployment composed.
 */
export interface TestEnvironment {
  /** Base URL of the deployed frontend, e.g. `http://localhost:3000`. */
  readonly appUrl: string
  /** Base URL of the deployed backend API; empty when the project has none. */
  readonly apiBaseUrl: string
  /** Browser engine Playwright drives. */
  readonly browser: 'chromium' | 'firefox' | 'webkit'
  /** Whether the browser runs without a visible window. */
  readonly headless: boolean
  /** Browser viewport width in CSS pixels. */
  readonly viewportWidth: number
  /** Browser viewport height in CSS pixels. */
  readonly viewportHeight: number
  /** Whole-millisecond deadline for one case. */
  readonly timeoutMs: number
  /** Cases executed concurrently. */
  readonly workers: number
  /** Attempts a failing case is given before its result is recorded. */
  readonly retries: number
}

/** The browser a frontend case ran in, recorded so a result can be reproduced. */
export interface TestBrowserContext {
  /** Engine name as the executor reported it. */
  readonly name: string
  /** Engine version, or empty when the executor did not report one. */
  readonly version: string
  readonly viewportWidth: number
  readonly viewportHeight: number
}

/** One HTTP exchange a case made, captured verbatim as evidence. */
export interface TestApiExchange {
  readonly method: string
  readonly url: string
  /** HTTP status the server answered with. */
  readonly status: number
  /** Request body as sent, or null for a request that carried none. */
  readonly requestBody: string | null
  /** Response body as received, truncated to the configured evidence bound. */
  readonly responseBody: string
}

/**
 * What one executed case left behind. Every field is what the executor
 * observed, never what the seam concluded: a reader looking at a failure needs
 * the artifacts, not a second opinion about them.
 */
export interface TestEvidence {
  /**
   * Screenshots in capture order, as durable attachment references. The bytes
   * live in the attachment store, so the panel loads them through the same
   * session-authorized path the chat already uses for images.
   */
  readonly screenshots: readonly ImageAttachmentRef[]
  /** HTTP exchanges the case made, in request order. */
  readonly exchanges: readonly TestApiExchange[]
  /** Console and executor output, truncated to the configured evidence bound. */
  readonly logs: string
  /** The failure's stack trace, or null for a case that did not fail. */
  readonly stack: string | null
  /** The browser a frontend case ran in; null for a case that used no browser. */
  readonly browser: TestBrowserContext | null
}

/**
 * One case in a Session's suite: what it checks and the code that checks it.
 * The suite is the durable source of truth for test code — a run materializes
 * it to disk to execute it and removes what it materialized afterwards.
 */
export interface TestCase {
  readonly caseId: TestCaseId
  /** Human-visible name, matching the acceptance-criteria scenario it covers. */
  readonly name: string
  readonly kind: TestKind
  /**
   * The acceptance-criteria scenario this case covers, verbatim, or null when
   * the case covers none. This is what the coverage report joins on, so an
   * invented paraphrase would report coverage the criteria never asked for.
   */
  readonly criterion: string | null
  /** The executable source, in the framework its {@link kind} implies. */
  readonly code: string
  /** What the case treats as a pass, in words, for a reader who will not read the code. */
  readonly expectation: string
  readonly origin: TestCaseOrigin
}

/** One case's outcome within one run, plus the evidence the executor captured. */
export interface TestCaseResult {
  readonly caseId: TestCaseId
  /** The case's name as of this run, so a later rename cannot rewrite history. */
  readonly name: string
  readonly kind: TestKind
  readonly status: TestCaseStatus
  /** Wall-clock duration of the case in whole milliseconds. */
  readonly durationMs: number
  /** Why a `failed` or `error` case ended that way; null otherwise. */
  readonly failure: string | null
  readonly evidence: TestEvidence
}

/** Case counts per status, derived on read from a run's stored results. */
export type TestStatusCounts = Readonly<Record<TestCaseStatus, number>>

/** Whole-run totals, derived on read so stored counts can never disagree with what they count. */
export interface TestSummary {
  /** Cases the run executed, whatever their status. */
  readonly total: number
  readonly byStatus: TestStatusCounts
  /** Summed case durations in whole milliseconds. */
  readonly durationMs: number
}

/** One durable run over one Session's suite. */
export interface TestRun {
  readonly runId: TestRunId
  readonly sessionId: SessionId
  readonly status: TestRunStatus
  /** The conclusion; null unless `status` is `completed`. */
  readonly outcome: TestOutcome | null
  readonly startedAt: number
  /** When the run settled; null while `in-progress`. */
  readonly endedAt: number | null
  /** Why a `failed` or `timeout` run settled that way; null otherwise. */
  readonly failure: string | null
  /**
   * What the executor is doing right now. Non-null only while a run is under
   * way in THIS process: a settled run carries none, and neither does an
   * `in-progress` run left behind by a host that has since exited.
   */
  readonly progress: TestProgress | null
  readonly results: readonly TestCaseResult[]
  readonly summary: TestSummary
}

/** One Session's suite and the runs executed against it, newest run first. */
export interface TestSuite {
  readonly sessionId: SessionId
  readonly cases: readonly TestCase[]
  /** When the suite was last generated, or null while nothing has generated one. */
  readonly generatedAt: number | null
  /** Which generator produced the suite, or null while nothing has. */
  readonly generator: string | null
  readonly runs: readonly TestRun[]
}

/** Successful branch of a Remote call. */
export interface TestRunSuccess<T> {
  readonly ok: true
  readonly value: T
}

/** Business-failure branch of a Remote call. */
export interface TestRunRejected<E extends TestRunFailure> {
  readonly ok: false
  readonly error: E
}

/** The addressed Session has no live or persisted log. */
export interface TestRunSessionNotFound {
  readonly code: 'session-not-found'
  readonly sessionId: SessionId
}

/** No generator is registered under the configured name. */
export interface TestRunNoGenerator {
  readonly code: 'no-generator'
  readonly generator: string
}

/** No runner is registered for any kind, so nothing could execute a suite. */
export interface TestRunNoRunner {
  readonly code: 'no-runner'
}

/**
 * An operation is already under way for this Session; the caller reads it
 * instead of starting a second. `runId` names the run when one is executing and
 * is null while a generation holds the Session, because a generation produces
 * no run record for a reader to open.
 */
export interface TestRunAlreadyRunning {
  readonly code: 'already-running'
  readonly sessionId: SessionId
  readonly runId: TestRunId | null
}

/** The Session has no file changes, so there is nothing to write tests for. */
export interface TestRunNothingToTest {
  readonly code: 'nothing-to-test'
  readonly sessionId: SessionId
}

/** The Session's suite is empty, so a run would execute nothing. */
export interface TestRunNoCases {
  readonly code: 'no-cases'
  readonly sessionId: SessionId
}

/**
 * The Session's log records no working directory, so no workspace exists to
 * materialize a suite into or to run commands in.
 */
export interface TestRunNoWorkspace {
  readonly code: 'no-workspace'
  readonly sessionId: SessionId
}

/** Every business failure this seam reports. */
export type TestRunFailure =
  | TestRunSessionNotFound
  | TestRunNoGenerator
  | TestRunNoRunner
  | TestRunAlreadyRunning
  | TestRunNothingToTest
  | TestRunNoCases
  | TestRunNoWorkspace
  | TestRunEvidenceNotFound

/**
 * No run of this Session recorded the requested screenshot.
 *
 * This is the seam's authorization answer, not a storage answer: the store may
 * well hold those bytes for some other Session, and a reader of this Session is
 * not entitled to them.
 */
export interface TestRunEvidenceNotFound {
  readonly code: 'evidence-not-found'
  readonly sessionId: SessionId
  readonly attachmentId: string
}

/** Address one Session's suite and run history. */
export interface TestRunListRequest {
  readonly sessionId: SessionId
}

/** Ask for the bytes of one screenshot a run of this Session recorded. */
export interface TestRunScreenshotRequest {
  /** The opaque attachment id carried on a stored case result. */
  readonly attachmentId: string
}

/** One screenshot's bytes, ready for a browser to render. */
export interface TestRunScreenshot {
  /** Media type verified from the stored bytes. */
  readonly mediaType: string
  /** Base64 payload, which is what a JSON transport can carry. */
  readonly data: string
}

/** The screenshot, or an explicit reason this Session cannot read it. */
export type TestRunScreenshotResult =
  | TestRunSuccess<TestRunScreenshot>
  | TestRunRejected<TestRunSessionNotFound | TestRunEvidenceNotFound>

/** The Session's suite and its runs, or `session-not-found`. */
export type TestRunListResult =
  | TestRunSuccess<TestSuite>
  | TestRunRejected<TestRunSessionNotFound>

/**
 * Ask for a fresh suite over one Session's changes. The Session is named by the
 * agent the call resolves, so this carries only what narrows the generation.
 */
export interface TestRunGenerateRequest {
  /** The criteria the tests should cover, when the caller knows them. */
  readonly acceptanceCriteria: string | null
}

/** The stored suite, or an explicit reason none was generated. */
export type TestRunGenerateResult =
  | TestRunSuccess<TestSuite>
  | TestRunRejected<
    | TestRunSessionNotFound
    | TestRunNoGenerator
    | TestRunNoRunner
    | TestRunAlreadyRunning
    | TestRunNothingToTest
  >

/** The settled run, or an explicit reason no run was started. */
export type TestRunExecuteResult =
  | TestRunSuccess<TestRun>
  | TestRunRejected<
    | TestRunSessionNotFound
    | TestRunNoRunner
    | TestRunAlreadyRunning
    | TestRunNoCases
    | TestRunNoWorkspace
  >
