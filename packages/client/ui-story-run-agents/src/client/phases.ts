/**
 * The routing vocabulary this surface needs at runtime, owned locally.
 *
 * The story-run domain declares the same three things, and the browser half
 * cannot import them: the client bundle admits no cross-plugin value import, so
 * a `settings.section` entry may share types with a domain but never code. The
 * types below still come from the domain, because type imports are erased
 * before the gate sees them.
 *
 * `tests/contract.client.spec.ts` asserts every value here equals the domain's,
 * which is what keeps the copy a mirror rather than a fork: a phase added or a
 * namespace renamed on the host side fails that test instead of silently
 * leaving this screen writing to a namespace nothing reads.
 *
 * @module @deepseek-ai/dsh-client-ui-story-run-agents/client/phases
 */

import type {
  StoryRunAgentPhase,
  StoryRunPhaseRoute,
  StoryRunRouteSettings,
} from '@deepseek-ai/dsh-story-run/client'

/** Every routable phase, in the order a run reaches them. */
export const AGENT_PHASES: readonly StoryRunAgentPhase[] = ['plan', 'code', 'review', 'adversarial']

/** Settings namespace carrying the per-phase routes. */
export const ROUTES_SETTINGS_NAMESPACE = 'story-run-routes'

/**
 * The route stored for one phase, or `undefined` when that phase is unpinned.
 *
 * Both a missing entry and a half-written one read as unpinned, matching the
 * pipeline exactly: the schema materialises an unpinned phase as an empty
 * object rather than omitting the key, so `{}` arrives here for every phase
 * nobody pinned, and a provider without a model names no route a request could
 * be sent on. Deciding this the same way on both sides is what stops a row
 * showing a route the run would not use.
 * @param settings - the stored routes.
 * @param phase - the phase being resolved.
 * @returns the pinned route, trimmed, or `undefined` when the phase inherits.
 */
export function pinnedRouteOf(
  settings: StoryRunRouteSettings,
  phase: StoryRunAgentPhase,
): StoryRunPhaseRoute | undefined {
  const entry = settings[phase]
  if (entry === undefined) return undefined
  const provider = typeof entry.provider === 'string' ? entry.provider.trim() : ''
  const model = typeof entry.model === 'string' ? entry.model.trim() : ''
  if (provider.length === 0 || model.length === 0) return undefined
  return { provider, model }
}
