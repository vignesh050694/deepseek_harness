/**
 * Story-run agent routing surface plugin, browser half. One registration: a
 * `settings.section` entry that pins each of a run's agent phases to a provider
 * and model.
 *
 * The routes ride the shared settings scope rather than a domain Remote,
 * because the story-run domain publishes no verb for them — it installs the
 * namespace and reads it live, and the settings transport is what every other
 * settings-backed surface already writes through. The provider directory and
 * the models come from `llm.providers` joined to `settings.describe`, which is
 * the same join the Models page performs; there is no session here to ask for a
 * session-scoped model list.
 *
 * @module @deepseek-ai/dsh-client-ui-story-run-agents/client
 */

import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
// Type-only: pulls the Remote namespace merges through the Client assembly boundary.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
// Type-only: pulls the settings shell's SlotMap merge (the 'settings.section' entry)
// and the ctx.settingsScope Context merge.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: Cadence Factory's Models-tab slot, the surface's second host.
import type {} from '@deepseek-ai/dsh-client-ui-projects/client'
// Type-only: pulls ctx.locale into this program.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {
  StoryRunAgentPhase,
  StoryRunPhaseRoute,
  StoryRunRouteSettings,
} from '@deepseek-ai/dsh-story-run/client'
import { StoryRunAgentsSection } from './StoryRunAgentsSection.tsx'
import { defaultRouteOf, projectProviders, usableProviders } from './catalogue.ts'
import { ROUTES_SETTINGS_NAMESPACE } from './phases.ts'
import { en, NS, type StoryRunAgentsKey } from './locales.ts'
import type { CatalogueSnapshot, RoutesSnapshot, StoryRunAgentsInjected } from './slots.ts'

export { StoryRunAgentsSection } from './StoryRunAgentsSection.tsx'
export type { StoryRunAgentsSectionProps } from './StoryRunAgentsSection.tsx'
export { defaultRouteOf, modelsOf, projectProviders, usableProviders } from './catalogue.ts'
export type { ModelOption, ProviderOption } from './catalogue.ts'
export type {
  CatalogueSnapshot, RoutesSnapshot, StoryRunAgentsInjected, StoryRunRoutesHandle,
} from './slots.ts'
export { AGENT_PHASES, ROUTES_SETTINGS_NAMESPACE, pinnedRouteOf } from './phases.ts'
export { NS } from './locales.ts'
export type { StoryRunAgentsKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The story-run agent routing copy. */
    storyRunAgents: StoryRunAgentsKey
  }
}

/**
 * Namespace holding the default model selection, named rather than imported:
 * the package that owns it is host-only, and a browser bundle may not load it.
 */
const DEFAULT_MODEL_SETTINGS_NAMESPACE = 'agent-default-model'

/** Required services for the settings section, its scope, and the directory read. */
export const inject = ['slots', 'remote', 'locale', 'settingsScope', 'connection']

/**
 * Client plugin body: register the Story run agents settings section.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en }), 'ui-story-run-agents: dictionaries')

  const t = ctx.locale.bind(NS) as StoryRunAgentsInjected['t']
  const scope = ctx.settingsScope.bind<StoryRunRouteSettings>({
    namespace: ROUTES_SETTINGS_NAMESPACE,
  })
  const connection = ctx.get('connection') as { api: ClientApi }

  // One snapshot object per scope revision, so `useSyncExternalStore` sees a
  // stable reference between changes and does not re-render on every read.
  let cached: RoutesSnapshot | undefined
  let cachedFrom: unknown
  const getSnapshot = (): RoutesSnapshot => {
    const raw = scope.getSnapshot()
    if (cached !== undefined && cachedFrom === raw) return cached
    cachedFrom = raw
    cached = {
      status: raw.status === 'loading' ? 'loading' : raw.status === 'unavailable' ? 'unavailable' : 'ready',
      value: raw.value ?? {},
      writable: raw.writable,
    }
    return cached
  }

  const injected = (): StoryRunAgentsInjected => ({
    routes: {
      getSnapshot,
      subscribe: listener => scope.subscribe(listener),
      pin: async (phase: StoryRunAgentPhase, route: StoryRunPhaseRoute) => {
        await scope.set(phase, { provider: route.provider, model: route.model })
      },
      clear: async (phase: StoryRunAgentPhase) => { await scope.unset(phase) },
    },
    onCatalogue: async (): Promise<CatalogueSnapshot> => {
      const [directory, settings] = await Promise.all([
        connection.api.llm.providers({}),
        connection.api.settings.describe({}),
      ])
      if (!directory.result.ok) throw new Error(directory.result.error.message)
      if (!settings.result.ok) throw new Error(settings.result.error.message)
      const views = settings.result.value.namespaces
      const fallback = defaultRouteOf(views, DEFAULT_MODEL_SETTINGS_NAMESPACE)
      const joined = projectProviders(directory.result.value.providers, views)

      // Second round trip, and only for the references the join actually found:
      // the directory lists every route the adapters know, and an operator can
      // send a request on none of them without a key.
      const refs = [...new Set(joined.flatMap(entry =>
        entry.apiKeyEnv === undefined ? [] : [entry.apiKeyEnv]))]
      let credentials: Record<string, { configured: boolean }> = {}
      if (refs.length > 0) {
        const described = await connection.api.credentials.describe({ refs })
        // A refused credential read is not a reason to offer nothing: it leaves
        // the list empty and the section says the directory could not be read,
        // rather than silently presenting every unusable route as a choice.
        if (described.result.ok) credentials = described.result.value.credentials
      }

      return {
        providers: usableProviders(joined, credentials),
        ...fallback === undefined ? {} : { fallback },
      }
    },
    t,
  })

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'story-run-agents',
    // After Sandbox Environments (70): both configure how a run executes, and
    // the machine is the choice an operator makes first.
    order: 80,
    label: () => t('nav.label'),
    locale: NS,
    inject: injected,
  }, StoryRunAgentsSection))

  // The same editor, mounted a second time as the body of Cadence Factory's
  // Models tab. Two hosts rather than two components on purpose: the phases
  // this writes are the ones the pipeline reads, and a copy on the Cadence
  // side would drift from them the first time a phase was added. Both owners
  // pass `close`, so the component cannot tell which one mounted it.
  ctx.slots.inject('cadence.models.page', () => ctx.slots.register({
    name: 'cadence.models.page',
    id: 'story-run-agents',
    order: 10,
    label: () => t('nav.label'),
    locale: NS,
    inject: injected,
  }, StoryRunAgentsSection))
}

/** The two unary reads this surface joins, as it needs them. */
interface ClientApi {
  llm: {
    providers: (request: object) => Promise<{
      result: { ok: true; value: { providers: readonly ProviderDirectoryRow[] } }
      | { ok: false; error: { message: string } }
    }>
  }
  settings: {
    describe: (request: object) => Promise<{
      result: { ok: true; value: { namespaces: readonly { ns: string; value: unknown }[] } }
      | { ok: false; error: { message: string } }
    }>
  }
  credentials: {
    describe: (request: { refs: string[] }) => Promise<{
      result: { ok: true; value: { credentials: Record<string, { configured: boolean }> } }
      | { ok: false; error: { message: string } }
    }>
  }
}

/** The directory row fields this surface reads. */
interface ProviderDirectoryRow {
  provider: string
  displayName: string
  settingsNs: string
  settingsPath: readonly string[]
  active: boolean
}
