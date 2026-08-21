import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import TestTargetService from '../src/index.ts'
import { answers } from '../src/probe.ts'
import type {
  Config,
  StartedTestService,
  TestTargetAddress,
  TestTargetProvider,
  TestTargetRequest,
  TestTargetStartRequest,
} from '../src/index.ts'

const SESSION = 'session-a' as SessionId
const APP: TestTargetAddress = { role: 'app', url: 'http://localhost:3000' }
const API: TestTargetAddress = { role: 'api', url: 'http://localhost:8000' }

const POLICY: Config = { probeTimeoutMs: 50, probeIntervalMs: 1, readinessTimeoutMs: 200 }

/** Answers the addresses a test declares alive, and nothing else. */
function servingOnly(alive: Set<string>): typeof fetch {
  return ((input: string) =>
    alive.has(input)
      ? Promise.resolve(new Response('ok'))
      : Promise.reject(new Error(`connect ECONNREFUSED ${input}`))) as unknown as typeof fetch
}

/** A started service a test drives directly. */
class FakeService implements StartedTestService {
  failed = false
  stops = 0
  printed = 'listening'

  constructor(readonly description = 'the dev server', readonly command = 'npm run dev') {}

  output(): string {
    return this.printed
  }

  stop(): Promise<void> {
    this.stops += 1
    return Promise.resolve()
  }
}

/** A provider that hands back exactly the services a test gave it. */
class FakeProvider implements TestTargetProvider {
  readonly requests: TestTargetStartRequest[] = []
  failure: unknown
  services: StartedTestService[] = []

  constructor(readonly name = 'fake') {}

  async start(request: TestTargetStartRequest): Promise<{ services: readonly StartedTestService[] }> {
    this.requests.push(request)
    await Promise.resolve()
    if (this.failure !== undefined) throw this.failure
    return { services: this.services }
  }
}

/** One `ensure` request, defaulting what a test does not exercise. */
function request(overrides: Partial<TestTargetRequest> = {}): TestTargetRequest {
  return {
    sessionId: SESSION,
    cwd: '/workspace',
    addresses: [APP],
    sandboxPolicy: undefined,
    signal: new AbortController().signal,
    report: () => {},
    ...overrides,
  }
}

describe('probe', () => {
  const original = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = original
  })

  it('reports an address that answers, whatever it answers with', async () => {
    globalThis.fetch = () => Promise.resolve(new Response('gone', { status: 404 }))
    expect(await answers(APP.url, 50, new AbortController().signal)).toBe(true)
  })

  it('reports an address that refuses the connection', async () => {
    globalThis.fetch = servingOnly(new Set())
    expect(await answers(APP.url, 50, new AbortController().signal)).toBe(false)
  })

  it('reports an address whose body broke mid-read', async () => {
    globalThis.fetch = (() => Promise.resolve({
      arrayBuffer: () => Promise.reject(new Error('socket hang up')),
    })) as unknown as typeof fetch
    expect(await answers(APP.url, 50, new AbortController().signal)).toBe(false)
  })
})

describe('test-target', () => {
  let ctx: Context
  let service: TestTargetService
  const original = globalThis.fetch

  beforeEach(() => {
    ctx = new Context()
    service = new TestTargetService(ctx, POLICY)
  })

  afterEach(() => {
    globalThis.fetch = original
  })

  it('starts nothing and stops nothing when every address already answers', async () => {
    globalThis.fetch = servingOnly(new Set([APP.url, API.url]))
    const provider = new FakeProvider()
    service.registerProvider(provider)

    const lease = await service.ensure(request({ addresses: [APP, API] }))

    expect(lease.alreadyServing).toEqual([APP, API])
    expect(lease.started).toEqual([])
    expect(provider.requests).toEqual([])
    await expect(lease.release()).resolves.toBeUndefined()
  })

  it('refuses a run whose application is down with nothing registered to start it', async () => {
    globalThis.fetch = servingOnly(new Set())

    await expect(service.ensure(request({ addresses: [APP, API] }))).rejects.toThrow(
      /the application at http:\/\/localhost:3000 and the API at http:\/\/localhost:8000 is not answering/,
    )
  })

  it('asks the provider for only the addresses that are down', async () => {
    const alive = new Set([API.url])
    globalThis.fetch = servingOnly(alive)
    const provider = new FakeProvider()
    const started = new FakeService()
    provider.services = [started]
    service.registerProvider(provider)
    const reported: string[] = []

    const pending = service.ensure(request({ addresses: [API, APP], report: (line) => { reported.push(line) } }))
    await vi.waitFor(() => { expect(provider.requests).toHaveLength(1) })
    alive.add(APP.url)
    const lease = await pending

    expect(provider.requests[0]?.addresses).toEqual([APP])
    expect(lease.alreadyServing).toEqual([API])
    expect(lease.started).toEqual([started])
    expect(reported[0]).toBe('Starting the application at http://localhost:3000…')
    expect(reported).toContain('Waiting for the application at http://localhost:3000…')
  })

  it('stops what it started exactly once however often the lease is released', async () => {
    const alive = new Set<string>()
    globalThis.fetch = servingOnly(alive)
    const provider = new FakeProvider()
    const started = new FakeService()
    provider.services = [started]
    service.registerProvider(provider)

    const pending = service.ensure(request())
    await vi.waitFor(() => { expect(provider.requests).toHaveLength(1) })
    alive.add(APP.url)
    const lease = await pending

    await lease.release()
    await lease.release()
    expect(started.stops).toBe(1)
  })

  it('names the provider that could not start the application', async () => {
    globalThis.fetch = servingOnly(new Set())
    const provider = new FakeProvider('project-deployment')
    provider.failure = new Error('no start step')
    service.registerProvider(provider)

    await expect(service.ensure(request())).rejects.toThrow(
      "test-target: provider 'project-deployment' could not start the application. no start step",
    )
  })

  it('reports a provider that threw something other than an error', async () => {
    globalThis.fetch = servingOnly(new Set())
    const provider = new FakeProvider()
    provider.failure = 'nope'
    service.registerProvider(provider)

    await expect(service.ensure(request())).rejects.toThrow(/could not start the application\. nope/)
  })

  it('fails immediately with the output of a service that died on startup', async () => {
    globalThis.fetch = servingOnly(new Set())
    const provider = new FakeProvider()
    const started = new FakeService('the dev server', 'npm run dev')
    started.failed = true
    started.printed = 'Error: port 3000 is already in use'
    provider.services = [started]
    service.registerProvider(provider)

    await expect(service.ensure(request())).rejects.toThrow(
      /`npm run dev` stopped before the application at http:\/\/localhost:3000 answered\.\n/,
    )
    expect(started.stops).toBe(1)
  })

  it('stops what it started when an address never answers', async () => {
    globalThis.fetch = servingOnly(new Set())
    const provider = new FakeProvider()
    const started = new FakeService()
    provider.services = [started]
    service.registerProvider(provider)

    await expect(
      service.ensure(request()),
    ).rejects.toThrow(/did not answer within 200ms of starting it/)
    expect(started.stops).toBe(1)
  })

  it('stops what it started when the run is cancelled mid-start', async () => {
    globalThis.fetch = servingOnly(new Set())
    const provider = new FakeProvider()
    const started = new FakeService()
    provider.services = [started]
    service.registerProvider(provider)
    const control = new AbortController()

    const pending = service.ensure(request({ signal: control.signal }))
    await vi.waitFor(() => { expect(provider.requests).toHaveLength(1) })
    control.abort()

    await expect(pending).rejects.toThrow(/the run was cancelled while waiting for/)
    expect(started.stops).toBe(1)
  })

  it('provides and withdraws the seam with its fiber', async () => {
    const root = new Context()
    const fiber = await root.plugin(TestTargetService, POLICY)
    expect(root.get('testTarget')).toBeInstanceOf(TestTargetService)
    await fiber.dispose()
    expect(root.get('testTarget')).toBeUndefined()
  })

  it('refuses a second provider rather than starting one application twice', () => {
    service.registerProvider(new FakeProvider('first'))
    expect(() => service.registerProvider(new FakeProvider('second'))).toThrow(
      "test-target: applications are already started by provider 'first'",
    )
  })

  it('leaves a replacement provider in place when an earlier disposer runs', async () => {
    const first = new FakeProvider('first')
    const dispose = service.registerProvider(first)
    dispose()
    const second = new FakeProvider('second')
    service.registerProvider(second)
    dispose()

    const alive = new Set<string>()
    globalThis.fetch = servingOnly(alive)
    second.services = [new FakeService()]
    const pending = service.ensure(request())
    await vi.waitFor(() => { expect(second.requests).toHaveLength(1) })
    alive.add(APP.url)
    await pending
    expect(first.requests).toEqual([])
  })
})
