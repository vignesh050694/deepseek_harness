# Agent Note: A workspace can say how it is deployed, and hold the variables that deployment needs

Status: implemented

## Problem

A workspace could already say what it is built from ([project info](2026-08-19-project-info-tech-stack-and-setup.md)) and what it knows about itself ([project memory](2026-08-19-project-memory-management-surface.md)). It could not say how it runs: which commands build it, migrate it, and start it, in which directory, with which environment.

The environment half is the harder one and the reason this is a capability rather than a text field. A deployment command needs `DATABASE_URL` and `API_TOKEN` to be *set*, which means a real value has to reach a child process — while the same value must not reach a Remote reply, a log line, a session event, or the copyable command block a person pastes into a chat. Nothing in the harness stored per-workspace secrets, and the setup guide project info derives is deliberately read-only prose: it describes what a newcomer should type, not something the harness can hold and act on.

## Decision

**A separate capability beside project info, not an extension of it.** `ctx.projectDeployment` owns the steps and the variables. Project info stores nothing by design — its whole rule is that every read is fresh — and deployment has two things that must be durable: the list a person corrected, and the names of the variables they configured. Folding durable state into the package whose contract is "nothing is stored" would have destroyed the one rule that makes project info trustworthy.

The two packages still share the reading, not by copying it: the derivation imports `readManifests` and `detectTechnologies` from `dsh-project-info` and applies its own command table to them. One signature table, two answers.

**Values live in `ctx.credentials`; this package stores names.** The story that motivated this asked for AES-256 at rest. That was rejected in favor of the credential seam, which already is the harness's secret home: a key file beside the ciphertext on the same disk protects against a casual read of the database and nothing else, while inventing a second secret store means a second key-management story, a second rotation story, and a second place to leak from. What the package stores is a list of names; the value of each reaches only `resolveEnvironment`, which is Host-only and exists for the shell seam.

**A reference is namespaced by workspace.** The credential store is global and keyed by reference alone, so `DSH_WSVAR_<sha256(workspaceId)[0..8]>_<KEY>` is the reference a workspace's `DATABASE_URL` is stored under. Two things follow, and both are the point. Two workspaces defining the same name are two secrets rather than one. And the prefix keeps the reference clear of the ambient process environment, whose entries are read-only and shadow a stored value — `credentials.set` refuses to write a reference a read-only layer supplies, so an unqualified `DATABASE_URL` would fail to store on any machine that exports one. The namespace is a digest rather than the id because a reference must match the POSIX grammar and a workspace id is a uuid.

**A saved list freezes; the derivation reports separately.** Until a person saves steps, every read derives them. After a save, every read returns exactly the saved list, and the fresh derivation is used only to compute one bit: `stale`, true when the manifests now derive something different from what they derived at save time. The runtime never regenerates on its own. The comparison is a fingerprint of `(kind, command, workingDirectory)` rather than a field-by-field diff, because the question a surface asks is "has the project moved on", not "which of my edits is out of date".

**The working directory is a field, not a `cd`.** A monorepo's step is `npm install` in `frontend`, not `cd frontend && npm install`. Either half can then be edited alone, and an executor can run the command without parsing shell syntax. The copyable preview is the one place they are joined again — and it leaves every `$NAME` as written, because the whole purpose of a copyable block is that it can be kept, and a substituted secret in it is a secret in someone's clipboard.

**A step nothing states is omitted.** The derivation writes an install step for every ecosystem it recognizes, a build step only where a script or a compiler states one, a migrate step only where Alembic, Django, Prisma, or a `migrate` script states one, and a start step only where a script, a `manage.py`, or a recognized server framework states one. This is project info's rule applied to commands that will actually run: a plausible `uvicorn app.main:app` for a project whose module is named something else fails in a way that costs more than an admitted gap.

**A `.env` import is all-or-nothing and never evaluated.** The document is read completely before anything is stored, and a line that is not blank, a comment, or one `KEY=value` refuses the import with its line number. Values are not expanded: no `$NAME`, no `$(…)`, no unescaping. The file arrives from outside the harness, so anything it could make this process compute is a way in — and a partially imported file is worse than a refused one, because it looks like a clean import until a command fails for no visible reason.

**Service discovery is bounded on both axes.** The scan descends two levels breadth-first and stops after twelve directories, skipping hidden directories, dependency trees, and build output. A manifest under `node_modules` describes someone else's project, and a surface listing every package of a large monorepo is not a deployment description.

**Injection is a second channel on `ctx.shellEnv`, not a widening of the first.** That registry is deliberately `DSH_*`-only and validates every declared key, which is what makes a managed fact trustworthy; workspace variables are arbitrary names read from configuration a person edits. `registerOrdinary` / `collectOrdinary` carry them separately, with ownership checked at collection rather than at load, because names that come from a file cannot be declared before the file is read. The entries reach the command through `ShellExecRequest.env`, which merges after the subprocess credential scrub and *before* `dshEnv`, so a workspace variable can never displace a managed fact.

**The command gets the real value; the transcript does not.** `collectOrdinary` returns the values alongside the entries, and the shell tools run captured stdout and stderr through `redactSecrets` before returning the result. Redaction happens in the canonical result the tool returns, not in its `render`, because that value is what the session log keeps and what the model reads — redacting only the rendered text would leave the secret in the log. This is what makes "the variables are injected" and "the variables are not visible in logs" both true at once: a masked value in the environment would simply break every command that uses it.

**The contributor resolves the workspace from the calling session.** The lookup mirrors `RemoteHostService.resolveForSession`: a session inside a workspace receives that workspace's variables, a session inside none receives nothing. Values are re-resolved per call rather than cached, which is the credential seam's own no-caching rule.

**The surface is one more optional row action.** `ui-workspace` already had the pattern three times — Pull renders only while the GitHub occupant is composed, Manage Memory only while a summarizer is, Info only while project info is. Deployment follows it exactly: an optional `deployment` member on the injected face, an optional callback into the row, a menu row absent when the callback is. Inside the dialog, every verb answers with the configuration now in force, so the surface never reconstructs state from what it submitted, and a refusal leaves exactly what is on screen. The copy control both dialogs needed became one shared component rather than a second copy of the same thirty lines. Both destructive actions — resetting the steps and deleting a variable — confirm inside the dialog rather than through a browser prompt, which is what the Delete workspace flow already does: a confirmation is part of the surface asking it, and a native prompt cannot be styled, translated, or tested with the rest.

## Durable state

One `project_deployment` domain, one `configs` table keyed by `WorkspaceId`, version `0`. The record holds `steps` (the saved list plus the derivation fingerprint it was saved against, or `null` while nothing is saved), `variableKeys`, and `updatedAt`. `null` versus an empty array is the difference between a workspace whose steps are derived on every read and one where a person deliberately deleted every step.

The package's invariant companion asserts the one relationship this record has to have: every name in a committed record can be turned into a credential reference. A record holding a name outside the POSIX grammar proves a write path that bypassed the runtime, and the variable it names could never be resolved into a command's environment again.

## Alternatives considered

**AES-256-GCM with a key file in `$DSH_HOME`.** Literally what the story asked for, and the option that adds a threat model the harness does not otherwise have. The key would sit on the same disk as the ciphertext with the same permissions, so the protection is against a casual read of the storage backend — real, but small — while the cost is a new key-management surface, a rotation story, and one more place a value can be read out of. The credential seam already answers "where does a secret live" for the whole harness.

**Extending `ctx.shellEnv` to carry these variables.** That registry is deliberately `DSH_*`-only with loud validation of every declared key, and workspace variables are arbitrary names. Widening it would delete the invariant that makes managed facts trustworthy. The injection consumer is a separate seam for that reason.

**Storing the credential reference in the record.** Rejected as a stored copy of a derived fact: the reference is a pure function of the workspace id and the name, so storing it creates two sources for one truth and a migration the first time the derivation changes.

**Giving each step a stable id.** Editing, adding, deleting, and reordering are all one `saveSteps` call submitting the complete list, so no identity has to survive between calls. An id would exist only to be a React key, and a surface can key on position.

**Deriving deployment steps inside `dsh-project-info`.** It already reads the manifests and already derives setup steps. It also promises that nothing is stored, and this capability's whole value is that a person's correction survives. Two packages, one signature table.

## Consequences

A deleted workspace leaves its values behind: the record that names its variables goes with the registration, but the `DSH_WSVAR_…` entries stay in the credential store, and nothing lists or reclaims them. This is the cost of storing names here and values there, and it is recorded as a limitation rather than fixed by having this package delete credentials it did not create.

There is no user-level or global variable scope for a workspace variable to override, so a value shared by every workspace is stored in each of them.

`stale` is one bit. A surface can offer to regenerate the whole list; it cannot say which step drifted.

Only the tools that build one `ShellExecRequest` per call receive the variables. `dsh-tool-bash-persistent` and the terminal seam spawn one long-lived shell per agent, and that seam carries no environment channel, so a composition running commands through a persistent shell gets no workspace variables and no diagnostic saying so. Closing that gap means giving the terminal seam a per-session environment, which is a different decision about a different lifetime.

Redaction is exact-substring, so a command that re-encodes a value before printing it — base64, URL-encoding, a line break through the middle — still surfaces it. The guarantee is against a command that echoes what it was given, not against one written to defeat the redaction.

The derivation is a fixed table over five ecosystems, and a deployment cannot contribute its own rule. A project outside the table reports its install step and nothing else — which is a gap a person fills by writing the steps, since that path exists and is durable.
