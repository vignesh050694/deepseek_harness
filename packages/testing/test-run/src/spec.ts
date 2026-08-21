/**
 * Durable storage-domain declaration for test suites and runs.
 *
 * One record per tested Session id holds that Session's suite and its whole run
 * history. Storage-domain exposes no secondary index, so "the runs that
 * executed this case" is served by scanning the Session's own record — the same
 * choice `dsh-adversarial-review` makes, and for the same reason: the Session is
 * the unit every query in this package addresses.
 *
 * Derived facts are absent by design. A run's summary counts and its outcome
 * are computed from its stored results on read, so a stored count can never
 * disagree with the results it counts.
 *
 * Screenshot BYTES are absent too. Evidence stores an attachment reference and
 * the attachment store owns the object, which keeps one sidecar row bounded by
 * the number of screenshots rather than by their size.
 *
 * @module @deepseek-ai/dsh-test-run/src/spec
 */

import { z } from 'zod'
import type { AttachmentId, ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { TestCaseId, TestRunId } from './brand.ts'
import type {
  TestCaseOrigin,
  TestCaseStatus,
  TestKind,
  TestOutcome,
  TestRunStatus,
} from './types.ts'

const nonNegativeSafeInteger = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const positiveSafeInteger = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)

/** Runtime schema for the closed case-kind vocabulary. */
export const testKindSchema = z.union([
  z.literal('frontend'),
  z.literal('backend'),
]) satisfies z.ZodType<TestKind>

/** Runtime schema for the closed case-origin vocabulary. */
export const testCaseOriginSchema = z.union([
  z.literal('generated'),
  z.literal('authored'),
]) satisfies z.ZodType<TestCaseOrigin>

/** Runtime schema for the closed case-status vocabulary. */
export const testCaseStatusSchema = z.union([
  z.literal('passed'),
  z.literal('failed'),
  z.literal('skipped'),
  z.literal('error'),
]) satisfies z.ZodType<TestCaseStatus>

/** Runtime schema for the closed run-lifecycle vocabulary. */
export const testRunStatusSchema = z.union([
  z.literal('in-progress'),
  z.literal('completed'),
  z.literal('failed'),
  z.literal('timeout'),
]) satisfies z.ZodType<TestRunStatus>

/** Runtime schema for the closed run-outcome vocabulary. */
export const testOutcomeSchema = z.union([
  z.literal('passed'),
  z.literal('failed'),
]) satisfies z.ZodType<TestOutcome>

/**
 * Runtime schema for one stored screenshot reference. The attachment seam owns
 * the bytes and their verified metadata; this row stores what identifies and
 * bounds the object so the panel can lay it out before the bytes arrive.
 */
export const storedScreenshotSchema = z.object({
  attachmentId: z.string().min(1).transform(value => value as AttachmentId),
  mediaType: z.union([
    z.literal('image/png'),
    z.literal('image/jpeg'),
    z.literal('image/webp'),
    z.literal('image/gif'),
  ]) satisfies z.ZodType<ImageMediaType>,
  bytes: nonNegativeSafeInteger,
  width: positiveSafeInteger,
  height: positiveSafeInteger,
  name: z.string().min(1).optional(),
})

/** Runtime schema for one captured HTTP exchange. */
export const storedExchangeSchema = z.object({
  method: z.string().min(1),
  url: z.string().min(1),
  status: nonNegativeSafeInteger,
  requestBody: z.string().nullable(),
  responseBody: z.string(),
})

/** Runtime schema for the browser a frontend case ran in. */
export const storedBrowserContextSchema = z.object({
  name: z.string().min(1),
  version: z.string(),
  viewportWidth: positiveSafeInteger,
  viewportHeight: positiveSafeInteger,
})

/** Runtime schema for one case's captured evidence. */
export const storedEvidenceSchema = z.object({
  screenshots: z.array(storedScreenshotSchema),
  exchanges: z.array(storedExchangeSchema),
  logs: z.string(),
  stack: z.string().min(1).nullable(),
  browser: storedBrowserContextSchema.nullable(),
})

/** Runtime schema for one case in a Session's suite. */
export const storedCaseSchema = z.object({
  caseId: z.string().min(1).transform(value => value as TestCaseId),
  name: z.string().min(1),
  kind: testKindSchema,
  criterion: z.string().min(1).nullable(),
  code: z.string().min(1),
  expectation: z.string().min(1),
  origin: testCaseOriginSchema,
})

/** One stored case inferred from {@link storedCaseSchema}. */
export type StoredTestCase = z.infer<typeof storedCaseSchema>

/**
 * Runtime schema for one case's outcome within one run. A `passed` or `skipped`
 * case carries no failure text and every other status carries one: a failure a
 * reader cannot read is the same as no result at all.
 */
export const storedResultSchema = z.object({
  caseId: z.string().min(1).transform(value => value as TestCaseId),
  name: z.string().min(1),
  kind: testKindSchema,
  status: testCaseStatusSchema,
  durationMs: nonNegativeSafeInteger,
  failure: z.string().min(1).nullable(),
  evidence: storedEvidenceSchema,
}).superRefine((result, ctx) => {
  const explains = result.status === 'failed' || result.status === 'error'
  if (explains !== (result.failure !== null)) {
    ctx.addIssue({
      code: 'custom',
      path: ['failure'],
      message: `a '${result.status}' case ${explains ? 'records' : 'has no'} failure text`,
    })
  }
})

/** One stored case result inferred from {@link storedResultSchema}. */
export type StoredTestResult = z.infer<typeof storedResultSchema>

/**
 * Runtime schema for one stored run. The status/outcome/endedAt/failure fields
 * are mutually constrained: only a completed run concludes, only a settled run
 * has an end, and only an unsuccessful one explains itself.
 */
export const storedRunSchema = z.object({
  runId: z.string().min(1).transform(value => value as TestRunId),
  status: testRunStatusSchema,
  outcome: testOutcomeSchema.nullable(),
  startedAt: nonNegativeSafeInteger,
  endedAt: nonNegativeSafeInteger.nullable(),
  failure: z.string().min(1).nullable(),
  results: z.array(storedResultSchema),
}).superRefine((run, ctx) => {
  const settled = run.status !== 'in-progress'
  if (settled !== (run.endedAt !== null)) {
    ctx.addIssue({
      code: 'custom',
      path: ['endedAt'],
      message: `a '${run.status}' run ${settled ? 'records' : 'has no'} end time`,
    })
  }
  if (run.endedAt !== null && run.endedAt < run.startedAt) {
    ctx.addIssue({
      code: 'custom',
      path: ['endedAt'],
      message: 'a run\'s endedAt must not precede its startedAt',
    })
  }
  if ((run.status === 'completed') !== (run.outcome !== null)) {
    ctx.addIssue({
      code: 'custom',
      path: ['outcome'],
      message: `only a completed run carries an outcome, got status '${run.status}'`,
    })
  }
  const explains = run.status === 'failed' || run.status === 'timeout'
  if (explains !== (run.failure !== null)) {
    ctx.addIssue({
      code: 'custom',
      path: ['failure'],
      message: `a '${run.status}' run ${explains ? 'records' : 'has no'} failure text`,
    })
  }
  const caseIds = new Set<string>()
  run.results.forEach((result, index) => {
    if (caseIds.has(result.caseId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['results', index, 'caseId'],
        message: `duplicate case result '${result.caseId}'`,
      })
    }
    caseIds.add(result.caseId)
  })
})

/** One stored run inferred from {@link storedRunSchema}. */
export type StoredTestRun = z.infer<typeof storedRunSchema>

/** Persisted Session fields that fence a sidecar row to one log lifecycle. */
export const testRunSessionIdentitySchema = z.object({
  createdAt: nonNegativeSafeInteger,
  cwd: z.string().optional(),
})

/** Persisted lifecycle identity inferred from its durable schema. */
export type TestRunSessionIdentity = z.infer<typeof testRunSessionIdentitySchema>

/**
 * One whole-Session sidecar: the suite in run order and its runs, newest first.
 * Duplicate case or run ids would make lookup ambiguous, and a result naming a
 * case the suite dropped is history rather than an error.
 */
export const testRunRowSchema = z.object({
  session: testRunSessionIdentitySchema,
  cases: z.array(storedCaseSchema),
  generatedAt: nonNegativeSafeInteger.nullable(),
  generator: z.string().min(1).nullable(),
  runs: z.array(storedRunSchema),
}).superRefine((row, ctx) => {
  const caseIds = new Set<string>()
  row.cases.forEach((testCase, index) => {
    if (caseIds.has(testCase.caseId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['cases', index, 'caseId'],
        message: `duplicate test case id '${testCase.caseId}'`,
      })
    }
    caseIds.add(testCase.caseId)
  })
  const runIds = new Set<string>()
  row.runs.forEach((run, index) => {
    if (runIds.has(run.runId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['runs', index, 'runId'],
        message: `duplicate test run id '${run.runId}'`,
      })
    }
    runIds.add(run.runId)
  })
  if ((row.generatedAt === null) !== (row.generator === null)) {
    ctx.addIssue({
      code: 'custom',
      path: ['generator'],
      message: 'a generated suite records both its generator and when it was generated',
    })
  }
})

/** Durable sidecar row inferred from {@link testRunRowSchema}. */
export type TestRunRow = z.infer<typeof testRunRowSchema>

/** One lifecycle-bound suite-and-run record per Session id. */
export const testRunDomainSpec = defineDomain({
  name: 'test_runs',
  version: 0,
  tables: {
    sessions: domainTable<SessionId, TestRunRow>(testRunRowSchema),
  },
})
