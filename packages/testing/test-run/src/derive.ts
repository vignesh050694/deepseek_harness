/**
 * Facts this package computes from stored rows rather than storing: a run's
 * summary counts and the outcome its case results imply.
 *
 * Keeping these derived is what stops a stored count from disagreeing with the
 * results it counts, and stops a run from reporting success while holding a
 * failed case.
 *
 * @module @deepseek-ai/dsh-test-run/src/derive
 */

import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { StoredTestCase, StoredTestResult, StoredTestRun, TestRunRow } from './spec.ts'
import type {
  TestCase,
  TestCaseResult,
  TestCaseStatus,
  TestOutcome,
  TestProgress,
  TestRun,
  TestRunId,
  TestSuite,
  TestSummary,
} from './types.ts'

/** Every case status, in the order the summary reports them. */
export const TEST_CASE_STATUSES: readonly TestCaseStatus[] = Object.freeze([
  'passed',
  'failed',
  'skipped',
  'error',
])

/**
 * Statuses that make a run's outcome `failed`. A runner does not choose the
 * outcome: it is derived from what it observed, so a run holding a failed case
 * cannot also report the work as passing.
 */
export const TEST_FAILING_STATUSES: readonly TestCaseStatus[] = Object.freeze([
  'failed',
  'error',
])

/**
 * Derive the outcome a set of case results implies. Any failing-status case
 * fails the run; everything else passes, including a run that executed only
 * skipped cases.
 * @param results - the run's case results.
 * @returns the implied outcome.
 */
export function outcomeFor(results: readonly { readonly status: TestCaseStatus }[]): TestOutcome {
  return results.some(result => TEST_FAILING_STATUSES.includes(result.status))
    ? 'failed'
    : 'passed'
}

/** Build a zeroed count table over a closed vocabulary. */
function zeroed<K extends string>(keys: readonly K[]): Record<K, number> {
  return Object.fromEntries(keys.map(key => [key, 0])) as Record<K, number>
}

/**
 * Compute one run's totals.
 * @param results - the run's stored case results.
 * @returns the frozen summary.
 */
export function summarize(results: readonly TestCaseResult[]): TestSummary {
  const byStatus = zeroed(TEST_CASE_STATUSES)
  let durationMs = 0
  for (const result of results) {
    byStatus[result.status] += 1
    durationMs += result.durationMs
  }
  return Object.freeze({
    total: results.length,
    byStatus: Object.freeze(byStatus),
    durationMs,
  })
}

/**
 * Copy and freeze one case before it crosses the service boundary.
 * @param testCase - the stored case.
 * @returns a frozen copy the caller cannot mutate back into the record.
 */
export function snapshotCase(testCase: StoredTestCase): TestCase {
  return Object.freeze({
    caseId: testCase.caseId,
    name: testCase.name,
    kind: testCase.kind,
    criterion: testCase.criterion,
    code: testCase.code,
    expectation: testCase.expectation,
    origin: testCase.origin,
  })
}

/**
 * Copy one stored screenshot reference into the attachment vocabulary. The
 * optional display name is re-attached only when the row carries one: under
 * `exactOptionalPropertyTypes` an explicit `undefined` is a different value from
 * an absent field, and the attachment seam declares the field absent.
 * @param shot - the stored reference.
 * @returns the frozen attachment reference.
 */
function snapshotScreenshot(shot: StoredTestResult['evidence']['screenshots'][number]): ImageAttachmentRef {
  return Object.freeze({
    attachmentId: shot.attachmentId,
    mediaType: shot.mediaType,
    bytes: shot.bytes,
    width: shot.width,
    height: shot.height,
    ...(shot.name === undefined ? {} : { name: shot.name }),
  })
}

/**
 * Copy and freeze one case result, including the evidence arrays, so no caller
 * can reach back into the stored record through them.
 * @param result - the stored case result.
 * @returns the frozen public result.
 */
export function snapshotResult(result: StoredTestResult): TestCaseResult {
  return Object.freeze({
    caseId: result.caseId,
    name: result.name,
    kind: result.kind,
    status: result.status,
    durationMs: result.durationMs,
    failure: result.failure,
    evidence: Object.freeze({
      screenshots: Object.freeze(result.evidence.screenshots.map(snapshotScreenshot)),
      exchanges: Object.freeze(result.evidence.exchanges.map(exchange => Object.freeze({ ...exchange }))),
      logs: result.evidence.logs,
      stack: result.evidence.stack,
      browser: result.evidence.browser === null ? null : Object.freeze({ ...result.evidence.browser }),
    }),
  })
}

/**
 * Project one stored run into the public view, attaching the Session identity
 * the record is keyed by, the summary derived from its results, and the live
 * progress the running executor last reported.
 * @param sessionId - the Session the record belongs to.
 * @param run - the stored run.
 * @param progress - the latest in-memory report for this run, or null when none is held.
 * @returns the frozen public run.
 */
export function projectRun(
  sessionId: SessionId,
  run: StoredTestRun,
  progress: TestProgress | null = null,
): TestRun {
  const results = Object.freeze(run.results.map(snapshotResult))
  return Object.freeze({
    runId: run.runId,
    sessionId,
    status: run.status,
    outcome: run.outcome,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    failure: run.failure,
    progress: run.status === 'in-progress' ? progress : null,
    results,
    summary: summarize(results),
  })
}

/**
 * Project one whole sidecar row into the public suite view.
 * @param sessionId - the Session the record belongs to.
 * @param row - the stored row, or null when the Session has no record yet.
 * @param progressByRun - the in-memory reports this process holds, by run id.
 * @returns the frozen public suite, empty when nothing is stored.
 */
export function projectSuite(
  sessionId: SessionId,
  row: TestRunRow | null,
  progressByRun: ReadonlyMap<TestRunId, TestProgress>,
): TestSuite {
  return Object.freeze({
    sessionId,
    cases: Object.freeze((row?.cases ?? []).map(snapshotCase)),
    generatedAt: row?.generatedAt ?? null,
    generator: row?.generator ?? null,
    runs: Object.freeze((row?.runs ?? []).map(run =>
      projectRun(sessionId, run, progressByRun.get(run.runId) ?? null))),
  })
}
