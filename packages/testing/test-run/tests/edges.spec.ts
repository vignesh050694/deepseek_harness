/**
 * The service's lifecycle and resolution edges: how it identifies a Session
 * that is live rather than merely persisted, what it does when its own
 * dependencies fail, how the user's settings section reaches a run, and how it
 * behaves once the plugin is going away.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { SettingsProvider } from '@deepseek-ai/dsh-settings'
import type { SettingsNamespace } from '@deepseek-ai/dsh-settings'
import TestRunService, { TEST_SETTINGS_NAMESPACE } from '../src/index.ts'
import type { TestCase, TestCaseResult, TestProviderProgress } from '../src/index.ts'
import {
  BASE_CONFIG,
  StubGenerator,
  StubRunner,
  agentFor,
  changesetWith,
  resultFor,
  sessionFixture,
  setupHarness,
  written,
  type TestHarness,
} from './harness.ts'

/** The smallest real settings provider: one in-memory document, always writable. */
class MemorySettings extends SettingsProvider {
  doc: Record<string, unknown> = {}

  get writable(): boolean {
    return true
  }

  protected load(): Promise<Record<string, unknown>> {
    return Promise.resolve(structuredClone(this.doc))
  }

  protected persist(ns: SettingsNamespace, section: Record<string, unknown>): Promise<void> {
    this.doc = { ...this.doc, [ns]: structuredClone(section) }
    return Promise.resolve()
  }
}

let harness: TestHarness | undefined

afterEach(async () => {
  await harness?.dispose()
  harness = undefined
})

/** Compose a harness with one generator and one frontend runner registered. */
async function ready(): Promise<{
  harness: TestHarness
  generator: StubGenerator
  runner: StubRunner
  session: ReturnType<typeof sessionFixture>
}> {
  const built = await setupHarness()
  harness = built
  const generator = new StubGenerator()
  const runner = new StubRunner('frontend')
  built.service.registerGenerator(generator)
  built.service.registerRunner(runner)
  const session = sessionFixture('edge-session')
  built.seed(session)
  return { harness: built, generator, runner, session }
}

describe('composition validation', () => {
  it('fails loud when a read reaches the service before its durable domain opens', async () => {
    const ctx = new Context()
    try {
      const service = new TestRunService(ctx, BASE_CONFIG)
      // The constructor registers the settings section, which starts this
      // context. Awaiting one ordinary plugin on it joins that startup, so the
      // disposal below tears down a context that finished coming up.
      await ctx.plugin(() => {})
      expect(() => (service as unknown as { requireTable(): unknown }).requireTable())
        .toThrow(/durable domain is not initialized/)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('reports the composed environment when no settings document overrides it', async () => {
    const { harness: h } = await ready()
    expect(h.service.environment.appUrl).toBe('http://localhost:3000')
  })
})

describe('the tests settings section', () => {
  it('resolves the user layer over the composition entry', async () => {
    const built = await setupHarness()
    harness = built
    await built.ctx.plugin(MemorySettings)

    await built.ctx.settings.update(TEST_SETTINGS_NAMESPACE, { appUrl: 'http://staging:8080' })

    expect(built.service.environment.appUrl).toBe('http://staging:8080')
  })

  it('falls back to the composed entry when the settings provider detaches', async () => {
    const built = await setupHarness()
    harness = built
    const fiber = await built.ctx.plugin(MemorySettings)
    await built.ctx.settings.update(TEST_SETTINGS_NAMESPACE, { appUrl: 'http://staging:8080' })
    expect(built.service.environment.appUrl).toBe('http://staging:8080')

    await fiber.dispose()

    expect(built.service.environment.appUrl).toBe('http://localhost:3000')
  })
})

describe('identifying the tested session', () => {
  it('resolves a live Session directly, without consulting the durable catalog', async () => {
    const { harness: h } = await ready()
    const live = h.ctx.sessions.create(SessionId('live-session'))
    h.changeset.bySession.set(live.id, changesetWith(live.id))

    const generated = await h.service.generate(agentFor(live.id), { acceptanceCriteria: null })

    expect(generated.ok).toBe(true)
  })

  it('resolves a Session that becomes live while the catalog is being read', async () => {
    const { harness: h } = await ready()
    const id = SessionId('late-session')
    h.persistence.onListSnapshots = () => {
      h.persistence.onListSnapshots = undefined
      h.ctx.sessions.create(id)
    }

    const listed = await h.service.list({ sessionId: id })

    expect(listed.ok && listed.value.cases).toEqual([])
  })

  it('reports session-not-found from run for a session with no log at all', async () => {
    const { harness: h } = await ready()

    const executed = await h.service.run(agentFor(SessionId('never-existed')))

    expect(executed).toMatchObject({ ok: false, error: { code: 'session-not-found' } })
  })

  it('reports session-not-found from generate for a session with no log at all', async () => {
    const { harness: h } = await ready()

    const generated = await h.service.generate(
      agentFor(SessionId('never-existed')),
      { acceptanceCriteria: null },
    )

    expect(generated).toMatchObject({ ok: false, error: { code: 'session-not-found' } })
  })

  it('reports session-not-found when the changeset service cannot read the session', async () => {
    const { harness: h, session } = await ready()
    h.changeset.missing = true

    const generated = await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })

    expect(generated).toMatchObject({ ok: false, error: { code: 'session-not-found' } })
  })
})

describe('what a generation covers', () => {
  it('covers a session whose operations are all attributed to a message', async () => {
    const { harness: h, session } = await ready()
    const attributed = changesetWith(session.id)
    h.changeset.bySession.set(session.id, {
      ...attributed,
      changesByMessage: [{ messageId: 'm1' as never, operations: attributed.unattributed }],
      unattributed: [],
    })

    const generated = await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })

    expect(generated.ok).toBe(true)
  })
})

describe('serializing one session\'s mutations', () => {
  /** The private queue every durable write goes through; nothing outside may enqueue. */
  function queueOf(harnessed: TestHarness): {
    enqueue<T>(id: unknown, operation: () => Promise<T>): Promise<T>
  } {
    return harnessed.service as unknown as {
      enqueue<T>(id: unknown, operation: () => Promise<T>): Promise<T>
    }
  }

  it('reports a failed mutation to its caller without stranding the queue', async () => {
    const { harness: h, session } = await ready()
    const queue = queueOf(h)

    await expect(queue.enqueue(session.id, () => Promise.reject(new Error('boom'))))
      .rejects.toThrow('boom')

    // The next operation still runs, which is what says the failure did not
    // leave a permanently unresolved tail behind it.
    await expect(queue.enqueue(session.id, () => Promise.resolve('after'))).resolves.toBe('after')
  })

  it('runs a second mutation behind the first and keeps only the newest tail', async () => {
    const { harness: h, session } = await ready()
    const queue = queueOf(h)
    const order: string[] = []
    let releaseFirst!: () => void
    const gate = new Promise<void>((resolve) => { releaseFirst = resolve })
    const first = queue.enqueue(session.id, async () => {
      await gate
      order.push('first')
    })
    const second = queue.enqueue(session.id, () => {
      order.push('second')
      return Promise.resolve()
    })

    releaseFirst()
    await Promise.all([first, second])

    expect(order).toEqual(['first', 'second'])
  })
})

describe('what a runner fails to answer', () => {
  it('records a case the runner returned no result for', async () => {
    const { harness: h, session, generator, runner } = await ready()
    generator.cases = [written({ name: 'first' }), written({ name: 'second' })]
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    runner.answer = (cases: readonly TestCase[]): TestCaseResult[] => [resultFor(cases[0]!)]

    const executed = await h.service.run(agentFor(session.id))

    expect(executed.ok).toBe(true)
    if (!executed.ok) return
    expect(executed.value.results[1]).toMatchObject({
      status: 'error',
      failure: 'the frontend runner returned no result for this case',
    })
  })

  it('records a runner that threw a value that is not an Error', async () => {
    const { harness: h, session, runner } = await ready()
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    runner.failure = 'playwright exploded' as unknown as Error

    const executed = await h.service.run(agentFor(session.id))

    expect(executed).toMatchObject({
      ok: true,
      value: { status: 'failed', failure: 'playwright exploded' },
    })
  })

  it('gives a runner that failed without saying why a failure a reader can read', async () => {
    const { harness: h, session, runner } = await ready()
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    runner.failure = new Error('')

    const executed = await h.service.run(agentFor(session.id))

    expect(executed).toMatchObject({ ok: true, value: { status: 'failed', failure: 'the run failed' } })
  })
})

describe('provider registration', () => {
  it('withdraws a generator when its registration is disposed', async () => {
    const built = await setupHarness()
    harness = built
    built.service.registerRunner(new StubRunner('frontend'))
    const dispose = built.service.registerGenerator(new StubGenerator())
    const session = sessionFixture('withdrawn')
    built.seed(session)

    dispose()

    expect(await built.service.generate(agentFor(session.id), { acceptanceCriteria: null }))
      .toMatchObject({ ok: false, error: { code: 'no-generator' } })
  })

  it('leaves a re-registered generator alone when the superseded disposer runs', async () => {
    const built = await setupHarness()
    harness = built
    built.service.registerRunner(new StubRunner('frontend'))
    const superseded = built.service.registerGenerator(new StubGenerator())
    superseded()
    const replacement = new StubGenerator()
    built.service.registerGenerator(replacement)
    const session = sessionFixture('re-registered')
    built.seed(session)

    superseded()

    expect(await built.service.generate(agentFor(session.id), { acceptanceCriteria: null }))
      .toMatchObject({ ok: true })
    expect(replacement.requests).toHaveLength(1)
  })

  it('leaves a re-registered runner alone when the superseded disposer runs', async () => {
    const built = await setupHarness()
    harness = built
    built.service.registerGenerator(new StubGenerator())
    const superseded = built.service.registerRunner(new StubRunner('frontend'))
    superseded()
    const replacement = new StubRunner('frontend')
    built.service.registerRunner(replacement)
    const session = sessionFixture('runner-re-registered')
    built.seed(session)
    await built.service.generate(agentFor(session.id), { acceptanceCriteria: null })

    superseded()
    await built.service.run(agentFor(session.id))

    expect(replacement.requests).toHaveLength(1)
  })
})

describe('what a run stores', () => {
  it('stores the evidence a runner captured, including a named screenshot', async () => {
    const { harness: h, session, runner } = await ready()
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    runner.answer = (cases: readonly TestCase[]): TestCaseResult[] => [resultFor(cases[0]!, {
      status: 'failed',
      failure: 'expected visible',
      evidence: {
        screenshots: [
          {
            attachmentId: 'sha256:1' as never,
            mediaType: 'image/png',
            bytes: 3,
            width: 800,
            height: 600,
            name: 'final-state.png',
          },
          {
            attachmentId: 'sha256:2' as never,
            mediaType: 'image/png',
            bytes: 4,
            width: 10,
            height: 10,
          },
        ],
        exchanges: [{
          method: 'POST',
          url: '/api/login',
          status: 401,
          requestBody: '{"user":"a"}',
          responseBody: '{"error":"invalid"}',
        }],
        logs: 'console output',
        stack: 'at line 3',
        browser: { name: 'chromium', version: '129', viewportWidth: 1280, viewportHeight: 720 },
      },
    })]

    const executed = await h.service.run(agentFor(session.id))

    expect(executed.ok).toBe(true)
    if (!executed.ok) return
    const evidence = executed.value.results[0]?.evidence
    expect(evidence?.screenshots[0]?.name).toBe('final-state.png')
    expect(Object.hasOwn(evidence?.screenshots[1] ?? {}, 'name')).toBe(false)
    expect(evidence?.exchanges[0]?.status).toBe(401)
    expect(evidence?.browser?.version).toBe('129')
    expect(evidence?.stack).toBe('at line 3')
  })

  it('carries the runner\'s progress reports onto the run under way', async () => {
    const { harness: h, session, runner } = await ready()
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    runner.delayMs = 30
    runner.answer = (cases: readonly TestCase[]): TestCaseResult[] => cases.map(one => resultFor(one))
    const reporting = new Promise<void>((resolve) => {
      runner.entered.then(() => {
        const request = runner.requests[0]
        request?.report({ stage: 'running', detail: 'case-0.spec.ts', completed: 0, total: 1 })
        resolve()
      }, () => { resolve() })
    })

    const pending = h.service.run(agentFor(session.id))
    await reporting
    const midRun = await h.service.list({ sessionId: session.id })
    const observed: TestProviderProgress | undefined = midRun.ok
      ? midRun.value.runs[0]?.progress ?? undefined
      : undefined
    await pending

    expect(observed).toMatchObject({ stage: 'running', detail: 'case-0.spec.ts', total: 1 })
  })

  it('ignores a progress report that arrives after the run settled', async () => {
    const { harness: h, session, runner } = await ready()
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    await h.service.run(agentFor(session.id))

    const request = runner.requests[0]
    expect(request).toBeDefined()
    request?.report({ stage: 'collecting', detail: null, completed: 1, total: 1 })

    const listed = await h.service.list({ sessionId: session.id })
    expect(listed.ok && listed.value.runs[0]?.progress).toBeNull()
  })
})

describe('going away', () => {
  it('refuses a queued mutation once the service stops admitting them', async () => {
    const { harness: h, session } = await ready()
    await h.service.generate(agentFor(session.id), { acceptanceCriteria: null })
    // The disposer closes admission and then awaits the operations already in
    // flight, so the refusal is only observable from inside that window. The
    // queue is private because nothing outside the service may enqueue work.
    const queue = h.service as unknown as {
      enqueue<T>(id: unknown, operation: () => Promise<T>): Promise<T>
    }

    await h.disposeService()

    await expect(queue.enqueue(session.id, () => Promise.resolve(1)))
      .rejects.toThrow(/service is disposing/)
  })
})
