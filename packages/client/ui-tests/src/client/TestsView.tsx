/**
 * TestsView: the automated test dashboard registered as a conversation view
 * tab. Shows the Session's generated suite, the newest run's Pass/Fail result
 * for each case, and the evidence each case left behind.
 *
 * The suite and the run are presented as separate facts because they are
 * separate facts: the suite is what the deployment decided to check, and a run
 * is one observation of the application against it. A case the newest run did
 * not execute is shown as not run rather than as passing, so a suite that grew
 * since the last run cannot read as covered.
 *
 * A run under way is followed by polling `list`, because a run is not a session
 * event and therefore reaches no push channel the chat already has.
 *
 * Uses React state directly — no cordis store registration needed, since the
 * panel's state (which case is expanded, which evidence is open, the in-flight
 * operation) does not need to survive remounts or be shared across entries.
 */
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-client-runtime/client'
// Type-only, so the browser bundle still carries no host code: the ids must
// round-trip back to the seam that minted them, and mirroring them as plain
// strings would let the panel pass a case id where a run id belongs.
import type { TestCaseId, TestRunId } from '@deepseek-ai/dsh-test-run/brand'
import type { TestsKey } from './locales.ts'
import css from './TestsView.module.css'

export type { TestCaseId, TestRunId } from '@deepseek-ai/dsh-test-run/brand'

/** Which half of the application a case exercises (mirrored from test-run). */
export type TestKind = 'frontend' | 'backend'

/** How one case ended (mirrored from test-run). */
export type TestCaseStatus = 'passed' | 'failed' | 'skipped' | 'error'

/** Lifecycle of one run (mirrored from test-run). */
export type TestRunStatus = 'in-progress' | 'completed' | 'failed' | 'timeout'

/** What a completed run says about the work as a whole (mirrored from test-run). */
export type TestOutcome = 'passed' | 'failed'

/** Which phase a running execution is in (mirrored from test-run). */
export type TestProgressStage = 'preparing' | 'running' | 'collecting'

/** What a running execution is doing now (mirrored from test-run). */
export interface TestProgress {
  readonly stage: TestProgressStage
  readonly detail: string | null
  readonly completed: number
  readonly total: number | null
  readonly updatedAt: number
}

/** One HTTP exchange a case made (mirrored from test-run). */
export interface TestApiExchange {
  readonly method: string
  readonly url: string
  readonly status: number
  readonly requestBody: string | null
  readonly responseBody: string
}

/** The browser a frontend case ran in (mirrored from test-run). */
export interface TestBrowserContext {
  readonly name: string
  readonly version: string
  readonly viewportWidth: number
  readonly viewportHeight: number
}

/** What one executed case left behind (mirrored from test-run). */
export interface TestEvidence {
  readonly screenshots: readonly ImageAttachmentRef[]
  readonly exchanges: readonly TestApiExchange[]
  readonly logs: string
  readonly stack: string | null
  readonly browser: TestBrowserContext | null
}

/** One case in the Session's suite (mirrored from test-run). */
export interface TestCase {
  readonly caseId: TestCaseId
  readonly name: string
  readonly kind: TestKind
  readonly criterion: string | null
  readonly code: string
  readonly expectation: string
  readonly origin: 'generated' | 'authored'
}

/** One case's outcome within one run (mirrored from test-run). */
export interface TestCaseResult {
  readonly caseId: TestCaseId
  readonly name: string
  readonly kind: TestKind
  readonly status: TestCaseStatus
  readonly durationMs: number
  readonly failure: string | null
  readonly evidence: TestEvidence
}

/** Whole-run totals (mirrored from test-run). */
export interface TestSummary {
  readonly total: number
  readonly byStatus: Readonly<Record<TestCaseStatus, number>>
  readonly durationMs: number
}

/** One durable run (mirrored from test-run). */
export interface TestRun {
  readonly runId: TestRunId
  readonly sessionId: SessionId
  readonly status: TestRunStatus
  readonly outcome: TestOutcome | null
  readonly startedAt: number
  readonly endedAt: number | null
  readonly failure: string | null
  /**
   * What the executor is doing now, or null for a run carrying no activity.
   * Optional because this arrives over a JSON boundary: a host that predates
   * live progress omits the field, and an absent field means the same thing as
   * an explicit null rather than crashing the tab.
   */
  readonly progress?: TestProgress | null
  readonly results: readonly TestCaseResult[]
  readonly summary: TestSummary
}

/** One Session's suite and its runs, newest first (mirrored from test-run). */
export interface TestSuite {
  readonly sessionId: SessionId
  readonly cases: readonly TestCase[]
  readonly generatedAt: number | null
  readonly generator: string | null
  readonly runs: readonly TestRun[]
}

/**
 * Outcome of one panel operation. A failure carries the seam's own code so the
 * panel can name what went wrong; collapsing every failure into one message
 * would render "no runner configured" the same as "nothing to test", which are
 * opposite instructions to the reader.
 */
export type TestsCallResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: string }

/** Injected business face of the tests view. */
export interface TestsViewInjected {
  /** Read a session's suite and run history, newest run first. */
  listSuite: (sessionId: SessionId) => Promise<TestsCallResult<TestSuite>>
  /** Write a fresh suite over the session's changes and settle with what was stored. */
  generateSuite: (sessionId: SessionId) => Promise<TestsCallResult<TestSuite>>
  /** Execute the stored suite and settle with the run's outcome. */
  runTests: (sessionId: SessionId) => Promise<TestsCallResult<TestRun>>
  /**
   * Resolve one screenshot into a browser URL valid while this session is
   * rendered. Failure is reported to the reader as a broken screenshot rather
   * than as a failed case: the case's status is not in doubt.
   */
  loadScreenshot: (sessionId: SessionId, screenshot: ImageAttachmentRef) => Promise<string>
}

/** Bound locale reader passed down the tree. */
type T = (key: TestsKey, params?: Record<string, unknown>) => string

/** Status badge glyphs. */
const STATUS_BADGE: Readonly<Record<TestCaseStatus, string>> = {
  passed: '✅',
  failed: '❌',
  skipped: '⏭️',
  error: '⚠️',
}

/** Locale key naming each case status. */
const CASE_STATUS_KEY: Readonly<Record<TestCaseStatus, TestsKey>> = {
  passed: 'tests.case.passed',
  failed: 'tests.case.failed',
  skipped: 'tests.case.skipped',
  error: 'tests.case.error',
}

/** Locale key naming each run status. */
const RUN_STATUS_KEY: Readonly<Record<TestRunStatus, TestsKey>> = {
  'in-progress': 'tests.status.inProgress',
  completed: 'tests.status.completed',
  failed: 'tests.status.failed',
  timeout: 'tests.status.timeout',
}

/** Locale key naming each progress stage. */
const PROGRESS_KEY: Readonly<Record<TestProgressStage, TestsKey>> = {
  preparing: 'tests.progress.preparing',
  running: 'tests.progress.running',
  collecting: 'tests.progress.collecting',
}

/** Locale key naming each case kind. */
const KIND_KEY: Readonly<Record<TestKind, TestsKey>> = {
  frontend: 'tests.case.frontend',
  backend: 'tests.case.backend',
}

/** Locale key explaining each business failure the seam reports. */
const ERROR_KEY: Readonly<Record<string, TestsKey>> = {
  'no-generator': 'tests.error.noGenerator',
  'no-runner': 'tests.error.noRunner',
  'already-running': 'tests.error.alreadyRunning',
  'nothing-to-test': 'tests.error.nothingToTest',
  'no-cases': 'tests.error.noCases',
  'no-workspace': 'tests.error.noWorkspace',
  'session-not-found': 'tests.error.sessionNotFound',
}

/**
 * How often the panel re-reads a run under way. This is display cadence, not
 * deployment policy: the read is one small local call, and the interval only
 * bounds how stale the reported progress can look.
 */
const POLL_INTERVAL_MS = 1_500

/**
 * Fold a fresh read into what the panel holds. A run only ever moves from
 * `in-progress` to a settled status, so a run this panel already holds settled
 * wins over an in-progress copy from a read that overlapped the settlement.
 */
export function mergeSuite(held: TestSuite | null, fresh: TestSuite): TestSuite {
  if (held === null) return fresh
  const settled = new Map(held.runs
    .filter(run => run.status !== 'in-progress')
    .map(run => [run.runId, run] as const))
  return { ...fresh, runs: fresh.runs.map(run => settled.get(run.runId) ?? run) }
}

/** Index one run's results by the case that produced them. */
export function resultsOf(run: TestRun | undefined): ReadonlyMap<TestCaseId, TestCaseResult> {
  return new Map((run?.results ?? []).map(result => [result.caseId, result] as const))
}

/** Render a duration a reader can compare at a glance. */
function seconds(durationMs: number): string {
  return (durationMs / 1000).toFixed(1)
}

/** One screenshot, loaded on demand through the session-authorized path. */
const Screenshot = memo(function Screenshot({ screenshot, load, t }: {
  screenshot: ImageAttachmentRef
  load: (screenshot: ImageAttachmentRef) => Promise<string>
  t: T
}) {
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let live = true
    setSrc(null)
    setFailed(false)
    void load(screenshot).then(
      (url) => { if (live) setSrc(url) },
      () => { if (live) setFailed(true) },
    )
    return () => { live = false }
  }, [screenshot, load])

  if (failed) return <div className={css.shotFailed}>{t('tests.evidence.imageFailed')}</div>
  if (src === null) return <div className={css.shotLoading}>{t('tests.evidence.imageLoading')}</div>
  return <img className={css.shot} src={src} alt={screenshot.name ?? t('tests.evidence.screenshots')} />
})

/** The evidence one case left behind, shown beside the case it belongs to. */
const EvidencePanel = memo(function EvidencePanel({ result, load, t }: {
  result: TestCaseResult
  load: (screenshot: ImageAttachmentRef) => Promise<string>
  t: T
}) {
  const { evidence } = result
  const empty = evidence.screenshots.length === 0
    && evidence.exchanges.length === 0
    && evidence.logs.length === 0
    && evidence.stack === null
  if (empty) return <div className={css.evidenceEmpty}>{t('tests.evidence.none')}</div>
  return (
    <div className={css.evidence}>
      {evidence.screenshots.length > 0 && (
        <section className={css.evidenceSection}>
          <h4 className={css.evidenceLabel}>{t('tests.evidence.screenshots')}</h4>
          <div className={css.shots}>
            {evidence.screenshots.map(screenshot => (
              <Screenshot
                key={screenshot.attachmentId}
                screenshot={screenshot}
                load={load}
                t={t}
              />
            ))}
          </div>
        </section>
      )}
      {evidence.exchanges.length > 0 && (
        <section className={css.evidenceSection}>
          <h4 className={css.evidenceLabel}>{t('tests.evidence.exchanges')}</h4>
          {evidence.exchanges.map((exchange, index) => (
            <div key={`${exchange.method}:${exchange.url}:${String(index)}`} className={css.exchange}>
              <div className={css.exchangeHead}>
                {exchange.method} {exchange.url} → {exchange.status}
              </div>
              <pre className={css.exchangeBody}>{exchange.responseBody}</pre>
            </div>
          ))}
        </section>
      )}
      {evidence.logs.length > 0 && (
        <section className={css.evidenceSection}>
          <h4 className={css.evidenceLabel}>{t('tests.evidence.logs')}</h4>
          <pre className={css.logs}>{evidence.logs}</pre>
        </section>
      )}
      {evidence.stack !== null && (
        <section className={css.evidenceSection}>
          <h4 className={css.evidenceLabel}>{t('tests.evidence.stack')}</h4>
          <pre className={css.logs}>{evidence.stack}</pre>
        </section>
      )}
      {evidence.browser !== null && (
        <div className={css.browser}>
          {t('tests.evidence.browser')}: {evidence.browser.name}
          {evidence.browser.version === '' ? '' : ` ${evidence.browser.version}`}
          {' '}
          ({evidence.browser.viewportWidth}×{evidence.browser.viewportHeight})
        </div>
      )}
    </div>
  )
})

/** One case row: what it checks, what the newest run said about it, and its evidence. */
const CaseRow = memo(function CaseRow({ testCase, result, expanded, onToggle, load, t }: {
  testCase: TestCase
  /** The newest run's result for this case, or undefined when it has not run. */
  result: TestCaseResult | undefined
  expanded: boolean
  onToggle: (caseId: TestCaseId) => void
  load: (screenshot: ImageAttachmentRef) => Promise<string>
  t: T
}) {
  const failed = result !== undefined && (result.status === 'failed' || result.status === 'error')
  return (
    <li className={[css.case, failed ? css.caseFailed : ''].filter(Boolean).join(' ')}>
      <button
        type="button"
        className={css.caseHead}
        aria-expanded={expanded}
        onClick={() => { onToggle(testCase.caseId) }}
      >
        <span className={css.caseStatus}>
          {result === undefined ? '⚪' : STATUS_BADGE[result.status]}
        </span>
        <span className={css.caseName}>{testCase.name}</span>
        <span className={css.caseKind}>{t(KIND_KEY[testCase.kind])}</span>
        <span className={css.caseVerdict}>
          {result === undefined ? t('tests.case.notRun') : t(CASE_STATUS_KEY[result.status])}
        </span>
        {result !== undefined && (
          <span className={css.caseDuration}>{seconds(result.durationMs)}s</span>
        )}
      </button>
      {failed && result.failure !== null && (
        <p className={css.caseFailure}>{result.failure}</p>
      )}
      {expanded && (
        <div className={css.caseBody}>
          <p className={css.caseExpectation}>
            <span className={css.caseFieldLabel}>{t('tests.case.expectation')}:</span>{' '}
            {testCase.expectation}
          </p>
          {testCase.criterion !== null && (
            <p className={css.caseCriterion}>
              <span className={css.caseFieldLabel}>{t('tests.case.criterion')}:</span>{' '}
              {testCase.criterion}
            </p>
          )}
          {result === undefined
            ? <div className={css.evidenceEmpty}>{t('tests.evidence.none')}</div>
            : <EvidencePanel result={result} load={load} t={t} />}
        </div>
      )}
    </li>
  )
})

/** The line reporting what a run still under way is doing. */
const ProgressLine = memo(function ProgressLine({ progress, t }: { progress: TestProgress; t: T }) {
  const total = progress.total ?? 0
  const ratio = total === 0 ? 0 : Math.min(1, progress.completed / total)
  return (
    <div className={css.progress}>
      <div className={css.progressBar}>
        <div className={css.progressFill} style={{ width: `${String(Math.round(ratio * 100))}%` }} />
      </div>
      <span className={css.progressStage}>{t(PROGRESS_KEY[progress.stage])}</span>
      {progress.detail !== null && <code className={css.progressDetail}>{progress.detail}</code>}
      {total > 0 && (
        <span className={css.progressCount}>
          {t('tests.progress.count', { completed: progress.completed, total })}
        </span>
      )}
    </div>
  )
})

/** The status, outcome, and counts line for the newest run. */
const RunHeadline = memo(function RunHeadline({ run, t }: { run: TestRun; t: T }) {
  const progress = run.progress ?? null
  return (
    <div className={css.headline}>
      <div className={css.statusRow}>
        <span className={css.label}>{t('tests.status.label')}:</span>{' '}
        <span className={css.status}>{t(RUN_STATUS_KEY[run.status])}</span>
        {run.outcome !== null && (
          <span
            className={[
              css.outcome,
              run.outcome === 'passed' ? css.outcomePassed : css.outcomeFailed,
            ].join(' ')}
          >
            {run.outcome === 'passed'
              ? `✅ ${t('tests.outcome.passed')}`
              : `❌ ${t('tests.outcome.failed')}`}
          </span>
        )}
      </div>
      {run.status === 'completed' && (
        <div className={css.counts}>
          {t('tests.summary.counts', {
            passed: run.summary.byStatus.passed,
            failed: run.summary.byStatus.failed + run.summary.byStatus.error,
            skipped: run.summary.byStatus.skipped,
          })}{' '}
          <span className={css.duration}>
            {t('tests.summary.duration', { seconds: seconds(run.summary.durationMs) })}
          </span>
        </div>
      )}
      {progress !== null && <ProgressLine progress={progress} t={t} />}
      {run.failure !== null && <div className={css.failure}>{run.failure}</div>}
    </div>
  )
})

/** Main automated test dashboard. */
export const TestsView = memo(function TestsView({
  sessionId, listSuite, generateSuite, runTests, loadScreenshot, t,
}: ConvViewProps & InjectFace<TestsViewInjected> & PropsLocale<'tests'>) {
  const [suite, setSuite] = useState<TestSuite | null>(null)
  const [generating, setGenerating] = useState(false)
  const [running, setRunning] = useState(false)
  const [expanded, setExpanded] = useState<TestCaseId | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setSuite(null)
    setExpanded(null)
    setError(null)
    void listSuite(sessionId).then((result) => {
      if (!live) return
      if (result.ok) setSuite(result.value)
      else setError(result.code)
    })
    return () => { live = false }
  }, [sessionId, listSuite])

  // A run this panel started is followed until it settles, and so is one another
  // surface started: `running` covers the window before the first read observes
  // our own run, and the in-progress status covers every run after that.
  const following = running || (suite?.runs.some(run => run.status === 'in-progress') ?? false)

  useEffect(() => {
    if (!following) return undefined
    let live = true
    const read = (): void => {
      void listSuite(sessionId).then((result) => {
        if (!live || !result.ok) return
        setSuite(previous => mergeSuite(previous, result.value))
      })
    }
    read()
    const timer = setInterval(read, POLL_INTERVAL_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [following, sessionId, listSuite])

  const newest = suite?.runs[0]
  const byCase = useMemo(() => resultsOf(newest), [newest])

  const load = useCallback(
    (screenshot: ImageAttachmentRef) => loadScreenshot(sessionId, screenshot),
    [sessionId, loadScreenshot],
  )

  const handleToggle = useCallback((caseId: TestCaseId) => {
    setExpanded(previous => (previous === caseId ? null : caseId))
  }, [])

  const handleGenerate = useCallback(() => {
    setGenerating(true)
    setError(null)
    void generateSuite(sessionId)
      .then((result) => {
        if (result.ok) setSuite(result.value)
        else setError(result.code)
      })
      .finally(() => { setGenerating(false) })
  }, [sessionId, generateSuite])

  const handleRun = useCallback(() => {
    setRunning(true)
    setError(null)
    void runTests(sessionId)
      .then((result) => {
        if (!result.ok) {
          setError(result.code)
          return
        }
        setSuite(previous => (previous === null
          ? previous
          : {
            ...previous,
            runs: [result.value, ...previous.runs.filter(run => run.runId !== result.value.runId)],
          }))
      })
      .finally(() => { setRunning(false) })
  }, [sessionId, runTests])

  const cases = suite?.cases ?? []
  const busy = generating || running

  return (
    <div className={css.container}>
      <div className={css.header}>
        <span className={css.headerIcon}>🧪</span>
        <span className={css.headerTitle}>{t('tests.title')}</span>
        <button type="button" className={css.button} disabled={busy} onClick={handleGenerate}>
          {generating ? t('tests.generating') : t('tests.generate')}
        </button>
        <button
          type="button"
          className={[css.button, css.buttonPrimary].join(' ')}
          disabled={busy || cases.length === 0}
          onClick={handleRun}
        >
          {running
            ? t('tests.running')
            : newest === undefined ? t('tests.run') : t('tests.rerun')}
        </button>
      </div>

      {error !== null && (
        <div className={css.error}>{t(ERROR_KEY[error] ?? 'tests.error.generic')}</div>
      )}

      {cases.length === 0
        ? (
          <div className={css.empty}>
            {generating
              ? t('tests.generating')
              : suite?.generatedAt === null || suite === null
                ? t('tests.empty')
                : t('tests.emptySuite')}
          </div>
        )
        : (
          <div className={css.body}>
            {newest !== undefined && <RunHeadline run={newest} t={t} />}
            <ul className={css.cases}>
              {cases.map(testCase => (
                <CaseRow
                  key={testCase.caseId}
                  testCase={testCase}
                  result={byCase.get(testCase.caseId)}
                  expanded={expanded === testCase.caseId}
                  onToggle={handleToggle}
                  load={load}
                  t={t}
                />
              ))}
            </ul>
            <div className={css.footer}>
              {suite?.generator !== null && suite !== null && (
                <span>{t('tests.generatedBy', { generator: suite.generator })}</span>
              )}
              {suite !== null && suite.runs.length > 0 && (
                <span>📊 {t('tests.history.count', { count: suite.runs.length })}</span>
              )}
            </div>
          </div>
        )}
    </div>
  )
})
