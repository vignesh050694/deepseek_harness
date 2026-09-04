/**
 * Client-facing type re-exports for the story-run domain. Deliberately types
 * and the error class only: the host entry carries the cordis `Context` merge
 * and the SSH transport, neither of which a browser bundle may load.
 * @module @deepseek-ai/dsh-story-run/client
 */

export type * from './types.ts'
export { StoryRunError } from './runtime.ts'
export type { StoryRunErrorCode } from './runtime.ts'
// Import-free by construction, so the routing vocabulary crosses to the
// browser without dragging the settings runtime with it.
export { STORY_RUN_AGENT_PHASES, STORY_RUN_ROUTES_SETTINGS_NAMESPACE, routeFor } from './routes.ts'
export type { StoryRunAgentPhase, StoryRunPhaseRoute, StoryRunRouteSettings } from './routes.ts'
