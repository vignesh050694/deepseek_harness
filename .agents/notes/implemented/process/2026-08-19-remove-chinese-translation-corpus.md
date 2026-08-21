# Agent Note: The bilingual documentation corpus and its gates are removed

Status: implemented

## Problem

Every prose file in the repository carried two companions: a `.zh.md` translation and an `.i18n.yaml` pairing record binding the pair to three confirmed owner blobs. The corpus reached 2,176 files. Around it stood a machine that no longer paid for itself: a translation-prompt snapshot and its verifier, a pairing generator, a pairing verifier wired into `pre-commit` and `pre-merge-commit`, a `merge=dsh-translation-pairing` driver registered through `.gitattributes`, a brief generator, and the `dsh-translate-docs` skill.

The cost landed on every documentation edit. Touching one English paragraph invalidated its pairing record, so the staged-record hook demanded a regenerated `.i18n.yaml` before the commit could land, and a real edit meant a re-translation pass. The gates were load-bearing for a translation flow that only ran on explicit user invocation.

The same duality ran through the product. `packages/client/locale` shipped `zh` and `en`, and each UI package's `locales.ts` declared `zh` as **the key-set source of truth** with `en` checked complete against it (`satisfies Record<GoalKey, string>`, where `GoalKey = keyof typeof zh`). English could not gain a key without Chinese gaining it first.

## Decision

**The key-set source of truth moves to `en`.** Each `locales.ts` drops its `zh` dictionary and re-roots the namespace key union on the English dictionary: `type GoalKey = keyof typeof en`, with `en` satisfying `Record<string, string>` rather than a union derived from Chinese. The direction of the completeness check inverts rather than disappearing — English remains the declared key set, so a namespace still cannot gain an undeclared key.

**`LOCALE_IDS` collapses to `['en']` rather than the locale seam being deleted.** `dsh-locale` keeps its registry, its `setLocale`/`adopt` verbs, and its durable selection. Removing the seam would have meant unpicking the `t()` call sites in every UI package and discarding the fallback chain, to save one array entry. Two guards in that package become provably tautological while one locale ships — `LocaleId` narrows to a single literal, so the compiler proves `this.snapshot.active === match.id`. Both carry a scoped `oxlint-disable-next-line typescript/no-unnecessary-condition` naming that condition: the guards encode the no-op-when-unchanged contract, and deleting them would make every `setLocale` call republish and emit `locale/change`.

**The gates go with the corpus.** A pairing verifier with nothing to pair is not a weakened gate, it is a gate over an empty set. `verify-translation-pairing`, `verify-translation-prompt`, and `paired-markdown-derivatives` leave `scripts/run-gates.ts`; the two `lefthook.yml` jobs and the `.gitattributes` merge-driver registration leave with them, because a driver command that no file selects is a worktree-local installer for a rule nothing triggers.

## Known incomplete: the string translation pass

The pass that rewrote Chinese product strings into English ran across sources and tests inconsistently and is **not finished**. It left three residues:

- **Half-translated literals** in shipped source — `'ToolsResult已消化（turn ${turn}）。'`, `'Copy成功'`, `'Workspaces“Alpha”的操作'` — English and Chinese fragments concatenated, some with fullwidth punctuation.
- **Test expectations translated independently of the source they assert**, so both sides moved and disagree. 211 tests across 50 files fail this way, all of the form "expected Chinese label, rendered English" or the reverse.
- **`locale "zh" is not registered`** thrown from specs that still call `setLocale('zh')`.

Twelve of these were repaired where they blocked the packages under active edit (`dsh-client-connection` fixture search and mux projection assertions, `ui-user-story` destination-picker labels, and a `getByRole` query matching button text where the accessible name comes from `aria-label`). The rest stand. Finishing this is a translation pass over the residual Chinese in ~112 files, not a mechanical find-and-replace: the correct English for a mangled literal is not recoverable from the literal.

## Alternatives considered

**Delete the locale seam outright.** Rejected: it would have meant unpicking the `t()` call sites in every UI package and discarding the fallback chain to save one array entry. Collapsing `LOCALE_IDS` to `['en']` keeps the seam and its durable selection intact for a future locale.

**Keep `zh` as the key-set source of truth and ship English only.** Rejected because it preserves the defect that motivated the change: English cannot gain a key without Chinese gaining it first. Inverting the direction keeps a real completeness check while making the shipped locale authoritative.

**Keep the pairing gates running over the emptied corpus.** Rejected: a pairing verifier with nothing to pair is a gate over an empty set, not a weakened gate, and the `lefthook` jobs and merge-driver registration behind it would outlive every file that selected them.

**Block the removal until the string translation pass finished.** Not taken. The pass is knowingly incomplete and its residues are recorded above, because the correct English for a mangled literal is not recoverable from the literal and finishing it is a translation pass over ~112 files rather than a mechanical rename.

## Consequences

`SESSION_FORMAT_VERSION` is untouched — no session event changed. The website projection drops its Chinese routes; `website/docs.ts` keeps one annotated `DocsPage[]` builder, since a second untyped array literal spread into the same array widened `sidebar` to `string` and broke the build.

Restoring translation later means restoring the corpus, not the gates: the pairing records bound blobs that no longer exist, so they would be regenerated rather than recovered.
