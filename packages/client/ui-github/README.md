# dsh-client-ui-github

Browser surfaces for the [`@deepseek-ai/dsh-github`](../../github/github/README.md) domain: the **GitHub** entry (order 60) of the Settings `settings.section` list, and the repository chooser that occupies [ui-workspace](../ui-workspace/README.md)'s two GitHub-flow holes. The Settings card connects an account and shows what it can reach; the chooser turns a chosen repository into a provisioned working copy the workspace surface adopts, and serves the refresh a Workspace row asks for. The host domain is the only authority for connection facts; this package holds no store and no session binding.

## Surface

- **Connect.** Two routes, both offered wherever an account is missing. The device flow shows the user code and a link to GitHub's verification page, then polls on the interval GitHub reported until the flow settles, widening it to any `retryInSeconds` a poll demands — two surfaces polling the same flow are refused until one of them backs off. A flow already in flight on the host — one started in another tab, or before this page reloaded — is adopted from `status()` rather than restarted, so the same code stays on screen. The token route takes a personal access token in a password field and reports the account it belongs to; a deployment with no OAuth client id keeps that route and gets the device flow's absence stated instead of an action every attempt would reject.
- **Connected (Settings).** The account login and avatar, its repositories with a badge on the private ones, and a disconnect action.
- **Repository chooser.** A dialog listing what the connected account can see, filtered by a substring of the identity or description and ordered either by GitHub's own recency or by name. Selecting a repository and confirming clones it, showing the clone in progress, and hands the owner the working copy path with the origin to record for it. Every refusal a person can answer by choosing again — a repository the token cannot read, an occupied directory, a clone git refused — stays in the dialog with the host's own message and leaves the list up; only a connection that cannot be read at all reaches the owner's error surface.
- **Refresh.** A Workspace row's Pull request runs `pull` for that working copy in its own small dialog, reporting progress while git runs and keeping a failure readable until it is dismissed. The request settles exactly once, so the row can raise another.
- **Failures.** A rejected connection call is reported in the surface that made it; a rejected or expired device authorization is reported there too, so an expiry stays readable after the flow that ended is gone. A settled or lost poll re-reads `status()` rather than deciding locally, so a connection whose answer was lost — or a flow the host no longer has — resolves on its own instead of leaving the surface waiting.

## Composition

`apply` registers one `settings.section` entry, one repository chooser into each of the two GitHub-flow holes, and one locale namespace (`github`). All are `ctx.effect()` registrations, so unloading the plugin removes every surface and frees the namespace; the chooser pair installs through nested `slots.inject()` calls because either declaring ui-workspace entry may activate later or replace its declaration. The chooser carries no `locale:` declaration of its own — it renders inside another package's slot — so its copy arrives through the injected face. Every verb rides `ctx.remote.github` — declared as an explicit `remote.github` injection, so the surfaces load only once the generated Remote contribution is mounted. The poll loop is one shared hook (`useDeviceFlowPolling`), so both connecting surfaces honor GitHub's cadence the same way.

## Model Experience

None, as the plugin is browser chrome: it registers a settings section, two flow occupants, and one locale namespace, and every verb it drives is a host Remote call.

#### KV Cache effect

Independent: nothing these surfaces render or call reaches a model request, so they cannot invalidate a reusable prefix.

## Known Limitations and Deferred Work

- The Settings repository list is display-only; choosing a repository happens in the chooser or the user-story surface.
- Cloning and refreshing report progress as an indeterminate state, not a percentage: the host operations settle once, so there is no transfer progress on the wire to render.
- Polling runs only while a connecting surface is mounted; closing it leaves the device flow in flight on the host until it is adopted again or expires.
- The remaining device-flow lifetime is not counted down in the UI, so an expiry becomes visible on the poll that reports it rather than as it approaches.
- The chooser lists only the first page the host returns (100 repositories) and has no way to reach a repository outside it.
