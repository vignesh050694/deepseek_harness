/**
 * Projecting the provider directory and the settings document into the choices
 * this surface offers.
 *
 * There is no session-scoped model list to read here. A settings screen has no
 * session, so the models come from where they are actually configured: each
 * provider's own profile in the settings document, found through the directory
 * entry that names the namespace and the path to that profile. The Models page
 * reaches them the same way.
 *
 * Everything in this module is a pure projection over data the caller fetched,
 * so the join can be tested without a transport.
 *
 * @module @deepseek-ai/dsh-client-ui-story-run-agents/client/catalogue
 */

/** One model a provider publishes. */
export interface ModelOption {
  /** Provider-owned model id, the value a route stores. */
  id: string
  /** Display name, falling back to the id when a profile names none. */
  name: string
}

/** One provider and the models its profile declares. */
export interface ProviderOption {
  /** Provider route key. */
  provider: string
  /** Human-readable name from the directory. */
  displayName: string
  /** Whether the route is currently registered and its models are requestable. */
  active: boolean
  /** The credential reference this provider's profile names, when it names one. */
  apiKeyEnv?: string
  /** The models this provider's profile declares; empty is a real state. */
  models: readonly ModelOption[]
}

/** The directory entry fields this projection needs. */
export interface ProviderDirectoryEntry {
  provider: string
  displayName: string
  settingsNs: string
  settingsPath: readonly string[]
  active: boolean
}

/** The settings-namespace view fields this projection needs. */
export interface NamespaceView {
  ns: string
  value: unknown
}

/** Walk a plain object by path, answering `undefined` at the first miss. */
function at(value: unknown, path: readonly string[]): unknown {
  let cursor = value
  for (const segment of path) {
    if (typeof cursor !== 'object' || cursor === null) return undefined
    cursor = (cursor as Record<string, unknown>)[segment]
  }
  return cursor
}

/**
 * The models one provider's profile declares.
 *
 * A profile that declares none is not an error and not a reason to hide the
 * provider: `opencode` is a real route whose address lives on each model, so it
 * appears in the directory with an empty list until someone configures one. The
 * surface has to be able to say that.
 * @param profile - the resolved profile object, or whatever stood in its place.
 * @returns the declared models, empty when the profile names none.
 */
export function modelsOf(profile: unknown): readonly ModelOption[] {
  const raw = at(profile, ['models'])
  if (!Array.isArray(raw)) return []
  const models: ModelOption[] = []
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue
    const id = (entry as { id?: unknown }).id
    if (typeof id !== 'string' || id.trim().length === 0) continue
    const name = (entry as { name?: unknown }).name
    models.push({ id, name: typeof name === 'string' && name.length > 0 ? name : id })
  }
  return models
}

/**
 * Join the provider directory to the settings document.
 * @param providers - the directory, in its declaration order.
 * @param views - every settings namespace the host described.
 * @returns one option per provider, models included.
 */
export function projectProviders(
  providers: readonly ProviderDirectoryEntry[],
  views: readonly NamespaceView[],
): readonly ProviderOption[] {
  const byNamespace = new Map(views.map(view => [view.ns, view]))
  return providers.map((entry) => {
    const view = byNamespace.get(entry.settingsNs)
    const profile = view === undefined ? undefined : at(view.value, entry.settingsPath)
    const apiKeyEnv = at(profile, ['apiKeyEnv'])
    return {
      provider: entry.provider,
      displayName: entry.displayName,
      active: entry.active,
      ...typeof apiKeyEnv === 'string' && apiKeyEnv.length > 0 ? { apiKeyEnv } : {},
      models: modelsOf(profile),
    }
  })
}

/**
 * Keep only the providers this deployment can actually send a request on.
 *
 * The directory lists every route the adapters know — dozens of them — and
 * offering all of those as choices would let an operator pin a phase to a
 * provider with no key, which fails at the moment that phase runs rather than
 * at the moment the choice is made. A provider qualifies when its profile names
 * a credential reference that is configured; one that names no reference needs
 * none and qualifies on that basis.
 * @param providers - every joined provider.
 * @param credentials - configured state per credential reference, as the host
 * described it; a reference absent from the map counts as unconfigured.
 * @returns the providers worth offering, in directory order.
 */
export function usableProviders(
  providers: readonly ProviderOption[],
  credentials: Readonly<Record<string, { configured: boolean }>>,
): readonly ProviderOption[] {
  return providers.filter((entry) => {
    if (entry.apiKeyEnv === undefined) return true
    return credentials[entry.apiKeyEnv]?.configured === true
  })
}

/**
 * The selection an unpinned phase falls through to.
 *
 * Shown rather than left blank: "inherited" and "unset" look identical in a
 * table of empty cells, and only one of them means the phase will not run.
 * @param views - every settings namespace the host described.
 * @param namespace - the namespace carrying the default model selection.
 * @returns the default provider and model, or `undefined` when none resolves.
 */
export function defaultRouteOf(
  views: readonly NamespaceView[],
  namespace: string,
): { provider: string; model: string } | undefined {
  const view = views.find(entry => entry.ns === namespace)
  if (view === undefined) return undefined
  const provider = at(view.value, ['provider'])
  const model = at(view.value, ['model'])
  if (typeof provider !== 'string' || provider.length === 0) return undefined
  if (typeof model !== 'string' || model.length === 0) return undefined
  return { provider, model }
}
