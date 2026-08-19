# @deepseek-ai/dsh-project-memory-llm

The summarizer half of [project memory](../project-memory/README.md): it scans a workspace, samples the files that describe it, and turns them into a Markdown digest with one auxiliary model request. It registers itself on `ctx.projectMemory`; the runtime decides when to call it.

## Scanning

Enumeration runs the packaged ripgrep binary (`@vscode/ripgrep`) through `ctx.subprocess`. Ripgrep's default ignore rules apply, so `.gitignore` is honoured without this package parsing it, and `--no-config` is prepended: a host `RIPGREP_CONFIG_PATH` could otherwise inject `--pre` and make ripgrep execute an arbitrary program during a background refresh.

**Secrets are excluded from enumeration, not from the prompt.** `SECRET_EXCLUDE_GLOBS` becomes negated `--glob` arguments, so `.env`, `*.pem`, `id_rsa*`, `.npmrc` and their siblings are never listed and therefore never opened. This matters more here than in a tool call: the digest is written to durable storage and injected into every later session in that workspace, so a credential read once would be copied into a database row and into model requests indefinitely.

Sampling reads the files that describe a project before the ones that implement it — README, then manifests, then container and build files, then instruction files, then framework configuration, then conventional entry points — and orders the remainder by path. `maxSampledFiles` caps how many are read; `maxFileBytes` caps how much of each.

The scan identity is a SHA-1 over each sampled file's path and the filesystem provider's opaque freshness token, plus the total file count. It therefore changes when a sampled file's content changes, when one is added or removed, and when the workspace's file count changes — and does not change when an unsampled file does, which is exactly the set the digest describes. The runtime compares it against the stored one and skips this package's `generate` entirely when they match.

## Budgeting

`maxInputBytes` bounds the workspace content in one request. The default of 600000 is roughly 150000 tokens at this repository's four-characters-per-token estimate; the cap is enforced in bytes because no tokenizer is available to the host, so treat it as approximate.

The header and the commit log are reserved first, then files are framed in scan order until the budget runs out. A file that cannot fit whole is carried truncated when any of it fits — a partial manifest still names what a project depends on — and the cut is UTF-8 safe. When the request could not carry every file, the digest ends with `Sampled <X>/<Y> files due to workspace size.`, because a reader has to know the digest describes a sample.

A workspace whose scan finds no readable file yields `Empty workspace. No source code detected.` with status `empty` and **no model request at all**.

## Configuration (schemastery)

```ts
interface Config {
  provider: string            // LLM provider route for the summarization request
  model: string               // model on that provider
  maxInputBytes?: number      // default 600000
  maxFiles?: number           // enumeration ceiling; default 20000
  maxSampledFiles?: number    // files whose contents are read; default 60
  maxFileBytes?: number       // bytes read from one file; default 65536
  commitCount?: number        // recent commit subjects; default 3, 0 skips the git read
  timeoutMs?: number          // budget for the whole request; default 120000
  excludeGlobs?: string[]     // additional exclusions beyond the built-in secret and VCS sets
  maxOutputTokens?: number    // default 1024
}
```

## Model Experience

### The summarization request

#### What the model sees

One auxiliary request, unrelated to any session's conversation: the system prompt below, and a single user message carrying the workspace path, the file count, the recent commit subjects, and the sampled files' contents under `## <path>` headings.

##### Verbatim system prompt

```markdown
You are summarizing a software project into a short reference digest for an AI coding assistant that will work in it.

Write GitHub-flavored Markdown with these sections, in this order, omitting any section the material does not support:

## Purpose
One or two sentences: what this project is and who it is for.

## Tech stack
Frontend, backend, data stores, and deployment, as a short list. Name only what the files show.

## Layout
The directories that matter, two levels deep at most, each with a few words on what lives there.

## Entry points
The files a newcomer opens first: process entry points, route or controller roots, and primary configuration.

## Recent changes
What the latest commits indicate is being worked on. Omit this section entirely when no commit log is provided.

Rules:
- Describe only what the provided material shows. Never guess a framework, a database, or a deployment target from a file name alone.
- Stay under 400 words. This text is prepended to every future conversation, so every sentence costs tokens forever.
- Do not include code blocks, credentials, or file contents verbatim.
- Do not address the reader or describe your own process. Write the digest and nothing else.
```

#### Token effect

Capped, and charged to the refresh rather than to any conversation: at most `maxInputBytes` of workspace content in, at most `maxOutputTokens` of digest out. A refresh whose scan identity is unchanged spends nothing, because the runtime never reaches this package.

#### KV Cache effect

Independent. This is a separate model request with its own system prompt, sharing no prefix with any conversation, so it neither reuses nor invalidates a session's cached prefix. The digest it produces is what a session later carries; the consumer that injects it owns that effect.

## Known Limitations and Deferred Work

- **Sampling is name-based, not content-based** — a project whose entry point is named unconventionally is read only if it survives the path-ordered remainder, and the digest silently describes a less relevant sample.
- **An unsampled file can change without changing the fingerprint** — a refresh after edits outside the sampled set reports no change and keeps the old digest until the sampled set itself moves.
- **The token cap is an estimate** — enforced in bytes at four characters per token; a workspace of dense CJK or minified source consumes more tokens per byte than the default assumes.
- **`.gitignore` is honoured only inside a git checkout** — ripgrep's default ignore rules need a repository, so a plain directory that happens to contain a `.gitignore` has it ignored, and `node_modules` is enumerated unless excluded through `excludeGlobs`.
- **The scan-to-generate handoff is in-process memory** — a `generate` call whose `scan` ran in a previous process has no state to consume and fails; the runtime always pairs them, so this surfaces only to a caller that drives the provider directly.
