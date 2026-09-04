# Agent Note: A story run works in every repository its project holds

Status: implemented

## Problem

A run checked out exactly one repository. `StoryRunSandbox` carried one `repository`, one `workdir`, one `baseBranch`; provisioning read `story.repository` and refused to start without it.

Projects had already outgrown that. `Project.repositories` is a list, and a real project splits a front end from the service it calls. Under one repository per run, a change spanning the two was two stories, two branches, two pull requests — and neither reviewer could see the contract between them, because the other repository was not in its checkout. The adversarial reviewer's whole job is finding the inputs under which a change fails, and half the inputs were in a tree it could not read.

Preview had the same shape of gap: it served the one checkout a run owned, which for a front-end story meant a UI whose every request failed.

## Decision

A run works in every repository its project holds, always. A story cannot narrow it: which repositories a change touches is a question about the code, and the coding phase answers it by editing what the work needs — publishing then opens a pull request only where a commit landed. Deciding it on the story instead would fix the answer in advance and be wrong exactly when a change turns out to span a boundary nobody expected.

What a story chooses is where each repository starts. `ProjectStory.sources` carries one `{ repository, baseBranch }` per repository, replacing the single `repository` and `baseBranch` fields, and the create-story form renders one source-branch select per repository rather than a picker that chose which repository to work in.

`StoryRunSandbox` now carries the run's own directory and a `StoryRunCheckout[]`. Each repository is cloned into its own subdirectory named for the repository, all on one branch name. The agent's shell is bound to the **run directory**, not to a checkout, so both trees are reachable from one command and the tool description lists which directory is which — the model cannot infer that.

Each phase fans out over the checkouts: the repository context labels each tree, the diff concatenates per repository under a `===== owner/name =====` header, and the commit runs in each checkout. `StoryRun.pullRequests` replaces `pullRequest`, one entry per repository, each carrying its `repository`.

Publishing skips a repository with no commits. It counts `git rev-list --count origin/<base>..HEAD` before pushing, because an untouched repository would otherwise get an empty branch and a pull request refused for having no commits between it and its base — a confusing way to report "this story did not need that repository". A run where no repository was touched fails with `STORY_RUN_NO_CHANGES`, which is the same judgement the coding phase already makes.

### Where the run's own files live

The spec packet is written at the run directory rather than into a checkout. It belongs to the run, not to any one repository, and at the root it sits outside every git tree — so no `excludeFromGit` call is needed to keep it out of the commits, and a second repository does not get a second copy.

Preview's log and pid move for the same reason. `launchScript` cds to the run directory and writes `.dsh/preview.log` relative to it, while the dev command runs in a checkout named by the new `directory` field. Before this, those two files were inside the one checkout and were swept into the run's commits by `git add -A`; they are visible in the pull request that prompted this work.

### Which checkout a preview runs in

One tunnel forwards one port, so preview cannot serve two dev servers. `claimedCheckout` probes each checkout in provisioning order and takes the first that any detection rule claims, falling back to the first checkout so an operator-supplied command still runs somewhere with a repository in it rather than at the run root, where nothing servable sits.

## Alternatives considered

**Leaving one repository per run and splitting full-stack work into two stories.** The status quo, and it is honest about what the pipeline does — but it makes the reviewers structurally unable to check a cross-repository contract, and no amount of story discipline fixes that. The reviewers are the product here.

**A monorepo convention.** Sidesteps everything, and is not available: the repositories exist and are separate.

**Cloning every repository but running agents per checkout.** Keeps each phase single-repository and avoids the fan-out. Rejected because it reintroduces the original problem inside the run — an agent bound to the front-end checkout still cannot read the API it calls — while paying the cost of the extra clones anyway.

**Letting a story name the one repository it works in.** This is what shipped first and it was wrong. It reads as a scoping control, so the natural thing to do with a two-repository project is pick one — which is exactly the decision that should not be made before the code has been read. The repository selector became a source-branch selector per repository, and the scoping went away entirely.

**A `repositories` subset on the story.** Would let one story name two of a project's five. Deferred: nothing asks for it yet, and it reintroduces the same failure in a smaller form — a subset chosen in advance is still a guess about where a change reaches.

**Keeping `pullRequest` singular and recording only the first.** Would have left the surface honest for one repository and silently wrong for two.

## Consequences

A full-stack story is one run, one branch name, and one review pass that reads both diffs. That is the point, and it is the only way the adversarial reviewer sees a contract that spans repositories.

The cost is spread across the run. The diff budget is now shared: two repositories split `maxDiffBytes` between them rather than each getting the whole allowance, so a large change in both is truncated sooner. And the pull requests a run opens are independent — nothing links them, and nothing stops one being merged without the other.

Preview serves one checkout. A front end previewed alone still has no backend; the change makes the choice explicit and documented rather than accidental.

The durable shape changed with no migration, per the pre-release stance. Runs recorded before this load with an empty `repositories` list and no pull requests, which is what the schema defaults give them.

## Testing

`launchScript` covers both the directory-scoped and run-root forms, asserting the log path stays relative to the run directory while the command cds into its checkout. The bash tool's description is covered for one repository and for two, since the directory listing it gives the model is the only way the agent learns the layout. The existing durable-shape test now asserts that a run which failed before its clone carries an empty repository list and still loads.
