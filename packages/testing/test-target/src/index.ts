/**
 * The tested application's lifecycle around one test run.
 *
 * A suite that runs against nothing reports every case as a connection failure,
 * which reads as broken software rather than as an application nobody started.
 * This package owns the Service Definition role of that half of the seam: it
 * asks each address whether it answers, delegates to the one registered Service
 * Provider for the ones that do not, waits for them to come up, and hands the
 * caller a lease naming what has to be stopped afterwards.
 *
 * One rule makes the seam safe to use on a machine somebody is working on:
 * **a lease stops only what it started.** An address that was already being
 * served — the dev server in the other terminal — is recorded as already
 * serving and never touched, so running the tests cannot take down the thing
 * its owner is in the middle of using.
 *
 * @module @deepseek-ai/dsh-test-target
 */

import { Context, Service } from '@deepseek-ai/cordis'
import s from '@deepseek-ai/schemastery'
import { answers } from './probe.ts'
import type { StartedTestService, TestTargetAddress, TestTargetLease } from './types.ts'
import type {
  TestTargetProvider,
  TestTargetStartRequest,
  TestTargetStartResult,
} from './provider.ts'

export type * from './types.ts'
export type * from './provider.ts'
export { answers } from './probe.ts'

/** What one caller asks the seam to guarantee for the length of one run. */
export interface TestTargetRequest extends Omit<TestTargetStartRequest, 'addresses'> {
  /** Every address the run needs answering, whether or not it already does. */
  readonly addresses: readonly TestTargetAddress[]
}

/** Required deployment policy for holding a test target up. */
export interface Config {
  /** Whole-millisecond deadline for one probe of one address. */
  probeTimeoutMs: number
  /** Whole milliseconds between readiness polls of an address that has not answered yet. */
  probeIntervalMs: number
  /**
   * Whole milliseconds a started service is given to begin answering. It is
   * configuration because a cold Vite start and a container image pull differ
   * by an order of magnitude, and getting it wrong costs either a run that
   * fails a healthy slow start or one that holds a dead start open.
   */
  readinessTimeoutMs: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    testTarget: TestTargetService
  }
}

/** How a set of addresses is named in a message a person reads. */
function describe(addresses: readonly TestTargetAddress[]): string {
  return addresses
    .map(address => `${address.role === 'api' ? 'the API' : 'the application'} at ${address.url}`)
    .join(' and ')
}

/** What the started services have printed, attributed to the commands that printed it. */
function startupOutput(services: readonly StartedTestService[]): string {
  return services.map(service => `$ ${service.command}\n${service.output()}`).join('\n')
}

/**
 * A release that runs once however often it is called.
 *
 * The caller releases in a `finally`, and this seam releases on its own
 * readiness failure, so the same services are reachable from two paths; a
 * second stop of an exited tree must be a no-op rather than a second error
 * competing with the first.
 */
function releaseOnce(services: readonly StartedTestService[]): () => Promise<void> {
  let released: Promise<void> | null = null
  return () => {
    released ??= Promise.all(services.map(service => service.stop())).then(() => undefined)
    return released
  }
}

/**
 * Wait between readiness polls, ending early when the caller cancels.
 * @param ms - whole milliseconds to wait.
 * @param signal - caller cancellation, which ends the wait immediately.
 * @returns when the interval elapsed or the caller cancelled.
 */
function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    const finish = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal.addEventListener('abort', finish, { once: true })
  })
}

/**
 * Owner of the tested application's lifecycle for the length of one run.
 *
 * The service holds no state between calls: a lease belongs to the caller that
 * took it, and the processes behind it belong to the shell executor that
 * spawned them. That is deliberate — a run whose host dies leaves the
 * application running rather than leaving this service holding handles nobody
 * can reach.
 */
export class TestTargetService extends Service {
  /** Loader validation for the required readiness policy. */
  static Config: s<Config> = s.object({
    probeTimeoutMs: s.number().step(1).min(1).required(),
    probeIntervalMs: s.number().step(1).min(1).required(),
    readinessTimeoutMs: s.number().step(1).min(1).required(),
  })

  private readonly config: Config
  private provider: TestTargetProvider | null = null

  /**
   * @param ctx - Host context this service is provided on.
   * @param config - Required readiness policy.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'testTarget')
    this.config = config
  }

  /**
   * Register the one provider that knows how to start this deployment's
   * applications.
   * @param provider - the Service Provider to register.
   * @returns the disposer that unregisters it.
   * @throws when a provider is already registered, which would start one application twice.
   */
  registerProvider(provider: TestTargetProvider): () => void {
    if (this.provider !== null) {
      throw new Error(
        `test-target: applications are already started by provider '${this.provider.name}'`,
      )
    }
    this.provider = provider
    return () => {
      if (this.provider === provider) this.provider = null
    }
  }

  /**
   * Guarantee every requested address is being served, starting what is not.
   *
   * The returned lease is what the caller must release; releasing it stops the
   * services this call started and nothing else. A caller that asks for an
   * address nobody serves and no provider can start is refused here rather than
   * left to discover it one failing case at a time.
   * @param request - the addresses one run needs and the bounds to secure them under.
   * @returns the lease naming what this call started.
   * @throws when no provider is registered for an address that is down, when the
   * provider could not start, or when a started service never answered.
   */
  async ensure(request: TestTargetRequest): Promise<TestTargetLease> {
    const down = await this.unanswered(request.addresses, request.signal)
    if (down.length === 0) {
      return { alreadyServing: request.addresses, started: [], release: () => Promise.resolve() }
    }

    const provider = this.provider
    if (provider === null) {
      throw new Error(
        `test-target: ${describe(down)} is not answering, and no provider is registered to `
        + 'start it. Start it yourself, or point the tests at a running deployment in Settings.',
      )
    }
    request.report(`Starting ${describe(down)}…`)
    const started = await this.start(provider, request, down)
    const release = releaseOnce(started.services)
    await this.awaitReady(down, started.services, request, release)
    return {
      alreadyServing: request.addresses.filter(address => !down.includes(address)),
      started: started.services,
      release,
    }
  }

  /**
   * Ask the provider to start what is down. A provider fault is the
   * deployment's to read, so its message is carried through rather than
   * replaced by a generic one.
   */
  private async start(
    provider: TestTargetProvider,
    request: TestTargetRequest,
    down: readonly TestTargetAddress[],
  ): Promise<TestTargetStartResult> {
    try {
      return await provider.start({ ...request, addresses: down })
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`test-target: provider '${provider.name}' could not start the application. ${message}`)
    }
  }

  /** The addresses that are not being served right now, in the order they were given. */
  private async unanswered(
    addresses: readonly TestTargetAddress[],
    signal: AbortSignal,
  ): Promise<TestTargetAddress[]> {
    const serving = await Promise.all(
      addresses.map(address => answers(address.url, this.config.probeTimeoutMs, signal)),
    )
    return addresses.filter((_, index) => serving[index] !== true)
  }

  /**
   * Hold until every address answers, stopping what was started when one never
   * does.
   *
   * A service that exits is what this watches for hardest: a dev server that
   * dies on a port conflict would otherwise hold the run until the readiness
   * deadline and then blame the timeout for it, when the process's own output
   * says exactly what went wrong.
   */
  private async awaitReady(
    down: readonly TestTargetAddress[],
    services: readonly StartedTestService[],
    request: TestTargetRequest,
    release: () => Promise<void>,
  ): Promise<void> {
    const deadline = Date.now() + this.config.readinessTimeoutMs
    let pending = down
    for (;;) {
      pending = await this.unanswered(pending, request.signal)
      if (pending.length === 0) return
      const reason = this.refusal(pending, services, deadline, request.signal)
      if (reason !== null) {
        await release()
        throw new Error(`${reason}\n${startupOutput(services)}`)
      }
      request.report(`Waiting for ${describe(pending)}…`)
      await delay(this.config.probeIntervalMs, request.signal)
    }
  }

  /** Why waiting for these addresses has to stop, or null while it is still worth waiting. */
  private refusal(
    pending: readonly TestTargetAddress[],
    services: readonly StartedTestService[],
    deadline: number,
    signal: AbortSignal,
  ): string | null {
    const dead = services.find(service => service.failed)
    if (dead !== undefined) {
      return `test-target: \`${dead.command}\` stopped before ${describe(pending)} answered.`
    }
    if (signal.aborted) {
      return `test-target: the run was cancelled while waiting for ${describe(pending)}.`
    }
    if (Date.now() >= deadline) {
      return `test-target: ${describe(pending)} did not answer within `
        + `${String(this.config.readinessTimeoutMs)}ms of starting it.`
    }
    return null
  }
}

export default TestTargetService
