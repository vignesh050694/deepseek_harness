/**
 * The contract of this package's one registration: the injected business face
 * of the `settings.section` entry that routes a story run's agent phases.
 *
 * The target slot is declared by the settings shell, so no SlotMap merge lives
 * here.
 *
 * The face deliberately hides where the routes are stored. The component asks
 * for a snapshot, subscribes to changes, and pins or clears one phase; whether
 * that rides the settings scope, a Remote, or a test double is the plugin's
 * business and not the surface's.
 *
 * @module @deepseek-ai/dsh-client-ui-story-run-agents/client/slots
 */

import type {
  StoryRunAgentPhase,
  StoryRunPhaseRoute,
  StoryRunRouteSettings,
} from '@deepseek-ai/dsh-story-run/client'
import type { Translate } from '@deepseek-ai/dsh-client-locale/client'
import type { ProviderOption } from './catalogue.ts'
import type { StoryRunAgentsKey } from './locales.ts'

/** What one read of the routing settings reports. */
export interface RoutesSnapshot {
  /** Whether the routes have been read yet, and whether they can be written. */
  status: 'loading' | 'ready' | 'unavailable'
  /** The pinned routes; every phase optional, absence meaning "not pinned". */
  value: StoryRunRouteSettings
  /** Whether this deployment can persist a change. */
  writable: boolean
}

/** The routing settings as this surface reads and writes them. */
export interface StoryRunRoutesHandle {
  /** Current snapshot; a stable reference until the next change. */
  getSnapshot: () => RoutesSnapshot
  /**
   * Observe snapshot replacements.
   * @param listener - invoked after each change.
   * @returns the disposer removing this listener.
   */
  subscribe: (listener: () => void) => () => void
  /**
   * Pin one phase to a route.
   * @param phase - the phase being pinned.
   * @param route - the provider and model it should run on.
   * @returns settlement after the write.
   */
  pin: (phase: StoryRunAgentPhase, route: StoryRunPhaseRoute) => Promise<void>
  /**
   * Unpin one phase, returning it to the resolution it would otherwise have.
   * @param phase - the phase being cleared.
   * @returns settlement after the write.
   */
  clear: (phase: StoryRunAgentPhase) => Promise<void>
}

/** What one read of the provider directory reports. */
export interface CatalogueSnapshot {
  /** Every configurable provider with the models its profile declares. */
  providers: readonly ProviderOption[]
  /** The selection an unpinned phase falls through to, when one resolves. */
  fallback?: { provider: string; model: string }
}

/** Injected business face of the Story run agents settings section. */
export interface StoryRunAgentsInjected {
  /** The routing settings, read and written. */
  routes: StoryRunRoutesHandle
  /**
   * Read the provider directory joined to the settings document.
   * @returns the providers, their models, and the inherited default.
   */
  onCatalogue: () => Promise<CatalogueSnapshot>
  /** Bound translate for this section's copy. */
  t: Translate<StoryRunAgentsKey>
}
