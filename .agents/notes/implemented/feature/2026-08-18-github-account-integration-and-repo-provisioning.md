# Agent Note: GitHub account integration and repo provisioning

Status: implemented

## Problem

The user-story Develop flow could only run against a workspace that already existed on the host. Developing a story against a repository meant a person cloning it by hand outside the product and then registering that directory as a workspace, so the one action the product wanted to offer — "develop this story in this repository" — was the one thing it could not do. Doing it inside the harness needs three things the codebase had no home for: an authenticated GitHub identity, a way to learn which repositories that identity can reach, and a local checkout an agent session can edit. It also needs a connection method that works for a product with no server-side redirect endpoint, and a place to keep the resulting token that does not invent a second secret store.

## Decision

A new `github/` package group holds one package, `@deepseek-ai/dsh-github`, providing the root-scoped `ctx.github` Remote service: `status`, `startDeviceFlow`, `pollDeviceFlow`, `disconnect`, `listRepos`, and `provision`. Its browser half is `@deepseek-ai/dsh-client-ui-github`, the `github` entry (order 60) of the Settings `settings.section` list.

Connecting uses GitHub's OAuth **device flow**, so the deployment needs no redirect URI, no browser callback, and no client secret — only an OAuth App `clientId`. The `device_code` handle stays host-side; only the user code and verification URL cross the wire. One flow is tracked per host process in memory, and expiry is judged against GitHub's reported lifetime rather than a timer.

The access token is stored in the existing [credential seam](../../../../packages/credentials/credentials/README.md) under `GITHUB_TOKEN` and re-resolved on every operation, so a disconnect, an external edit of the credentials document, or a revocation elsewhere reaches the next call without a restart, and the domain caches no secret. `disconnect()` removes the value only when the resolved source is writable — a token inherited from the process environment is reported but is not the domain's to delete.

`provision({ fullName })` reads the repo (which proves the token can reach it), then clones it through the [subprocess seam](../../../../packages/subprocess/subprocess/README.md) into `<cloneRoot>/<owner>/<name>` under a whole-command deadline, reusing an existing checkout at that path. It returns the path and nothing else: the caller registers the workspace and starts the session, so this domain creates no workspace, no session, and no session events. The integration is model-free end to end.

The feature is **opt-in and states its own state**: without a `clientId`, `status()` answers `{ connected: false, configured: false }` and every operation fails with `GITHUB_NOT_CONFIGURED`. The `configured` flag exists so a surface can say "not configured" instead of offering a connect action that must fail; for the same reason `status()` carries an in-flight flow's user code, verification URL, remaining lifetime, and poll interval, so a surface that mounts mid-flow adopts the host's flow rather than starting a second one.

**The device-flow cadence belongs to the flow, not to a caller.** GitHub refuses every poll that arrives too fast (`slow_down`) and keeps refusing until the caller waits longer, so a surface that treats that refusal as an ordinary `pending` waits forever: exactly what happens when two surfaces poll one flow, each on its own correct interval. `pollDeviceFlow()` therefore reports `retryInSeconds` and widens the tracked flow's interval, which `status()` also reports, so an adopting surface starts at the accepted rate rather than re-earning the refusal.

For the same reason the surface never decides a settlement locally: an authorized or lost poll re-reads `status()`. The token is stored host-side before the account is read, so a failure after that point leaves a real connection whose only witness is the host — and a poll whose answer never arrives must not strand a card on a flow that has already ended.

Every non-2xx GitHub response reports the cause its body names (`error`/`error_description`, or the REST `message`). A bare status makes each misconfiguration indistinguishable: a device flow left disabled on the OAuth App reads as `400`, which names nothing a person can act on.

## Alternatives considered

**Web OAuth with a redirect URI.** Rejected: it requires a client secret and a publicly reachable callback route in every deployment, including local ones. The device flow reaches the same scoped token with a client id alone, and a person approving a code on github.com needs no route the harness has to own.

**A GitHub-specific token store (settings document, or a new domain).** Rejected: the credential seam already layers process environment over a managed document with `.env` fallbacks and publishes external edits, which is exactly the lifecycle a revocable OAuth token needs. A second store would duplicate the precedence rules and the file-permission handling.

**A `git` clone helper of our own (or an in-process git implementation).** Rejected: the subprocess seam already resolves executables, bounds output, and enforces deadlines with process-tree aborts. The cost of using it is that the token rides the clone URL, recorded as a limitation, because the seam scrubs credential-shaped environment from the child.

**Provisioning that also creates the workspace and session.** Rejected: it would make this domain depend on the workspace registry and session store for the sake of one caller, and the user-story client already owns destination resolution. Returning a path keeps the domain a capability rather than a flow.

**Fetching repositories with pagination and search.** Deferred, not rejected: the first consumer picks from a short list, so one page of 100 newest-updated repos is the whole surface. Pagination becomes real work when a consumer needs it.

**Persisting the device flow.** Rejected: an in-flight flow is worth less than the complexity of storing it, and GitHub's own lifetime makes a stale record useless. Reporting the live flow in `status()` covers the case that actually happens — a surface reloading while a person approves the code.

## Testing

Unit suites cover the HTTP client's classification of every OAuth error body, the tracker's lifecycle against an injected clock, the clone helper's argv and failure path, and the service's operations against credential and subprocess doubles. `tests/loader-composition.spec.ts` is the REAL-composition tier: it mounts a `cordis.yml` through the Loader over the file-backed credential provider and the local subprocess runtime, doubles only GitHub's HTTPS endpoints, and drives disconnected → device flow → authorized → list → provision → disconnect, asserting the token in a real credentials document and a real `git clone` of a real repository (its clone URL points at a repo seeded in the temp directory, so the clone is genuine and offline). The client suites cover registration and locale following, and the settings section's full device-flow arc, including adoption of a host flow, the unconfigured answer, the backoff a pending poll demands, each way a settlement resolves against the host (an authorized poll with and without an account, a lost answer over a live connection, and a flow the host no longer has), and every post-unmount answer being dropped. The composition test supplies the client id the way the shipped bundle does — a `!!js process.env` expression — and asserts the interpolated value reaches GitHub's device-code request, so a client id that failed to interpolate fails the test.

## Consequences

The Develop flow can target a GitHub repository, and the token that makes it possible has one home with one lifecycle. A deployment that configures no `clientId` ships the surface inert and says so, so the shipped composition can wire `clientId` to `GITHUB_CLIENT_ID` unconditionally: supplying that variable is the whole opt-in. Both halves sit in `packages/bundle/web-app`, not `base` — the domain's consumers are web-only, and `base` composes no `storageDomain` for the user-story list beside it.

The cost is a token on the `git clone` command line, a repo list capped at one page, and clones that are never refreshed — an earlier checkout is reused as it is, so a working copy can be arbitrarily behind its remote. Each is recorded in the [package README](../../../../packages/github/github/README.md); the first is the one to revisit if a deployment needs a credential helper instead.

Adding the group also exposed two repo-wide gaps that this change closes: `tsconfig.base.json` had no `paths` mapping for the new group (without which the tsx source launch resolves the plugin through built `lib/`), and the Cordis catalog generator had no `SERVICE_PAGE`/type-link entries for it. Both now cover `github/` and the `user-story/` group that preceded it, and both services have a subsystems page ([github](../../../../docs/subsystems/github.md), [user stories](../../../../docs/subsystems/user-story.md)).
