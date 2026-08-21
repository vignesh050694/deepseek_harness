# Fork quality-gate decisions

This fork does not publish to npm, does not ship the VitePress site, keeps documentation English-only, and keeps `vendor/` as a rescoped Cordis snapshot. Those four answers decide most of the inherited gate matrix. Each row below records the standing decision and the assumption behind it, so a future maintainer asking "why don't we have this check" gets an answer instead of a guess.

Gate group membership lives in [`scripts/run-gates.ts`](../scripts/run-gates.ts); the `hygiene` chain is a literal `&&` chain in [`package.json`](../package.json); coverage thresholds are in [`vitest.config.ts`](../vitest.config.ts).

## Keep

| Gate | Why it stays |
|---|---|
| `typecheck`, `lint`, `build` | Non-negotiable. |
| `test` | Baseline correctness. |
| `test:snapshot` | The only regression signal for assembled agent behavior. Narrow its scope if it gets slow; never drop it for speed. |
| `verify-package-invariants` | Runtime-owned relationships across plugin seams — the distinctive correctness gate for Cordis wiring. |
| `verify-cordis-config` | Loader entry metadata and package resolution. A fork composing many new plugins breaks this usefully and often. |
| `verify-runtime-closure` | Missing workspace peers that would otherwise surface only when Cordis loads the packaged plugin in production. |
| `verify-optional-dependency-imports` | **Not a publishing gate.** It rejects import forms that survive emit and therefore load a package the installed tree may not carry — exactly the failure mode of optional provider packages such as a Postgres or pgvector driver. |
| `verify-built-package-invariants` | **Not a publishing gate either.** Config subprocesses run built `lib/` under plain Node, so compiled-companion self-reference stays a runtime invariant for this fork. |
| `verify-config-source-ownership` | Credential and endpoint inlines in shipped Cordis config. Security, not style. |
| `constraints` | Cheap, and dependency drift compounds across 247 package leaves. |
| `verify-client-domain-graph` | Intra-package domain layering in `packages/client/*`. The UI roadmap makes this more valuable, not less. |
| `verify-md-links`, `verify-doc-refs`, `verify-package-paths` | The fork still ships a documentation page, and these protect the Markdown sources feeding it. They are also how agents avoid citing files that no longer exist. |
| `rescope-vendor:check`, `verify-vendored-links` | `vendor/` stays. `verify-vendored-links` specifically prevents a registry copy of `cordis` from shadowing the workspace link. Drop both in the same change that dissolves the vendoring, never before. |

## Relax

| Gate | Change | Why |
|---|---|---|
| `test:coverage` | Replace `thresholds: { perFile: true, statements/branches/functions/lines: 100 }` with a global threshold, or keep `perFile` against an allowlist of core packages. | Per-file 100% across 247 existing leaves plus the planned feature packages is the single largest tax on velocity. Relax it; do not delete it — on an agent product behavior is emergent, and coverage is one of the few structural signals available. |
| `duplication` (jscpd) | Raise the threshold in `.jscpd.json`, or scope it to core paths. | Cross-file clone detection fights hard against many parallel feature packages. |
| `knip` | Remove from the `hygiene` chain; keep the script and run it each release. | Dropping it entirely lets dead code accumulate invisibly, and with `knip` gone nothing reports orphaned `package.json` scripts. |
| `verify-module-graph`, `verify-doc-graphs` | Keep the generators; drop the `--check` freshness assertion and regenerate on a schedule. | Freshness failures interrupt unrelated work. `verify-doc-graphs` is also the slowest doc-sync leaf at ~10s. |

## Delete — no npm publishing

`publint`, `verify-dsh-package-licenses`, `verify-node-next-types`.

`verify-node-next-types` builds a throwaway external TypeScript project to prove declarations are consumable under NodeNext resolution. With no external consumer there is nothing to prove.

## Delete — no VitePress site

`docs-site-projection`, `docs:build`, `verify-doc-site-fragments`, `verify-doc-budgets`, `verify-md-wrap`, `verify-type-equiv`, `verify-package-readme-model-experience`, `verify-package-readme-limitations`, `verify-export-jsdoc`, `verify-public-repository-links`.

These three deserve their own lines.

`verify-export-jsdoc` requires `@param`/`@returns` prose on every export. Its only consumer is the generated API reference. Delete the gate; keep writing JSDoc where it explains a non-obvious contract.

`verify-md-wrap` enforces one physical line per paragraph, which is a VitePress authoring convention rather than a correctness property.

`verify-mermaid` is the exception in this block: keep it if the fork's own documentation page renders Mermaid, delete it with the rest if not.

## Delete — catalog freshness checks, keeping the generators

`verify-cordis-catalog`, `verify-client-catalog`, `verify-tool-catalog`, `verify-config-catalog`, `verify-persistence-catalog`, `verify-scoped-events`.

Dropping a `--check` requires deciding what happens to the generated file: either delete the artifact or regenerate it on a schedule. Do not leave stale catalogs in the tree — coding agents read them as ground truth and will act confidently on an outdated tool or config inventory.

## Undecided — the Agent Note and skill process

`verify-agent-note-classification`, `verify-agent-note-format`, `verify-archived-agent-notes`, `verify-skill-invocation-metadata`, `test:issue-management`, and the `issue-policy` / `issue-lifecycle` workflows.

The English-only decision does not settle these. They are cheap and only meaningful with the practice behind them, so keep whichever process the fork actually adopts and delete the rest.

## Beyond the gate list: CI lane composition

Per-gate wall-clock in `doc-sync` is small — every leaf measured under 11s locally, most under 3s. The group's real cost is `doc-typecheck`, `docs-site-projection`, and `docs:build`, and the first two disappear with the decisions above.

The larger CI expense is lane composition in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml): Windows self-hosted and wine lanes, the `node-compat` runner matrix, the `python-sdk` and `python-runtime` jobs, and the runner benchmark jobs. Decide the supported platform and SDK matrix before trimming further gates; that choice dominates anything in the tables above.

## Rules that keep a cut reversible

One commit per group, and the message states the assumption dropped — "we do not publish to npm", not "removed publint". Delete the gate, its script, and its CI job together. Update `CLAUDE.md`/`AGENTS.md` and [`dsh-pre-push-checks`](../.agents/skills/dsh-pre-push-checks/SKILL.md) in the same commit, because they enumerate gate names and stale entries send every future agent chasing commands that no longer exist. Never cut to unblock a specific red build.
