# Agent Note: A workspace whose root proves nothing gets its stack from a model

Status: implemented

## Problem

[Project info](2026-08-19-project-info-tech-stack-and-setup.md) reads a fixed list of manifests at the workspace root and reports the stack a signature table recognizes in them. Both bounds were deliberate, and together they produce a dialog that says nothing at all for a shape people actually have: a workspace holding `frontend/package.json` and `backend/pyproject.toml` and no manifest of its own reports "No manifest in this workspace names a technology", which reads as a broken feature rather than as the honest limit of a root-only read. The same happens to a project built on a technology the table does not name.

The gap was recorded as a known limitation when project info shipped. What made it worth closing now is that the deployment already pays for one bulk auxiliary model request per workspace — the project-memory summarizer — so the model that can read a whole workspace and name its stack is already composed and already credentialed.

## Decision

**A second verb, not a wider read.** `describe` keeps its contract exactly: a fixed handful of stats, no model request, every entry proving itself with a root manifest. `analyze` is a separate operation on the same service, backed by a registered analyzer, and the runtime never calls it on its own. Folding the model into `describe` would make every Info open cost a request and a wait for the workspaces the table already answers instantly.

**The surface asks only for an empty answer.** The dialog fires `analyze` when a read reported no technology at all, and shows the analysis in place of the empty statement. A read that proved anything is rendered as it is, so a workspace whose root manifests describe it never waits and never spends tokens. That rule is the surface's, not the runtime's, because it is a question about what a person is looking at.

**The analyzer is a capability seam, not a branch inside project info.** `registerAnalyzer` / `analyze` / the `ProjectInfoAnalyzer` interface are the Service Definition's three roles; [`dsh-project-info-llm`](../../../../packages/workspace/project-info-llm/README.md) is the provider this repository ships, and the dialog is the consumer. A composition that mounts no analyzer gets `analyzer-unavailable`, which the dialog renders beside the read it already has. This is what keeps the model request out of the package that must stay cheap: project info still injects `workspaceRegistry`, `fs`, and `subprocess`, and nothing else.

**A model-derived entry proves itself the same way a parsed one does.** The request carries each manifest under its exact workspace-relative path, and an answer's entry survives only when its `evidence` names one of those paths and its category and role are in project info's own closed vocabularies. An invented path would send a reader to a file that does not exist, which is worse than the empty statement this feature replaces. An unusable entry is dropped rather than failing the whole answer: a stack minus one bad row still helps, and the row's absence costs nothing a reader can see.

**Bounded breadth, not unbounded depth.** The walk is breadth-first through `ctx.fs.listDir` over the same manifest basenames the root read uses, skipping dot-directories, dependency trees, and build output, under depth, file, and directory budgets. Breadth-first is what makes a truncated walk still carry the files that describe the project rather than an arbitrary corner of it.

**The answer is cached in memory against the manifests that produced it.** Reopening the dialog on an unchanged workspace costs nothing; a workspace whose manifests moved is analyzed again. Nothing is written to disk, because project info stores no result and adding a storage domain would import the staleness mode that capability exists to avoid — a restart paying for one request per workspace is the smaller cost.

**The analyzer names its own route.** `provider: openrouter` / `model: deepseek/deepseek-v4-flash` sits in the web bundle's row, exactly as the project-memory summarizer's does, because this is a bulk-input auxiliary call a deployment may want to route elsewhere. Both rows must move with `agent-default-model` when the product is retargeted; the base bundle's README now says so for two rows rather than one.

## Alternatives considered

**Deepen the deterministic read instead of asking a model.** Walking for nested manifests and feeding them to the existing signature table would answer the monorepo case for free, instantly, and with a parse rather than a judgment behind every entry. It was not chosen because it answers only half the gap — a technology the table does not name stays invisible at any depth — and because the request was explicitly for the model path. The walk built here is the same walk that approach needs, so feeding its files to `detectTechnologies` before, or instead of, the model request stays available and cheap to add.

**Run the analysis on every Info open and merge it with the detection.** It would name what the table missed in workspaces that already detect something — this repository's own React frontend, for one. It also spends a request and 30–90 seconds every time a person opens a dialog to copy a Quick Start command, and it puts a model's judgment beside a parse with nothing distinguishing them. The empty-read trigger spends nothing where the cheap answer already exists.

**Put the analysis behind a button.** It makes the cost explicit and never surprises anyone. It also leaves the broken-looking empty state as the default view, which is the thing this change set out to fix.

**Store the analysis durably, beside the project-memory digest.** It would survive restarts. It also adds a storage domain and a schema version to cache an answer that is already skipped whenever the manifests have not moved, and reintroduces a stale-answer mode to a capability whose whole design avoids one.

**Reuse the project-memory digest's `## Tech stack` section.** The digest already names a stack, generated by a request the deployment already pays for. It is prose written for a model: no categories to render, no roles to label, no per-entry evidence a reader can check, and a scheduled refresh that can hand the surface a snapshot older than the workspace.

**Reuse the summarizer's ripgrep enumeration.** `dsh-project-memory-llm` already walks a workspace and fingerprints what it sampled. Importing it would couple two unrelated plugins through their provider packages, and extracting it into a shared package would rewrite a working plugin for one new caller. The seam-level walk here is smaller anyway: it looks for a fixed basename set through `ctx.fs`, where the summarizer needs whole-repository enumeration through a subprocess.

## Consequences

- An empty Info dialog now spends one model request per workspace whose manifests have moved since the last analysis, and blocks the Tech Stack section — with a spinner and a line naming what is happening — for as long as that request takes.
- The stack an analysis reports is a model's reading of manifests. Every entry names the file it came from, but its category, role, and version are judgment, not a parse, and the dialog states which model produced them.
- The cache is per process. A restart pays for the first analysis of each empty workspace again.
- A truncated walk is not reported to the surface: a workspace analyzed from part of itself looks like one analyzed from all of itself.
- `describe`'s own limits are unchanged. A monorepo's prerequisites and setup steps are still derived from the empty root read, so the Info dialog can now name a stack while stating no prerequisites for it.
