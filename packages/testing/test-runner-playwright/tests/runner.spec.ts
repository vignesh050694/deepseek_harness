import { afterEach, describe, expect, it } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import type { ImageAttachmentRef, SaveImageAttachment } from '@deepseek-ai/dsh-attachment'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {
  TestCase,
  TestEnvironment,
  TestRunner,
  TestRunnerRequest,
} from '@deepseek-ai/dsh-test-run'
import * as RunnerPlugin from '../src/index.ts'
import { boundText } from '../src/evidence.ts'
import { parseReport } from '../src/report.ts'
import { layoutFor, materializePaths, renderConfig, shellQuote } from '../src/suite.ts'

/** The file policy the seam resolves from a tested Session, which every request carries. */
const WORKSPACE_POLICY: SandboxExecutionPolicy = { mode: 'workspace-write', workspaceRoot: '/workspace' }

const ENVIRONMENT: TestEnvironment = {
  appUrl: 'http://localhost:3000',
  apiBaseUrl: 'http://localhost:8000',
  browser: 'chromium',
  headless: true,
  viewportWidth: 1280,
  viewportHeight: 720,
  timeoutMs: 30_000,
  workers: 2,
  retries: 0,
}

/** Build one case, defaulting what a test does not exercise. */
function testCase(overrides: Partial<TestCase> = {}): TestCase {
  return {
    caseId: 'case-a' as TestCase['caseId'],
    name: 'Access the Tests tab',
    kind: 'frontend',
    criterion: null,
    code: 'test("opens", async ({ page }) => {})',
    expectation: 'The panel opens.',
    origin: 'generated',
    ...overrides,
  }
}

/** Captures the runner the plugin registers, standing in for the Service Definition. */
class TestRunRegistry extends Service {
  runner: TestRunner | undefined

  constructor(ctx: Context) {
    super(ctx, 'testRuns')
  }

  registerRunner(runner: TestRunner): () => void {
    this.runner = runner
    return () => { this.runner = undefined }
  }
}

/** Controllable shell seam: records commands and answers with a scripted exit. */
class TestShell extends Service {
  readonly commands: {
    command: string
    workdir?: string
    env?: Record<string, string>
    timeoutMs?: number
  }[] = []
  exitCode: number | null = 0
  stderr = ''
  stdout = ''
  failure: Error | undefined

  constructor(ctx: Context) {
    super(ctx, 'shell')
  }

  resolve(request: Record<string, unknown>): Record<string, unknown> {
    return request
  }

  run(spec: Record<string, unknown>): Promise<unknown> {
    this.commands.push(spec as never)
    if (this.failure !== undefined) return Promise.reject(this.failure)
    return Promise.resolve({
      exitCode: this.exitCode,
      signal: null,
      timedOut: false,
      aborted: false,
      timeoutMs: 1_000,
      stdout: { text: this.stdout, truncated: false },
      stderr: { text: this.stderr, truncated: false },
    })
  }
}

/** In-memory filesystem seam: the runner writes specs and reads back one report. */
class TestFs extends Service {
  readonly files = new Map<string, string>()
  readonly bytes = new Map<string, Uint8Array>()
  /**
   * The report the run will find. Answered for whichever path the runner asks
   * for, because the run key that names it is fresh per call and no test can
   * predict it.
   */
  report: string | undefined

  constructor(ctx: Context) {
    super(ctx, 'fs')
  }

  resolve(path: string): Promise<{ displayPath: string }> {
    return Promise.resolve({ displayPath: path })
  }

  writeText(target: { displayPath: string }, content: string): Promise<unknown> {
    this.files.set(target.displayPath, content)
    return Promise.resolve({})
  }

  readText(target: { displayPath: string }): Promise<string> {
    if (target.displayPath.endsWith('report.json') && this.report !== undefined) {
      return Promise.resolve(this.report)
    }
    const found = this.files.get(target.displayPath)
    return found === undefined
      ? Promise.reject(new Error(`no such file: ${target.displayPath}`))
      : Promise.resolve(found)
  }

  readBytes(target: { displayPath: string }): Promise<Uint8Array> {
    const found = this.bytes.get(target.displayPath)
    return found === undefined
      ? Promise.reject(new Error(`no such file: ${target.displayPath}`))
      : Promise.resolve(found)
  }
}

/** Attachment seam that hands back a reference for whatever it is given. */
class TestAttachments extends Service {
  readonly saved: SaveImageAttachment[] = []
  readonly imageLimits = { maxImageBytes: 1_000_000 }
  refuse = false

  constructor(ctx: Context) {
    super(ctx, 'attachments')
  }

  saveImage(input: SaveImageAttachment): Promise<ImageAttachmentRef> {
    if (this.refuse) return Promise.reject(new Error('too large'))
    this.saved.push(input)
    return Promise.resolve({
      attachmentId: `sha256:${String(this.saved.length)}` as ImageAttachmentRef['attachmentId'],
      mediaType: input.mediaType,
      bytes: input.data.byteLength,
      width: 800,
      height: 600,
    })
  }
}

let ctx: Context | undefined

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
})

interface Composed {
  runner: TestRunner
  shell: TestShell
  fs: TestFs
  attachments: TestAttachments
  registry: TestRunRegistry
}

/**
 * Resolve a partial config through the plugin's own schema, so a test naming
 * one key still exercises the shipped defaults for the rest.
 */
function resolveConfig(config: Partial<RunnerPlugin.Config>): RunnerPlugin.Config {
  return RunnerPlugin.Config(config as RunnerPlugin.Config)
}

/** Compose the plugin over the four stub seams and return what it registered. */
async function compose(config: Partial<RunnerPlugin.Config> = {}): Promise<Composed> {
  const built = new Context()
  ctx = built
  await built.plugin(TestRunRegistry)
  await built.plugin(TestShell)
  await built.plugin(TestFs)
  await built.plugin(TestAttachments)
  await built.plugin(RunnerPlugin, resolveConfig(config))
  const registry = built.testRuns as unknown as TestRunRegistry
  const runner = registry.runner
  if (runner === undefined) throw new Error('the plugin registered no runner')
  return {
    runner,
    shell: built.shell as unknown as TestShell,
    fs: built.fs as unknown as TestFs,
    attachments: built.attachments as unknown as TestAttachments,
    registry,
  }
}

/** Build one execution request over the given cases. */
function request(cases: readonly TestCase[], overrides: Partial<TestRunnerRequest> = {}): TestRunnerRequest {
  return {
    sessionId: 'session-1' as SessionId,
    cwd: '/workspace',
    cases,
    environment: ENVIRONMENT,
    maxEvidenceBytes: 4_096,
    timeoutMs: 600_000,
    signal: AbortSignal.timeout(5_000),
    sandboxPolicy: WORKSPACE_POLICY,
    report: () => {},
    ...overrides,
  }
}

/** A report with one spec per named file. */
function reportOf(specs: readonly Record<string, unknown>[], errors: readonly string[] = []): string {
  return JSON.stringify({
    suites: specs.map(spec => ({ file: spec['file'], specs: [spec] })),
    errors: errors.map(message => ({ message })),
  })
}

/** One passing spec for the given file. */
function passing(file: string): Record<string, unknown> {
  return {
    file,
    title: 'opens',
    tests: [{ results: [{ status: 'passed', duration: 12, attachments: [] }] }],
  }
}

describe('executing a suite', () => {
  it('materializes one spec per case beside a generated config', async () => {
    const { runner, shell, fs } = await compose()
    const cases = [testCase({ caseId: 'a' as TestCase['caseId'] }), testCase({ caseId: 'b' as TestCase['caseId'], code: 'other' })]
    fs.report = reportOf([passing('case-0.spec.ts'), passing('case-1.spec.ts')])
    await runner.run(request(cases))

    const written = [...fs.files.keys()]
    expect(written.some(path => path.endsWith('specs/case-0.spec.ts'))).toBe(true)
    expect(written.some(path => path.endsWith('specs/case-1.spec.ts'))).toBe(true)
    expect(shell.commands[0]?.command).toContain('--config')
  })

  it('puts both target URLs into the command environment', async () => {
    const { runner, shell, fs } = await compose()
    fs.report = reportOf([passing('case-0.spec.ts')])
    await runner.run(request([testCase()]))

    expect(shell.commands[0]?.env).toEqual({
      DSH_TEST_APP_URL: 'http://localhost:3000',
      DSH_TEST_API_URL: 'http://localhost:8000',
    })
  })

  it('gives the command the whole run budget, so no executor default cuts the suite short', async () => {
    const { runner, shell, fs } = await compose()
    fs.report = reportOf([passing('case-0.spec.ts')])
    await runner.run(request([testCase()], { timeoutMs: 420_000 }))

    expect(shell.commands[0]?.timeoutMs).toBe(420_000)
  })

  it('reports a passing case with its duration and browser context', async () => {
    const { runner, fs } = await compose()
    fs.report = reportOf([passing('case-0.spec.ts')])
    const { results } = await runner.run(request([testCase()]))

    expect(results[0]).toMatchObject({
      caseId: 'case-a',
      status: 'passed',
      durationMs: 12,
      failure: null,
    })
    expect(results[0]?.evidence.browser).toEqual({
      name: 'chromium',
      version: '',
      viewportWidth: 1280,
      viewportHeight: 720,
    })
  })

  it('reports a failing case with its message and stack', async () => {
    const { runner, fs } = await compose()
    fs.report = reportOf([{
      file: 'case-0.spec.ts',
      tests: [{
        results: [{
          status: 'failed',
          duration: 90,
          errors: [{ message: 'expected visible', stack: 'at line 3' }],
          attachments: [],
        }],
      }],
    }])
    const { results } = await runner.run(request([testCase()]))

    expect(results[0]).toMatchObject({ status: 'failed', failure: 'expected visible', durationMs: 90 })
    expect(results[0]?.evidence.stack).toBe('at line 3')
  })

  it('stores a case screenshot as an attachment reference', async () => {
    const { runner, fs, attachments } = await compose()
    fs.bytes.set('/artifacts/shot.png', new Uint8Array([1, 2, 3]))
    fs.report = reportOf([{
      file: 'case-0.spec.ts',
      tests: [{
        results: [{
          status: 'passed',
          duration: 5,
          attachments: [
            { name: 'screenshot', contentType: 'image/png', path: '/artifacts/shot.png' },
            { name: 'trace', contentType: 'application/zip', path: '/artifacts/trace.zip' },
          ],
        }],
      }],
    }])
    const { results } = await runner.run(request([testCase()]))

    expect(attachments.saved).toHaveLength(1)
    expect(results[0]?.evidence.screenshots).toHaveLength(1)
    expect(results[0]?.evidence.screenshots[0]).toMatchObject({ mediaType: 'image/png', bytes: 3 })
  })

  it('keeps a case its status when a screenshot cannot be stored', async () => {
    const { runner, fs, attachments } = await compose()
    fs.bytes.set('/artifacts/shot.png', new Uint8Array([1]))
    attachments.refuse = true
    fs.report = reportOf([{
      file: 'case-0.spec.ts',
      tests: [{
        results: [{
          status: 'passed',
          duration: 5,
          attachments: [{ name: 'screenshot', contentType: 'image/png', path: '/artifacts/shot.png' }],
        }],
      }],
    }])
    const { results } = await runner.run(request([testCase()]))

    expect(results[0]?.status).toBe('passed')
    expect(results[0]?.evidence.screenshots).toEqual([])
  })

  it('records a case the report says nothing about as an error naming the load failure', async () => {
    const { runner, fs } = await compose()
    fs.report = reportOf([], ['case-0.spec.ts: Cannot find module "@playwright/test"'])
    const { results } = await runner.run(request([testCase()]))

    expect(results[0]).toMatchObject({
      status: 'error',
      failure: 'case-0.spec.ts: Cannot find module "@playwright/test"',
    })
  })

  it('fails the whole run when no report was written', async () => {
    const { runner, shell } = await compose()
    shell.exitCode = 127
    shell.stderr = 'npx: command not found'

    await expect(runner.run(request([testCase()]))).rejects.toThrow(/Is Playwright installed/)
  })

  it('explains a failure from the top of stderr, where a tool that never started says so', async () => {
    const { runner, shell } = await compose()
    shell.exitCode = 1
    shell.stderr = [
      'Error: Cannot find module \'@playwright/test\'',
      'Require stack:',
      '- /workspace/.dsh/tests/run/playwright.config.ts',
    ].join('\n')
    shell.stdout = 'npm notice a new version is available'

    await expect(runner.run(request([testCase()])))
      .rejects.toThrow(/Cannot find module '@playwright\/test'/u)
  })

  it('falls back to the end of stdout when the command wrote nothing to stderr', async () => {
    const { runner, shell } = await compose()
    shell.exitCode = 1
    shell.stdout = 'starting\n\n1 error was not a test failure'

    await expect(runner.run(request([testCase()])))
      .rejects.toThrow(/1 error was not a test failure/u)
  })

  it('carries the deployment environment into the command it runs', async () => {
    const { runner, fs, shell } = await compose({ env: { npm_config_cache: '/tmp/cache' } })
    fs.report = reportOf([passing('case-0.spec.ts')])

    await runner.run(request([testCase()]))

    expect(shell.commands[0]?.env).toMatchObject({
      npm_config_cache: '/tmp/cache',
      DSH_TEST_APP_URL: ENVIRONMENT.appUrl,
    })
  })

  it('refuses a deployment environment that would redirect the tested addresses', async () => {
    const { runner, fs, shell } = await compose({ env: { DSH_TEST_APP_URL: 'http://elsewhere' } })
    fs.report = reportOf([passing('case-0.spec.ts')])

    await runner.run(request([testCase()]))

    expect(shell.commands[0]?.env).toMatchObject({ DSH_TEST_APP_URL: ENVIRONMENT.appUrl })
  })

  it('sweeps the materialized suite whether the run succeeded or not', async () => {
    const { runner, shell } = await compose()
    shell.exitCode = 127

    await expect(runner.run(request([testCase()]))).rejects.toThrow()
    expect(shell.commands.at(-1)?.command).toMatch(/^rm -rf '/u)
  })

  it('registers nothing once its fiber is disposed', async () => {
    const { registry } = await compose()
    expect(registry.runner).toBeDefined()

    await ctx?.fiber.dispose()

    expect(registry.runner).toBeUndefined()
  })
})

describe('reading the report', () => {
  it('takes the last attempt of a retried spec', () => {
    const parsed = parseReport(JSON.stringify({
      suites: [{
        file: 'case-0.spec.ts',
        specs: [{
          file: 'case-0.spec.ts',
          tests: [{
            results: [
              { status: 'failed', duration: 5, errors: [{ message: 'flaked' }] },
              { status: 'passed', duration: 7 },
            ],
          }],
        }],
      }],
      errors: [],
    }))

    expect(parsed.specs[0]).toMatchObject({ status: 'passed', durationMs: 7, failure: null })
  })

  it('finds a spec nested inside a child suite', () => {
    const parsed = parseReport(JSON.stringify({
      suites: [{ file: 'case-0.spec.ts', specs: [], suites: [{ specs: [passing('')] }] }],
      errors: [],
    }))

    expect(parsed.specs).toHaveLength(1)
    expect(parsed.specs[0]?.file).toBe('case-0.spec.ts')
  })

  it('maps a timed-out spec to a failure rather than an error', () => {
    const parsed = parseReport(reportOf([{
      file: 'case-0.spec.ts',
      tests: [{ results: [{ status: 'timedOut', duration: 30_000, errors: [] }] }],
    }]))

    expect(parsed.specs[0]).toMatchObject({
      status: 'failed',
      failure: 'the case failed without reporting why',
    })
  })

  it('joins a spec\'s stdout and stderr in report order', () => {
    const parsed = parseReport(reportOf([{
      file: 'case-0.spec.ts',
      tests: [{
        results: [{
          status: 'passed',
          duration: 1,
          stdout: [{ text: 'out\n' }],
          stderr: ['err\n'],
        }],
      }],
    }]))

    expect(parsed.specs[0]?.logs).toBe('out\nerr\n')
  })
})

describe('laying out a suite', () => {
  it('gives every part of one run an absolute path under the work directory', () => {
    const layout = layoutFor('/workspace', '.dsh/tests', 'key-1')

    expect(layout).toEqual({
      root: '/workspace/.dsh/tests/key-1',
      specs: '/workspace/.dsh/tests/key-1/specs',
      artifacts: '/workspace/.dsh/tests/key-1/artifacts',
      config: '/workspace/.dsh/tests/key-1/playwright.config.ts',
      report: '/workspace/.dsh/tests/key-1/report.json',
    })
  })

  it('names a spec file by index rather than by the case name', () => {
    const layout = layoutFor('/workspace', '.dsh/tests', 'key-1')

    const paths = materializePaths(layout, [testCase({ name: '../escape' }), testCase()])

    expect(paths.map(one => one.relativePath)).toEqual(['case-0.spec.ts', 'case-1.spec.ts'])
  })

  it('renders every environment value into the config as a JSON literal', () => {
    const layout = layoutFor('/workspace', '.dsh/tests', 'key-1')

    const config = renderConfig(layout, { ...ENVIRONMENT, appUrl: "http://x/'quote" })

    expect(config).toContain('"http://x/\'quote"')
    expect(config).toContain('timeout: 30000')
    expect(config).toContain('browserName: "chromium"')
  })

  it('quotes a path carrying a single quote so it stays one shell word', () => {
    expect(shellQuote("/tmp/it's here")).toBe("'/tmp/it'\\''s here'")
  })
})

describe('bounding evidence', () => {
  it('keeps short text unchanged', () => {
    expect(boundText('short', 100)).toBe('short')
  })

  it('keeps the tail of long text and says what it dropped', () => {
    const bounded = boundText('a'.repeat(200) + 'END', 80)

    expect(bounded).toContain('earlier output was dropped')
    expect(bounded.endsWith('END')).toBe(true)
    expect(Buffer.byteLength(bounded, 'utf8')).toBeLessThanOrEqual(80)
  })
})

describe('more of what a report can say', () => {
  it('joins a spec reported under an absolute path back to its case', async () => {
    const { runner, fs } = await compose()
    fs.report = reportOf([passing('/workspace/.dsh/tests/key/specs/case-0.spec.ts')])

    const { results } = await runner.run(request([testCase()]))

    expect(results[0]?.status).toBe('passed')
  })

  it('fails a case when any of its file\'s specs failed', async () => {
    const { runner, fs } = await compose()
    fs.report = JSON.stringify({
      suites: [{
        file: 'case-0.spec.ts',
        specs: [
          passing('case-0.spec.ts'),
          {
            file: 'case-0.spec.ts',
            tests: [{ results: [{ status: 'failed', duration: 3, errors: [{ message: 'second assertion' }] }] }],
          },
        ],
      }],
      errors: [],
    })

    const { results } = await runner.run(request([testCase()]))

    expect(results[0]).toMatchObject({ status: 'failed', failure: 'second assertion', durationMs: 15 })
  })

  it('skips a case whose specs were all skipped', async () => {
    const { runner, fs } = await compose()
    fs.report = reportOf([{
      file: 'case-0.spec.ts',
      tests: [{ results: [{ status: 'skipped', duration: 0 }] }],
    }])

    const { results } = await runner.run(request([testCase()]))

    expect(results[0]?.status).toBe('skipped')
  })

  it('reports a case with no result and no suite error under its own explanation', async () => {
    const { runner, fs } = await compose()
    fs.report = reportOf([])

    const { results } = await runner.run(request([testCase()]))

    expect(results[0]).toMatchObject({
      status: 'error',
      failure: 'the test report carried no result for this case',
    })
  })

  it('fails the whole run when the report is not JSON', async () => {
    const { runner, fs } = await compose()
    fs.report = 'not json at all'

    await expect(runner.run(request([testCase()]))).rejects.toThrow(/not JSON/u)
  })

  it('explains a missing report even when the command printed nothing', async () => {
    const { runner, shell } = await compose()
    shell.exitCode = 1

    await expect(runner.run(request([testCase()]))).rejects.toThrow(/Is Playwright installed/u)
  })

  it('registers under the name a deployment selects it by', async () => {
    const { runner } = await compose({ runnerName: 'chrome-ci' })
    expect(runner.name).toBe('chrome-ci')
    expect(runner.kind).toBe('frontend')
  })
})

describe('collecting screenshots', () => {
  it('keeps no more screenshots than the configured bound', async () => {
    const { runner, fs, attachments } = await compose({ maxScreenshotsPerCase: 1 })
    fs.bytes.set('/artifacts/a.png', new Uint8Array([1]))
    fs.bytes.set('/artifacts/b.png', new Uint8Array([2]))
    fs.report = reportOf([{
      file: 'case-0.spec.ts',
      tests: [{
        results: [{
          status: 'passed',
          duration: 1,
          attachments: [
            { name: '', contentType: 'image/png', path: '/artifacts/a.png' },
            { name: '', contentType: 'image/png', path: '/artifacts/b.png' },
          ],
        }],
      }],
    }])

    const { results } = await runner.run(request([testCase()]))

    expect(attachments.saved).toHaveLength(1)
    expect(results[0]?.evidence.screenshots).toHaveLength(1)
  })

  it('skips an artifact whose bytes cannot be read', async () => {
    const { runner, fs, attachments } = await compose()
    fs.report = reportOf([{
      file: 'case-0.spec.ts',
      tests: [{
        results: [{
          status: 'passed',
          duration: 1,
          attachments: [{ name: 'shot', contentType: 'image/png', path: '/artifacts/missing.png' }],
        }],
      }],
    }])

    const { results } = await runner.run(request([testCase()]))

    expect(attachments.saved).toHaveLength(0)
    expect(results[0]?.evidence.screenshots).toEqual([])
  })

  it('ignores an attachment the report described incompletely', async () => {
    const { runner, fs, attachments } = await compose()
    fs.report = reportOf([{
      file: 'case-0.spec.ts',
      tests: [{
        results: [{
          status: 'passed',
          duration: 1,
          attachments: [
            { name: 'no path', contentType: 'image/png' },
            { name: 'no type', path: '/artifacts/a.png' },
          ],
        }],
      }],
    }])

    const { results } = await runner.run(request([testCase()]))

    expect(attachments.saved).toHaveLength(0)
    expect(results[0]?.evidence.screenshots).toEqual([])
  })
})

describe('reading a report defensively', () => {
  it('reads a spec whose result carries no duration', () => {
    const parsed = parseReport(reportOf([{
      file: 'case-0.spec.ts',
      tests: [{ results: [{ status: 'passed' }] }],
    }]))

    expect(parsed.specs[0]?.durationMs).toBe(0)
  })

  it('reads a spec whose result carries a status it does not know', () => {
    const parsed = parseReport(reportOf([{
      file: 'case-0.spec.ts',
      tests: [{ results: [{ status: 'exploded', duration: 1 }] }],
    }]))

    expect(parsed.specs[0]?.status).toBe('error')
  })

  it('reads a spec that carries a single error object rather than a list', () => {
    const parsed = parseReport(reportOf([{
      file: 'case-0.spec.ts',
      tests: [{ results: [{ status: 'failed', duration: 1, error: { message: 'boom' } }] }],
    }]))

    expect(parsed.specs[0]).toMatchObject({ failure: 'boom', stack: null })
  })

  it('reads a spec whose file the report names nowhere', () => {
    const parsed = parseReport(JSON.stringify({
      suites: [{ specs: [{ tests: [{ results: [{ status: 'passed', duration: 1 }] }] }] }],
      errors: [],
    }))

    expect(parsed.specs[0]?.file).toBe('')
  })

  it('ignores a suite-level error carrying no message', () => {
    const parsed = parseReport(JSON.stringify({
      suites: [],
      errors: [{ message: '' }, { message: 'real failure' }, 'not an object'],
    }))

    expect(parsed.errors).toEqual(['real failure'])
  })

  it('reads a report carrying no suites or errors at all', () => {
    expect(parseReport('{}')).toEqual({ specs: [], errors: [] })
  })

  it('ignores an output entry carrying no text', () => {
    const parsed = parseReport(reportOf([{
      file: 'case-0.spec.ts',
      tests: [{
        results: [{
          status: 'passed',
          duration: 1,
          stdout: [{ text: '' }, {}, { text: 'kept\n' }],
        }],
      }],
    }]))

    expect(parsed.specs[0]?.logs).toBe('kept\n')
  })

  it('reads an error that carries a stack but no message', () => {
    const parsed = parseReport(reportOf([{
      file: 'case-0.spec.ts',
      tests: [{ results: [{ status: 'failed', duration: 1, errors: [{ stack: 'at line 9' }] }] }],
    }]))

    expect(parsed.specs[0]).toMatchObject({
      failure: 'the case failed without reporting why',
      stack: 'at line 9',
    })
  })

  it('reads a spec the report listed with no attempt at all', () => {
    const parsed = parseReport(reportOf([{ file: 'case-0.spec.ts', tests: [] }]))

    expect(parsed.specs[0]).toMatchObject({ status: 'error', durationMs: 0 })
  })
})
