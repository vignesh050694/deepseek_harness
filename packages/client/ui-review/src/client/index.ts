/**
 * Adversarial review plugin, browser half: registers the review dashboard as a
 * conversation view tab beside the explorer.
 *
 * The tab presents runs the host already settled; it never decides a verdict or
 * a severity of its own. Everything it shows comes from one `adversarialReview`
 * Remote read, so what a reader sees is what the durable record holds.
 */
import type { ClientContext, ISessions, SessionId } from '@deepseek-ai/dsh-client-runtime/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the 'conversation.view' SlotMap row (declared by the slot's
// owning package) into the program for the register call to type.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the generated `remote.adversarialReview` namespace (the
// client API assembly mounts it at runtime) into this program.
import type {} from '@deepseek-ai/dsh-adversarial-review/remote'
import { formatFixPrompt } from './fix-prompt.ts'
import { en, NS, type ReviewKey } from './locales.ts'
import { ReviewView } from './ReviewView.tsx'
import type {
  Review,
  ReviewCallResult,
  ReviewComment,
  ReviewCommentState,
  ReviewViewInjected,
} from './ReviewView.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The adversarial review dashboard copy. */
    review: ReviewKey
  }
}

/**
 * Required services: the conversation slot, runtime, locale, and the
 * `adversarialReview` Remote namespace. Cordis refuses a namespace property the
 * plugin did not inject, so naming `remote` alone leaves every
 * `ctx.remote.adversarialReview` read throwing.
 */
export const inject = ['slots', 'sessions', 'locale', 'remote', 'remote.adversarialReview']

/** Sent-to-agent outcome; the queued turn carries no value of its own. */
const SENT: ReviewCallResult<void> = { ok: true, value: undefined }

/** The Remote face's own envelope: a carrier failure or the Host's return value. */
type Carrier<V> = { readonly ok: true; readonly value: V } | { readonly ok: false }

/** The Host method's own envelope: a business failure or the value it carries. */
type Business<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: { readonly code: string } }

/**
 * Settle the two envelopes one review call arrives in: the Remote face folds
 * carrier failures into its own error branch, and the Host method reports
 * business failures inside the value it carries.
 *
 * The panel needs the seam's own code to say what happened — "no reviewer
 * configured" and "nothing changed" are opposite instructions to the reader —
 * so a carrier fault gets a code of its own rather than borrowing one from the
 * business vocabulary.
 */
async function settle<V, T>(
  call: Promise<Carrier<Business<V>>>,
  read: (value: V) => T,
): Promise<ReviewCallResult<T>> {
  try {
    const carried = await call
    if (!carried.ok) return { ok: false, code: 'transport' }
    return carried.value.ok
      ? { ok: true, value: read(carried.value.value) }
      : { ok: false, code: carried.value.error.code }
  } catch {
    return { ok: false, code: 'transport' }
  }
}

/**
 * Queue one finding as a follow-up turn in the session that produced the code.
 *
 * The conversation service is scope-addressed, so the send goes through the
 * session's own Agent scope rather than the root context. A scope or service
 * that is not there is reported as its own code: the reader asked for a prompt
 * to be delivered, and a silent no-op would read as delivery.
 */
function sendFix(
  sessions: ISessions,
  sessionId: SessionId,
  comment: ReviewComment,
): Promise<ReviewCallResult<void>> {
  const actx = sessions.scope(sessionId)
  const conversation = actx?.get('conversation')
  if (actx === undefined || conversation === undefined) {
    return Promise.resolve({ ok: false, code: 'no-conversation' })
  }
  return conversation.send(formatFixPrompt(comment))
    .then(() => SENT, () => ({ ok: false, code: 'no-conversation' }))
}

/**
 * Client plugin body: register the review view tab. The registration rides the
 * slot service's effect wrapper, so plugin unload removes the tab.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en }), 'ui-review: dictionaries')
  const t = ctx.locale.bind(NS)

  ctx.slots.inject('conversation.view', () => ctx.slots.register({
    name: 'conversation.view',
    id: 'review',
    order: 16,
    locale: NS,
    label: () => t('view.review'),
    inject: (_sessionId: SessionId): ReviewViewInjected => ({
      listReviews: sessionId => settle(
        ctx.remote.adversarialReview.list({ sessionId }),
        value => value.reviews as readonly Review[],
      ),
      runReview: sessionId => settle(
        ctx.remote.adversarialReview.run(sessionId, { messageId: null, acceptanceCriteria: null }),
        value => value as Review,
      ),
      fixWithAgent: (sessionId, comment) => sendFix(ctx.sessions, sessionId, comment),
      annotate: (sessionId, reviewId, commentId, state: ReviewCommentState, note) => settle(
        ctx.remote.adversarialReview.annotate({ sessionId, reviewId, commentId, state, note }),
        value => value,
      ),
    }),
  }, ReviewView))
}
