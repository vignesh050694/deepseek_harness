---
name: dsh-cut-quality-gates
description: Use when deciding which inherited DeepSeek Harness quality gates a fork should keep, relax, or delete — trimming CI wall-clock, responding to a gate that blocks unrelated feature work, onboarding a fork that inherited upstream's full gate matrix, or requests like "cut the gates", "why is CI so slow", "do we need 100% per-file coverage", "turn off doc-sync", "we're not publishing to npm". Produces a recorded, reversible per-gate decision, never an ad-hoc skip or a disabled check left undocumented.
---

# Cut Quality Gates Deliberately

Use this skill when a fork of `deepseek-harness` must decide which inherited gates still earn their cost. The output is a per-gate decision — keep, relax, or delete — applied to the real configuration files and recorded in one commit per group, so any cut can be reverted by reading the history rather than by rediscovering what was removed.

This is not a license to skip checks. Cutting is a standing decision made on the cost model; skipping is a one-time evasion made on the failure in front of you. Never use this skill to turn a red build green.

## Why upstream's gates are calibrated the way they are

The inherited matrix assumes a **small, published, bilingual, single-purpose harness**: every package ships to npm, every export appears in a generated API reference, every doc page projects to a VitePress site, and model-visible behavior is pinned by keyless replay. Those assumptions produce gates that are correct upstream and expensive in a fork whose packages are internal, whose docs are not a public site, and whose roadmap is a multi-tenant platform.

Cut by asking which assumption a gate defends and whether the fork still holds it. Do not cut by how often a gate has annoyed someone.

## Before cutting anything

1. Establish the baseline. Run the group you intend to trim and record per-gate wall-clock: `pnpm run check:all`, `pnpm run doc-sync`, `pnpm run hygiene`, `pnpm run test:coverage`. Cut what is slow *and* low-value; a fast low-value gate is rarely worth the churn of removing it.
2. Confirm the fork's answers to the four questions that decide most of the table:
   - Do we publish any package to npm?
   - Do we ship the VitePress documentation site?
   - Do we keep bilingual docs and the Agent Note process?
   - Do we keep `vendor/` as a rescoped Cordis snapshot, or dissolve it?
3. Read `CLAUDE.md` / `AGENTS.md` "Commands" and "Run relevant checks locally". Whatever you cut must be removed there in the same commit, because agents read that file as authority and will keep invoking gates that no longer exist.

## The rubric

**Keep** — catches defects that are expensive or impossible to find later, and runs cheaply. Type errors, plugin-wiring breakage, credential leaks into shipped config, model-visible behavior regressions.

**Relax** — the signal is real but the threshold is calibrated for a published library. Lower the threshold or narrow the scope; do not delete the gate.

**Delete** — maintains an artifact the fork does not ship, or enforces a process the fork has not adopted. Deleting these costs nothing because nothing downstream consumes what they protect.

Apply the test in that order. When a gate is genuinely ambiguous, relax it rather than deleting it — a relaxed gate leaves a place to tighten later, a deleted one leaves no trace.

## Default triage for this repository

Treat this as the starting position, not a verdict. Override any row the fork's answers change.

### Keep — these are the reason the harness works

| Gate | Script | Defends |
|---|---|---|
| typecheck | `typecheck` | Everything; non-negotiable |
| lint | `lint` | Cheap, autofixable in the pre-commit hook |
| unit tests | `test` | Baseline correctness |
| snapshot replay | `test:snapshot` | **The only regression signal for assembled agent behavior.** Cut this and model-visible regressions ship silently |
| package invariants | `verify-package-invariants` | Runtime-owned relationships across plugin seams — the distinctive correctness gate for Cordis wiring |
| Cordis config | `verify-cordis-config` | Loader entry metadata and package resolution; a fork composing many new plugins breaks this usefully and often |
| runtime closure | `verify-runtime-closure` | Missing workspace peers that would otherwise fail only when Cordis loads the packaged plugin in production |
| config source ownership | `verify-config-source-ownership` | Credential and endpoint inlines in shipped Cordis config — security, not style |
| workspace constraints | `constraints` | Cheap; prevents dependency drift as the package count grows |
| build | `build` | Obviously |

### Relax — keep the gate, move the threshold

| Gate | Change | Why |
|---|---|---|
| `test:coverage` | In `vitest.config.ts`, change `thresholds: { perFile: true, statements/branches/functions/lines: 100 }` to a global threshold, or keep `perFile` against an allowlist of core packages | Per-file 100% across every new package is the single largest tax on feature velocity. **Relax it; do not delete it** — on a self-improving-agent product, behavior is emergent and coverage is one of the few structural signals you get |
| `duplication` (jscpd) | Raise the threshold in `.jscpd.json`, or scope it to core paths | Cross-file clone detection fights hard against 40 parallel feature packages |
| `verify-module-graph`, `verify-client-domain-graph` | Keep the generators; drop the `--check` freshness assertion and regenerate on a schedule | Freshness failures interrupt unrelated work; the graphs still get produced |

### Delete if the fork never publishes to npm

`publint`, `verify-dsh-package-licenses`, `verify-node-next-types` — the export-map, license-metadata, and NodeNext-consumer checks. Internal packages consumed only by your own bundles need none of them.

Two neighbours in the `hygiene` chain look like they belong here and do not. `verify-optional-dependency-imports` rejects import forms that survive emit and therefore load a package the installed tree may not carry, and `verify-built-package-invariants` covers compiled companions that config subprocesses run under plain Node. Both are runtime gates wearing a packaging costume; keep them.

One caveat: dropping `knip` means dead code accumulates invisibly. Keep the script and run it manually each release rather than deleting it outright.

### Delete if the fork does not ship the documentation site

`docs-site-projection`, `docs:build`, `verify-doc-site-fragments`, `verify-public-repository-links`, `verify-mermaid`, `verify-doc-budgets`, `verify-md-wrap`, `verify-type-equiv`, `verify-package-readme-model-experience`, `verify-package-readme-limitations`, `verify-export-jsdoc`.

`verify-export-jsdoc` deserves its own line: requiring `@param`/`@returns` prose on every export across 40 feature areas is a large standing tax whose only consumer is the generated API reference. Delete it with the site; keep writing JSDoc where it explains a non-obvious contract.

### Delete the generated-catalog freshness checks, keep the generators

`verify-cordis-catalog`, `verify-client-catalog`, `verify-tool-catalog`, `verify-config-catalog`, `verify-persistence-catalog`, `verify-doc-graphs`, `verify-scoped-events`.

These assert that committed docs match regenerated output. **If you drop the check, decide explicitly what happens to the generated file**: either delete the artifact, or accept it is now stale and mark it so. Do not leave stale generated catalogs in the tree — coding agents read them as ground truth and will confidently act on outdated tool and config inventories.

### Delete if the fork has not adopted upstream's process

`verify-agent-note-classification`, `verify-agent-note-format`, `verify-archived-agent-notes`, `verify-skill-invocation-metadata`, `test:issue-management`, and the `issue-policy` / `issue-lifecycle` workflows. Keep any whose process you actually adopt; these are cheap and only meaningful with the practice behind them.

### Decide with the vendor question

`rescope-vendor:check` and `verify-vendored-links` guard the rescoped Cordis snapshot. **Keep both until `vendor/` is dissolved** — `verify-vendored-links` specifically prevents a registry copy of `cordis` from shadowing the workspace link, which is a genuinely confusing failure to debug. Drop them in the same change that removes the vendoring, never before.

## Where the edits actually go

| What | File |
|---|---|
| Gate group membership | `scripts/run-gates.ts` — `docSyncGates()`, the hygiene and CI mode builders, `coverageGates()`, `snapshotGate()` |
| The `hygiene` chain | `package.json` — a literal `&&` chain; remove the link and its script together |
| Coverage thresholds | `vitest.config.ts` — the `thresholds` block |
| Local hooks | `lefthook.yml` — `pre-commit` jobs and the `pre-push` typecheck |
| CI job composition | `.github/workflows/ci.yml`, which invokes the `check:ci*` scripts; plus `docs-pages.yml`, `issue-policy.yml`, `issue-lifecycle.yml`, `expected-filenames.yml` |

Keep the `check:ci*` group indirection even after the groups shrink. CI referencing named groups rather than inlined command lists is what makes the next round of trimming a one-file change.

## Rules that keep a cut reversible

1. **One commit per gate group**, and the message states the assumption the fork dropped — "we do not publish to npm", not "removed publint". The rationale is what a future maintainer needs; the diff already shows the removal.
2. **Delete the gate, its script, and its CI job together.** A `package.json` script with no caller is a zombie, and with `knip` gone nothing will report it.
3. **Update `CLAUDE.md`/`AGENTS.md` and `.agents/skills/dsh-pre-push-checks` in the same commit.** They enumerate gate names; stale entries send every future agent chasing commands that no longer exist.
4. **Never cut to unblock a specific red build.** If a gate is failing right now, fix or explicitly waive that failure first, then decide the gate's fate separately, on the cost model.
5. **Never cut `test:snapshot` or `verify-package-invariants` for speed.** If they are slow, narrow their scope. They are the two gates that catch the failures this architecture is most prone to.

## Verify and record

After each group:

1. Run the surviving group and confirm it passes: `pnpm run check:all`, or the specific `check:ci*` group you edited.
2. `grep -rn "<removed-script-name>" package.json scripts/ .github/ CLAUDE.md AGENTS.md .agents/` and confirm no references survive.
3. Confirm the CI workflow's job list still resolves to existing scripts.
4. Record the standing decision — which assumptions the fork dropped and which gates went with them — in one document, so the next person to ask "why don't we have coverage gates" gets an answer instead of a guess.
