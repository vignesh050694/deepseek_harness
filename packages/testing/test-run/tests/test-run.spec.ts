import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StoredTestRun, TestRun } from '../src/index.ts'

/** The stored screenshot shape, whose branded id a fixture has to spell. */
type StoredScreenshot = StoredTestRun['results'][number]['evidence']['screenshots'][number]
import {
  BASE_CONFIG,
  StubGenerator,
  StubRunner,
  agentFor,
  resultFor,
  sessionFixture,
  setupHarness,
  written,
  type TestHarness,
} from './harness.ts'

let harness: TestHarness | undefined

afterEach(async () => {
  await harness?.dispose()
  harness = undefined
})

/** Compose a harness with one generator and one frontend runner already registered. */
async function ready(
  overrides: Parameters<typeof setupHarness>[0] = {},
  options: Parameters<typeof setupHarness>[1] = {},
): Promise<{
  harness: TestHarness
  generator: StubGenerator
  runner: StubRunner
  session: ReturnType<typeof sessionFixture>
}> {
  const built = await setupHarness(overrides, options)
  harness = built
  const generator = new StubGenerator()
  const runner = new StubRunner('frontend')
  built.service.registerGenerator(generator)
  built.service.registerRunner(runner)
  const session = sessionFixture('session-under-test')
  built.seed(session)
  return { harness: built, generator, runner, session }
}

describe('generating a suite', () => {
  it('stores the generated cases as the session suite', async () => {
    const { harness: h, generator, session } = await ready()
    generator.cases = [written({ name: 'first' }), written({ name: 'second' })]

    const generated = await h.service.generate(agentFor(session.id), { acceptanceCriteria: 'Scenario 1' })

    expect(generated.ok).toBe(true)
    if (!generated.ok) return
    expect(generated.value.cases.map(one => one.name)).toEqual(['first', 'second'])
    expect(generated.value.cases.every(one => one.origin === 'generated')).toBe(true)
    expect(generated.value.generator).toBe('test')
    expect(generator.requests[0]?.acceptanceCriteria).toBe('Scenario 1')
  })

  it('hands the generator only the kinds a runner can execute', async () => {
    const { harness: h, generator, session } = await ready()

    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })

    expect(generator.requests[0]?.kinds).toEqual(['frontend'])
  })

  it('drops a written case whose kind no runner executes', async () => {
    const { harness: h, generator, session } = await ready()
    generator.cases = [written({ name: 'ui' }), written({ name: 'api', kind: 'backend' })]

    const generated = await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })

    expect(generated.ok).toBe(true)
    if (!generated.ok) return
    expect(generated.value.cases.map(one => one.name)).toEqual(['ui'])
  })

  it('keeps no more cases than the configured bound', async () => {
    const { harness: h, generator, session } = await ready({ maxCases: 2 })
    generator.cases = [written({ name: 'a' }), written({ name: 'b' }), written({ name: 'c' })]

    const generated = await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })

    expect(generated.ok).toBe(true)
    if (!generated.ok) return
    expect(generated.value.cases.map(one => one.name)).toEqual(['a', 'b'])
  })

  it('replaces the suite a previous generation stored', async () => {
    const { harness: h, generator, session } = await ready()
    generator.cases = [written({ name: 'old' })]
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    generator.cases = [written({ name: 'new' })]

    const regenerated = await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })

    expect(regenerated.ok).toBe(true)
    if (!regenerated.ok) return
    expect(regenerated.value.cases.map(one => one.name)).toEqual(['new'])
  })

  it('refuses a session whose changes are empty', async () => {
    const { harness: h, session } = await ready()
    h.changeset.bySession.delete(session.id)

    const generated = await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })

    expect(generated).toMatchObject({ ok: false, error: { code: 'nothing-to-test' } })
  })

  it('refuses when the configured generator is not registered', async () => {
    const { harness: h, session } = await ready({ generator: 'absent' })

    const generated = await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })

    expect(generated).toMatchObject({ ok: false, error: { code: 'no-generator', generator: 'absent' } })
  })

  it('refuses while a second generation for the same session is under way', async () => {
    const { harness: h, generator, session } = await ready()
    generator.delayMs = 50
    const first = h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    await generator.entered

    const second = await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })

    expect(second).toMatchObject({ ok: false, error: { code: 'already-running', runId: null } })
    await first
  })
})

describe('reading evidence', () => {
  it('answers a screenshot a run of this Session recorded', async () => {
    const { harness: h, generator, runner, session } = await ready()
    generator.cases = [written({ name: 'first' })]
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    runner.answer = cases => [resultFor(cases[0]!, {
      evidence: {
        screenshots: [{
          attachmentId: 'sha256:abc' as StoredScreenshot['attachmentId'],
          mediaType: 'image/png',
          bytes: 3,
          width: 8,
          height: 6,
        }],
        exchanges: [],
        logs: '',
        stack: null,
        browser: null,
      },
    })]
    await h.service.run(agentFor(session.id))
    h.attachments.images.set('sha256:abc', new Uint8Array([1, 2, 3]))

    const read = await h.service.screenshot(agentFor(session.id), { attachmentId: 'sha256:abc' })

    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.value).toEqual({ mediaType: 'image/png', data: 'AQID' })
  })

  it('refuses an attachment no run of this Session recorded', async () => {
    const { harness: h, generator, runner, session } = await ready()
    generator.cases = [written({ name: 'first' })]
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    runner.answer = cases => [resultFor(cases[0]!, {
      evidence: {
        screenshots: [{
          attachmentId: 'sha256:mine' as StoredScreenshot['attachmentId'],
          mediaType: 'image/png',
          bytes: 1,
          width: 8,
          height: 6,
        }],
        exchanges: [],
        logs: '',
        stack: null,
        browser: null,
      },
    })]
    await h.service.run(agentFor(session.id))
    h.attachments.images.set('sha256:elsewhere', new Uint8Array([9]))

    const read = await h.service.screenshot(agentFor(session.id), { attachmentId: 'sha256:elsewhere' })

    expect(read.ok).toBe(false)
    if (read.ok) return
    expect(read.error).toEqual({
      code: 'evidence-not-found',
      sessionId: session.id,
      attachmentId: 'sha256:elsewhere',
    })
  })

  it('refuses evidence for a Session that has never stored anything', async () => {
    const { harness: h, session } = await ready()

    const read = await h.service.screenshot(agentFor(session.id), { attachmentId: 'sha256:abc' })

    expect(read.ok).toBe(false)
    if (read.ok) return
    expect(read.error.code).toBe('evidence-not-found')
  })

  it('refuses evidence for a Session with no log at all', async () => {
    const { harness: h } = await ready()

    const read = await h.service.screenshot(agentFor(sessionFixture('absent').id), { attachmentId: 'x' })

    expect(read.ok).toBe(false)
    if (read.ok) return
    expect(read.error.code).toBe('session-not-found')
  })

  it('keeps the display name a runner recorded on the reference it reads back', async () => {
    const { harness: h, generator, runner, session } = await ready()
    generator.cases = [written({ name: 'first' })]
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    runner.answer = cases => [resultFor(cases[0]!, {
      evidence: {
        screenshots: [{
          attachmentId: 'sha256:named' as StoredScreenshot['attachmentId'],
          mediaType: 'image/png',
          bytes: 1,
          width: 8,
          height: 6,
          name: 'screenshot',
        }],
        exchanges: [],
        logs: '',
        stack: null,
        browser: null,
      },
    })]
    await h.service.run(agentFor(session.id))
    h.attachments.images.set('sha256:named', new Uint8Array([7]))

    const read = await h.service.screenshot(agentFor(session.id), { attachmentId: 'sha256:named' })

    expect(read.ok).toBe(true)
  })
})

describe('executing a suite', () => {
  it('records one result per case, in suite order, and derives a passing outcome', async () => {
    const { harness: h, generator, session } = await ready()
    generator.cases = [written({ name: 'first' }), written({ name: 'second' })]
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })

    const executed = await h.service.run(agentFor(session.id))

    expect(executed.ok).toBe(true)
    if (!executed.ok) return
    expect(executed.value.status).toBe('completed')
    expect(executed.value.outcome).toBe('passed')
    expect(executed.value.results.map(one => one.name)).toEqual(['first', 'second'])
    expect(executed.value.summary).toMatchObject({ total: 2, byStatus: { passed: 2, failed: 0 } })
  })

  it('hands the runner the file policy resolved from the tested Session', async () => {
    const { harness: h, generator, runner, session } = await ready({}, { sandboxPolicy: true })
    generator.cases = [written({ name: 'first' })]
    await h.service.generate(agentFor(session.id, session), { acceptanceCriteria: null })

    await h.service.run(agentFor(session.id, session))

    expect(h.policy?.requests.at(-1)?.session?.id).toBe(session.id)
    expect(runner.requests[0]?.sandboxPolicy).toEqual({
      mode: 'workspace-write',
      workspaceRoot: session.header.cwd,
    })
  })

  it('hands the runner the run budget so an executor default cannot cap the suite', async () => {
    const { harness: h, generator, runner, session } = await ready({ runTimeoutMs: 90_000 })
    generator.cases = [written({ name: 'first' })]
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })

    await h.service.run(agentFor(session.id))

    expect(runner.requests[0]?.timeoutMs).toBe(90_000)
  })

  it('hands the runner no policy when the composition mounts no policy owner', async () => {
    const { harness: h, generator, runner, session } = await ready()
    generator.cases = [written({ name: 'first' })]
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })

    await h.service.run(agentFor(session.id))

    expect(runner.requests[0]?.sandboxPolicy).toBeUndefined()
  })

  it('derives a failing outcome from a single failed case', async () => {
    const { harness: h, generator, runner, session } = await ready()
    generator.cases = [written({ name: 'first' }), written({ name: 'second' })]
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    runner.answer = cases => [
      resultFor(cases[0]!),
      resultFor(cases[1]!, { status: 'failed', failure: 'expected 200, got 500' }),
    ]

    const executed = await h.service.run(agentFor(session.id))

    expect(executed.ok).toBe(true)
    if (!executed.ok) return
    expect(executed.value.outcome).toBe('failed')
    expect(executed.value.results[1]?.failure).toBe('expected 200, got 500')
  })

  it('records a case whose kind lost its runner as an error naming the gap', async () => {
    const { harness: h, generator, session } = await ready()
    const backendRunner = new StubRunner('backend')
    const disposeBackend = h.service.registerRunner(backendRunner)
    generator.cases = [written({ name: 'api', kind: 'backend' })]
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    disposeBackend()

    const executed = await h.service.run(agentFor(session.id))

    expect(executed.ok).toBe(true)
    if (!executed.ok) return
    expect(executed.value.outcome).toBe('failed')
    expect(executed.value.results[0]).toMatchObject({
      status: 'error',
      failure: 'no runner is registered for backend tests',
    })
  })

  it('records a runner fault on the run rather than raising it to the caller', async () => {
    const { harness: h, runner, session } = await ready()
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    runner.failure = new Error('playwright is not installed')

    const executed = await h.service.run(agentFor(session.id))

    expect(executed).toMatchObject({
      ok: true,
      value: { status: 'failed', outcome: null, failure: 'playwright is not installed' },
    })
  })

  it('records a run that outlived its deadline as a timeout', async () => {
    const { harness: h, runner, session } = await ready({ runTimeoutMs: 20 })
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    runner.delayMs = 200

    const executed = await h.service.run(agentFor(session.id))

    expect(executed).toMatchObject({ ok: true, value: { status: 'timeout', outcome: null } })
    if (!executed.ok) return
    expect(executed.value.failure).toContain('20ms deadline')
  })

  it('publishes the run as in-progress before the runner answers, then drops its progress', async () => {
    const { harness: h, runner, session } = await ready()
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    runner.delayMs = 50
    const pending = h.service.run(agentFor(session.id))
    await runner.entered

    const midRun = await h.service.list({ sessionId: session.id })
    expect(midRun.ok).toBe(true)
    if (!midRun.ok) return
    expect(midRun.value.runs[0]).toMatchObject({ status: 'in-progress', endedAt: null })
    expect(midRun.value.runs[0]?.progress).toMatchObject({ stage: 'preparing', total: 1 })

    await pending
    const settled = await h.service.list({ sessionId: session.id })
    expect(settled.ok).toBe(true)
    if (!settled.ok) return
    expect(settled.value.runs[0]?.progress).toBeNull()
  })

  it('emits the settled run once its record is durable', async () => {
    const { harness: h, session } = await ready()
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    const settled: TestRun[] = []
    h.ctx.on('test-run/settled', (run) => { settled.push(run) })

    await h.service.run(agentFor(session.id))

    expect(settled).toHaveLength(1)
    expect(settled[0]?.status).toBe('completed')
  })

  it('refuses a session whose suite is empty', async () => {
    const { harness: h, session } = await ready()

    const executed = await h.service.run(agentFor(session.id))

    expect(executed).toMatchObject({ ok: false, error: { code: 'no-cases' } })
  })

  it('refuses a session whose log records no working directory', async () => {
    const { harness: h } = await ready()
    const rootless = sessionFixture('session-without-cwd', { cwd: null })
    h.seed(rootless)
    await h.service.generate(agentFor(rootless.id), { acceptanceCriteria: null })

    const executed = await h.service.run(agentFor(rootless.id))

    expect(executed).toMatchObject({ ok: false, error: { code: 'no-workspace' } })
  })

  it('refuses a second run while one is under way', async () => {
    const { harness: h, runner, session } = await ready()
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    runner.delayMs = 50
    const first = h.service.run(agentFor(session.id))
    await runner.entered

    const second = await h.service.run(agentFor(session.id))

    // The refusal names no run: the caller is racing an operation this process
    // holds, which it can watch through the run the first call returns.
    expect(second).toMatchObject({ ok: false, error: { code: 'already-running', runId: null } })
    await first
  })

  it('refuses a run for a session an exited host left mid-execution, naming that run', async () => {
    const { harness: h, session } = await ready()
    await h.seedRunning(session, 'orphaned-run')

    const executed = await h.service.run(agentFor(session.id))

    expect(executed).toMatchObject({
      ok: false,
      error: { code: 'already-running', runId: 'orphaned-run' },
    })
  })

  it('refuses a generation for a session an exited host left mid-execution', async () => {
    const { harness: h, session } = await ready()
    await h.seedRunning(session, 'orphaned-run')

    const generated = await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })

    expect(generated).toMatchObject({
      ok: false,
      error: { code: 'already-running', runId: 'orphaned-run' },
    })
  })

  it('keeps no more runs than the configured bound, newest first', async () => {
    const { harness: h, session } = await ready({ retainRuns: 2 })
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    await h.service.run(agentFor(session.id))
    await h.service.run(agentFor(session.id))
    const third = await h.service.run(agentFor(session.id))

    const listed = await h.service.list({ sessionId: session.id })

    expect(listed.ok).toBe(true)
    if (!listed.ok || !third.ok) return
    expect(listed.value.runs).toHaveLength(2)
    expect(listed.value.runs[0]?.runId).toBe(third.value.runId)
  })
})

describe('holding the tested application up', () => {
  it('asks the lifecycle owner for every address the environment names, then releases it', async () => {
    const { harness: h, generator, session } = await ready({}, { testTarget: true })
    generator.cases = [written({ name: 'first' })]
    await h.service.generate(agentFor(session.id, session), { acceptanceCriteria: null })

    const executed = await h.service.run(agentFor(session.id, session))

    expect(executed.ok).toBe(true)
    expect(h.testTarget?.requests).toHaveLength(1)
    expect(h.testTarget?.requests[0]).toMatchObject({
      sessionId: session.id,
      cwd: session.header.cwd,
      addresses: [
        { role: 'app', url: 'http://localhost:3000' },
        { role: 'api', url: 'http://localhost:8000' },
      ],
    })
    expect(h.testTarget?.released).toEqual([0])
  })

  it('asks for no API address when the project has no backend', async () => {
    const { harness: h, generator, session } = await ready(
      { environment: { ...BASE_CONFIG.environment, apiBaseUrl: '' } },
      { testTarget: true },
    )
    generator.cases = [written({ name: 'first' })]
    await h.service.generate(agentFor(session.id, session), { acceptanceCriteria: null })

    await h.service.run(agentFor(session.id, session))

    expect(h.testTarget?.requests[0]?.addresses).toEqual([{ role: 'app', url: 'http://localhost:3000' }])
  })

  it('hands the lifecycle owner the file policy the runner also receives', async () => {
    const { harness: h, generator, session } = await ready({}, { testTarget: true, sandboxPolicy: true })
    generator.cases = [written({ name: 'first' })]
    await h.service.generate(agentFor(session.id, session), { acceptanceCriteria: null })

    await h.service.run(agentFor(session.id, session))

    expect(h.testTarget?.requests[0]?.sandboxPolicy).toEqual({
      mode: 'workspace-write',
      workspaceRoot: session.header.cwd,
    })
  })

  it('reports what the start is doing as the run\'s own progress', async () => {
    const { harness: h, generator, session } = await ready({}, { testTarget: true })
    generator.cases = [written({ name: 'first' })]
    await h.service.generate(agentFor(session.id, session), { acceptanceCriteria: null })
    let open: () => void = () => {}
    h.testTarget!.gate = new Promise<void>((resolve) => { open = resolve })

    const executing = h.service.run(agentFor(session.id, session))
    await vi.waitFor(() => { expect(h.testTarget?.requests).toHaveLength(1) })
    h.testTarget?.requests[0]?.report('Starting the application at http://localhost:3000…')
    const listed = await h.service.list({ sessionId: session.id })
    open()
    await executing

    expect(listed.ok).toBe(true)
    if (!listed.ok) return
    expect(listed.value.runs[0]?.progress).toMatchObject({
      stage: 'preparing',
      detail: 'Starting the application at http://localhost:3000…',
      completed: 0,
      total: 1,
    })
  })

  it('records the run as failed when the application never came up, and runs nothing', async () => {
    const { harness: h, generator, runner, session } = await ready({}, { testTarget: true })
    generator.cases = [written({ name: 'first' })]
    await h.service.generate(agentFor(session.id, session), { acceptanceCriteria: null })
    h.testTarget!.failure = new Error('test-target: the application at http://localhost:3000 did not answer')

    const executed = await h.service.run(agentFor(session.id, session))

    expect(executed.ok).toBe(true)
    if (!executed.ok) return
    expect(executed.value.status).toBe('failed')
    expect(executed.value.failure).toBe(
      'test-target: the application at http://localhost:3000 did not answer',
    )
    expect(runner.requests).toEqual([])
    expect(h.testTarget?.released).toEqual([])
  })

  it('runs against whatever is already listening when no lifecycle owner is mounted', async () => {
    const { harness: h, generator, runner, session } = await ready()
    generator.cases = [written({ name: 'first' })]
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })

    const executed = await h.service.run(agentFor(session.id))

    expect(executed.ok).toBe(true)
    expect(runner.requests).toHaveLength(1)
  })
})

describe('reading a session', () => {
  it('reports an empty suite for a session nothing has generated for', async () => {
    const { harness: h, session } = await ready()

    const listed = await h.service.list({ sessionId: session.id })

    expect(listed).toMatchObject({
      ok: true,
      value: { cases: [], runs: [], generatedAt: null, generator: null },
    })
  })

  it('refuses a session with no live or persisted log', async () => {
    const { harness: h } = await ready()

    const listed = await h.service.list({ sessionId: sessionFixture('absent').id })

    expect(listed).toMatchObject({ ok: false, error: { code: 'session-not-found' } })
  })

  it('hides a row left by a session id whose lifecycle differs', async () => {
    const { harness: h, session } = await ready()
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    const reused = sessionFixture(session.id, { createdAt: 1_800_000_000_000 })
    h.seed(reused)

    const listed = await h.service.list({ sessionId: session.id })

    expect(listed).toMatchObject({ ok: true, value: { cases: [], runs: [] } })
  })
})

describe('registering providers', () => {
  it('refuses a second generator under one name', async () => {
    const { harness: h } = await ready()

    expect(() => h.service.registerGenerator(new StubGenerator())).toThrow(/already registered/)
  })

  it('refuses a second runner for one kind', async () => {
    const { harness: h } = await ready()

    expect(() => h.service.registerRunner(new StubRunner('frontend'))).toThrow(/already executed by/)
  })

  it('refuses to generate or run with no runner registered', async () => {
    const built = await setupHarness()
    harness = built
    built.service.registerGenerator(new StubGenerator())
    const session = sessionFixture('runnerless')
    built.seed(session)

    expect(await built.service.generate(agentFor(session.id), { acceptanceCriteria: null }))
      .toMatchObject({ ok: false, error: { code: 'no-runner' } })
    expect(await built.service.run(agentFor(session.id)))
      .toMatchObject({ ok: false, error: { code: 'no-runner' } })
  })
})
