# @deepseek-ai/dsh-project-deployment

What one workspace runs to build and start itself, and the environment its commands need (`ctx.projectDeployment`). One read scans the workspace for the directories that hold a build manifest, turns each one's manifests into ordered commands, and reports them beside the environment-variable names the workspace has stored. The Deployment surface in the workspace row menu is the consumer; the shell seam is the other one.

## Service contract

- `describe(workspaceId, signal?)` returns the configuration in force, or an explicit refusal (`workspace-not-found`, `read-failed`).
- `saveSteps(workspaceId, steps)` replaces the steps with a list a person authored.
- `resetSteps(workspaceId)` discards that list, so the next read derives the steps again.
- `setVariable(workspaceId, key, value)` / `deleteVariable(workspaceId, key)` store and remove one environment variable.
- `importDotenv(workspaceId, document, overwrite)` stores every assignment of a `.env` document and reports what it skipped.
- `resolveEnvironment(workspaceId)` returns the values themselves, for the seam that puts them in a command's environment.
- `read`, `saveSteps`, `resetSteps`, `setVariable`, `deleteVariable`, and `importDotenv` are the same operations for a browser client, over the generated `projectDeployment` Remote namespace.

Four rules govern a configuration.

**Every read is a fresh read.** The derivation runs on every `describe`; nothing about the project is cached. A workspace that grew a build script since the last read reports one, and the scan costs a bounded directory walk plus a fixed handful of manifest reads per service found.

**A saved list is not the derivation's to replace.** Once `saveSteps` stores a list, every read returns exactly that list. When the manifests would now derive something else, the result says so through `stale` and stops there: regenerating steps a person wrote is their decision, and the surface is what asks. `resetSteps` is that decision taken.

**A step nothing states is not invented.** A project without a start script reports no start step rather than a plausible guess, on the same rule the [setup guide](../project-info/README.md) follows: a wrong command costs more than a missing one, and a person can add what the project never wrote down.

**A value is never here.** This package stores environment-variable *names*. Each value goes to [`ctx.credentials`](../../credentials/credentials/README.md) under `DSH_WSVAR_<workspace digest>_<KEY>`, and the only operation that returns one is `resolveEnvironment`, which is Host-only and exists for the shell seam. No Remote reply, log line, or refusal message carries a value.

The namespace in that reference is what keeps two workspaces' `DATABASE_URL` apart in one global credential store, and what keeps an ambient read-only `DATABASE_URL` from shadowing a stored value — the credential seam refuses to write a reference a read-only layer supplies, so an unqualified name would fail on any machine that exports one.

### What one read reports

The **steps** carry a kind (`install`, `build`, `migrate`, `start`, or the `custom` a person's own step gets), a description, the command without a leading `cd`, and the workspace-relative directory it runs in. A derived step also names the manifest that proves it. The working directory is a separate field rather than a `cd` inside the command so either half can be edited on its own; the copyable **preview** is where they are joined again, with every `$NAME` left as written.

The **variables** carry the name, whether the credential store currently resolves it, which layer supplies it, and whether storing a new value would succeed.

### Service discovery

A monorepo is more than one deployable, so the scan descends `maxDepth` levels breadth-first looking for `package.json`, `pyproject.toml`, `requirements.txt`, `go.mod`, or `Cargo.toml`, and stops after `maxServices` directories. Hidden directories, dependency trees, and build output are never descended into: a manifest under `node_modules` describes someone else's project. A directory that cannot be listed contributes nothing rather than failing the read.

### Reading a `.env` document

An import reads the whole document before it stores anything, and a line that is not blank, a comment, or one `KEY=value` (with or without `export`) refuses the import with its line number. Nothing is expanded: no `$NAME`, no `$(…)`, no unescaping. The file arrives from outside the harness, so anything it could make this process compute would be a way in — and a half-imported file looks exactly like a clean one until a command fails for no visible reason.

## Durable state

One `project_deployment` storage domain, one `configs` table keyed by `WorkspaceId`, no global singleton. The record holds the saved steps with the derivation fingerprint they were saved against, the variable names, and the instant of the last write. `steps` is `null` until a person saves a list, which is what distinguishes a workspace whose steps are derived on every read from one that deliberately has none.

## Configuration

| Key | Default | Meaning |
| --- | --- | --- |
| `maxFileBytes` | `262144` | Ceiling on bytes read from one manifest; a larger file is read truncated. |
| `maxDepth` | `2` | Levels below the workspace root the service scan descends; `0` reads the root only. |
| `maxServices` | `12` | Ceiling on the services one workspace reports; a larger monorepo reports the shallowest ones. |

## Model Experience

None, as the package registers no tool, prompt section, or session event: a configuration is assembled for a person reading the Deployment surface, and the values it points at reach a model only as the environment of a command another package runs.

#### KV Cache effect

Independent: no operation contributes request tokens, so nothing here can invalidate a reusable prefix.

## Known Limitations and Deferred Work

- **The derivation is a fixed table** — Node, Python, Go, Rust, and Compose are the ecosystems whose commands it can state, and a start command comes from a `package.json` script, a `manage.py`, or a recognized server framework. A project outside that table reports its install step and nothing else, and there is no way for a deployment to contribute its own rule.
- **A deleted workspace leaves its values behind** — removing a workspace registration drops the record that names its variables, but the credential store keeps every `DSH_WSVAR_…` entry, and nothing lists or reclaims them.
- **No variable inheritance** — a variable exists at the workspace level or not at all. There is no user-level or global scope for one workspace's variable to override, so a value shared by every workspace has to be stored in each of them.
- **Staleness is one bit** — `stale` says the manifests now derive something different, not what differs, so a surface offering to regenerate can only offer the whole list.
