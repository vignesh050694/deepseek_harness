# Agent Note: Autonomous story runs in a remote sandbox

Status: implemented

## Problem

The Projects surface looked like an autonomous delivery pipeline and was a simulation. `packages/client/ui-projects/src/client/story-execution-engine.ts` (1942 lines) matched keywords in a story's title — `fastapi`, `golang`, `coffee shop` — and synthesized a plan, a diff, terminal output, and subtask cards from templates. `StoryWorkspace` and `ProjectStoryBoard` advanced `backlog → planning → coding → testing → deploying → done` on `setTimeout` chains, and the "Chat" tab answered from `buildDynamicAgentReply`, another template. No model was called, no repository was read, and the GitHub pull-request action pushed the fabricated file contents as if they were the work.

Everything the product needed to do this for real already existed and was unconnected: `ctx.remoteHosts` (SSH sandboxes with pooled connections and pinned host keys), `ctx.github` (device-flow auth, repository listing, cloning), `ctx.agents`/`ctx.agentLoop` (the real agent runtime with per-session presets), and the storage-domain + Typert Remote pattern the neighbouring domains use.

Two gaps stood between those parts and a real run. A routed command always started in the one `workdir` its remote-host configuration named, so several runs could not own separate checkouts on one machine; and `resolveForSession` learned a session's sandbox only from the workspace registry, whose records are anchored to a **local** `realpath` that a directory living only on the sandbox cannot have.

## Decision

A new host domain, `@deepseek-ai/dsh-story-run` (`ctx.storyRuns`), owns one durable record per run of a story and the phase machine that advances it. The Remote surface is `start`, `list`, `get`, `answer`, `cancel` — a run is not steered from the browser; what the browser supplies is the one thing a model cannot, the answers to the questions the model itself decided to ask.

**Every phase runs on a sandbox, and a deployment without one cannot start a run.** Provisioning clones into a directory of the run's own under `sandboxRoot`, and each phase agent's session is bound to that directory before the agent is created. `start` fails with `STORY_RUN_NO_SANDBOX` rather than falling back to local execution, and refuses to choose among several machines, because a run writes files on the machine it picks.

Two small seam changes carry that. `ShellRemoteTarget` and `RemoteExecutionAddress` gained an optional `workdir`, which `RemoteBashExecutor` prefers over the configuration's own; and `ctx.remoteHosts.bindSession(sessionId, ref)` registers an explicit session→sandbox binding that `resolveForSession` consults before the workspace registry. The binding is what lets a run put its agents in a directory this machine does not have, without inventing a workspace record for it.

`GithubService.checkoutCredentials()` is a new host-only accessor returning the token plus a repository's plain remote and default branch. It is deliberately not a Remote: the token never leaves the host, and a browser caller still gets `provision`, which returns a path and no credential. The token reaches the sandbox clone over the SSH connection's **stdin** and is read into a shell variable, so it is never a command argument (readable by every account on that machine via `ps`) and never written into `.git/config`.

**The domain owns the sequence, the budgets, and the parse; the model owns every piece of content.** Clarification asks one auxiliary model request per round, given the story plus the checkout's own tree, README opening, and recent commit subjects, and the model decides both which questions are worth asking and which control each needs — `single` renders as radio, `multiple` as checkboxes, `text` as an input, with `allowCustom` adding an "Other" field. Planning, coding, and both reviews are real agent sessions in the checkout. Every brief is a `Config` field with a default; the JSON contract each phase must answer with is not, because the parse belongs to this package. No brief names a language, framework, test runner, or file layout, which is what makes one pipeline correct for every repository a project links.

`advance()` is re-entrant rather than one long function: it reads the stored phase and drives forward from it. `clarifying` is the only phase that waits on a person, and re-entrancy is what lets that wait survive a process restart.

**A phase agent's shell comes from this package, not from `ctx.shell`.** The pipeline registers `bash` on each phase agent's own scoped catalog through `CreateAgentOptions.setup`; it resolves the session's sandbox binding and refuses when there is none, so it has no local arm. The seam would have been wrong here: `ctx.shell` resolves to whatever executor a deployment composed, and the shipped Web composition mounts the routing `bash-remote` only on Linux and macOS and a LOCAL PowerShell executor in its place on Windows — a phase agent given `tool-bash` on a Windows-hosted harness would run the run's commands on the operator's own machine. Owning the tool makes the pipeline correct on every platform and removes every `process.platform` guard from its preset.

The `story` preset therefore composes no shell row at all, and no filesystem tools: `ctx.fs` resolves on the harness machine, so a mounted `tool-fs` would hand the model an editor pointed at the wrong computer. `agent-instructions`, `ask_user`, plan mode, and the goal tool are omitted for the same class of reason — they read the wrong filesystem, or they would block on a surface that is not watching that session. What remains is the todo list and compaction.

The client side deletes the simulation. `story-execution-engine.ts`, `StoryChatTab`, and `StorySubtasksTab` are gone; the tabs are now Timeline, Clarify, Plan, Reviews, Terminal, and Diff over the run record, the diff is parsed from real `git diff` output by `diff.ts`, and both `setTimeout` lifecycles are removed — a card moves because the host mirrored a phase onto it. `onUpdateStoryStatus` and `onGithubCreatePullRequest` left the slot contract with their last consumers.

**The first terminal cause wins.** `cancel` records its cause and then aborts the driver without awaiting it — a phase can be blocked in an await carrying no signal, and a cancel that waited would hang the caller — so `recordFailure` leaves an already-terminal run alone rather than overwriting the reason a person will read.

## Alternatives considered

**Keep the client-side engine and feed it real data.** Rejected: the engine's whole structure is keyword dispatch over a title. There is no version of it that reads a repository, and every phase it fabricated has a real owner on the host.

**Run the pipeline from the browser, calling Remotes per phase.** Rejected: a run outlives the tab. The phases are minutes long, and a person closing the Projects surface must not abandon a checkout mid-write on a shared machine.

**Reuse the `ask_user` question seam for clarification.** Rejected for the round itself, borrowed for its vocabulary. `ask_user` blocks a live tool call on an answer, and a story run's clarification must survive a restart and be answerable from a board the session is not attached to. The durable `ClarificationRound` is the same option/multi-select/free-text vocabulary recorded on the run instead.

**Let the pipeline push a branch and open a pull request at `done`.** Rejected for now, as the requirement states: no deploying. The work is committed on the run's branch in the sandbox, and a run that pushed would make a partial or reverted run visible on the remote.

**Give story agents the filesystem tools and add an SFTP-backed `fs` provider now.** Deferred, not rejected, and recorded as the first limitation in the package README. It is the correct end state — shell-only editing measurably costs code quality — but it is a second capability seam (a routing `FileSystem` provider keyed on the resolved target, mirroring `bash-remote`), and the pipeline had to exist before there was anything to route.

**Push phase changes to the browser instead of polling.** Deferred: `story-run/advanced` is emitted at each phase commit, but forwarding it needs an entry on the Remote event allowlist in `api/remotes`. The controller polls only while a run is advancing and stops when none is, so the standing cost is zero.

**Store the run's activity as session events.** Rejected: the pipeline's own commands (the clone, the commit, the diff read-back) belong to no agent's session, and the phase agents' work is already in their session logs. A bounded `events` list on the run keeps the pipeline's own account where the run is.

## Consequences

`bindSession` gives the remote-host domain a second, higher-precedence answer to "where does this session run". A caller that binds and never disposes leaves a session routed to a machine after the run ends; the binding is a `ctx.effect`, and the pipeline disposes it in the `finally` of every phase.

`GenerateOptions.purpose` gained `'story-clarification'`. The union is closed and owned by `dsh-llm`, so an adapter switching exhaustively on it must handle the new member.

`gen-cordis-catalog` now classifies `ctx.projects` alongside `ctx.storyRuns` on `docs/subsystems/story-run.md`. `ctx.projects` had no page at all, so the catalog generator was already failing on this branch before this change.

Landing a new Remote domain in the Web product takes FOUR edits, and each one fails silently on its own: the `cordis.patch.yml` row; the package in `packages/bundle/web-app/package.json` dependencies; a `tsconfig.base.json` paths entry resolving it to source for the tsx launch; and the import, re-export, and mount-array entry in `packages/api/remotes/src/client/index.ts`, which is the single explicit registry of the namespaces a browser gets. Miss one of the first three and the service never mounts; miss the fourth and it mounts but `ctx.remote.<name>` is `undefined`, which a surface reports as the feature being unavailable on this deployment. Nothing in the type system connects the four.

A fifth trap sits behind them, and a TypeScript cast walks straight past it: the cordis property proxy serves `ctx.<service>` and `ctx.remote.<namespace>` only to a fiber whose `inject` names it. `(ctx.remote as unknown as { storyRuns?: T }).storyRuns` compiles and then fails at load with `cannot get property "remote.storyRuns" without inject`. The same rule is why the run-scoped shell is registered by a one-row plugin declaring `inject: ['tools']` rather than by touching `agentCtx.tools` in the setup callback — the agent's own scope declares no such set, and every preset's tool rows already take that path. `packages/project/*` was never in the `@deepseek-ai/dsh-*` wildcard, so `project-management` had the same gap before this change; the wildcard entry added here fixes both, and `@deepseek-ai/dsh-client-ui-projects` gained the explicit mapping its `ui-*` siblings already carry.

Phase agents get their shell from this package rather than from `ctx.shell`, so the `story` preset composes no shell tool and the pipeline's correctness no longer depends on which executor a deployment mounted. The cost is that `bindSession` now has exactly one consumer — the tool's `resolveForSession` lookup — and `ShellRemoteTarget.workdir` has none in-tree: it serves a workspace-owned remote directory that nothing sets yet.

Three services still carry no capability-seam role classification — `projectInfo`, `projectMemory`, `workspaceFileExplorer` — and `project-memory/changed` still carries `@dshScopeScan` metadata on a non-Scoped event. Both predate this change and keep `verify-doc-graphs` and `verify-scoped-events` red.

The `story` preset joins the shipped roster, so it appears in the agent-preset picker as a selectable default. It is usable there but shaped for unattended runs: a person who selects it gets no file editing.
