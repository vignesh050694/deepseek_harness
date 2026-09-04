/**
 * Per-phase model routing for story runs: the vocabulary, and the decision.
 *
 * A run drives four agent phases and, until this module existed, sent all four
 * on one route: whatever the deployment configured, or failing that the default
 * selection every conversation already used. That is the wrong grain. The
 * phases want different things from a model — planning wants breadth, coding
 * wants instruction-following and a long output budget, the adversarial review
 * wants reasoning — and an operator with three usable routes could not spend
 * them where they earned their keep.
 *
 * The routes live in the settings document rather than in deployment config on
 * purpose. The bundle's own comment on the story-run row refuses a configured
 * route because it "would pin story runs to a model the operator never chose
 * and cannot change from the UI"; a settings namespace is the form of that
 * choice which a screen can edit and the next phase reads live.
 *
 * Absence is the whole design. An unset phase resolves to nothing here and the
 * caller falls through to the routing it already had, so a deployment that
 * never opens that screen behaves exactly as it did before.
 *
 * Deliberately import-free: both halves read this file. The schema and the
 * settings installation live in `./routes-settings.ts`, which the browser
 * bundle must never pull in.
 *
 * @module @deepseek-ai/dsh-story-run/src/routes
 */

/**
 * The agent phases a run can route independently.
 *
 * `review` and `adversarial` are separate members even though one call site
 * serves both: they read the same diff with opposite briefs, and telling them
 * apart is most of the reason an operator wants this at all.
 */
export type StoryRunAgentPhase = 'plan' | 'code' | 'review' | 'adversarial'

/** Every routable phase, in the order a run reaches them. */
export const STORY_RUN_AGENT_PHASES: readonly StoryRunAgentPhase[] = [
  'plan',
  'code',
  'review',
  'adversarial',
]

/**
 * Settings namespace carrying the per-phase routes.
 *
 * A plain string so the browser half can name the same namespace without
 * importing the host settings package to brand it.
 */
export const STORY_RUN_ROUTES_SETTINGS_NAMESPACE = 'story-run-routes'

/** One phase's pinned route. */
export interface StoryRunPhaseRoute {
  /** Registered provider route. */
  provider: string
  /** Provider-owned model id. */
  model: string
}

/**
 * The stored routes. Every phase is optional, and an absent one is not a gap to
 * be filled with a default here — it is the instruction to leave that phase on
 * whatever the run would otherwise have used.
 */
export interface StoryRunRouteSettings {
  plan?: StoryRunPhaseRoute
  code?: StoryRunPhaseRoute
  review?: StoryRunPhaseRoute
  adversarial?: StoryRunPhaseRoute
}

/**
 * The route stored for one phase, or `undefined` when that phase is unpinned.
 *
 * Both a missing entry and a half-written one read as unpinned. This is the
 * durable-document boundary, so the fields are checked rather than trusted: the
 * settings document is a file a person can edit, and the schema materialises an
 * absent phase as an empty object rather than leaving the key out, so `{}`
 * reaches here for every phase nobody has pinned. A provider with no model
 * names no route a request could be sent on either way, and falling through to
 * the caller's own resolution is the reading that keeps a run moving.
 *
 * Both halves resolve through this one function — the browser surface decides
 * whether a row is pinned exactly as the pipeline decides where to send the
 * request — so a row can never show a route the run would not use.
 * @param settings - the stored routes.
 * @param phase - the phase being resolved.
 * @returns the pinned route, trimmed, or `undefined` to fall through.
 */
export function routeFor(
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
