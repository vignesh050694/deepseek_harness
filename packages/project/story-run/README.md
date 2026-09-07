# @deepseek-ai/dsh-story-run

The autonomous pipeline behind a project story: one durable run that asks the clarification questions a model decided it needs, derives a plan from the repository it has actually checked out, writes the code in a sandbox, and submits the result to a correctness review and an adversarial review before the story is done. It never deploys.

`ctx.storyRuns` owns the run store and the Remote surface over it (`start`, `list`, `get`, `answer`, `cancel`). The phase machine lives in `StoryRunPipeline`, the sandbox commands in `./src/sandbox.ts`, and each phase's brief in `./src/prompts.ts`.

## Where a run executes

Every run works on a machine configured in the [remote-host domain](../../remote-host/remote-host/README.md), never on the machine hosting the harness. Provisioning clones every repository the run works in into a directory of the run's own under `sandboxRoot`, one subdirectory per repository, and each phase agent's session is bound to that **run directory** through `ctx.remoteHosts.bindSession()` before the agent is created — so a story spanning a front end and the service it calls reaches both trees from one shell.

A run works in **every** repository its project holds. A story never narrows that: which repositories a change touches is a question about the code, answered by the coding phase reading it, not by whoever filed the story. What a story does choose is where each repository branches off from — `story.sources` carries one base branch per repository, defaulting to that repository's own default branch. One branch name is used across them all, each repository is committed separately, and publishing pushes and opens a pull request only for those that actually received a commit, so a two-repository story that only needed one of them opens one pull request and says which repository it left alone. A deployment with no configured sandbox cannot start a run: `start` fails with `STORY_RUN_NO_SANDBOX` rather than falling back to local execution.

Phase agents do not use `ctx.shell`. The pipeline registers their only shell itself — `bash`, built by `createSandboxBashTool()` and mounted on each phase agent's own scoped catalog through `CreateAgentOptions.setup`. It resolves the session's binding and refuses when there is none (`STORY_RUN_SHELL_NOT_ROUTED`), so it has no local arm to fall back to. That is what makes the pipeline correct on every host platform: the shipped Web composition mounts the routing `bash-remote` executor only on Linux and macOS and a LOCAL PowerShell executor in its place on Windows, and a phase agent given the seam's `tool-bash` there would run the run's commands on the operator's own machine.

The same choice removes the file tools question: the agent reads with `cat`/`grep` and writes with a heredoc, because `ctx.fs` resolves on the harness machine and there is no routed filesystem provider yet.

**An empty repository is provisioned, not refused.** GitHub reports `default_branch: "main"` for a repository that has never been pushed to, so the base branch a run is given there names a branch that does not exist and `git clone --branch main` fails. Provisioning therefore lists the remote's branches before it clones: a remote with **no** branches gets its base branch created from an empty root commit and pushed, which is what gives the run the remote-tracking ref its diff is measured against and the base its pull request is opened against. A base branch missing from a repository that has *other* branches stays a failure (exit 5, naming the branches that do exist) — creating it there would put an orphan root commit beside real history and hand the coding phase an empty tree to build on. A remote that cannot be listed at all is its own failure (exit 4) rather than being mistaken for an empty one.

The GitHub token reaches the clone over that connection's stdin and is read into a shell variable. It is never an argument, never written into `.git/config`, and never part of a stored record — `GithubService.checkoutCredentials()`, the host-only accessor this package clones with, is deliberately not a Remote.

## The phases

| Phase | What runs | What ends it |
| --- | --- | --- |
| `provisioning` | `git ls-remote`, then a clone of the base branch into the run's directory — or its creation when the remote is empty — then the work branch | the checkout exists |
| `clarifying` | one auxiliary model request per round, given the story and the checkout's own tree, README, and recent commits | the model asks nothing, the answers arrive, or `maxClarificationRounds` is spent |
| `planning` | one agent reading the repository | a plan whose JSON parses |
| `coding` | one agent implementing the plan, then a commit, a diff read back over SSH, and the machine checks below | the diff is recorded and the checks pass, or their pass ceiling is spent |
| `reviewing` | one correctness-review agent and one adversarial-review agent over that diff | no blocking finding, or `maxCodingPasses` is spent |
| `done` / `failed` | nothing | terminal |

A blocking finding sends the run back to `coding` with the findings as its task, up to `maxCodingPasses`. Findings that survive the last pass are recorded on the run rather than retried.

## The checks

The coding phase does not hand its work to a reviewer until a machine has looked at it. Two checks run against the COMMITTED work, after the diff is recorded, and a failure sends the run back to `coding` with the command's own output as its task — up to `maxCheckPasses`, after which the reviews see the change as it stands and the failure is recorded on the run.

They exist because a diff is not a build. A run once published a pull request whose project did not compile, whose lockfile no fresh clone could install, and whose main screen rendered nothing; two agents read that diff and neither caught any of it, because none of it is visible in a diff.

**The build check** runs the project's own install and build — `npm ci` where a lockfile is committed, because that is what a fresh clone runs and the only command that fails on a lockfile nobody can reproduce. It catches what a compiler catches.

**The runtime check** starts the app, loads one loopback URL in a headless browser, and reads the console. It catches the class the compiler cannot: a component that throws during construction leaves an empty page while the bundler reports success. It runs only after a clean build, since a change that does not compile has nothing to load.

A check answers `passed`, `failed`, or **`skipped`**, and skipping is a first-class answer rather than a soft failure. A checkout with no `build` script, a sandbox with no browser, and a framework no rule can pin a port on are all ordinary; failing a run over any of them would blame the change for the machine. What is never inferred is success — a script that prints no verdict reads as `failed`, because a command killed by its deadline prints nothing and calling that clean would publish the very thing the check exists to stop.

The runtime check needs a browser on the sandbox (`google-chrome`, `chromium`, or either's `-stable`/`-browser` spelling). Without one it skips every run, silently and by design; install one to turn it on.

| Key | Default | Meaning |
| --- | --- | --- |
| `verifyCommand` | detected | Install-and-build command. Empty string turns the build check off. |
| `runtimeCheck` | `true` | Whether to start the app and read its console after a clean build. |
| `maxCheckPasses` | `2` | Coding passes a failed check may drive, counting the first. |
| `checkTimeoutMs` | `900000` | Whole-command deadline for one check, which installs and builds. |

`clarifying` is the only phase that waits on a person, which is why the machine is re-entrant: `advance()` reads the stored phase and drives forward from it, so a run resumes from its record rather than from a live closure.

## Runs built from a specification packet

A story whose requirement came from `dsh-spec-packet` rather than a person's sentence changes four of these phases. A story with no packet is unaffected — every difference below is behind `run.spec`.

**`provisioning` writes the packet into the checkout.** Its documents land under `.dsh/spec/<packet_key>/` and the directory is added to `.git/info/exclude`, so the agents can read the specification and the pull request still contains only the change. A packet that cannot be read is a note on the run, not a failure: the story still names the work.

**Prompts carry a digest, not the specification.** One real packet's `SPEC.md` is forty kilobytes and its bundle a dozen documents more; inlining that would crowd out the checkout the agent is meant to read. So each phase gets the transactions, guards, protected paths, settled decisions and completion condition — each one line — plus the paths to read the rest at. Where a story also carries a typed description, the packet is stated first and the description is marked an addendum, because a model handed two descriptions of the same work with no ordering will average them.

**`clarifying` asks the packet's own questions.** A packet records what its author did not settle and which of those answers change the build (`load_bearing`). On the first round those are asked verbatim instead of asking a model to invent questions the author already wrote down. Decisions marked not load-bearing are never asked: the packets mark them precisely because they are buildable either way. With no unsettled load-bearing decision, the round is skipped entirely.

**`reviewing` judges each acceptance criterion.** Both reviewers return a verdict per id — `pass`, `fail`, or `unverified` — against the packet's own `scenarios.yaml`, which is in the checkout. `unverified` is a first-class answer for a criterion needing a running system or a person; recording it as a pass would manufacture evidence. Verdicts for ids the packet never declared are discarded, so a reviewer cannot add to the set it is judged by. The newest verdict wins, since a later pass judged a later branch.

The packet's `golden_set` is then the release gate. Its ids must all be `pass`; unjudged and `unverified` both count as unmet, because treating "nobody checked" as "fine" would make the gate decoration. Unmet golden criteria are recorded on the run and stated at the top of the pull request, whose body carries the full criterion-by-criterion table.

## Configuration

`provider` and `model` are optional and are set together or not at all; a half-stated route fails at load. Omitting both inherits the deployment's default model selection through `ctx.agentDefaultModel`, read live per request so a model chosen on the Models page reaches the next phase without a restart. State both only for a deployment that deliberately runs unattended work on a different route from its conversations. Everything else defaults: `maxClarificationRounds` (2), `maxQuestionsPerRound` (5), `maxCodingPasses` (2), `sandboxRoot` (`/tmp/cadence-runs`), `localScratchRoot` (this machine's temp area), `agentPreset` (`standard`), the committer identity, the five briefs, and the deadline and size budgets.

## Model Experience

### The clarification request

#### What the model sees

`clarifyBrief` (default: {@link DEFAULT_CLARIFY_BRIEF}), the round budget, the story title, requirement, and repository identity, the checkout's own top-level listing, the opening 4000 bytes of its README, and its ten most recent commit subjects — then any earlier round's questions with the answers a person gave them, and finally the JSON contract this package parses.

#### Token effect

One auxiliary request per round, capped at `clarifyMaxTokens` output. Input grows with the checkout's listing and README opening, both read fresh per round, plus the accumulated answers. A model that asks nothing spends one round's request and no more.

#### KV Cache effect

Independent: each round is a fresh single-message request on a route named by `provider`/`model`, sharing no prefix with the phase agents' sessions.

### A phase agent's task

#### What the model sees

The phase's brief (`planBrief`, `codeBrief`, `reviewBrief`, or `adversarialBrief`), the same story block, every answered clarification round, and then what that phase alone needs: nothing further for planning, the approved plan for coding, and the plan summary plus the unified diff for either review. A coding pass that follows a review sees the blocking findings instead of the plan. Repository facts reach the model only through the commands it runs in the checkout: no brief names a language, framework, test runner, or file layout.

#### Token effect

One agent session per phase, each an ordinary multi-step turn whose cost is dominated by the shell output the model reads. A run that goes back for a fix pass pays for the coding phase and both reviews again, bounded by `maxCodingPasses`. The diff both reviews read is capped at `maxDiffBytes` and truncated with a marker past it.

#### KV Cache effect

Append-only within one phase session and independent across phases: each phase creates its own session, so no prefix is shared between planning, coding, and the reviews.

## Known Limitations and Deferred Work

- **No file-editing tool in the checkout.** `ctx.fs` resolves on the harness machine, so a phase agent does every file operation through `bash` — heredocs and `sed` rather than a real editor, which measurably costs code quality on large edits. A routed filesystem provider (an SFTP-backed `FileSystem` over the same SSH pool, mirroring `bash-remote`) is the fix; the `story` preset gains `tool-fs` when it exists.
- **The browser polls.** `story-run/advanced` is emitted at each phase commit, but it is not yet on the Remote event allowlist, so a surface watching a run re-reads it rather than being pushed to.
- **A cancelled or failed run leaves its checkout.** `removeCheckout()` exists and nothing calls it: a failed run is usually worth inspecting on the sandbox, and no policy has been decided for when the directory should go.
- **A repository is either changed or absent from the pull requests.** Nothing correlates the pull requests a run opens, so two repositories changed together produce two independent reviews with no link between them; merging one without the other is not prevented.
- **Preview picks one checkout.** The tunnel forwards a single port, so the preview runs in the first checkout any detection rule claims and the rest are not served. A front end previewed this way has no backend unless one is reachable elsewhere.
- **Acceptance criteria are not carried.** `ProjectStory` has no acceptance-criteria field, so `StoryBrief.acceptanceCriteria` is always empty; the story description is the whole requirement a run sees.
