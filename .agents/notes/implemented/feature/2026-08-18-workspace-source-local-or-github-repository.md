# Agent Note: Workspace source — a local directory or a GitHub repository

Status: implemented

## Problem

Adding a Workspace had one route: pick a directory that already exists on the host ([one route to add a Workspace](../simplification/2026-07-31-one-route-to-add-a-workspace.md)). Getting a repository into the product therefore meant cloning it by hand outside the harness and then adopting the result, or going through the user-story Develop flow, which provisions a checkout only as a side effect of executing a story. A person who simply wants to work in a repository had nowhere to say so.

Three things were missing beyond the trigger. The Workspace record could not say where its directory came from, so nothing downstream could distinguish an adopted folder from a checkout the harness made — and a provisioned Workspace could therefore never be refreshed, because the identity and remote needed to refresh it existed only in the response that created it. The GitHub domain could clone but never pull, and `provision` addressed repositories through a URL that escaped the `owner/name` separator, so every real provisioning attempt read as a repository that does not exist. Connecting required an OAuth App: a deployment with no `clientId` had no way to reach GitHub at all, which made the whole source unreachable rather than merely un-automated.

## Decision

A Workspace has a **source**, and adding one begins by choosing it.

`WorkspaceSource` is `{ kind: 'local' }` or `{ kind: 'github', fullName, remoteUrl, defaultBranch }`, durable on the workspace record and projected on `WorkspaceView`. The origin is an argument to `create` (`create(path, { title?, source? })`, and `workspace.create({ path, source? })` on the wire), never something the registry infers: only the caller that produced the directory knows how it came to exist. The field is **defaulted at the durable boundary** rather than optional, so a record written before it existed — and every directory the header-only history bootstrap groups — reads as the local adoption it was, and no reader branches on absence. Re-adopting a path keeps the source its first registration recorded, exactly as it keeps its title: the first registration owns the record.

**Sources are composed, not enumerated.** ui-workspace declares a second `single` child hole per surface — `sidebar.workspaces.githubFlow` and `conversation.hero.workspace.githubFlow` — beside the existing directory-flow holes, and ui-github's repository chooser fills them. What the add action does follows from which holes are occupied: both, and it raises the **Setup Workspace Source** choice; one, and it raises that flow directly; neither, and the surface offers no add affordance at all. That is the same rule the earlier decision used to suppress a one-row popover — a dialog offering a single option costs a click and offers nothing to choose between — and it is why the earlier decision's rejected "keep the menu shell for entries we might add later" is not reversed so much as answered: the entry arrived, so the choice exists.

The seam keeps the dependency direction the directory flow established. ui-workspace owns the triggers, the source choice, the adoption (`createWorkspace({ path, source })`), and the retryable error dialog, whose **Choose again** reopens the flow that failed rather than a fixed one. The occupant owns everything between `open` and the result: connecting an account, listing repositories, filtering and ordering them, and cloning the chosen one, reporting back one provisioned working copy — the path plus the origin to record for it. ui-workspace never learns what a repository is, and ui-github never learns what a Workspace is.

**A refusal a person can answer by choosing again stays where the choosing happens.** A repository the token cannot read, a target directory already occupied, a clone git refused: each of these leaves the chooser's list up with the host's own message, because the answer to all three is to pick something else. The owner's `onError` arm is reserved for a failure with no list to return to — a connection that cannot be read at all — so the retryable dialog never appears over a dialog that could have handled it.

`pull` is the second arm of the same hole rather than a second occupant. A Workspace row whose source is `github` carries a **GitHub** chip and a **Pull latest changes** action, present only while the occupant that performs it is composed; selecting it hands that occupant the repository identity and path, and the occupant owns the progress and failure surfaces, reporting settled exactly once so the row can raise another request. Nothing about the pull passes through ui-workspace, which is what keeps the row menu free of GitHub vocabulary.

### The host half

`ctx.github` gains `connectToken({ token })` and `pull({ fullName, path })`, and `provision` returns `remoteUrl` alongside the path and branch so the caller can record the origin.

**Only the device flow is the deployment's opt-in.** `clientId` gates `startDeviceFlow` and `pollDeviceFlow`; `connectToken`, `listRepos`, `provision`, `pull`, and the account `status()` reads back need no OAuth App. `status()` therefore reads the stored token first and reports `configured` as "the device flow is available" rather than "the feature is on", so a deployment that registers no OAuth App still connects an account from a personal access token — and the Settings card offers that route beside the device flow instead of stating that GitHub is unconfigured. `connectToken` validates against `GET /user` before storing, so an unusable token is refused at the point of entry instead of failing every later operation, and never replaces a working connection.

**Provisioning refuses rather than resolves an ambiguous target.** An existing checkout of the same repository is reused (provisioning stays idempotent, which the Develop flow depends on), but any other directory occupying the target path fails with `GITHUB_CLONE_CONFLICT`. Cloning into or over it are both wrong for a directory the harness did not create.

**No credential stays at rest in a working copy.** The clone URL carries the token, so a fresh clone's `origin` is rewritten to the plain remote before `provision` returns, and `pull` passes the token-bearing URL as an explicit argument rather than relying on `origin`. A failed rewrite is reported as `GITHUB_CLONE_FAILED` rather than swallowed: the alternative leaves a token in a directory the operator will later hand to a session, unnoticed. Pulling is `--ff-only`, so a diverged branch or a dirty working copy is reported instead of merged or discarded — the harness never resolves a person's uncommitted work.

Two defects in the existing domain are fixed here because provisioning could not work without them: `fetchRepo` now encodes the `owner` and `name` segments separately (encoding `owner/name` whole escaped the separator, so GitHub answered 404 for every repository that exists), and a refused repository read is classified by status — 404 as `GITHUB_REPO_NOT_FOUND`, 403 as `GITHUB_REPO_FORBIDDEN` — into one sentence naming the repository and the token's permissions, since a token sees only what its scope covers and the two cases are indistinguishable from here. Clone and pull failures now carry git's own stderr tail for the same reason a non-2xx GitHub response carries its body: an exit code names nothing a person can act on.

### The device-flow poll loop has one owner

Both connecting surfaces — the Settings card and the chooser — poll through `useDeviceFlowPolling`, which owns the cadence rules (widen to `retryInSeconds`, never poll faster than the widest interval GitHub asked for) and reports settlements as outcomes its caller interprets. The callback rides a ref, so a caller that rebuilds it every render cannot restart the timer before it elapses. Duplicating that loop per surface would have duplicated exactly the rule whose absence made the flow hang silently.

## Alternatives considered

**A free-text path field in the Local pane, as the story describes.** Rejected: the composed picker *is* the local pane, and it already has a click-to-edit path zone next to its browsing columns and its **New folder** affordance. A second path editor in the source dialog would mean typing a path in one dialog that reopens a dialog with its own path field — two vocabularies for one outcome, which is what the earlier one-route decision removed. The capability the story asks for is present; the widget lives one dialog deeper.

**Report duplicate-path adoption as an error.** Rejected: `workspace.create` is documented and tested as idempotent per canonical path, several e2e scenarios adopt the same directory repeatedly, and the registry already guarantees at most one record per path — which is what "the path is not already used by another workspace" asks for. Turning re-adoption into a failure would break that contract to restate a guarantee it already provides.

**A vendor-neutral `repoFlow` hole with the occupant supplying its own label.** Rejected under "require a current owner and need": one occupant exists, the durable `WorkspaceSource` discriminant already names `github`, and a neutral hole would have to route its label and copy up through the owner contract to render a choice. Naming the hole `githubFlow` keeps the seam honest about what fills it; a second provider is a smaller change than the indirection it would have paid for now.

**A percentage clone progress, as the story illustrates.** Rejected as unimplementable behind the current wire: `provision` settles once, so any percentage would be invented. The chooser shows an indeterminate "Cloning <repo>…" state and the limitation is recorded; streaming git's progress would be a separate wire change.

**A `pull` verb on ui-workspace's injected face instead of the flow hole.** Rejected: it would put a GitHub operation on the contract of a package that must work without GitHub composed, and it would need its own progress and failure surfaces beside the occupant's. Routing the request through the hole keeps one owner for the operation and one place its failures render.

**Keeping `configured: false` as "the feature is off".** Rejected once the token route existed: the flag would then hide a route that works, which is exactly the dead end an operator hits when a deployment has no OAuth App. `configured` now describes the device flow, and the surfaces offer what is actually available.

## Testing

The registry's stored-record fixtures deliberately omit `source`, so every existing seeding case now proves continuously that the durable default upgrades a legacy record; two new cases cover recording a provisioned origin, keeping it across re-adoption, and defaulting a plain adoption. The apiproxy suite asserts the origin round-trips through `create` and the list projection.

The github REAL-composition test — a real Loader tree over a real local origin repository — now also asserts that the checkout's `origin` carries no credential after provisioning and that `pull` fast-forwards it onto a commit made in the origin afterwards, so the token scrub and the refresh are proven end to end rather than through spawn arguments alone. Unit coverage adds the segment-encoding fix, the 403/404 classification, the conflict refusal, the token route (accepted, blank, refused, and a non-authorization failure), and the pull path checks.

On the browser side the chooser has its own suite driven through the owner conversation (connect routes, filtering, ordering, cloning, every refusal arm, the refresh arm, and unmount-in-flight for each async path), the picker suite covers the source choice and its degradation to a single composed source, and the row suite covers the chip and the refresh action's presence rules. `WorkspaceBrowser` and `WorkspacePicker` remain under their documented GUI coverage exemption, so their new paths are covered by behavior tests rather than the per-file gate.

The web e2e helpers now answer the source choice with **Local** before driving the directory dialog. The step is conditional on the dialog being present, so the helpers keep working in a composition with one source.

## Consequences

- A Workspace's origin is durable and never revised: there is no action that converts a local Workspace into a provisioned one or the reverse, and re-adopting a path cannot correct a source recorded wrongly.
- A composition without ui-github keeps exactly the previous behavior — one route, no choice, no chip, no refresh action — so the earlier one-route decision still describes that composition.
- The GitHub source is reachable without an OAuth App, at the cost of a token pasted into a browser field; the token is validated before storage and stored only in the credential seam, but it is still a long-lived credential a person handles by hand.
- `git pull --ff-only` refuses more often than a merge would. A Workspace with local commits or uncommitted changes reports a failure the operator must resolve in a terminal; the product deliberately owns no conflict resolution.
- Cloning and refreshing are opaque while they run. A large repository shows an indeterminate state for as long as it takes, with no way to cancel from the dialog.
- `status()` still reports a stored token whose `GET /user` read fails as disconnected, so a network fault during the chooser's opening read looks like a lost connection. The wire needs a "connected, account unreadable" state to fix it; that is recorded as deferred work in the package README rather than papered over here.
