/**
 * How one suite is laid out on disk before Playwright runs it, and the config
 * file that points Playwright at it.
 *
 * The layout is this package's own and lives under a directory the deployment
 * names, never beside the project's committed tests: a generated case is the
 * seam's data, and writing it into the source tree would leave a person's `git
 * status` dirty for work they did not do.
 *
 * @module @deepseek-ai/dsh-test-runner-playwright/src/suite
 */

import type { TestCase, TestEnvironment } from '@deepseek-ai/dsh-test-run'

/** Where one materialized suite keeps each of its parts, as absolute paths. */
export interface SuiteLayout {
  /** Root of this run's materialized suite. */
  readonly root: string
  /** Directory holding one spec file per case. */
  readonly specs: string
  /** Directory Playwright writes screenshots and traces into. */
  readonly artifacts: string
  /** The generated Playwright config. */
  readonly config: string
  /** The JSON report Playwright writes. */
  readonly report: string
}

/** One case paired with the spec file it is written to. */
export interface MaterializedCase {
  readonly testCase: TestCase
  /** Absolute path of the spec file holding this case's code. */
  readonly path: string
  /** Path Playwright reports this spec under, relative to the specs directory. */
  readonly relativePath: string
}

/** Join path segments with the POSIX separator the shell and Playwright both accept. */
function join(...segments: readonly string[]): string {
  return segments.join('/').replace(/\/{2,}/gu, '/')
}

/**
 * Lay one run's suite out under the deployment's work directory.
 * @param cwd - absolute workspace directory the run executes in.
 * @param workDirectory - workspace-relative directory suites are materialized under.
 * @param runKey - unique segment for this run, so two runs never share a tree.
 * @returns the absolute path of every part of the layout.
 */
export function layoutFor(cwd: string, workDirectory: string, runKey: string): SuiteLayout {
  const root = join(cwd, workDirectory, runKey)
  return {
    root,
    specs: join(root, 'specs'),
    artifacts: join(root, 'artifacts'),
    config: join(root, 'playwright.config.ts'),
    report: join(root, 'report.json'),
  }
}

/**
 * Assign each case its spec file. The index rather than the case name is what
 * names the file, because a case name is the model's prose and would otherwise
 * decide a filesystem path.
 * @param layout - the run's materialized layout.
 * @param cases - the cases to execute, in run order.
 * @returns one entry per case, in the same order.
 */
export function materializePaths(
  layout: SuiteLayout,
  cases: readonly TestCase[],
): MaterializedCase[] {
  return cases.map((testCase, index) => {
    const relativePath = `case-${String(index)}.spec.ts`
    return { testCase, path: join(layout.specs, relativePath), relativePath }
  })
}

/**
 * Render the Playwright config for one run.
 *
 * Every path is absolute because Playwright resolves a relative `testDir`
 * against the config file but a relative reporter `outputFile` against the
 * process working directory, and one run's parts must not land in two places.
 * Every value crosses into generated source through `JSON.stringify`, so a URL
 * or directory carrying a quote cannot close the literal it sits in.
 *
 * @param layout - the run's materialized layout.
 * @param environment - the resolved test environment.
 * @returns the config file's contents.
 */
export function renderConfig(layout: SuiteLayout, environment: TestEnvironment): string {
  const literal = (value: string | number | boolean): string => JSON.stringify(value)
  return `import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: ${literal(layout.specs)},
  outputDir: ${literal(layout.artifacts)},
  timeout: ${literal(environment.timeoutMs)},
  workers: ${literal(environment.workers)},
  retries: ${literal(environment.retries)},
  fullyParallel: true,
  forbidOnly: true,
  reporter: [['json', { outputFile: ${literal(layout.report)} }]],
  use: {
    baseURL: ${literal(environment.appUrl)},
    headless: ${literal(environment.headless)},
    viewport: { width: ${literal(environment.viewportWidth)}, height: ${literal(environment.viewportHeight)} },
    browserName: ${literal(environment.browser)},
    screenshot: 'on',
    video: 'off',
    trace: 'off',
  },
})
`
}

/**
 * Quote one path for a POSIX shell command line.
 * @param value - the path to quote.
 * @returns the path as a single quoted word.
 */
export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}
