/**
 * The ids this package owns: their branded types and their factories, together
 * in one module so a name is both a type and a value, and separate from
 * `./index.ts` so a Consumer can build an id without loading the service.
 *
 * @module @deepseek-ai/dsh-test-run/src/brand
 */

import type { Branded } from '@deepseek-ai/dsh-brand'

/** Identifies one test run within the tested Session's sidecar. */
export type TestRunId = Branded<'TestRunId'>

/**
 * Brand a string as a {@link TestRunId}.
 * @param id - the raw run id.
 * @returns the same string, branded.
 */
export function TestRunId(id: string): TestRunId {
  return id as TestRunId
}

/**
 * Identifies one test case across the runs that executed it. The id outlives a
 * run so two runs of the same suite can be compared case by case.
 */
export type TestCaseId = Branded<'TestCaseId'>

/**
 * Brand a string as a {@link TestCaseId}.
 * @param id - the raw case id.
 * @returns the same string, branded.
 */
export function TestCaseId(id: string): TestCaseId {
  return id as TestCaseId
}
