# @deepseek-ai/dsh-project-info-llm

The analyzer half of [project info](../project-info/README.md): it walks a workspace for manifests at any depth, and turns them into a technology stack with one auxiliary model request. It registers itself on `ctx.projectInfo`; the surface decides when to ask, and asks exactly when the manifest read at the workspace root proved nothing.

## Why an analyzer exists beside the detection

Project info's own read is fixed and shallow — the workspace root and nothing else — and its detection is a signature table. Both are deliberate: the read is a handful of stats, and every entry names the file that proves it. Together they leave two workspaces with no stack at all. A monorepo whose `package.json` and `pyproject.toml` sit under `frontend/` and `backend/` has no manifest at its root to read, and a project built on a technology the table does not name reports nothing for it however plainly a manifest declares it. This package answers both cases, at the cost of one model request.

The two halves never merge. A read that detected anything is shown as it is; the analyzer runs only for a read that detected nothing, so a workspace whose root manifests describe it keeps its instant, table-derived answer and spends no tokens.

## The walk

Enumeration is breadth-first through `ctx.fs.listDir`, so the workspace's own manifests and its immediate packages' are found before anything deeper — a walk stopped by a budget still carries the files that describe the project. It collects the basenames of [`MANIFEST_PATHS`](../project-info/src/manifest.ts), which is what makes the two halves look for the same evidence.

Directories whose name starts with `.` and the `SKIP_DIRECTORIES` set are never descended into. Every entry there is either generated output or a dependency tree: a manifest inside one describes a dependency's project rather than this one, and `node_modules` alone would exhaust any file budget before the workspace's own packages were reached.

`maxDepth`, `maxManifests`, and `maxDirectories` bound the walk; `maxFileBytes` bounds one manifest's read. A file that cannot be read — vanished, binary, or refused by the filesystem policy — is left out, because an analysis describes what it could read.

The identity of a walk is a SHA-1 over each manifest's path and the filesystem provider's opaque freshness token. It changes when a manifest's content changes and when one appears or disappears, which is exactly the set the answer is derived from.

## Caching

The last answer per workspace is kept in memory against that identity, with the instant it was derived, so a served answer never claims to describe the workspace as it is now. Reopening the surface on an unchanged workspace costs nothing; a workspace whose manifests moved is analyzed again. Nothing is written to disk: project info stores no result, and an answer this process derived is not worth outliving it. A restart therefore pays for the first analysis of each workspace again.

## Configuration (schemastery)

```ts
interface Config {
  provider: string          // LLM provider route for the analysis request
  model: string             // model on that provider
  maxDepth?: number         // directory levels below the root; default 4
  maxManifests?: number     // manifests one walk collects; default 40
  maxDirectories?: number   // directories one walk lists; default 2000
  maxFileBytes?: number     // bytes read from one manifest; default 65536
  maxInputBytes?: number    // manifest content in one request; default 200000
  timeoutMs?: number        // budget for the walk and the request together; default 180000
  maxOutputTokens?: number  // default 2048
}
```

## Reading the answer back

The answer is parsed as JSON — recovered from a Markdown fence or a leading sentence when the model wrapped it — and validated against the asked-for object. An entry survives only when its category and role are in the closed vocabularies and its evidence names a path the request actually carried: a surface renders that path as the proof of the detection, so a path the model invented would send a reader to a file that does not exist. Surviving entries are deduplicated by id and ordered exactly as manifest detection's are.

## Model Experience

### The analysis request

#### What the model sees

One auxiliary request, unrelated to any session's conversation: the system prompt below — whose category and role vocabularies are project info's own, rendered from the exported orders, so a vocabulary that grows reaches the model without a second edit — and a single user message carrying the workspace path, the manifest count, and each manifest's content under a `## <path>` heading. Files are framed in walk order until `maxInputBytes` runs out; a file that does not fit whole is left out rather than cut, because a half-read `package.json` is not valid JSON and a model asked what a truncated manifest declares reports the dependencies it happened to see as the whole set.

##### Verbatim system prompt

```markdown
You are identifying the technology stack of a software project from its manifest files.

Answer with one JSON object and nothing else — no prose, no Markdown fence:

{"technologies": [{"id": "react", "name": "React", "category": "frontend", "role": "ui-library", "version": "18.2.0", "evidence": "frontend/package.json"}]}

Every field is required except "version".

- "id": lowercase slug, unique in the answer.
- "name": the technology's own spelling ("PostgreSQL", "FastAPI").
- "category": exactly one of frontend, backend, database, devtools.
- "role": exactly one of language, runtime, framework, server-framework, bundler, ui-library, dbms, orm, package-manager, linter, formatter, testing, container.
- "version": only when a manifest states one; normalize a range to its number ("^18.2.0" is "18.2.0"). Omit it for a range with a ceiling, a tag, a workspace protocol, or a URL.
- "evidence": the exact path, as given below, of the file that proves this entry.

Rules:
- Report only what the provided files show. Never infer a framework, a database, or a deployment target from a directory name or a dependency you were not shown.
- Report a technology once, under the category and role that describe what it does in this project.
- Report the technologies that describe the project: its languages, runtimes, frameworks, UI libraries, data stores, and the tools its own development requires. Leave out transitive dependencies and one-off utilities.
```

#### Token effect

Capped, and charged to the analysis rather than to any conversation: at most `maxInputBytes` of manifest content in, at most `maxOutputTokens` of JSON out. A workspace whose manifests have not moved since the last analysis spends nothing, and a workspace holding no manifest at all spends nothing — there is no request to make.

#### KV Cache effect

Independent. This is a separate model request with its own system prompt, sharing no prefix with any conversation, so it neither reuses nor invalidates a session's cached prefix. Its answer reaches a person in the Info surface and never enters a session's request.

## Known Limitations and Deferred Work

- **The stack is a model's reading of manifests** — it names what the files show more widely than the signature table does, but an entry's category, role, and version are the model's judgment, not a parse. A reader who needs certainty has the evidence path beside every entry.
- **The cache does not survive a restart** — the first analysis of each workspace after a restart pays for a model request again, however recently the same answer was derived.
- **An unwalked manifest can change without changing the identity** — a workspace deeper than `maxDepth`, or wider than `maxManifests`, reports the same identity after an edit outside what the walk collected, and the stored answer stands.
- **A truncated walk is not reported to the surface** — the answer states how many files reached the model but not that a budget stopped the search, so a workspace analyzed from part of itself looks like one analyzed from all of itself.
- **One analyzer per composition** — `registerAnalyzer` throws on a second registration, so a deployment cannot route different workspaces to different models.
