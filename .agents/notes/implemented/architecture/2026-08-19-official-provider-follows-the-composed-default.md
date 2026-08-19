# Agent Note: The official provider is the composed default, not a compiled-in route

Status: implemented

## Problem

"The official provider" was two different things that only happened to agree.

One was the composition row every entry point reads: `agent-default-model` in `packages/bundle/base/cordis.patch.yml`, naming `deepseek-official` and `deepseek-v4-flash`. The other was three string literals in the browser half of `dsh-client-ui-settings-models` — the first-run readiness projection and the dialog beside it both selected their row by `provider === 'deepseek-official' && settingsNs === 'llm-deepseek' && settingsPath.length === 0`, and the slot registration was keyed `'deepseek-official'`.

So retargeting the product at another provider was not the configuration change it looked like. Changing the composition row moved which route a first session runs on and left the first-run step asking for a key to a route nothing would use — the user would enter a DeepSeek key, be told onboarding was complete, and have their first request fail on an unconfigured OpenRouter route. Making the step follow along meant editing, rebuilding, and re-releasing a client package, which is what `packages/AGENTS.md` forbids when it says a deployment-varying choice belongs in a validated `Config` field rather than a constant.

The choice itself was live: this deployment wants OpenRouter now and may want OpenAI later, and both are pi-ai catalog providers that `dsh-llm-pi-ai` already serves from configuration alone.

## Decision

**The route the first-run step prompts for is the route the deployment's default model names.** Not a second setting that could disagree with the first — `host.describe().provider`, joined against the `llm.providers` directory the Models page already loads. A session created without an explicit model runs on that route, so it is the only route where a key ends the first-run problem; a key for anything else leaves the user's first request unservable while the step reports success. That makes the official provider a derived fact with one source, and `ui-settings-models` names no provider at all.

`host.describe` joins in the same `Promise.all` as `llm.providers` and `settings.describe`, and a refusal fails the whole load. It is deliberately not enrichment like the `credentials.describe` call below it: an enriched failure would leave `defaultProvider` null, the step would read that as `adapter-absent`, and a first-run user would silently get no prompt at all. Failing the join surfaces as `unavailable/load-failed`, which the step already handles by standing aside and leaving Models as the diagnostic surface.

**Two composition rows carry the choice, and they move together.** `agent-default-model` selects `openrouter` with `deepseek/deepseek-v4-flash`, and the `llm-pi-ai` row declares that catalog route with `apiKeyEnv: OPENROUTER_API_KEY`. Both are pi-ai catalog facts, so the endpoint, wire protocol, and 276-model catalog come from pi-ai and only the credential reference is stated — no secret enters the file. Switching to OpenAI is `provider: openai` plus `openai: { apiKeyEnv: OPENAI_API_KEY }`; switching back to the native DeepSeek endpoint is `provider: deepseek-official` with `deepseek-v4-flash`. A profile bundle, a `--patch` overlay, or a `llm-pi-ai:` section in the user's `settings.yaml` can do any of it without touching the base bundle, and the settings path retargets a running deployment.

**`llm-deepseek` stays mounted.** The native adapter keeps `deepseek-official` registered and selectable in the model picker, so the switch is a change of default rather than a removal of a capability, and the existing e2e and package tests that name that route keep meaning what they meant. The pi-ai row no longer mounts dormant, which is the one stance this change reverses: the base bundle now ships exactly one live pi-ai route instead of none.

**The dialog was renamed, not adapted.** `DeepSeekOnboardingDialog` became `DefaultProviderOnboardingDialog` and its slot id `'deepseek-official'` became `'default-provider'`, because a file named after one vendor is the same hardcoding one level up. Per the pre-release stance the rename is complete and unshimmed; the generated `slot-catalog.ts` was regenerated with it.

## What the tests caught

The readiness projection had a test asserting that a directory row with `settingsNs: ''` produces `adapter-absent`. That case existed only because the old selector matched on the namespace, and rewriting it made the assertion vacuous — the new selector matches on the route alone. Replacing it forced the two cases that actually distinguish the new behavior: a default naming a route the directory does not carry, and a host stating no default at all.

The assembled proof is a second boot of the real composition with one overlay row moving `agent-default-model` to `openai` — a catalog route with no profile, therefore inactive. Same adapters, same two unconfigured credentials, and the first-run step stops rendering. Nothing but the default moved, so the step is demonstrably following it.

## Alternatives considered

**A dedicated `onboardingProvider` config field.** The obvious shape, and wrong twice. Browser-half client plugins receive no `config` from `cordis.yml` — `WebBootEntry` carries `id`, `url`, `rev`, `inject`, and `immediately`, and nothing else — so the field would have had to live on a host row and travel over a new wire field. And a second setting can disagree with the first: a deployment that moved its default model and forgot the onboarding field would be back to prompting for the wrong route, which is the defect this change removes.

**A `preferred` or `official` flag on the configurable-provider directory entry.** The directory is declared by each adapter, so the flag would ask `llm-deepseek` and `llm-pi-ai` to each decide whether they are the official one. That is a deployment's answer, not an adapter's, and two adapters could claim it.

**Leaving the client alone and changing only the two composition rows.** This is the whole change minus the part that makes it configurable: the product would run on OpenRouter while the first-run step still asked for a DeepSeek key. It also would not have been a switch anyone could repeat for OpenAI without another code change.

**Removing `llm-deepseek` from the bundle.** Cleaner on paper. It would drop `deepseek-official` from the picker, invalidate the e2e and snapshot scenarios that name it, and make switching back a composition addition rather than a one-line default change — cost with no matching benefit while the route is still wanted.

**Configuring OpenRouter only in `$DSH_HOME/settings.yaml`.** Already possible and unchanged by this note; it is what the Models page writes. It retargets one machine, not the shipped product, and it leaves the hardcoded onboarding route in place.

## Consequences

`ModelsSettingsState` gains `defaultProvider: string | null`, and the page store's wire face widens to include the `host` domain. Every construction of that state in a test — and every fake wire face — must now answer `host.describe`; four spec files did.

The Models page in the shipped web composition now lists an OpenRouter row from first boot, because the base bundle configures that route. Deployments that expected an empty provider list until the user added one will see it.

The `apps/web` browser lane is affected and not re-recorded here: `onboarding-usable-provider.e2e.ts` selects `Edit DeepSeek (deepseek-official)`, and the `models-settings` and `onboarding-deepseek-config` golden files predate the OpenRouter row. That lane is already red on this branch for an unrelated reason (its scenarios assert Chinese copy against an English-only dictionary while `chore/remove-chinese-i18n` is in flight), and `npm run build` — its prerequisite — currently fails on a `website/docs.ts` type error. Re-recording belongs with whichever change unblocks that lane.

A deployment whose default names a route no adapter declares configurable now gets no first-run prompt at all, where before it always got the DeepSeek one. That is the honest answer — there is no key field to offer — and Models remains reachable, but it is a behavior change for a misconfigured composition rather than a fixed fallback.
