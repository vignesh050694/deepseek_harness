/**
 * The plugin halves: the node-side surface plugin, the invariant companion, and
 * the browser registration that puts the tab on the conversation view ring and
 * binds it to the `testRuns` Remote namespace.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { SessionId } from '@deepseek-ai/dsh-client-runtime/client'
import * as TestsHostPlugin from '../src/index.ts'
import * as TestsInvariant from '../src/invariant.ts'
import * as TestsClientPlugin from '../src/client/index.ts'
import { en, NS } from '../src/client/locales.ts'
import type { TestsViewInjected } from '../src/client/TestsView.tsx'

const SID = 's1' as SessionId

const SCREENSHOT = {
  attachmentId: 'sha256:1',
  mediaType: 'image/png',
  bytes: 3,
  width: 800,
  height: 600,
} as unknown as ImageAttachmentRef

/** One slot registration, captured so a test can inspect what the ring received. */
interface Registration {
  readonly entry: {
    readonly name: string
    readonly id: string
    readonly order: number
    readonly locale: string
    readonly label: () => string
    readonly inject: (sessionId: SessionId) => TestsViewInjected
  }
  readonly component: unknown
}

/** Minimal slot ring standing in for the conversation view outlet. */
class TestSlots extends Service {
  readonly registrations: Registration[] = []
  disposed = 0

  constructor(ctx: Context) {
    super(ctx, 'slots')
  }

  /**
   * The real ring wraps the registration in an effect owned by the calling
   * plugin, which is what makes plugin unload withdraw the tab. Cordis binds
   * `this.ctx` to the caller during a service method, so this reproduces that
   * ownership rather than leaking the disposer.
   */
  inject(_name: string, run: () => () => void): void {
    this.ctx.effect(run, 'test-slots: registration')
  }

  register(entry: Registration['entry'], component: unknown): () => void {
    this.registrations.push({ entry, component })
    return () => { this.disposed += 1 }
  }
}

/** Locale service capturing the dictionary the plugin contributes. */
class TestLocale extends Service {
  readonly dictionaries = new Map<string, unknown>()

  constructor(ctx: Context) {
    super(ctx, 'locale')
  }

  register(namespace: string, dictionaries: unknown): () => void {
    this.dictionaries.set(namespace, dictionaries)
    return () => { this.dictionaries.delete(namespace) }
  }

  bind(namespace: string): (key: string) => string {
    return key => `${namespace}:${key}`
  }
}

/** Session store the plugin injects but the tests face never addresses directly. */
class TestSessions extends Service {
  constructor(ctx: Context) {
    super(ctx, 'sessions')
  }
}

/** The conversation service, which owns session-authorized image loading. */
class TestConversation extends Service {
  readonly loaded: { sessionId: SessionId; attachmentId: string }[] = []
  failure: Error | undefined

  constructor(ctx: Context) {
    super(ctx, 'conversation')
  }

  resolveImage(sessionId: SessionId, attachment: ImageAttachmentRef): Promise<string> {
    this.loaded.push({ sessionId, attachmentId: attachment.attachmentId })
    return this.failure === undefined
      ? Promise.resolve('blob:screenshot')
      : Promise.reject(this.failure)
  }
}

/**
 * The generated Remote namespaces mount as dotted cordis sub-services under a
 * `remote` Service base, so the plugin's dotted injection resolves structurally.
 */
class RemoteBase extends Service {
  constructor(ctx: Context) {
    super(ctx, 'remote')
  }
}

/** The tests namespace's calls, recording every request and answering a scripted result. */
class TestRunsRemote {
  readonly calls: Array<{ method: string; args: unknown[] }> = []
  next: unknown = { ok: true, value: { ok: true, value: { cases: [], runs: [] } } }
  /** Answer for `screenshot`, which the panel reads bytes through. */
  nextScreenshot: unknown = {
    ok: true,
    value: { ok: true, value: { mediaType: 'image/png', data: 'AQID' } },
  }

  list = this.record('list')
  generate = this.record('generate')
  run = this.record('run')
  screenshot = (...args: unknown[]): Promise<unknown> => {
    this.calls.push({ method: 'screenshot', args })
    return Promise.resolve(this.nextScreenshot)
  }

  private record(method: string) {
    return (...args: unknown[]) => {
      this.calls.push({ method, args })
      return Promise.resolve(this.next)
    }
  }
}

const contexts: Context[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

interface Harness {
  readonly ctx: Context
  readonly slots: TestSlots
  readonly locale: TestLocale
  readonly remote: TestRunsRemote
  readonly conversation: TestConversation
  readonly face: TestsViewInjected
}

/** Compose the browser half over the stubbed services it injects. */
async function setupClient(): Promise<Harness> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(TestSlots)
  await ctx.plugin(TestLocale)
  await ctx.plugin(TestSessions)
  await ctx.plugin(TestConversation)
  await ctx.plugin(RemoteBase)
  const remote = new TestRunsRemote()
  ctx.provide('remote.testRuns', remote)
  await ctx.plugin(TestsClientPlugin)
  const slots = ctx.slots as unknown as TestSlots
  const registration = slots.registrations[0]
  if (registration === undefined) throw new Error('the plugin registered no view entry')
  return {
    ctx,
    slots,
    locale: ctx.locale as unknown as TestLocale,
    remote,
    conversation: ctx.conversation as unknown as TestConversation,
    face: registration.entry.inject(SID),
  }
}

describe('the node half', () => {
  it('loads as a surface plugin with no host behavior', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    await expect(ctx.plugin(TestsHostPlugin).await()).resolves.toBeDefined()
  })
})

describe('the invariant companion', () => {
  it('removes its registry contribution when its fiber is disposed (HMR safety)', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(InvariantRegistry, { enabled: true })
    const fiber = await ctx.plugin(TestsInvariant)

    expect(() => {
      ctx.invariants.register('@deepseek-ai/dsh-client-ui-tests', () => {})
    }).toThrow(/already registered/u)

    await fiber.dispose()
    await expect(ctx.plugin(TestsInvariant).await()).resolves.toBeDefined()
  })
})

describe('the browser registration', () => {
  it('places the tab on the conversation view ring after the review panel', async () => {
    const harness = await setupClient()
    const entry = harness.slots.registrations[0]?.entry
    expect(entry?.name).toBe('conversation.view')
    expect(entry?.id).toBe('tests')
    expect(entry?.order).toBe(17)
    expect(entry?.locale).toBe(NS)
    expect(entry?.label()).toBe(`${NS}:view.tests`)
  })

  it('contributes its English dictionary and withdraws it on unload', async () => {
    const harness = await setupClient()
    expect(harness.locale.dictionaries.get(NS)).toEqual({ en })
    await harness.ctx.fiber.dispose()
    expect(harness.locale.dictionaries.has(NS)).toBe(false)
  })

  it('names the tests namespace among its injections', () => {
    expect(TestsClientPlugin.inject).toContain('remote.testRuns')
  })

  it('withdraws the view entry when the plugin fiber is disposed', async () => {
    const harness = await setupClient()
    await harness.ctx.fiber.dispose()
    expect(harness.slots.disposed).toBe(1)
  })
})

describe('the injected business face', () => {
  it('reads a session\'s suite through the tests namespace', async () => {
    const harness = await setupClient()
    harness.remote.next = { ok: true, value: { ok: true, value: { cases: ['c'] } } }
    const result = await harness.face.listSuite(SID)
    expect(harness.remote.calls[0]).toEqual({ method: 'list', args: [{ sessionId: SID }] })
    expect(result).toEqual({ ok: true, value: { cases: ['c'] } })
  })

  it('generates a suite, naming the session through the agent argument', async () => {
    const harness = await setupClient()
    harness.remote.next = { ok: true, value: { ok: true, value: { cases: [] } } }
    await harness.face.generateSuite(SID)
    expect(harness.remote.calls[0]).toEqual({
      method: 'generate',
      args: [SID, { acceptanceCriteria: null }],
    })
  })

  it('runs the stored suite with the session as its only argument', async () => {
    const harness = await setupClient()
    harness.remote.next = { ok: true, value: { ok: true, value: { runId: 'r1' } } }
    const result = await harness.face.runTests(SID)
    expect(harness.remote.calls[0]).toEqual({ method: 'run', args: [SID] })
    expect(result).toEqual({ ok: true, value: { runId: 'r1' } })
  })

  it('reports the seam\'s own code for a business failure', async () => {
    const harness = await setupClient()
    harness.remote.next = { ok: true, value: { ok: false, error: { code: 'no-runner' } } }
    await expect(harness.face.listSuite(SID)).resolves.toEqual({ ok: false, code: 'no-runner' })
  })

  it('reports a carrier failure under its own code rather than a business one', async () => {
    const harness = await setupClient()
    harness.remote.next = { ok: false, error: { message: 'socket closed' } }
    await expect(harness.face.runTests(SID)).resolves.toEqual({ ok: false, code: 'transport' })
  })

  it('reports a thrown transport fault rather than rejecting into the panel', async () => {
    const harness = await setupClient()
    harness.remote.list = () => Promise.reject(new Error('offline'))
    await expect(harness.face.listSuite(SID)).resolves.toEqual({ ok: false, code: 'transport' })
  })

  it('loads a screenshot through the seam that stored it, as a self-contained data URL', async () => {
    const harness = await setupClient()

    await expect(harness.face.loadScreenshot(SID, SCREENSHOT))
      .resolves.toBe('data:image/png;base64,AQID')
    expect(harness.remote.calls).toEqual([
      { method: 'screenshot', args: [SID, { attachmentId: 'sha256:1' }] },
    ])
  })

  it('rejects a screenshot the seam refuses, naming the reason it gave', async () => {
    const harness = await setupClient()
    harness.remote.nextScreenshot = {
      ok: true,
      value: { ok: false, error: { code: 'evidence-not-found' } },
    }

    await expect(harness.face.loadScreenshot(SID, SCREENSHOT))
      .rejects.toThrow(/evidence-not-found/u)
  })

  it('rejects a screenshot the transport lost', async () => {
    const harness = await setupClient()
    harness.remote.nextScreenshot = { ok: false, error: { message: 'socket closed' } }

    await expect(harness.face.loadScreenshot(SID, SCREENSHOT)).rejects.toThrow(/transport/u)
  })
})
