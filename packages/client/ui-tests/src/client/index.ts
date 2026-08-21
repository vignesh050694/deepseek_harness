/**
 * Automated tests plugin, browser half: registers the test dashboard as a
 * conversation view tab beside the review panel.
 *
 * The tab presents suites and runs the host already stored; it never decides a
 * case's status or a run's outcome of its own. Everything it shows comes from
 * one `testRuns` Remote read, so what a reader sees is what the durable record
 * holds.
 */
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { ClientContext, SessionId } from '@deepseek-ai/dsh-client-runtime/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the 'conversation.view' SlotMap row (declared by the slot's
// owning package) into the program for the register call to type.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the generated `remote.testRuns` namespace (the client API
// assembly mounts it at runtime) into this program.
import type {} from '@deepseek-ai/dsh-test-run/remote'
import { en, NS, type TestsKey } from './locales.ts'
import { TestsView } from './TestsView.tsx'
import type { TestRun, TestsCallResult, TestsViewInjected, TestSuite } from './TestsView.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The automated test dashboard copy. */
    tests: TestsKey
  }
}

/**
 * Required services: the conversation slot, runtime, locale, and the `testRuns`
 * Remote namespace. Cordis refuses a namespace property the plugin did not
 * inject, so naming `remote` alone leaves every `ctx.remote.testRuns` read
 * throwing.
 */
export const inject = ['slots', 'sessions', 'locale', 'remote', 'remote.testRuns']

/** The Remote face's own envelope: a carrier failure or the Host's return value. */
type Carrier<V> = { readonly ok: true; readonly value: V } | { readonly ok: false }

/** The Host method's own envelope: a business failure or the value it carries. */
type Business<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: { readonly code: string } }

/**
 * Settle the two envelopes one test call arrives in: the Remote face folds
 * carrier failures into its own error branch, and the Host method reports
 * business failures inside the value it carries.
 *
 * The panel needs the seam's own code to say what happened — "no runner
 * configured" and "nothing to test" are opposite instructions to the reader —
 * so a carrier fault gets a code of its own rather than borrowing one from the
 * business vocabulary.
 */
async function settle<V, T>(
  call: Promise<Carrier<Business<V>>>,
  read: (value: V) => T,
): Promise<TestsCallResult<T>> {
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
 * Resolve one stored screenshot into a browser URL.
 *
 * The bytes come from the `testRuns` seam rather than from the Session's own
 * attachment route, which authorizes by whether an id appears in that Session's
 * log. A test run is deliberately not logged, so every screenshot it captured
 * is unreadable there; the seam that stored the evidence is the one that can
 * say a reader of this Session is entitled to it.
 *
 * The result is a `data:` URL. An object URL would be smaller on the wire but
 * would put a revocation lifetime in this panel, and an evidence image is
 * opened one at a time and discarded with the row.
 */
function screenshotLoader(ctx: ClientContext): TestsViewInjected['loadScreenshot'] {
  return async (sessionId: SessionId, screenshot: ImageAttachmentRef) => {
    const settled = await settle(
      ctx.remote.testRuns.screenshot(sessionId, { attachmentId: String(screenshot.attachmentId) }),
      value => value as { mediaType: string; data: string },
    )
    if (!settled.ok) throw new Error(`ui-tests: the screenshot could not be read (${settled.code})`)
    return `data:${settled.value.mediaType};base64,${settled.value.data}`
  }
}

/**
 * Client plugin body: register the tests view tab. The registration rides the
 * slot service's effect wrapper, so plugin unload removes the tab.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en }), 'ui-tests: dictionaries')
  const t = ctx.locale.bind(NS)
  const loadScreenshot = screenshotLoader(ctx)

  ctx.slots.inject('conversation.view', () => ctx.slots.register({
    name: 'conversation.view',
    id: 'tests',
    order: 17,
    locale: NS,
    label: () => t('view.tests'),
    inject: (_sessionId: SessionId): TestsViewInjected => ({
      listSuite: sessionId => settle(
        ctx.remote.testRuns.list({ sessionId }),
        value => value as TestSuite,
      ),
      // No caller narrows the criteria yet: nothing durably links a Session to
      // the story it was developed for, so the generator judges the changes on
      // their own terms rather than being handed a paraphrase this panel made up.
      generateSuite: sessionId => settle(
        ctx.remote.testRuns.generate(sessionId, { acceptanceCriteria: null }),
        value => value as TestSuite,
      ),
      runTests: sessionId => settle(
        ctx.remote.testRuns.run(sessionId),
        value => value as TestRun,
      ),
      loadScreenshot,
    }),
  }, TestsView))
}
