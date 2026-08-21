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
| `verify-cordis-catalog`, `verify-client-catalog`, `verify-persistence-catalog`, `verify-scoped-events` | **Not documentation catalogs.** These four generate runtime source — `tool-cordis/src/api-catalog.ts`, `cordis-client-runner/src/client/slot-catalog.ts`, `core/session/src/known-event-types.ts`, and `core/scope/src/scoped-events.generated.ts`. A stale generated module is a runtime defect, and `verify-scoped-events` also enforces the `@dshScopeScan` contract independently of freshness. |
| `verify-mermaid` | The fork's own documentation page renders the diagrams that `docs/` already carries. |
| `verify-agent-note-format`, `verify-agent-note-classification`, `verify-archived-agent-notes`, `verify-skill-invocation-metadata` | The fork keeps the Agent Note practice. These cost under a second each and `verify-agent-note-format` caught two real defects while this decision was being written. |
| `rescope-vendor:check`, `verify-vendored-links` | `vendor/` stays. `verify-vendored-links` specifically prevents a registry copy of `cordis` from shadowing the workspace link. Drop both in the same change that dissolves the vendoring, never before. |

## Relax

| Gate | Change | Why |
|---|---|---|
| `test:coverage` | Replace `thresholds: { perFile: true, statements/branches/functions/lines: 100 }` with a global threshold, or keep `perFile` against an allowlist of core packages. | Per-file 100% across 247 existing leaves plus the planned feature packages is the single largest tax on velocity. Relax it; do not delete it — on an agent product behavior is emergent, and coverage is one of the few structural signals available. |
| `duplication` (jscpd) | Raise the threshold in `.jscpd.json`, or scope it to core paths. | Cross-file clone detection fights hard against many parallel feature packages. |
| `knip` | Remove from the `hygiene` chain; keep the script and run it each release. | Dropping it entirely lets dead code accumulate invisibly, and with `knip` gone nothing reports orphaned `package.json` scripts. |

## Delete — no npm publishing

`publint`, `verify-dsh-package-licenses`, `verify-node-next-types`.

`verify-node-next-types` builds a throwaway external TypeScript project to prove declarations are consumable under NodeNext resolution. With no external consumer there is nothing to prove.

## Delete — no VitePress site

`docs-site-projection`, `docs-site-build`, the Windows production-site and MPA-build gates, the `docs-pages` workflow, and `verify-md-wrap` with the one-physical-line-per-paragraph convention it enforced for VitePress diffs.

`website/` and the `docs:*` scripts stay, so the site remains buildable by hand. Deleting the package is a separate decision.

This block is narrower than it first looks. `verify-export-jsdoc`, `verify-type-equiv`, `verify-doc-budgets`, `verify-public-repository-links`, `verify-package-readme-model-experience`, and `verify-package-readme-limitations` read package READMEs and Agent Notes, and `website/docs.ts` projects `docs/` alone — so none of them has the site as its consumer. They survive this decision and belong to the coverage-style cost model instead: judge them on the tax they levy per new package, not on whether a site ships.

## Delete — freshness checks over documentation-only catalogs

`verify-tool-catalog`, `verify-config-catalog`, `verify-module-graph`, `verify-doc-graphs` — and only these four. Each writes Markdown alone: `docs/tool-catalog.md`, `docs/config-catalog.md`, `docs/module-graph.md`, and the `docs/*.md` relationship graphs plus `apps/cli/composition.md`. The generators stay; only the `--check` assertion goes.

Sort by what the generator writes, not by the word "catalog". The four gates listed in the Keep table emit TypeScript that ships, so their freshness is a runtime property.

Dropping a `--check` requires deciding what happens to the generated file: either delete the artifact or regenerate it on a schedule. Do not leave stale catalogs in the tree — coding agents read them as ground truth and will act confidently on an outdated tool or config inventory.

## Delete — upstream's GitHub issue-triage policy

`test:issue-management` and the `issue-policy` / `issue-lifecycle` workflows encode the label taxonomy and lifecycle rules of the upstream project's issue tracker. The fork runs its own tracker, so they gate a process it has not adopted.

The Agent Note and skill gates go the other way and are listed under Keep: the fork keeps that practice, and the gates are the only thing making the notes uniform enough to be worth reading.

## Beyond the gate list: CI lane composition

Per-gate wall-clock in `doc-sync` is small — every leaf measured under 11s locally, most under 3s. The group's real cost is `doc-typecheck`, `docs-site-projection`, and `docs:build`, and the first two disappear with the decisions above.

The larger CI expense is lane composition in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml): Windows self-hosted and wine lanes, the `node-compat` runner matrix, the `python-sdk` and `python-runtime` jobs, and the runner benchmark jobs. Decide the supported platform and SDK matrix before trimming further gates; that choice dominates anything in the tables above.

## Rules that keep a cut reversible

One commit per group, and the message states the assumption dropped — "we do not publish to npm", not "removed publint". Delete the gate, its script, and its CI job together. Update `CLAUDE.md`/`AGENTS.md` and [`dsh-pre-push-checks`](../.agents/skills/dsh-pre-push-checks/SKILL.md) in the same commit, because they enumerate gate names and stale entries send every future agent chasing commands that no longer exist. Never cut to unblock a specific red build.
