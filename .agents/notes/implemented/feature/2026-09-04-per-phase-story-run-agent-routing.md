# Agent Note: Per-phase model routing for story runs

Status: implemented

## Problem

A story run drove four agent phases — planning, coding, and two reviews — and sent every one of them to the same model. `StoryRunPipeline.route()` took no argument: it answered the deployment's configured provider and model, or failing that the default selection every conversation already used. The phase reached `runAgent`, but only to name the session.

The phases want different things. Planning wants breadth, coding wants instruction-following and output budget, the adversarial review wants reasoning. An operator holding three usable routes could not spend them where they earned their keep, and the two reviewers could not diverge even in principle: one call site passed `'review'` for both.

The obvious fix — provider and model fields on the story-run plugin — is the one the composition explicitly refuses. The bundle's comment on that row says naming a route there "would pin story runs to a model the operator never chose and cannot change from the UI".

## Decision

Routes live in a settings namespace, `story-run-routes`, with one optional entry per phase. `routeFor(settings, phase)` answers the pinned route or `undefined`, and `route(phase)` consults it before the two sources it already had. First match wins: this screen, then deployment config, then `agentDefaultModel`.

Absence is the design. An unset phase resolves to nothing, the caller falls through to the routing it already had, and a deployment that never opens the screen behaves exactly as before.

`StoryRunAgentPhase` gains `adversarial`, and the review loop passes the kind it was already iterating. `StoryRunUsageRole` gains the same member: once the two reviewers can run on different models, folding their spend into one role would hide the difference an operator splitting them is trying to measure.

The clarification helper is deliberately not routable. It is not one of the four agent phases, so `route()` takes an optional phase and that one caller passes none, keeping the resolution it always had rather than borrowing a neighbour's.

### Package topology

`routes.ts` in the story-run domain is import-free and holds the vocabulary and the decision; `routes-settings.ts` beside it holds the schema and `installStoryRunRoutes`, which the browser bundle must never reach. The domain's `client.ts` re-exports only the first.

`@deepseek-ai/dsh-client-ui-story-run-agents` owns the Settings surface. The client bundle admits no cross-plugin **value** import, so the surface cannot import the phase list, the namespace, or `routeFor` from the domain even though its types come from there. It carries a local mirror in `phases.ts`, and `tests/contract.client.spec.ts` asserts every value equals the domain's — the copy fails a test rather than drifting into a screen that writes where nothing reads.

### The empty-object boundary

Schemastery materialises an absent phase as `{}` rather than omitting the key, so `{}` reaches the resolver for every unpinned phase. Both implementations read a missing field as unpinned rather than trusting the static type; this is the durable-document boundary, and the surface resolves rows through the same decision so a row cannot show a route the run would not use. A test caught this: the first implementation dereferenced `entry.provider` and threw.

## Alternatives considered

**Provider and model fields on the story-run plugin config.** Smallest change, and the composition already argues against it: a configured route pins runs to a model the operator never chose and cannot change from the UI. A settings namespace is that same choice in the form a screen can edit and the pipeline reads live.

**One route per phase written through a domain Remote.** The story-run domain would have grown verbs to read and write its own configuration, duplicating what the settings transport already does for every other settings-backed surface. The namespace needs no domain verb, and the surface writes one field per phase — so two phases changed concurrently cannot overwrite each other, which a read-modify-write Remote would have had to solve.

**Keeping `review` as a single routable phase.** Half the change for most of the value, and it would have left the reviewers sharing a usage role too. The two briefs are the point: separating them is most of the reason to want per-phase routing.

**Routing the clarification helper as `plan`.** Tempting, since clarification is the pre-planning step. Rejected because it silently changes where an existing request goes for anyone who pins `plan`; a phase the screen does not offer should not inherit one it does.

**A session-scoped model list for the surface.** How `ui-model-selection` gets its models, and unavailable here — a settings screen has no session. The models are read from where they are configured instead: each provider's profile in the settings document, found through the directory entry naming its namespace and path, which is the join the Models page already performs.

## Consequences

An operator can spend distinct routes on distinct phases, which matters most on free tiers where one route is instruction-tuned and another reasons. Per-phase spend is now attributable, since the usage role distinguishes the reviewers.

The cost is a mirrored vocabulary. Three values exist twice, in the domain and in the browser surface, because the bundle gate permits no other arrangement; the contract test converts that duplication from silent drift into a failing assertion, but it is still two places to change.

`StoryRunUsageRole` gained a member. Runs recorded before this change carry no `adversarial` rows, so per-role usage is not comparable across the boundary.

The screen reads the provider directory once per mount, so a provider configured elsewhere while it is open is not reflected until it is reopened.

## Testing

`packages/project/story-run/tests/routes-settings.spec.ts` layers the routing over a real `SettingsProvider` and asserts a route saved after installation is read without reinstalling, that the two reviewers resolve apart, and that a deployment composing no settings provider still answers nothing pinned. `routeFor` is covered in the domain's own suite, including the half-written and materialised-empty entries.

The surface package carries the registration and disposal test the slot system requires, the component's behaviour, the pure catalogue join, and the vocabulary mirror. New source in both packages is at 100% statements, branches, functions and lines.
