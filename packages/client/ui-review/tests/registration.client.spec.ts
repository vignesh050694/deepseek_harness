/**
 * The plugin halves: the node-side surface plugin, the invariant companion, and
 * the browser registration that puts the tab on the conversation view ring and
 * binds it to the `adversarialReview` Remote namespace.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import type { SessionId } from '@deepseek-ai/dsh-client-runtime/client'
import * as ReviewHostPlugin from '../src/index.ts'
import * as ReviewInvariant from '../src/invariant.ts'
import * as ReviewClientPlugin from '../src/client/index.ts'
import { en, NS } from '../src/client/locales.ts'
import type { ReviewComment, ReviewViewInjected } from '../src/client/ReviewView.tsx'

const SID = 's1' as SessionId

/** One slot registration, captured so a test can inspect what the ring received. */
interface Registration {
  readonly entry: {
    readonly name: string
    readonly id: string
    readonly order: number
    readonly locale: string
    readonly label: () => string
    readonly inject: (sessionId: SessionId) => ReviewViewInjected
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

/**
 * Session store resolving one Agent scope, which is how the fix hand-off
 * reaches the session's own conversation rather than the root context.
 */
class TestSessions extends Service {
  /** Prompts the scoped conversation accepted, in the order they arrived. */
  readonly sent: string[] = []
  /** Whether an Agent scope resolves for the addressed session. */
  scoped = true
  /** Whether the resolved scope carries a conversation service. */
  conversational = true
  /** What the conversation rejects a send with, or undefined to accept it. */
  sendFailure: Error | undefined

  constructor(ctx: Context) {
    super(ctx, 'sessions')
  }

  scope(_id: SessionId): unknown {
    if (!this.scoped) return undefined
    return {
      get: (name: string): unknown => (name === 'conversation' && this.conversational
        ? {
          send: (text: string): Promise<void> => {
            this.sent.push(text)
            return this.sendFailure === undefined
              ? Promise.resolve()
              : Promise.reject(this.sendFailure)
          },
        }
        : undefined),
    }
  }
}

/** One finding, carrying only what the repair prompt reads. */
const FINDING = {
  commentId: 'c1',
  filePath: 'src/auth.ts',
  startLine: 42,
  endLine: 48,
  severity: 'blocker',
  category: 'security',
  description: 'The login endpoint does not validate the email format.',
  recommendation: 'Validate the address before the lookup.',
  state: 'open',
  note: null,
  updatedAt: 0,
} as unknown as ReviewComment

/**
 * The generated Remote namespaces mount as dotted cordis sub-services under a
 * `remote` Service base, so the plugin's dotted injection resolves structurally.
 */
class RemoteBase extends Service {
  constructor(ctx: Context) {
    super(ctx, 'remote')
  }
}

/** The review namespace's three calls, recording every request and answering a scripted result. */
class TestReviewRemote {
  readonly calls: Array<{ method: string; args: unknown[] }> = []
  next: unknown = { ok: true, value: { ok: true, value: { reviews: [] } } }

  list = this.record('list')
  run = this.record('run')
  annotate = this.record('annotate')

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
  readonly remote: TestReviewRemote
  readonly sessions: TestSessions
  readonly face: ReviewViewInjected
}

/** Compose the browser half over the four stubbed services it injects. */
async function setupClient(): Promise<Harness> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(TestSlots)
  await ctx.plugin(TestLocale)
  await ctx.plugin(TestSessions)
  await ctx.plugin(RemoteBase)
  const remote = new TestReviewRemote()
  ctx.provide('remote.adversarialReview', remote)
  await ctx.plugin(ReviewClientPlugin)
  const slots = ctx.slots as unknown as TestSlots
  const registration = slots.registrations[0]
  if (registration === undefined) throw new Error('the plugin registered no view entry')
  return {
    ctx,
    slots,
    locale: ctx.locale as unknown as TestLocale,
    remote,
    sessions: ctx.sessions as unknown as TestSessions,
    face: registration.entry.inject(SID),
  }
}

describe('the node half', () => {
  it('loads as a surface plugin with no host behavior', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    await expect(ctx.plugin(ReviewHostPlugin).await()).resolves.toBeDefined()
  })
})

describe('the invariant companion', () => {
  it('removes its registry contribution when its fiber is disposed (HMR safety)', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(InvariantRegistry, { enabled: true })
    const fiber = await ctx.plugin(ReviewInvariant)

    expect(() => {
      ctx.invariants.register('@deepseek-ai/dsh-client-ui-review', () => {})
    }).toThrow(/already registered/u)

    await fiber.dispose()
    await expect(ctx.plugin(ReviewInvariant).await()).resolves.toBeDefined()
  })
})

describe('the browser registration', () => {
  it('places the tab on the conversation view ring after the explorer', async () => {
    const harness = await setupClient()
    const entry = harness.slots.registrations[0]?.entry
    expect(entry?.name).toBe('conversation.view')
    expect(entry?.id).toBe('review')
    expect(entry?.order).toBe(16)
    expect(entry?.locale).toBe(NS)
    expect(entry?.label()).toBe(`${NS}:view.review`)
  })

  it('contributes its English dictionary and withdraws it on unload', async () => {
    const harness = await setupClient()
    expect(harness.locale.dictionaries.get(NS)).toEqual({ en })
    await harness.ctx.fiber.dispose()
    expect(harness.locale.dictionaries.has(NS)).toBe(false)
  })

  it('names the review namespace among its injections', () => {
    expect(ReviewClientPlugin.inject).toContain('remote.adversarialReview')
  })
})

describe('the injected business face', () => {
  it('reads a session\'s history through the review namespace', async () => {
    const harness = await setupClient()
    harness.remote.next = { ok: true, value: { ok: true, value: { reviews: ['r'] } } }
    const result = await harness.face.listReviews(SID)
    expect(harness.remote.calls[0]).toEqual({ method: 'list', args: [{ sessionId: SID }] })
    expect(result).toEqual({ ok: true, value: ['r'] })
  })

  it('runs a whole-session review, naming the session through the agent argument', async () => {
    const harness = await setupClient()
    harness.remote.next = { ok: true, value: { ok: true, value: { reviewId: 'r1' } } }
    const result = await harness.face.runReview(SID)
    expect(harness.remote.calls[0]).toEqual({
      method: 'run',
      args: [SID, { messageId: null, acceptanceCriteria: null }],
    })
    expect(result).toEqual({ ok: true, value: { reviewId: 'r1' } })
  })

  it('writes a reader decision through the review namespace', async () => {
    const harness = await setupClient()
    harness.remote.next = { ok: true, value: { ok: true, value: { commentId: 'c1' } } }
    await harness.face.annotate(SID, 'r1' as never, 'c1' as never, 'ignored', 'not our code')
    expect(harness.remote.calls[0]).toEqual({
      method: 'annotate',
      args: [{
        sessionId: SID,
        reviewId: 'r1',
        commentId: 'c1',
        state: 'ignored',
        note: 'not our code',
      }],
    })
  })

  it('reports the seam\'s own code for a business failure', async () => {
    const harness = await setupClient()
    harness.remote.next = { ok: true, value: { ok: false, error: { code: 'no-reviewer' } } }
    await expect(harness.face.listReviews(SID)).resolves.toEqual({ ok: false, code: 'no-reviewer' })
  })

  it('reports a carrier failure under its own code rather than a business one', async () => {
    const harness = await setupClient()
    harness.remote.next = { ok: false, error: { message: 'socket closed' } }
    await expect(harness.face.runReview(SID)).resolves.toEqual({ ok: false, code: 'transport' })
  })

  it('reports a thrown transport fault rather than rejecting into the panel', async () => {
    const harness = await setupClient()
    harness.remote.list = () => Promise.reject(new Error('offline'))
    await expect(harness.face.listReviews(SID))
      .resolves.toEqual({ ok: false, code: 'transport' })
  })

  it('queues one finding as a follow-up turn in the session\'s own conversation', async () => {
    const harness = await setupClient()
    await expect(harness.face.fixWithAgent(SID, FINDING)).resolves.toEqual({ ok: true, value: undefined })
    expect(harness.sessions.sent[0]).toContain('src/auth.ts:42-48')
    expect(harness.sessions.sent[0]).toContain('does not validate the email format')
    // A review is not a session event, and handing a finding over must not
    // become one: the conversation receives an ordinary prompt.
    expect(harness.remote.calls).toHaveLength(0)
  })

  it('reports a session that resolves no scope rather than dropping the prompt', async () => {
    const harness = await setupClient()
    harness.sessions.scoped = false
    await expect(harness.face.fixWithAgent(SID, FINDING))
      .resolves.toEqual({ ok: false, code: 'no-conversation' })
    expect(harness.sessions.sent).toHaveLength(0)
  })

  it('reports a scope with no conversation rather than dropping the prompt', async () => {
    const harness = await setupClient()
    harness.sessions.conversational = false
    await expect(harness.face.fixWithAgent(SID, FINDING))
      .resolves.toEqual({ ok: false, code: 'no-conversation' })
  })

  it('reports a send the conversation refused rather than rejecting into the panel', async () => {
    const harness = await setupClient()
    harness.sessions.sendFailure = new Error('the session is not accepting input')
    await expect(harness.face.fixWithAgent(SID, FINDING))
      .resolves.toEqual({ ok: false, code: 'no-conversation' })
  })

  it('withdraws the view entry when the plugin fiber is disposed', async () => {
    const harness = await setupClient()
    await harness.ctx.fiber.dispose()
    expect(harness.slots.disposed).toBe(1)
  })
})
