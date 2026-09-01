# Projects and Story Runs

Two root-scoped domains behind the Projects surface. [dsh-project-management](../../packages/project/project-management) (`ctx.projects`) owns the durable list a person edits: projects, their linked repositories, their modules, and the story cards on the board. [dsh-story-run](../../packages/project/story-run) (`ctx.storyRuns`) owns what happens when one of those stories is run — the clarification questions a model decided to ask, the plan it derived from the repository it checked out, the code it wrote in a sandbox, and the two reviews that judged the result.

The split is ownership, not layering. A story is a person's statement of intent and survives every run of it; a run is one attempt at that intent and carries everything that attempt produced. Re-running a story after a failure mints a second run and leaves the first readable.

Source: [`packages/project/story-run/src/types.ts`](../../packages/project/story-run/src/types.ts)

## Where a run executes

Every run works on a machine configured in the [remote-host domain](remote-host.md), never on the machine hosting the harness.

Provisioning clones the story's repository into a directory of the run's own under the configured `sandboxRoot`, and each phase agent's session is bound to that directory through `ctx.remoteHosts.bindSession()` **before the agent is created**, so the agent's first command already runs in the checkout. A deployment with no configured sandbox cannot start a run at all: `start` fails with `STORY_RUN_NO_SANDBOX` rather than falling back to local execution, and a deployment with several refuses to guess between them.

**Phase agents do not go through the [shell seam](shell.md).** The pipeline registers their only shell itself — `bash`, bound to the run's checkout, mounted on each agent's own scoped catalog through `CreateAgentOptions.setup`. It resolves the session's binding and refuses when there is none, so it has no local arm to fall back to.

That is a platform correctness decision, not a preference. `ctx.shell` resolves to whatever executor a deployment composed, and only some route: the shipped Web composition mounts [`bash-remote`](../../packages/remote-host/bash-remote) on Linux and macOS and a LOCAL PowerShell executor in its place on Windows. A phase agent given the seam's `tool-bash` on a Windows-hosted harness would run the run's commands on the operator's own machine, against a directory that is not the checkout — so the `story` preset carries no shell row at all, and needs no `process.platform` guard.

The GitHub token reaches the clone over that connection's stdin and is read into a shell variable, so it is never a command argument and never written into `.git/config`. `GithubService.checkoutCredentials()` — the host-only accessor this is done with — is deliberately not a Remote: the rule the [GitHub domain](github.md) keeps is that the token never leaves the host.

## The phase machine

| Phase | What runs | What ends it |
|---|---|---|
| `provisioning` | `git clone` of the base branch into the run's directory, then the work branch | the checkout exists |
| `clarifying` | one auxiliary model request per round, given the story plus the checkout's own tree, README, and recent commits | the model asks nothing, the answers arrive, or `maxClarificationRounds` is spent |
| `planning` | one agent reading the repository | a plan whose JSON parses |
| `coding` | one agent implementing the plan, then a commit and a diff read back over SSH | the diff is recorded |
| `reviewing` | one correctness-review agent and one adversarial-review agent over that diff | no blocking finding, or `maxCodingPasses` is spent |
| `done` / `failed` | nothing | terminal |

A blocking finding sends the run back to `coding` with the findings as its task. Findings that survive the last pass are recorded on the run rather than retried, and the run still reaches `done` — the pipeline reports what it could not fix instead of looping.

Nothing here deploys. `done` means the work is committed on the run's branch in the sandbox.

`advance()` is re-entrant rather than one long function: it reads the run's stored phase and drives forward from it. That is what lets `clarifying` — the only phase that waits on a person — survive a process restart and resume from the durable record instead of a live closure.

## The model route

A run's phases go out on the deployment's default model selection — the one the Models page writes and `ctx.agentDefaultModel` serves — unless the `story-run` row states `provider` and `model` itself. The selection is read per request rather than cached at construction, so changing the model in Settings reaches the next phase without restarting the harness. Stating one field without the other fails at load with `STORY_RUN_NO_MODEL_ROUTE` rather than resolving half a route at the first phase of the first run.

## What the model decides, and what the domain decides

The domain owns the sequence, the budgets, and the parse. The model owns every piece of content: which questions are worth asking and what control each one needs, what the plan is, what the code becomes, and what the reviews object to. No brief names a language, framework, test runner, or file layout; each agent reads those facts off the checkout, which is what makes one pipeline correct for every repository a project links.

A phase whose answer does not parse fails the run with `STORY_RUN_MODEL_OUTPUT_INVALID` rather than storing a guess.

An answer that never arrived is not the same as one that arrived in the wrong shape, and the pipeline does not report it as one. Each phase reads the reason its agent's turn ended off the session log — a provider that refused the request, the phase deadline, a cancel, an answer cut off at the output ceiling — and uses it only when the answer failed to parse, so it explains an absent answer and never contradicts one the model actually gave. A review whose turn ended that way is recorded as a review that **did not complete**, with the reason and no findings: it judged nothing, so calling it an approval would report an unreviewed change as a clean one, and inventing a finding would send a coding pass off to fix a defect nobody found. The surface and the pull-request body both say which reviews did not complete.

Phase agents run under `agentMaxTokens` (default 16384) per message rather than the provider's own ceiling, which is the model's full output capacity. A gateway that bills per request reserves that whole capacity against the account balance while a request is in flight, so an unstated ceiling makes every phase reserve headroom it will never use — and requests get refused for funds that were only committed, not spent.

## Clarification rounds

A question carries the control the model chose for it, and a surface renders exactly that: `single` is a radio group, `multiple` a checkbox group, and `text` a free-text input. `allowCustom` adds an "Other" field beside the choices where an answer outside them is plausible; it is always false for a `text` control, whose whole answer is already free text.

`answer` validates against the round it names: an option that was never offered, a question that was never asked, a second choice on an exclusive question, and a stale round number are each refused rather than partially applied. The round budget (`maxClarificationRounds`, default 2) is a ceiling on exchanges, not a quota — a model with no questions goes straight to planning.

## Failure and cancellation

The **first terminal cause wins**. A cancel records its cause and then aborts the driver, and the abort error that arrives afterwards does not overwrite the reason a person will read. Cancellation does not wait for the driver to settle: a phase can be blocked in an await that carries no signal — a provider request, an SSH handshake — and a cancel that waited for it would hang the caller.

A failed run leaves its checkout on the sandbox: a run worth diagnosing is worth being able to look at.

Phase transitions are announced through `story-run/advanced` at the write that commits them, never before.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — this section is byte-identical in both language sides of the page. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxprojects--projectservice"></a>

### `ctx.projects` — `ProjectService`

The ProjectService: manages projects and stories in PostgreSQL storage.

```ts cordis-catalog
/**
 * List all stored projects.
 * @returns List of all stored projects.
 */
@Remote('list') list(): Promise<ProjectListResult>

/**
 * Create a new project with optional linked repositories.
 * @param request - Project creation payload with name, description, and repositories.
 * @returns Created project snapshot.
 */
@Remote('create') async create(request: CreateProjectRequest): Promise<CreateProjectResult>

/**
 * Delete a project by id.
 * @param request - Project identifier payload.
 * @returns Deletion confirmation.
 */
@Remote('delete') async delete(request: DeleteProjectRequest): Promise<DeleteProjectResult>

/**
 * Create a story in a project.
 * @param request - Story creation payload including title, priority, branch, and module info.
 * @returns Created story snapshot.
 */
@Remote('createStory') async createStory(request: CreateStoryRequest): Promise<CreateStoryResult>

/**
 * Update a story's status (e.g. move across kanban columns).
 * @param request - Status update payload with story ID, project ID, and target status.
 * @returns Status update confirmation.
 */
@Remote('updateStoryStatus') async updateStoryStatus(request: UpdateStoryStatusRequest): Promise<UpdateStoryStatusResult>

/**
 * Delete a story from a project.
 * @param request - Story deletion payload with story ID and project ID.
 * @returns Deletion confirmation.
 */
@Remote('deleteStory') async deleteStory(request: DeleteStoryRequest): Promise<DeleteStoryResult>
```

Source: [`packages/project/project-management/src/index.ts:107`](../../packages/project/project-management/src/index.ts)

<a id="ctxstoryruns--storyrunservice"></a>

### `ctx.storyRuns` — `StoryRunService`

The StoryRunService (`ctx.storyRuns`): the durable run store, the Remote surface over it, and the pipeline that advances a run.

```ts cordis-catalog
/**
 * Read stored runs, newest last.
 * @param request - optional project filter.
 * @returns the matching runs in creation order.
 */
@Remote('list') list(request: ListStoryRunsRequest): Promise<ListStoryRunsResult>

/**
 * Read one run.
 * @param request - the run to read.
 * @returns the run, or an empty result when no run carries that id.
 */
@Remote('get') get(request: GetStoryRunRequest): Promise<GetStoryRunResult>

/**
 * Begin one run for one story: record it, then drive it in the background
 * until it needs an answer. The call returns as soon as the record exists,
 * because provisioning clones a repository and a browser must not wait on
 * that.
 * @param request - the story to run and the sandbox to run it on.
 * @returns the run as recorded, before the first phase completes.
 * @throws {@link StoryRunError} when the story is unknown, already running,
 * names no repository, or the deployment has no unambiguous sandbox.
 */
@Remote('start') async start(request: StartStoryRunRequest): Promise<StartStoryRunResult>

/**
 * Record the answers to one open clarification round and resume the run.
 * @param request - the run, the round being answered, and the answers.
 * @returns the run after the answers were recorded.
 * @throws {@link StoryRunError} when the run is unknown, no round is open,
 * the round number is stale, or an answer names something that was not asked.
 */
@Remote('answer') async answer(request: AnswerClarificationRequest): Promise<AnswerClarificationResult>

/**
 * Stop one run. The phase in flight is aborted and the run is recorded as
 * failed; its checkout is left on the sandbox for inspection.
 * @param request - the run to stop.
 * @returns the run in its terminal state.
 * @throws {@link StoryRunError} when no run carries that id.
 */
@Remote('cancel') async cancel(request: CancelStoryRunRequest): Promise<CancelStoryRunResult>
```

Source: [`packages/project/story-run/src/index.ts:214`](../../packages/project/story-run/src/index.ts)

<a id="story-run-events"></a>

### `story-run/*` events

<a id="story-runadvanced--emit"></a>

#### `story-run/advanced` — emit

One run reached a new durable phase. Fires after the write that recorded the phase resolves, so a listener that reads the run sees the phase the payload names. A listener that throws propagates to the pipeline step that advanced the run, whose failure handler then records it against the run — the phase itself is already committed.

```ts cordis-catalog
/**
 * One run reached a new durable phase. Fires after the write that recorded
 * the phase resolves, so a listener that reads the run sees the phase the
 * payload names. A listener that throws propagates to the pipeline step
 * that advanced the run, whose failure handler then records it against the
 * run — the phase itself is already committed.
 * @param payload.run - the run as stored at the moment of the transition.
 * @param payload.previous - the phase it left.
 * @mode emit
 */
'story-run/advanced'(payload: { run: StoryRun previous: StoryRunPhase }): void
```

Source: [`packages/project/story-run/src/index.ts:107`](../../packages/project/story-run/src/index.ts)
<!-- END GENERATED cordis-surface -->
