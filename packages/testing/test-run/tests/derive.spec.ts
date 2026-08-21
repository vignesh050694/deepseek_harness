/**
 * The facts this package computes rather than stores: a run's outcome, its
 * summary counts, and the frozen projections that cross the service boundary.
 * Each is asserted directly, because a caller that mutated a projection back
 * into the durable record would corrupt history no schema could catch.
 */
import { describe, expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import {
  outcomeFor,
  projectRun,
  projectSuite,
  snapshotCase,
  snapshotResult,
  summarize,
} from '../src/derive.ts'
import type { StoredTestCase, StoredTestResult, StoredTestRun, TestRunRow } from '../src/spec.ts'
import type { TestCaseId, TestCaseStatus, TestProgress, TestRunId } from '../src/types.ts'

const SID = SessionId('s1')

/** One stored case result; each test overrides only what it exercises. */
function result(overrides: Partial<StoredTestResult> = {}): StoredTestResult {
  return {
    caseId: 'c1' as TestCaseId,
    name: 'Access the Tests tab',
    kind: 'frontend',
    status: 'passed',
    durationMs: 10,
    failure: null,
    evidence: { screenshots: [], exchanges: [], logs: '', stack: null, browser: null },
    ...overrides,
  }
}

/** One stored case. */
function testCase(overrides: Partial<StoredTestCase> = {}): StoredTestCase {
  return {
    caseId: 'c1' as TestCaseId,
    name: 'Access the Tests tab',
    kind: 'frontend',
    criterion: null,
    code: 'test("opens", async () => {})',
    expectation: 'The panel opens.',
    origin: 'generated',
    ...overrides,
  }
}

/** One stored run. */
function run(overrides: Partial<StoredTestRun> = {}): StoredTestRun {
  return {
    runId: 'r1' as TestRunId,
    status: 'completed',
    outcome: 'passed',
    startedAt: 1,
    endedAt: 2,
    failure: null,
    results: [result()],
    ...overrides,
  }
}

describe('deriving a run\'s outcome', () => {
  it('passes a run whose cases all passed', () => {
    expect(outcomeFor([{ status: 'passed' }, { status: 'passed' }])).toBe('passed')
  })

  it('passes a run that executed nothing', () => {
    expect(outcomeFor([])).toBe('passed')
  })

  it('passes a run whose cases were all skipped', () => {
    expect(outcomeFor([{ status: 'skipped' }])).toBe('passed')
  })

  it.each<TestCaseStatus>(['failed', 'error'])('fails a run holding one %s case', (status) => {
    expect(outcomeFor([{ status: 'passed' }, { status }])).toBe('failed')
  })
})

describe('summarizing a run', () => {
  it('counts every status and sums the durations', () => {
    const summary = summarize([
      snapshotResult(result()),
      snapshotResult(result({ caseId: 'c2' as TestCaseId, status: 'failed', failure: 'x', durationMs: 5 })),
      snapshotResult(result({ caseId: 'c3' as TestCaseId, status: 'skipped', durationMs: 0 })),
    ])

    expect(summary).toEqual({
      total: 3,
      byStatus: { passed: 1, failed: 1, skipped: 1, error: 0 },
      durationMs: 15,
    })
  })

  it('reports zeroes for a run that executed nothing', () => {
    expect(summarize([])).toEqual({
      total: 0,
      byStatus: { passed: 0, failed: 0, skipped: 0, error: 0 },
      durationMs: 0,
    })
  })
})

describe('projecting one result', () => {
  it('carries a named screenshot, its exchanges, and its browser context', () => {
    const projected = snapshotResult(result({
      status: 'failed',
      failure: 'expected visible',
      evidence: {
        screenshots: [{
          attachmentId: 'sha256:1' as never,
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
          requestBody: null,
          responseBody: '{"error":"invalid"}',
        }],
        logs: 'console output',
        stack: 'at line 3',
        browser: { name: 'chromium', version: '129', viewportWidth: 1280, viewportHeight: 720 },
      },
    }))

    expect(projected.evidence.screenshots[0]).toEqual({
      attachmentId: 'sha256:1',
      mediaType: 'image/png',
      bytes: 3,
      width: 800,
      height: 600,
      name: 'final-state.png',
    })
    expect(projected.evidence.exchanges[0]?.status).toBe(401)
    expect(projected.evidence.browser?.version).toBe('129')
  })

  it('leaves an unnamed screenshot without a name field at all', () => {
    const projected = snapshotResult(result({
      evidence: {
        screenshots: [{
          attachmentId: 'sha256:2' as never,
          mediaType: 'image/jpeg',
          bytes: 4,
          width: 10,
          height: 10,
        }],
        exchanges: [],
        logs: '',
        stack: null,
        browser: null,
      },
    }))

    expect(Object.hasOwn(projected.evidence.screenshots[0] ?? {}, 'name')).toBe(false)
  })

  it('freezes the projection so a caller cannot reach back into the record', () => {
    const projected = snapshotResult(result())
    expect(Object.isFrozen(projected)).toBe(true)
    expect(Object.isFrozen(projected.evidence)).toBe(true)
    expect(Object.isFrozen(projected.evidence.screenshots)).toBe(true)
  })
})

describe('projecting one case', () => {
  it('carries the criterion it covers and freezes the copy', () => {
    const projected = snapshotCase(testCase({ criterion: 'Scenario 1', origin: 'authored' }))
    expect(projected).toEqual({
      caseId: 'c1',
      name: 'Access the Tests tab',
      kind: 'frontend',
      criterion: 'Scenario 1',
      code: 'test("opens", async () => {})',
      expectation: 'The panel opens.',
      origin: 'authored',
    })
    expect(Object.isFrozen(projected)).toBe(true)
  })
})

describe('projecting one run', () => {
  const progress: TestProgress = {
    stage: 'running',
    detail: 'case-0.spec.ts',
    completed: 1,
    total: 2,
    updatedAt: 9,
  }

  it('attaches the session, the derived summary, and the live progress', () => {
    const projected = projectRun(SID, run({ status: 'in-progress', outcome: null, endedAt: null }), progress)
    expect(projected.sessionId).toBe(SID)
    expect(projected.progress).toEqual(progress)
    expect(projected.summary.total).toBe(1)
  })

  it('drops progress from a settled run, whatever the caller passed', () => {
    expect(projectRun(SID, run(), progress).progress).toBeNull()
  })

  it('reports no progress when the caller holds none', () => {
    expect(projectRun(SID, run({ status: 'in-progress', outcome: null, endedAt: null })).progress).toBeNull()
  })
})

describe('projecting one session\'s suite', () => {
  it('reports an empty suite for a session with no stored row', () => {
    expect(projectSuite(SID, null, new Map())).toEqual({
      sessionId: SID,
      cases: [],
      generatedAt: null,
      generator: null,
      runs: [],
    })
  })

  it('carries the stored cases, the generator, and each run\'s progress', () => {
    const row: TestRunRow = {
      session: { createdAt: 1 },
      cases: [testCase()],
      generatedAt: 7,
      generator: 'subagent',
      runs: [run({ status: 'in-progress', outcome: null, endedAt: null })],
    }
    const progressByRun = new Map<TestRunId, TestProgress>([
      ['r1' as TestRunId, { stage: 'preparing', detail: null, completed: 0, total: 1, updatedAt: 3 }],
    ])

    const projected = projectSuite(SID, row, progressByRun)

    expect(projected.generator).toBe('subagent')
    expect(projected.generatedAt).toBe(7)
    expect(projected.cases[0]?.caseId).toBe('c1')
    expect(projected.runs[0]?.progress?.stage).toBe('preparing')
  })
})
