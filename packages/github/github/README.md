# dsh-github

GitHub-integration domain for the DeepSeek Harness: connect a GitHub account — through the OAuth **device flow** or a **personal access token** the operator supplies — list its repositories, **provision** one of them as a local working copy so a story-execution session can edit a clean checkout, and **pull** that copy forward later. It is the host capability behind the Web GitHub surfaces ([`@deepseek-ai/dsh-client-ui-github`](../../client/ui-github/README.md)): the Settings card, the workspace GitHub source, and the provisioning step of the user-story Develop flow. The subsystem reference is [docs/subsystems/github.md](../../../docs/subsystems/github.md).

## Feature model

Only the **device flow** is opt-in. With no GitHub OAuth App `clientId` configured, `startDeviceFlow` and `pollDeviceFlow` fail loud with `GITHUB_NOT_CONFIGURED` and `status()` reports `configured: false`, which a surface renders as "the device flow is unavailable" rather than offering an action that must fail. Every token-based operation — `connectToken`, `listRepos`, `provision`, `pull`, and the account `status()` reads back — needs no OAuth App at all, so a deployment that registers none still connects an account from a personal access token. `connectToken` validates the supplied token against `GET /user` before storing it, so a typo is refused at the point of entry instead of failing every later operation.

The connected access token is stored in the credential seam under `GITHUB_TOKEN` and re-resolved on every operation, so a disconnect or an external edit reaches the next call without a restart. Cloning runs through the harness subprocess seam (git is resolved as an executable and spawned); outbound HTTPS runs through Node's global `fetch` with a hard timeout per request. The device tracker is process-local and never persisted — a host restart drops an in-flight flow without touching a stored token — but while a flow is in flight `status()` carries its user code, verification URL, remaining lifetime, and poll interval, so a surface that mounts mid-flow adopts that flow instead of starting a second one.

## Data model

The domain is stateless across sessions (root-scoped): the only durable state is the stored access token and the on-disk clones under the clone root. `provision` clones `https://<host>/<owner>/<name>.git` into `<cloneRoot>/<owner>/<name>` (defaulting the clone root to `<harness home>/repos`) and returns the absolute path, the plain remote URL, and the branch, which a caller registers as a workspace origin via `ctx.workspaces.create({ path, source })`. An existing checkout under that path is reused as it is, so provisioning the same repo twice is idempotent; any **other** directory occupying that path fails with `GITHUB_CLONE_CONFLICT` rather than being cloned into or replaced.

The token reaches git only as the URL argument of one command, and never stays on disk: a fresh clone's `origin` is rewritten to the plain remote before `provision` returns. `pull` therefore passes the token-bearing URL explicitly rather than relying on `origin`, and fast-forwards only (`--ff-only`), so a diverged branch or a dirty working copy is reported instead of merged or discarded. A failed `origin` rewrite is reported as `GITHUB_CLONE_FAILED` rather than swallowed, because the alternative leaves a credential in the working copy unnoticed.

## Remote operations (`ctx.github`)

| Method | Purpose |
|---|---|
| `status()` | Connected account, in-flight device flow, or disconnected with the feature's opt-in state. |
| `startDeviceFlow()` | Begin one OAuth device flow; returns the user code and verification URL. |
| `pollDeviceFlow()` | Advance the flow; on authorization stores the token and returns the account. |
| `connectToken({ token })` | Validate a supplied personal access token, store it, and return its account. |
| `disconnect()` | Drop any flow and remove the stored token. |
| `listRepos()` | List the connected account's repos (newest updated first, up to 100). |
| `provision({ fullName })` | Clone the repo into the clone root and return its path, remote, and branch. |
| `pull({ fullName, path })` | Fast-forward an existing working copy from its GitHub remote. |

Rejections carry a stable code: `GITHUB_NOT_CONFIGURED`, `GITHUB_MISSING_TOKEN`, `GITHUB_TOKEN_INVALID`, `GITHUB_REPO_NOT_FOUND`, `GITHUB_REPO_FORBIDDEN`, `GITHUB_API_ERROR`, `GITHUB_CLONE_CONFLICT`, `GITHUB_CLONE_FAILED`, `GITHUB_PULL_FAILED`. A declined or expired device authorization is not an error — it is the `error` or `expired` phase of a poll. A `GITHUB_API_ERROR` names what the GitHub body reported (`error`/`error_description`, or the REST `message`) after the status, so a refused device flow states its cause instead of a bare `400`; a clone or pull failure names git's own stderr tail for the same reason.

A repository read that GitHub refuses is reported as an access failure naming the repository, because a token sees only what its scope covers: GitHub answers 404 both for a repository that does not exist and for a private one the token may not read (`GITHUB_REPO_NOT_FOUND`), and 403 when the repository is in reach but denied (`GITHUB_REPO_FORBIDDEN`). Neither can be told apart from here, so both messages point at the name and the token's permissions.

When GitHub refuses the poll cadence (`slow_down`), the poll settles as `pending` with `retryInSeconds` and the flow's tracked interval widens to it — including the interval `status()` reports, so a second surface adopting the same flow polls at the accepted rate. A caller that keeps its original timer is refused every time and the flow never settles, so `retryInSeconds` is the interval to use.

## Config

| Key | Default | Meaning |
|---|---|---|
| `clientId` | *(absent)* | GitHub OAuth App client id. Absent/empty disables the device flow; the token route stays available. |
| `scope` | `repo` | OAuth scope string. |
| `cloneRoot` | `<dsh home>/repos` | Directory repos are cloned under. |
| `dshHome` | `~/.dsh` | Harness home used when `cloneRoot` is omitted. |
| `httpTimeoutMs` | `15000` | Cap on one GitHub HTTP request. |
| `cloneTimeoutMs` | `120000` | Cap on one clone. |
| `endpoints` | production GitHub | Overrides for a proxied deployment or a test double. |

The shipped `web-app` bundle layer wires `clientId` to `process.env.GITHUB_CLIENT_ID` (`.env` or exported), so a deployment opts into the device flow by supplying that variable and needs no patch overlay. Register the OAuth App with the device flow enabled; the device flow uses no client secret and no redirect URI. A deployment that supplies no client id still works through `connectToken`.

## Extension points

- `ctx.github` — host Remote service (`@deepseek-ai/dsh-typert-protocol`).
- The service registers no durable session events; the token rides the [`@deepseek-ai/dsh-credentials`](../../credentials/credentials/README.md) `credentials/updated` seam.

## Model Experience

None, as the domain registers no tool, prompt section, or session event: connecting, listing, and provisioning are host operations, and the story-execution prompt that later runs against a provisioned checkout is owned by the client develop flow.

#### KV Cache effect

Independent: no operation contributes request tokens, so nothing here can invalidate a reusable prefix. A provisioned checkout becomes model-visible only through the tools of the session that later works in it.

## Known Limitations and Deferred Work

- The device tracker is in-memory; a host restart mid-flow requires starting a new flow.
- The access token is embedded in the clone/pull URL for the subprocess git call (the subprocess seam scrubs ambient credential-shaped env, and `origin` keeps the plain remote). A deployment that must avoid the token on the command line should supply its own clone helper.
- Repo listing is capped at the first 100 repos and does not paginate.
- Provisioning validates the repo via the connected account's access; there is no fork/Pull-Request push flow yet.
- Refreshing is fast-forward only and reports no progress while it runs: a diverged branch, a dirty working copy, and a slow transfer are all indistinguishable to a caller until git exits.
- `status()` reports a stored token whose `GET /user` read fails as **disconnected**, with no diagnostic, so a network fault reads as a lost connection.
