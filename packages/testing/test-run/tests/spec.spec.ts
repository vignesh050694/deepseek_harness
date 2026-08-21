/**
 * The durable schema's own refusals. Every combination it rejects is one a
 * reader could not interpret — a settled run with no end, a passing case
 * carrying a failure, two runs under one id — so each is asserted directly
 * rather than through a service call that happens to produce a valid row.
 */
import { describe, expect, it } from 'vitest'
import {
  storedCaseSchema,
  storedEvidenceSchema,
  storedResultSchema,
  storedRunSchema,
  testRunRowSchema,
} from '../src/spec.ts'

/** Evidence carrying nothing, which every well-formed result may hold. */
const EMPTY_EVIDENCE = { screenshots: [], exchanges: [], logs: '', stack: null, browser: null }

/** One valid stored case; each test overrides only the field it exercises. */
function storedCase(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    caseId: 'c1',
    name: 'Access the Tests tab',
    kind: 'frontend',
    criterion: null,
    code: 'test("opens", async () => {})',
    expectation: 'The panel opens.',
    origin: 'generated',
    ...overrides,
  }
}

/** One valid stored case result. */
function storedResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    caseId: 'c1',
    name: 'Access the Tests tab',
    kind: 'frontend',
    status: 'passed',
    durationMs: 12,
    failure: null,
    evidence: EMPTY_EVIDENCE,
    ...overrides,
  }
}

/** One valid stored run. */
function storedRun(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    runId: 'r1',
    status: 'completed',
    outcome: 'passed',
    startedAt: 1,
    endedAt: 2,
    failure: null,
    results: [storedResult()],
    ...overrides,
  }
}

/** One valid stored row. */
function storedRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    session: { createdAt: 1, cwd: '/workspace' },
    cases: [storedCase()],
    generatedAt: 1,
    generator: 'subagent',
    runs: [storedRun()],
    ...overrides,
  }
}

/** The first refusal message a parse produced, for asserting what was rejected. */
function refusal(result: { success: boolean; error?: { issues: readonly { message: string }[] } }): string {
  expect(result.success).toBe(false)
  return result.error?.issues[0]?.message ?? ''
}

describe('one stored case', () => {
  it('accepts a complete case and brands its id', () => {
    const parsed = storedCaseSchema.safeParse(storedCase({ criterion: 'Scenario 1' }))
    expect(parsed.success).toBe(true)
    expect(parsed.data?.caseId).toBe('c1')
  })

  it('refuses a case with no executable code', () => {
    expect(storedCaseSchema.safeParse(storedCase({ code: '' })).success).toBe(false)
  })

  it('refuses a kind outside the closed vocabulary', () => {
    expect(storedCaseSchema.safeParse(storedCase({ kind: 'mobile' })).success).toBe(false)
  })

  it('refuses an origin outside the closed vocabulary', () => {
    expect(storedCaseSchema.safeParse(storedCase({ origin: 'imported' })).success).toBe(false)
  })
})

describe('one stored case result', () => {
  it('accepts a failing case that explains itself', () => {
    expect(storedResultSchema.safeParse(storedResult({
      status: 'failed',
      failure: 'expected 200, got 500',
    })).success).toBe(true)
  })

  it('refuses a failing case with no failure text', () => {
    const parsed = storedResultSchema.safeParse(storedResult({ status: 'failed' }))
    expect(refusal(parsed)).toContain('records failure text')
  })

  it('refuses an errored case with no failure text', () => {
    const parsed = storedResultSchema.safeParse(storedResult({ status: 'error' }))
    expect(refusal(parsed)).toContain('records failure text')
  })

  it('refuses a passing case that carries a failure', () => {
    const parsed = storedResultSchema.safeParse(storedResult({ failure: 'but it passed' }))
    expect(refusal(parsed)).toContain('has no failure text')
  })

  it('refuses a skipped case that carries a failure', () => {
    const parsed = storedResultSchema.safeParse(storedResult({
      status: 'skipped',
      failure: 'but it was skipped',
    }))
    expect(refusal(parsed)).toContain('has no failure text')
  })

  it('refuses a negative duration', () => {
    expect(storedResultSchema.safeParse(storedResult({ durationMs: -1 })).success).toBe(false)
  })
})

describe('one case\'s evidence', () => {
  it('accepts a full capture: a named screenshot, an exchange, and a browser context', () => {
    const parsed = storedEvidenceSchema.safeParse({
      screenshots: [{
        attachmentId: 'sha256:1',
        mediaType: 'image/png',
        bytes: 3,
        width: 800,
        height: 600,
        name: 'final-state.png',
      }],
      exchanges: [{
        method: 'POST',
        url: '/api/login',
        status: 401,
        requestBody: '{"user":"a"}',
        responseBody: '{"error":"invalid"}',
      }],
      logs: 'console output',
      stack: 'at line 3',
      browser: { name: 'chromium', version: '', viewportWidth: 1280, viewportHeight: 720 },
    })
    expect(parsed.success).toBe(true)
    expect(parsed.data?.screenshots[0]?.name).toBe('final-state.png')
  })

  it('refuses a media type the attachment seam does not accept', () => {
    expect(storedEvidenceSchema.safeParse({
      ...EMPTY_EVIDENCE,
      screenshots: [{
        attachmentId: 'sha256:1',
        mediaType: 'image/bmp',
        bytes: 3,
        width: 800,
        height: 600,
      }],
    }).success).toBe(false)
  })

  it('refuses a screenshot with no intrinsic size', () => {
    expect(storedEvidenceSchema.safeParse({
      ...EMPTY_EVIDENCE,
      screenshots: [{
        attachmentId: 'sha256:1',
        mediaType: 'image/png',
        bytes: 3,
        width: 0,
        height: 600,
      }],
    }).success).toBe(false)
  })
})

describe('one stored run', () => {
  it('accepts an in-progress run with no end, no outcome, and no failure', () => {
    expect(storedRunSchema.safeParse(storedRun({
      status: 'in-progress',
      outcome: null,
      endedAt: null,
      results: [],
    })).success).toBe(true)
  })

  it('refuses an in-progress run that records an end time', () => {
    const parsed = storedRunSchema.safeParse(storedRun({
      status: 'in-progress',
      outcome: null,
      endedAt: 2,
      results: [],
    }))
    expect(refusal(parsed)).toContain('has no end time')
  })

  it('refuses a completed run with no end time', () => {
    const parsed = storedRunSchema.safeParse(storedRun({ endedAt: null }))
    expect(refusal(parsed)).toContain('records end time')
  })

  it('refuses an end that precedes the start', () => {
    const parsed = storedRunSchema.safeParse(storedRun({ startedAt: 5, endedAt: 4 }))
    expect(refusal(parsed)).toContain('must not precede its startedAt')
  })

  it('refuses an unfinished run that carries an outcome', () => {
    const parsed = storedRunSchema.safeParse(storedRun({
      status: 'in-progress',
      endedAt: null,
      results: [],
    }))
    expect(refusal(parsed)).toContain('only a completed run carries an outcome')
  })

  it('refuses a failed run that carries an outcome instead of a reason', () => {
    const parsed = storedRunSchema.safeParse(storedRun({ status: 'failed', results: [] }))
    expect(refusal(parsed)).toContain('only a completed run carries an outcome')
  })

  it('accepts a timeout that explains itself', () => {
    expect(storedRunSchema.safeParse(storedRun({
      status: 'timeout',
      outcome: null,
      failure: 'the run exceeded its deadline',
      results: [],
    })).success).toBe(true)
  })

  it('refuses a failed run with no failure text', () => {
    const parsed = storedRunSchema.safeParse(storedRun({
      status: 'failed',
      outcome: null,
      results: [],
    }))
    expect(refusal(parsed)).toContain('records failure text')
  })

  it('refuses a completed run that carries a failure', () => {
    const parsed = storedRunSchema.safeParse(storedRun({ failure: 'but it completed' }))
    expect(refusal(parsed)).toContain('has no failure text')
  })

  it('refuses two results for one case, which would make a lookup ambiguous', () => {
    const parsed = storedRunSchema.safeParse(storedRun({
      results: [storedResult(), storedResult()],
    }))
    expect(refusal(parsed)).toContain('duplicate case result')
  })
})

describe('one whole-session row', () => {
  it('accepts a complete row, including a workspace-less session', () => {
    expect(testRunRowSchema.safeParse(storedRow()).success).toBe(true)
    expect(testRunRowSchema.safeParse(storedRow({ session: { createdAt: 1 } })).success).toBe(true)
  })

  it('accepts a row nothing has generated for', () => {
    expect(testRunRowSchema.safeParse(storedRow({
      cases: [],
      generatedAt: null,
      generator: null,
      runs: [],
    })).success).toBe(true)
  })

  it('refuses two cases under one id', () => {
    const parsed = testRunRowSchema.safeParse(storedRow({ cases: [storedCase(), storedCase()] }))
    expect(refusal(parsed)).toContain('duplicate test case id')
  })

  it('refuses two runs under one id', () => {
    const parsed = testRunRowSchema.safeParse(storedRow({ runs: [storedRun(), storedRun()] }))
    expect(refusal(parsed)).toContain('duplicate test run id')
  })

  it('refuses a generated suite that does not say when it was generated', () => {
    const parsed = testRunRowSchema.safeParse(storedRow({ generatedAt: null }))
    expect(refusal(parsed)).toContain('records both its generator')
  })

  it('refuses a generation time with no generator behind it', () => {
    const parsed = testRunRowSchema.safeParse(storedRow({ generator: null }))
    expect(refusal(parsed)).toContain('records both its generator')
  })
})
