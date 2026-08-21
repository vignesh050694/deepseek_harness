/**
 * Automated tests: the durable suite a Session's changes are checked by, and
 * the runs that executed it.
 *
 * This package owns the Service Definition role of the seam — the generator and
 * runner registries, the durable suite-and-run history, and the Remote face the
 * browser reads. The Service Providers that write cases
 * (`@deepseek-ai/dsh-test-generator-subagent`) and execute them
 * (`@deepseek-ai/dsh-test-runner-playwright`) are separate packages, because a
 * deployment chooses its frameworks independently of whether it stores runs at
 * all.
 *
 * Two rules make a stored run trustworthy, and neither is a prompt. A run's
 * outcome is DERIVED from its case results rather than reported beside them, so
 * a run holding a failed case cannot claim the work passes. And a run is
 * durable as `in-progress` before any executor starts, so a host that dies
 * mid-execution leaves the attempt visible rather than silently absent.
 *
 * @module @deepseek-ai/dsh-test-run
 */

import { randomUUID } from 'node:crypto'
import { Context, Service } from '@deepseek-ai/cordis'
import s from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
// Type-only: merges the `attachments` service onto Context.
import type {} from '@deepseek-ai/dsh-attachment'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
// Type-only: merges the `sandboxPolicy` service onto Context.
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type { TestTargetAddress, TestTargetLease } from '@deepseek-ai/dsh-test-target'
// Type-only: merges the `testTarget` service onto Context.
import type {} from '@deepseek-ai/dsh-test-target'
import type { SessionChangeset } from '@deepseek-ai/dsh-session-changeset'
// Type-only: merges the `sessionChangeset` service onto Context.
import type {} from '@deepseek-ai/dsh-session-changeset'
// Type-only: merges the `sessionPersistence` service onto Context.
import type {} from '@deepseek-ai/dsh-session-persistence'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session/types'
import { installSettingsSection, settingsNamespace } from '@deepseek-ai/dsh-settings'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import { outcomeFor, projectRun, projectSuite } from './derive.ts'
import { TestCaseId, TestRunId } from './brand.ts'
import { testRunDomainSpec } from './spec.ts'
import type {
  StoredTestCase,
  StoredTestResult,
  StoredTestRun,
  TestRunRow,
  TestRunSessionIdentity,
} from './spec.ts'
import type { TestCaseId as TestCaseIdType, TestRunId as TestRunIdType } from './brand.ts'
import type {
  TestCaseResult,
  TestEnvironment,
  TestKind,
  TestProgress,
  TestProviderProgress,
  TestRun,
  TestRunAlreadyRunning,
  TestRunExecuteResult,
  TestRunFailure,
  TestRunGenerateRequest,
  TestRunGenerateResult,
  TestRunListRequest,
  TestRunListResult,
  TestRunScreenshotRequest,
  TestRunScreenshotResult,
  TestRunRejected,
  TestRunSessionNotFound,
  TestRunSuccess,
  TestSuite,
} from './types.ts'
import type { TestGenerator, TestRunner } from './provider.ts'

export type * from './types.ts'
export type * from './provider.ts'
export { TestCaseId, TestRunId } from './brand.ts'
export {
  TEST_CASE_STATUSES,
  TEST_FAILING_STATUSES,
  outcomeFor,
  projectRun,
  projectSuite,
  snapshotCase,
  snapshotResult,
  summarize,
} from './derive.ts'
export {
  storedBrowserContextSchema,
  storedCaseSchema,
  storedEvidenceSchema,
  storedExchangeSchema,
  storedResultSchema,
  storedRunSchema,
  storedScreenshotSchema,
  testCaseOriginSchema,
  testCaseStatusSchema,
  testKindSchema,
  testOutcomeSchema,
  testRunDomainSpec,
  testRunRowSchema,
  testRunSessionIdentitySchema,
  testRunStatusSchema,
} from './spec.ts'
export type {
  StoredTestCase,
  StoredTestResult,
  StoredTestRun,
  TestRunRow,
  TestRunSessionIdentity,
} from './spec.ts'

/**
 * Settings namespace holding where the tests point and how the browser runs
 * them. It is exported here rather than by a runner because it names the
 * capability, not an implementation: a deployment composes one set of URLs and
 * browser bounds that every registered runner obeys.
 */
export const TEST_SETTINGS_NAMESPACE = settingsNamespace('tests')

/** Loader and settings validation for the user-editable half of test policy. */
export const testEnvironmentSchema: s<TestEnvironment> = s.object({
  appUrl: s.string().required(),
  apiBaseUrl: s.string().default(''),
  browser: s.union(['chromium', 'firefox', 'webkit'] as const).required(),
  headless: s.boolean().required(),
  viewportWidth: s.number().step(1).min(1).required(),
  viewportHeight: s.number().step(1).min(1).required(),
  timeoutMs: s.number().step(1).min(1).required(),
  workers: s.number().step(1).min(1).required(),
  retries: s.number().step(1).min(0).required(),
})

/** Required deployment policy for test generation and execution. */
export interface Config {
  /** Registry name of the generator that writes cases; generation fails loud when it is absent. */
  readonly generator: string
  /** Whole-millisecond deadline for one generation, after which it is abandoned. */
  readonly generateTimeoutMs: number
  /** Whole-millisecond deadline for one run, after which the run is recorded as `timeout`. */
  readonly runTimeoutMs: number
  /** Maximum runs retained per Session; older runs are dropped once exceeded. */
  readonly retainRuns: number
  /** Maximum cases retained from one generation. */
  readonly maxCases: number
  /** Maximum UTF-8 bytes retained for one case's logs or one captured response body. */
  readonly maxEvidenceBytes: number
  /** Composition layer of the test environment, below any user settings section. */
  readonly environment: TestEnvironment
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    testRuns: TestRunService
  }

  interface Events {
    /**
     * One test run reached a terminal status and its record is durable.
     * Emitted after the settled record is committed, so an observer that reads
     * the history sees exactly what this payload carries.
     * @param run - the settled run, as `list` would project it.
     * @mode emit
     */
    'test-run/settled'(run: TestRun): void
  }
}

/** Build a frozen success branch. */
function success<T>(value: T): TestRunSuccess<T> {
  return Object.freeze({ ok: true, value })
}

/** Build a frozen business-failure branch. */
function rejected<E extends TestRunFailure>(error: E): TestRunRejected<E> {
  return Object.freeze({ ok: false, error: Object.freeze(error) })
}

/** Project the Session fields that distinguish one persisted log lifecycle. */
function identityOf(header: SessionHeader): TestRunSessionIdentity {
  return Object.freeze({
    createdAt: header.createdAt,
    ...(header.cwd === undefined ? {} : { cwd: header.cwd }),
  })
}

/** Whether a stored row belongs to the inspected Session lifecycle. */
function sameIdentity(row: TestRunRow, header: SessionHeader): boolean {
  return row.session.createdAt === header.createdAt && row.session.cwd === header.cwd
}

/** Whether a changeset records any file operation for a generator to cover. */
function hasOperations(changeset: SessionChangeset): boolean {
  return changeset.unattributed.length > 0
    || changeset.changesByMessage.some(group => group.operations.length > 0)
}

/** An empty row, so a Session with no record commits like one with an empty suite. */
function emptyRow(header: SessionHeader): TestRunRow {
  return { session: identityOf(header), cases: [], generatedAt: null, generator: null, runs: [] }
}

/**
 * The addresses one run needs answering.
 *
 * A project with no backend stores an empty `apiBaseUrl`, and asking the
 * lifecycle seam to guarantee an empty address would refuse every run such a
 * project starts.
 */
function addressesOf(environment: TestEnvironment): TestTargetAddress[] {
  const addresses: TestTargetAddress[] = [{ role: 'app', url: environment.appUrl }]
  if (environment.apiBaseUrl.length > 0) {
    addresses.push({ role: 'api', url: environment.apiBaseUrl })
  }
  return addresses
}

/** Group a suite by kind, keeping each kind's cases in suite order. */
function groupByKind(cases: readonly StoredTestCase[]): Map<TestKind, StoredTestCase[]> {
  const groups = new Map<TestKind, StoredTestCase[]>()
  for (const testCase of cases) {
    const group = groups.get(testCase.kind)
    if (group === undefined) groups.set(testCase.kind, [testCase])
    else group.push(testCase)
  }
  return groups
}

/**
 * Copy one runner's result into the durable row's own mutable arrays, so a
 * runner that keeps a reference to what it returned cannot mutate a stored run.
 * An absent screenshot name stays absent rather than becoming an explicit
 * `undefined`, which the durable schema would reject.
 */
function store(result: TestCaseResult): StoredTestResult {
  return {
    caseId: result.caseId,
    name: result.name,
    kind: result.kind,
    status: result.status,
    durationMs: result.durationMs,
    failure: result.failure,
    evidence: {
      screenshots: result.evidence.screenshots.map(shot => ({
        attachmentId: shot.attachmentId,
        mediaType: shot.mediaType,
        bytes: shot.bytes,
        width: shot.width,
        height: shot.height,
        ...(shot.name === undefined ? {} : { name: shot.name }),
      })),
      exchanges: result.evidence.exchanges.map(exchange => ({ ...exchange })),
      logs: result.evidence.logs,
      stack: result.evidence.stack,
      browser: result.evidence.browser === null ? null : { ...result.evidence.browser },
    },
  }
}

/** Record a case nothing executed, so the reader sees why rather than nothing. */
function unrunnable(testCase: StoredTestCase, failure: string): StoredTestResult {
  return {
    caseId: testCase.caseId,
    name: testCase.name,
    kind: testCase.kind,
    status: 'error',
    durationMs: 0,
    failure,
    evidence: { screenshots: [], exchanges: [], logs: '', stack: null, browser: null },
  }
}

/**
 * Session inspection reduced to what this package needs: the header that fences
 * a sidecar row to one log lifecycle and names the workspace a run executes in.
 */
type KnownSession =
  | TestRunSuccess<SessionHeader>
  | TestRunRejected<TestRunSessionNotFound>

/** What one execution targets: the Session, its workspace, and the suite to run. */
interface ExecutionTarget {
  readonly sessionId: SessionId
  readonly cwd: string
  readonly cases: readonly StoredTestCase[]
  /** The tested Session's own file policy, handed to every runner this target reaches. */
  readonly sandboxPolicy: SandboxExecutionPolicy | undefined
}

/**
 * Storage-domain sidecar service over the generator and runner seams. It reads
 * Session history and never appends to a Session log; the generator it
 * dispatches to owns any child agent it needs, and the runners own every
 * command they execute.
 */
export class TestRunService extends TypertRemoteService {
  static inject = ['storageDomain', 'sessionPersistence', 'sessions', 'sessionChangeset', 'attachments']

  /** Loader validation for the required test policy. */
  static Config: s<Config> = s.object({
    generator: s.string().required(),
    generateTimeoutMs: s.number().step(1).min(1).required(),
    runTimeoutMs: s.number().step(1).min(1).required(),
    retainRuns: s.number().step(1).min(1).required(),
    maxCases: s.number().step(1).min(1).required(),
    maxEvidenceBytes: s.number().step(1).min(1).required(),
    environment: testEnvironmentSchema.required(),
  })

  private readonly config: Config
  private readonly generators = new Map<string, TestGenerator>()
  private readonly runners = new Map<TestKind, TestRunner>()
  private table?: KvTable<SessionId, TestRunRow>
  private readonly operationTails = new Map<SessionId, Promise<void>>()
  private readonly progressByRun = new Map<TestRunIdType, TestProgress>()
  /**
   * Sessions an operation holds right now, claimed before the first `await` in
   * the call that claims them. The durable in-progress record cannot serve this
   * purpose: it is written after the Session is inspected, so two calls racing
   * to that point would both find no run under way and both proceed.
   */
  private readonly claimed = new Set<SessionId>()
  private mutationAdmissionOpen = true
  /** The environment in force: the user settings section, or the composition entry. */
  private environmentSource: () => TestEnvironment

  /**
   * @param ctx - Host context carrying persistence, changesets, and the storage-domain form.
   * @param config - Required test policy.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'testRuns')
    this.config = config
    this.environmentSource = () => config.environment
    installSettingsSection(ctx, TEST_SETTINGS_NAMESPACE, testEnvironmentSchema, config.environment, {
      setSource: (current) => { this.environmentSource = current },
      // Every field is read at the start of each operation, so nothing derived
      // from the section needs rebuilding when the document changes.
      onChange: () => {},
    })
  }

  /** Open and own the one suite-and-run sidecar domain. */
  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(testRunDomainSpec)
    this.ctx.effect(() => async () => {
      this.mutationAdmissionOpen = false
      await Promise.all(this.operationTails.values())
      await domain.close()
    }, 'test-run.domainClose')
    this.table = domain.table('sessions')
  }

  /**
   * The environment every generation and run is bound to right now.
   * @returns the resolved user section, or the composed entry when none is stored.
   */
  get environment(): TestEnvironment {
    return this.environmentSource()
  }

  /**
   * Contribute one generator under its own name. Registering a second generator
   * under a name already taken is a composition mistake, not a fallback.
   * @param generator - the Service Provider to register.
   * @returns the registration's disposer.
   */
  registerGenerator(generator: TestGenerator): () => void {
    if (this.generators.has(generator.name)) {
      throw new Error(`test-run: generator '${generator.name}' is already registered`)
    }
    this.generators.set(generator.name, generator)
    return () => {
      if (this.generators.get(generator.name) === generator) this.generators.delete(generator.name)
    }
  }

  /**
   * Contribute the runner for one kind of case. Exactly one runner executes a
   * kind, so a second registration for a kind already taken is a composition
   * mistake rather than a fallback chain.
   * @param runner - the Service Provider to register.
   * @returns the registration's disposer.
   */
  registerRunner(runner: TestRunner): () => void {
    const existing = this.runners.get(runner.kind)
    if (existing !== undefined) {
      throw new Error(
        `test-run: ${runner.kind} tests are already executed by runner '${existing.name}'`,
      )
    }
    this.runners.set(runner.kind, runner)
    return () => {
      if (this.runners.get(runner.kind) === runner) this.runners.delete(runner.kind)
    }
  }

  /**
   * Read the suite and run history belonging to the current persisted Session
   * lifecycle, newest run first. Rows left by a reused Session id are invisible.
   * @param request - the Session to inspect.
   * @returns the Session's suite and runs, or `session-not-found`.
   */
  @Remote('list')
  async list(request: TestRunListRequest): Promise<TestRunListResult> {
    const known = await this.inspectSession(request.sessionId)
    if (!known.ok) return known
    return success(this.readSuite(request.sessionId, known.value))
  }

  /**
   * Read the bytes of one screenshot a run of this Session recorded.
   *
   * The seam answers for its own evidence because nothing else can. A Session's
   * attachment route authorizes by whether the id appears in that Session's
   * log, and a run is deliberately not logged, so every screenshot a run
   * captured is unreadable through it. Authorization here is the same question
   * asked of the record that does own the evidence: does a stored run of THIS
   * Session carry this id.
   * @param agent - the tested Session's agent, which names the Session the evidence must belong to.
   * @param request - the attachment id carried on a stored case result.
   * @returns the screenshot's media type and base64 bytes, or why this Session cannot read it.
   */
  @Remote('screenshot')
  async screenshot(agent: Agent, request: TestRunScreenshotRequest): Promise<TestRunScreenshotResult> {
    const sessionId = agent.id
    const known = await this.inspectSession(sessionId)
    if (!known.ok) return known
    const ref = this.recordedScreenshot(sessionId, known.value, request.attachmentId)
    if (ref === undefined) {
      return rejected({ code: 'evidence-not-found', sessionId, attachmentId: request.attachmentId })
    }
    const stored = await this.ctx.attachments.readImage(ref)
    return success({
      mediaType: stored.ref.mediaType,
      data: Buffer.from(stored.data).toString('base64'),
    })
  }

  /** The reference one of this Session's stored runs recorded under an id, if any. */
  private recordedScreenshot(
    sessionId: SessionId,
    header: SessionHeader,
    attachmentId: string,
  ): ImageAttachmentRef | undefined {
    for (const run of this.currentRow(sessionId, header)?.runs ?? []) {
      for (const result of run.results) {
        const found = result.evidence.screenshots.find(shot => String(shot.attachmentId) === attachmentId)
        // The stored row spells `name` as optional-and-possibly-undefined; the
        // reference type spells it as absent-or-a-string.
        if (found !== undefined) {
          const { name, ...rest } = found
          return name === undefined ? rest : { ...rest, name }
        }
      }
    }
    return undefined
  }

  /**
   * Write a fresh suite for one Session's changes with the configured generator
   * and store it. The generated suite REPLACES the stored one, because the
   * caller asked for cases covering the work as it is now.
   * @param agent - the tested Session's agent, used as the generator's delegation parent.
   * @param request - the criteria the cases should cover.
   * @returns the stored suite, or an explicit reason none was generated.
   */
  @Remote('generate')
  async generate(agent: Agent, request: TestRunGenerateRequest): Promise<TestRunGenerateResult> {
    const generator = this.generators.get(this.config.generator)
    if (generator === undefined) {
      return rejected({ code: 'no-generator', generator: this.config.generator })
    }
    const kinds = [...this.runners.keys()]
    if (kinds.length === 0) return rejected({ code: 'no-runner' })

    const sessionId = agent.id
    const claim = this.claim(sessionId)
    if (claim !== null) return claim
    try {
      const known = await this.inspectSession(sessionId)
      if (!known.ok) return known
      const running = this.runningIn(sessionId, known.value)
      if (running !== null) return running

      const read = await this.ctx.sessionChangeset.read({ sessionId })
      if (!read.ok) return rejected({ code: 'session-not-found', sessionId })
      if (!hasOperations(read.value)) return rejected({ code: 'nothing-to-test', sessionId })

      const result = await generator.generate({
        parent: agent,
        sessionId,
        changeset: read.value,
        acceptanceCriteria: request.acceptanceCriteria,
        kinds,
        environment: this.environment,
        maxCases: this.config.maxCases,
        signal: AbortSignal.timeout(this.config.generateTimeoutMs),
      })
      const cases: StoredTestCase[] = result.cases
        .filter(written => kinds.includes(written.kind))
        .slice(0, this.config.maxCases)
        .map(written => ({ ...written, caseId: TestCaseId(randomUUID()), origin: 'generated' }))
      const generatedAt = Date.now()
      await this.commit(sessionId, known.value, row => ({
        ...row,
        cases,
        generatedAt,
        generator: generator.name,
      }))
      return success(this.readSuite(sessionId, known.value))
    } finally {
      this.claimed.delete(sessionId)
    }
  }

  /**
   * Execute the Session's stored suite and record what each case did. The run is
   * durable before any executor starts, so a reader sees it as under way and a
   * host restart leaves it visible rather than lost.
   * @param agent - the tested Session's agent, which names the Session and its workspace.
   * @returns the settled run, or an explicit reason no run was started.
   */
  @Remote('run')
  async run(agent: Agent): Promise<TestRunExecuteResult> {
    if (this.runners.size === 0) return rejected({ code: 'no-runner' })

    const sessionId = agent.id
    const claim = this.claim(sessionId)
    if (claim !== null) return claim
    try {
      return await this.execute(sessionId, this.policyFor(agent))
    } finally {
      this.claimed.delete(sessionId)
    }
  }

  /**
   * The tested Session's file policy, or `undefined` when no policy owner is
   * mounted. Resolving from the Session rather than from the service's own
   * context is what puts the workspace-write boundary on the workspace under
   * test: an agentless resolution would fence the run by the host process's
   * directory, and every write into the tested workspace would be denied.
   * @param agent - the tested Session's agent.
   * @returns the resolved per-call policy, or `undefined` without an owner.
   */
  private policyFor(agent: Agent): SandboxExecutionPolicy | undefined {
    return this.ctx.get('sandboxPolicy')?.resolve({ session: agent.session })
  }

  /** Run the claimed Session's suite; the caller owns the claim around this. */
  private async execute(
    sessionId: SessionId,
    sandboxPolicy: SandboxExecutionPolicy | undefined,
  ): Promise<TestRunExecuteResult> {
    const known = await this.inspectSession(sessionId)
    if (!known.ok) return known
    const running = this.runningIn(sessionId, known.value)
    if (running !== null) return running

    const cwd = known.value.cwd
    if (cwd === undefined) return rejected({ code: 'no-workspace', sessionId })
    const cases = this.currentRow(sessionId, known.value)?.cases ?? []
    if (cases.length === 0) return rejected({ code: 'no-cases', sessionId })

    const runId = TestRunId(randomUUID())
    const startedAt = Date.now()
    this.progressByRun.set(runId, Object.freeze({
      stage: 'preparing',
      detail: null,
      completed: 0,
      total: cases.length,
      updatedAt: startedAt,
    }))
    await this.commit(sessionId, known.value, row => ({
      ...row,
      runs: [
        {
          runId,
          status: 'in-progress',
          outcome: null,
          startedAt,
          endedAt: null,
          failure: null,
          results: [],
        },
        ...row.runs,
      ],
    }))

    const settled = await this.settleRun({ sessionId, cwd, cases, sandboxPolicy }, { runId, startedAt })
    // Dropped before the settled record is committed, so no read can observe a
    // finished run still carrying a stage it is no longer in.
    this.progressByRun.delete(runId)
    await this.commit(sessionId, known.value, row => ({
      ...row,
      runs: row.runs.map(run => (run.runId === runId ? settled : run)),
    }))
    const projected = projectRun(sessionId, settled)
    this.ctx.emit('test-run/settled', projected)
    return success(projected)
  }

  /**
   * Execute one suite under the configured deadline and map every outcome to a
   * settled record. An executor fault is recorded, never thrown at the caller:
   * "the run failed" is part of a Session's test history.
   */
  private async settleRun(
    target: ExecutionTarget,
    run: { readonly runId: TestRunIdType; readonly startedAt: number },
  ): Promise<StoredTestRun> {
    const deadline = AbortSignal.timeout(this.config.runTimeoutMs)
    const settled = (fields: Partial<StoredTestRun>): StoredTestRun => ({
      runId: run.runId,
      status: 'completed',
      outcome: null,
      startedAt: run.startedAt,
      endedAt: Date.now(),
      failure: null,
      results: [],
      ...fields,
    })
    let lease: TestTargetLease | null = null
    try {
      lease = await this.holdTarget(target, run.runId, deadline)
      const results = await this.dispatch(target, run.runId, deadline)
      return settled({ outcome: outcomeFor(results), results })
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      return deadline.aborted
        ? settled({
          status: 'timeout',
          failure: `the run exceeded its ${this.config.runTimeoutMs}ms deadline`,
        })
        : settled({ status: 'failed', failure: message.length === 0 ? 'the run failed' : message })
    } finally {
      await lease?.release()
    }
  }

  /**
   * Hold the tested application up for the length of this run.
   *
   * A suite executes against a deployed application, so a run started while
   * nothing is listening reports every case as a connection failure — which
   * reads as broken software rather than as an application nobody started. The
   * seam that owns that lifecycle is optional: a deployment that mounts none
   * runs exactly as before, against whatever is already listening.
   *
   * The lease is taken inside the run's deadline, so a start that hangs settles
   * the run as `timeout` rather than holding the caller indefinitely, and
   * released in the caller's `finally`, so a suite that threw still takes down
   * what it brought up.
   * @param target - the Session, workspace, and policy this run executes under.
   * @param runId - the run whose progress the wait is reported on.
   * @param signal - the run's deadline, which cancels a start that never comes up.
   * @returns the lease to release after the run, or null when no lifecycle owner is mounted.
   */
  private holdTarget(
    target: ExecutionTarget,
    runId: TestRunIdType,
    signal: AbortSignal,
  ): Promise<TestTargetLease> | null {
    const seam = this.ctx.get('testTarget')
    if (seam === undefined) return null
    return seam.ensure({
      sessionId: target.sessionId,
      cwd: target.cwd,
      addresses: addressesOf(this.environment),
      sandboxPolicy: target.sandboxPolicy,
      signal,
      report: (detail) => {
        this.publishProgress(runId, {
          stage: 'preparing',
          detail,
          completed: 0,
          total: target.cases.length,
        })
      },
    })
  }

  /**
   * Hand each kind's cases to its runner and reassemble the results in suite
   * order. A kind no runner is registered for produces an `error` result per
   * case rather than a missing one: the reader asked for that case to run, and
   * an absent result would read as a case nobody asked about.
   */
  private async dispatch(
    target: ExecutionTarget,
    runId: TestRunIdType,
    signal: AbortSignal,
  ): Promise<StoredTestResult[]> {
    const environment = this.environment
    const byCase = new Map<TestCaseIdType, StoredTestResult>()
    let finished = 0
    for (const [kind, group] of groupByKind(target.cases)) {
      const runner = this.runners.get(kind)
      if (runner === undefined) {
        for (const missing of group) {
          byCase.set(missing.caseId, unrunnable(missing, `no runner is registered for ${kind} tests`))
        }
        finished += group.length
        continue
      }
      const before = finished
      const result = await runner.run({
        sessionId: target.sessionId,
        cwd: target.cwd,
        cases: group,
        environment,
        maxEvidenceBytes: this.config.maxEvidenceBytes,
        timeoutMs: this.config.runTimeoutMs,
        signal,
        sandboxPolicy: target.sandboxPolicy,
        report: (progress) => {
          this.publishProgress(runId, {
            ...progress,
            completed: before + progress.completed,
            total: target.cases.length,
          })
        },
      })
      for (const executed of result.results) byCase.set(executed.caseId, store(executed))
      finished += group.length
    }
    return target.cases.map(testCase =>
      byCase.get(testCase.caseId)
      ?? unrunnable(testCase, `the ${testCase.kind} runner returned no result for this case`))
  }

  /**
   * Take this Session for one operation, or report that another holds it.
   *
   * The claim is taken before the first `await` of the call that takes it, so
   * two calls arriving together cannot both pass. It names no run, because a
   * caller refused here is racing an operation this process has not recorded
   * yet — there is nothing for the reader to open.
   */
  private claim(sessionId: SessionId): TestRunRejected<TestRunAlreadyRunning> | null {
    if (this.claimed.has(sessionId)) {
      return rejected({ code: 'already-running', sessionId, runId: null })
    }
    this.claimed.add(sessionId)
    return null
  }

  /**
   * Report a durable run this Session already has under way, which is what a
   * host that died mid-execution leaves behind. It names the run, because that
   * one a reader can open.
   */
  private runningIn(
    sessionId: SessionId,
    header: SessionHeader,
  ): TestRunRejected<TestRunAlreadyRunning> | null {
    const running = this.currentRow(sessionId, header)?.runs.find(run => run.status === 'in-progress')
    return running === undefined
      ? null
      : rejected({ code: 'already-running', sessionId, runId: running.runId })
  }

  /**
   * Keep the latest report for a run still under way. A report that arrives
   * after the run settled is dropped rather than reviving a finished run: the
   * seam removes the entry at settlement and never recreates it.
   */
  private publishProgress(runId: TestRunIdType, progress: TestProviderProgress): void {
    if (!this.progressByRun.has(runId)) return
    this.progressByRun.set(runId, Object.freeze({ ...progress, updatedAt: Date.now() }))
  }

  /** Read the row belonging to the inspected lifecycle, or null when none is stored. */
  private currentRow(sessionId: SessionId, header: SessionHeader): TestRunRow | null {
    const row = this.requireTable().get(sessionId)
    return row !== undefined && sameIdentity(row, header) ? row : null
  }

  /** Project the stored row as the public suite. */
  private readSuite(sessionId: SessionId, header: SessionHeader): TestSuite {
    return projectSuite(sessionId, this.currentRow(sessionId, header), this.progressByRun)
  }

  /** Serialize one read/modify/write of a Session's record behind its prior mutation. */
  private commit(
    sessionId: SessionId,
    header: SessionHeader,
    update: (row: TestRunRow) => TestRunRow,
  ): Promise<void> {
    return this.enqueue(sessionId, () => {
      const next = update(this.currentRow(sessionId, header) ?? emptyRow(header))
      return this.requireTable().put(sessionId, {
        session: identityOf(header),
        cases: next.cases,
        generatedAt: next.generatedAt,
        generator: next.generator,
        runs: next.runs.slice(0, this.config.retainRuns),
      })
    })
  }

  /**
   * Resolve a live owner directly; otherwise use the storage catalog as the
   * existence authority. An inspection failure for a catalogued Session stays
   * an infrastructure failure rather than being guessed into `session-not-found`.
   */
  private async inspectSession(sessionId: SessionId): Promise<KnownSession> {
    const live = this.ctx.sessions.get(sessionId)
    if (live !== undefined) return success(live.header)
    const snapshots = await this.ctx.sessionPersistence.listSnapshots()
    const snapshot = snapshots.find(candidate => candidate.header.id === sessionId)
    if (snapshot === undefined) {
      const late = this.ctx.sessions.get(sessionId)
      if (late === undefined) return rejected({ code: 'session-not-found', sessionId })
      return success(late.header)
    }
    return success(snapshot.header)
  }

  /** Queue a complete read/compare/write mutation behind this Session's prior mutation. */
  private enqueue<T>(sessionId: SessionId, operation: () => Promise<T>): Promise<T> {
    if (!this.mutationAdmissionOpen) {
      return Promise.reject(new Error('test-run: service is disposing'))
    }
    const previous = this.operationTails.get(sessionId) ?? Promise.resolve()
    const result = previous.then(operation)
    const tail = result.then(() => undefined, () => undefined)
    this.operationTails.set(sessionId, tail)
    return result.finally(() => {
      if (this.operationTails.get(sessionId) === tail) this.operationTails.delete(sessionId)
    })
  }

  /** Resolve the initialized durable table or fail a broken service lifecycle. */
  private requireTable(): KvTable<SessionId, TestRunRow> {
    if (this.table === undefined) {
      throw new Error('test-run: durable domain is not initialized')
    }
    return this.table
  }
}

export default TestRunService
