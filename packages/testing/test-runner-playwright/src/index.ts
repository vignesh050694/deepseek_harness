/**
 * Frontend test runner backed by Playwright.
 *
 * This package owns the Service Provider role of the execution half of the
 * test-run seam for `frontend` cases. It materializes the Session's suite into
 * a directory the deployment names, runs Playwright over it through
 * `ctx.shell`, reads the JSON report, and turns each spec into one case result
 * with its evidence.
 *
 * Execution goes through the shell seam rather than through a child process of
 * its own, so whichever executor the deployment composed applies — including a
 * sandboxing one, which is how the story's "tests run confined" requirement is
 * met without this package knowing what a sandbox is.
 *
 * The suite is written under a harness-owned directory, never beside the
 * project's committed tests: a generated case is the seam's data, and leaving
 * it in the source tree would dirty a person's working copy for work they did
 * not do.
 *
 * @module @deepseek-ai/dsh-test-runner-playwright
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
// Type-only: merges the `attachments` service onto Context.
import type {} from '@deepseek-ai/dsh-attachment'
// Type-only: merges the `fs` service onto Context.
import type {} from '@deepseek-ai/dsh-fs'
// Type-only: merges the `shell` service onto Context.
import type {} from '@deepseek-ai/dsh-shell'
import type {
  TestCase,
  TestCaseResult,
  TestKind,
  TestRunner,
  TestRunnerRequest,
  TestRunnerResult,
} from '@deepseek-ai/dsh-test-run'
// Type-only: merges the `testRuns` service onto Context.
import type {} from '@deepseek-ai/dsh-test-run'
import { boundText, storeScreenshots } from './evidence.ts'
import { parseReport } from './report.ts'
import type { ParsedReport, ReportedSpec } from './report.ts'
import { layoutFor, materializePaths, renderConfig, shellQuote } from './suite.ts'
import type { MaterializedCase, SuiteLayout } from './suite.ts'

export { boundText, storeScreenshots } from './evidence.ts'
export { parseReport } from './report.ts'
export type { ParsedReport, ReportedAttachment, ReportedSpec } from './report.ts'
export { layoutFor, materializePaths, renderConfig, shellQuote } from './suite.ts'
export type { MaterializedCase, SuiteLayout } from './suite.ts'

/** Cordis plugin name. */
export const name = 'test-runner-playwright'
export const inject = ['testRuns', 'shell', 'fs', 'attachments']

/** The kind of case this runner executes. */
const KIND: TestKind = 'frontend'

/**
 * Environment variables the generated cases read their targets from, so one
 * case runs against another deployment unchanged. The names are part of the
 * generator's brief and this runner's contract with it.
 */
const APP_URL_VARIABLE = 'DSH_TEST_APP_URL'
const API_URL_VARIABLE = 'DSH_TEST_API_URL'

/**
 * Output lines retained when a command produced no report. Fixed rather than
 * configurable: this is how much of a failure a person needs in front of them
 * to act, not a deployment choice.
 */
const OUTPUT_EXPLANATION_LINES = 8

/** Required deployment policy for executing a frontend suite. */
export interface Config {
  /** Registry name recorded on results so a reader can tell which executor ran. */
  runnerName: string
  /**
   * Base command that runs Playwright, without a config argument. The runner
   * appends `--config <path>`. It is configuration because how a deployment
   * reaches Playwright — a workspace binary, `npx`, a container wrapper —
   * varies with the machine and not with the suite.
   */
  command: string
  /**
   * Command that removes one materialized suite, without its path. The runner
   * appends the quoted directory. It is configuration because the POSIX form
   * does not run on every shell executor this harness composes.
   */
  cleanupCommand: string
  /** Workspace-relative directory suites are materialized under. */
  workDirectory: string
  /**
   * Environment the command needs beyond the tested application's addresses.
   *
   * It is configuration because what a Playwright command must be told varies
   * with the machine, not with the suite: a confining executor allows writes
   * only under the workspace and the platform temporary areas, so a command
   * that reaches Playwright through a package manager has to be pointed at a
   * cache inside one of them or it fails on its own log directory. The
   * runner's own {@link APP_URL_VARIABLE} and {@link API_URL_VARIABLE} are
   * applied after these and cannot be overridden here.
   */
  env: Record<string, string>
  /** Screenshots retained for one case; the rest are left on disk and swept with the suite. */
  maxScreenshotsPerCase: number
}

export const Config: z<Config> = z.object({
  runnerName: z.string().default('playwright'),
  command: z.string().default('npx --yes playwright test'),
  cleanupCommand: z.string().default('rm -rf'),
  workDirectory: z.string().default('.dsh/tests'),
  env: z.dict(z.string()).default({}),
  maxScreenshotsPerCase: z.number().step(1).min(1).default(8),
})

/** Build the evidence of a case that never produced a spec. */
function emptyEvidence(): TestCaseResult['evidence'] {
  return { screenshots: [], exchanges: [], logs: '', stack: null, browser: null }
}

/**
 * Join the report's specs back to the cases that produced them.
 *
 * The join is by spec path, which this package assigned, rather than by test
 * title, which the model wrote: two cases may legitimately carry the same name,
 * and a title collision would silently report one case's result twice.
 */
function specsByFile(report: ParsedReport): Map<string, ReportedSpec[]> {
  const grouped = new Map<string, ReportedSpec[]>()
  for (const spec of report.specs) {
    // Playwright reports a spec's file relative to `testDir` in some versions
    // and absolutely in others; the trailing segment is stable across both.
    const key = spec.file.slice(spec.file.lastIndexOf('/') + 1)
    const existing = grouped.get(key)
    if (existing === undefined) grouped.set(key, [spec])
    else existing.push(spec)
  }
  return grouped
}

/** Frontend runner that executes one materialized suite per call. */
class PlaywrightRunner implements TestRunner {
  readonly kind = KIND

  /**
   * @param ctx - the plugin's context, carrying the shell, filesystem, and attachment seams.
   * @param config - the validated execution policy.
   */
  constructor(private readonly ctx: Context, private readonly config: Config) {}

  /** Registry name recorded on results so a reader can tell which executor ran. */
  get name(): string {
    return this.config.runnerName
  }

  /**
   * Execute one frontend suite and report what happened to each case.
   * @param request - the cases to execute and the bounds to execute them under.
   * @returns one result per requested case, in the order they were given.
   * @throws when Playwright could not be run or produced no readable report.
   */
  async run(request: TestRunnerRequest): Promise<TestRunnerResult> {
    const layout = layoutFor(request.cwd, this.config.workDirectory, randomUUID())
    const materialized = materializePaths(layout, request.cases)
    try {
      await this.materialize(layout, materialized, request)
      request.report({ stage: 'running', detail: null, completed: 0, total: request.cases.length })
      const report = await this.execute(layout, request)
      request.report({
        stage: 'collecting',
        detail: null,
        completed: request.cases.length,
        total: request.cases.length,
      })
      return { results: await this.collect(report, materialized, request) }
    } finally {
      await this.sweep(layout, request)
    }
  }

  /** Write the config and one spec file per case. */
  private async materialize(
    layout: SuiteLayout,
    materialized: readonly MaterializedCase[],
    request: TestRunnerRequest,
  ): Promise<void> {
    await this.write(layout.config, renderConfig(layout, request.environment), request)
    for (const entry of materialized) {
      await this.write(entry.path, entry.testCase.code, request)
    }
  }

  /**
   * Write one file, creating the directories above it. The request's policy
   * travels with the write: the suite lands inside the tested workspace, and a
   * fencing filesystem only allows that when it is checked against the tested
   * Session's own root.
   */
  private async write(path: string, content: string, request: TestRunnerRequest): Promise<void> {
    const target = await this.ctx.fs.resolve(path, { signal: request.signal })
    await this.ctx.fs.writeText(target, content, undefined, request.signal, request.sandboxPolicy)
  }

  /**
   * Run Playwright and read the report it wrote.
   *
   * A nonzero exit is expected — it is what a failing suite looks like — so the
   * report, not the exit code, decides each case. A run that produced no
   * readable report is a different thing entirely: Playwright never started, or
   * died before writing one, and the command's own output is the only
   * explanation a reader will get.
   */
  private async execute(layout: SuiteLayout, request: TestRunnerRequest): Promise<ParsedReport> {
    const command = `${this.config.command} --config ${shellQuote(layout.config)}`
    const result = await this.ctx.shell.run(this.ctx.shell.resolve({
      command,
      workdir: request.cwd,
      timeoutMs: request.timeoutMs,
      signal: request.signal,
      sandboxPolicy: request.sandboxPolicy,
      env: {
        ...this.config.env,
        [APP_URL_VARIABLE]: request.environment.appUrl,
        [API_URL_VARIABLE]: request.environment.apiBaseUrl,
      },
    }))
    let document: string
    try {
      const target = await this.ctx.fs.resolve(layout.report, { signal: request.signal })
      document = await this.ctx.fs.readText(target, request.signal)
    } catch {
      throw new Error(
        `${command} wrote no test report (exit ${String(result.exitCode)}). `
        + 'Is Playwright installed in this workspace?\n'
        + commandExplanation(result.stderr.text, result.stdout.text, request.maxEvidenceBytes),
      )
    }
    try {
      return parseReport(document)
    } catch {
      throw new Error(`${command} wrote a test report that is not JSON`)
    }
  }

  /** Build one result per requested case from the report's specs. */
  private async collect(
    report: ParsedReport,
    materialized: readonly MaterializedCase[],
    request: TestRunnerRequest,
  ): Promise<TestCaseResult[]> {
    const grouped = specsByFile(report)
    const results: TestCaseResult[] = []
    for (const entry of materialized) {
      const specs = grouped.get(entry.relativePath) ?? []
      results.push(specs.length === 0
        ? this.unreported(entry.testCase, report, request)
        : await this.reported(entry.testCase, specs, request))
    }
    return results
  }

  /**
   * Fold one case's specs into its result.
   *
   * A generated case is one file, but a model writes more than one `test()` in
   * it often enough that dropping the extras would report a pass for assertions
   * nobody ran. The case fails if any of its specs did, and its evidence is
   * everything they produced.
   */
  private async reported(
    testCase: TestCase,
    specs: readonly ReportedSpec[],
    request: TestRunnerRequest,
  ): Promise<TestCaseResult> {
    const failed = specs.find(spec => spec.status === 'failed' || spec.status === 'error')
    const status = failed?.status ?? (specs.every(spec => spec.status === 'skipped')
      ? 'skipped'
      : 'passed')
    const screenshots = await storeScreenshots(
      this.ctx,
      specs.flatMap(spec => spec.attachments),
      this.config.maxScreenshotsPerCase,
      request.signal,
    )
    return {
      caseId: testCase.caseId,
      name: testCase.name,
      kind: KIND,
      status,
      durationMs: specs.reduce((total, spec) => total + spec.durationMs, 0),
      failure: failed?.failure ?? null,
      evidence: {
        screenshots,
        exchanges: [],
        logs: boundText(specs.map(spec => spec.logs).join(''), request.maxEvidenceBytes),
        stack: failed?.stack ?? null,
        browser: {
          name: request.environment.browser,
          version: '',
          viewportWidth: request.environment.viewportWidth,
          viewportHeight: request.environment.viewportHeight,
        },
      },
    }
  }

  /**
   * Record a case the report says nothing about.
   *
   * A spec file that fails to load produces no spec at all and reports under
   * the run's own errors instead, so an absent case is `error` with those
   * errors as its explanation rather than a case quietly missing from the run.
   */
  private unreported(
    testCase: TestCase,
    report: ParsedReport,
    request: TestRunnerRequest,
  ): TestCaseResult {
    const explanation = report.errors.length === 0
      ? 'the test report carried no result for this case'
      : report.errors.join('\n')
    return {
      caseId: testCase.caseId,
      name: testCase.name,
      kind: KIND,
      status: 'error',
      durationMs: 0,
      failure: boundText(explanation, request.maxEvidenceBytes),
      evidence: emptyEvidence(),
    }
  }

  /**
   * Remove the materialized suite.
   *
   * Best-effort: the run's results are already built, and a sweep that failed
   * leaves a directory behind rather than costing the reader their results. A
   * deployment whose shell cannot run `cleanupCommand` accumulates those
   * directories, which its own configuration is what fixes.
   */
  private async sweep(layout: SuiteLayout, request: TestRunnerRequest): Promise<void> {
    try {
      await this.ctx.shell.run(this.ctx.shell.resolve({
        command: `${this.config.cleanupCommand} ${shellQuote(layout.root)}`,
        workdir: request.cwd,
        sandboxPolicy: request.sandboxPolicy,
      }))
    } catch {
      // The executor refused or died. Nothing downstream reads the directory,
      // and reporting a sweep failure as a run failure would discard results
      // that are already complete.
    }
  }
}

/**
 * What a command that produced no report said about itself — the only account
 * of that failure a reader will get.
 *
 * Which end of the output carries the explanation depends on which end wrote
 * it. A tool that died before starting says so in its first lines of stderr,
 * under a trailer of stack frames and package-manager notices that a tail
 * would keep instead. A tool that started and then failed reports on stdout,
 * where the summary is last. So stderr is read from the top and stdout, used
 * only when stderr said nothing, from the bottom.
 */
function commandExplanation(stderr: string, stdout: string, maxBytes: number): string {
  const failure = meaningfulLines(stderr)
  const lines = failure.length > 0
    ? failure.slice(0, OUTPUT_EXPLANATION_LINES)
    : meaningfulLines(stdout).slice(-OUTPUT_EXPLANATION_LINES)
  return boundText(lines.join('\n'), maxBytes)
}

/** The lines of one stream that carry text, trimmed. */
function meaningfulLines(stream: string): string[] {
  return stream.split('\n').map(line => line.trim()).filter(line => line.length > 0)
}

/**
 * Register the Playwright frontend runner.
 * @param ctx - Cordis context carrying the test-run, shell, filesystem, and attachment seams.
 * @param config - the validated execution policy.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.effect(
    () => ctx.testRuns.registerRunner(new PlaywrightRunner(ctx, config)),
    'test-runner-playwright: runner',
  )
}
