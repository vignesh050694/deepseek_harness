# dsh-client-ui-story-run-agents

The **Story run agents** entry (order 80) of the Settings `settings.section` list: the surface that pins each of a story run's four agent phases to its own provider and model. The [`@deepseek-ai/dsh-story-run`](../../project/story-run/README.md) domain owns the routes — it installs their settings namespace and reads it live on every request — so this package holds no store and persists nothing of its own.

## Surface

- **One row per phase.** Plan, Code, Review and Adversarial, in the order a run reaches them, each with a provider select, a model select, and the route it resolves to. The two reviewers are separate rows because the domain routes them separately: they read the same diff with opposite briefs, and an operator who wants the adversarial pass on a stronger model has nowhere else to say so.
- **Resolution is shown, not implied.** A phase left on **Use default** still displays the model it will run on, dimmed and labelled `inherited from Models`. In a table of empty cells "inherits the default" and "is not configured" look identical, and only one of them means the phase runs. When no default resolves either, the row says so instead of showing a blank.
- **Only providers you hold a key for.** The adapter directory lists dozens of routes; the provider select offers the ones whose profile names a credential reference the host reports as configured, plus any provider naming no reference at all because it needs none. Offering the rest would let a phase be pinned to a route that fails when that phase runs rather than when the choice is made.
- **A provider with no models is a real state.** `opencode` is a configurable route whose address lives on each model, so it appears in the directory with an empty list until a model is configured. Choosing it reports `No models configured` and the phase falls back rather than pinning a route that names no model.
- **Choosing a provider pins immediately**, on that provider's first model. There is no draft and no Save: the settings document is the only state, so what the table shows is what the next phase reads. Waiting for a second choice would leave the row in a state the document cannot represent, since a provider without a model routes nothing.
- **Absence is the rest state.** A deployment that never opens this section pins nothing, every phase falls through to the routing it already had, and runs behave exactly as they did before the section existed.

## Composition

`apply` registers one `settings.section` entry and one locale namespace (`storyRunAgents`), both as `ctx.effect()` registrations, so unloading the plugin removes the section and frees the namespace.

The routes ride `ctx.settingsScope`, not a domain Remote: the story-run domain publishes no verb for them, and the settings transport is what every settings-backed surface already writes through. Each phase is one top-level field of the namespace, so pinning is `set(phase, route)` and clearing is `unset(phase)` — no read-modify-write, and two phases changed concurrently cannot overwrite each other.

The provider directory and its models come from `llm.providers` joined to `settings.describe`, the same join the Models page performs, then narrowed by `credentials.describe` over only the references that join actually found — a second round trip that is skipped entirely when no profile names one. There is no session on a settings screen to ask for a session-scoped model list, so the models are read from where they are configured: each provider's own profile in the settings document, found through the directory entry naming its namespace and path. The join is a pure projection (`projectProviders`, `defaultRouteOf`) over data the plugin fetched, so it is tested without a transport.

The namespace constant and the phase vocabulary are imported from `@deepseek-ai/dsh-story-run/client`, whose routing module is import-free by construction; the schema and the host installation live in a sibling module the browser bundle never pulls in.

## Model Experience

None, as the plugin is browser chrome: it registers a settings section and one locale namespace, and the values it writes are read by the host when a story run starts a phase.

#### KV Cache effect

Indirect, and only across runs. Nothing this surface renders reaches a model request, but changing a phase's route changes which model the next run's phase is sent to, and a different model shares no reusable prefix with the previous one. Within a run nothing changes: the route is resolved per request from a document this surface is not editing mid-phase.

## Known Limitations and Deferred Work

- The clarification helper is not routable. It is not one of the four agent phases and keeps the resolution it always had, so a deployment that pins every phase still sends clarification on the deployment default.
- Reasoning effort is not part of a pinned route, though the default model selection carries one. A phase pinned here runs at the provider's default effort.
- The section does not report whether a pinned route is still valid. A model removed from a provider's profile after it was pinned leaves the row showing an id the select can no longer offer, and the failure surfaces when that phase next runs.
- Nothing shows what a phase's route costs. Per-phase spend is recorded by the domain and rendered on the Token consumption page, which this section does not link to.
- The provider directory is read once per mount. A provider configured in another tab while this section is open is not reflected until it is reopened.
- A refused credential read is indistinguishable from no keys being set: both leave the provider list empty. The section reports the failure, but the two states read the same in the selects.
- A phase pinned to a provider whose key is later removed keeps its stored route. The row still shows it, and the failure surfaces when that phase next runs.
