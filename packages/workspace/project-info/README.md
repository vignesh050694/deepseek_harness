# @deepseek-ai/dsh-project-info

What one workspace is built from, and what a newcomer has to run to get it working (`ctx.projectInfo`). One read opens a fixed list of manifests, reports the technologies they prove, compares the tool versions the project requires against the machine its commands run on, and assembles the setup steps those facts imply. The Info surface in the workspace row menu is the consumer.

## Service contract

- `describe(workspaceId, signal?)` returns the description, or an explicit refusal (`workspace-not-found`, `read-failed`).
- `read(workspaceId)` is the same operation for a browser client, over the generated `projectInfo` Remote namespace.

Four rules govern a description.

**Every read is a fresh read.** Nothing is stored and nothing is cached. The facts live in files a person edits between one read and the next, and a stack that has drifted from the files is worse than one read a moment later. The read costs a fixed handful of stats plus, on a local workspace, one `--version` invocation per required tool.

**A detection names the file that proves it.** Every reported technology carries the workspace-relative path the detection read, so a reader can check it. A technology no manifest names is not reported, and a category with no detection is reported as having none rather than omitted — "no database" and "the section did not render" are different answers.

**A version is reported only when the evidence states one.** `^18.2.0` reads as `18.2.0`; a range with a ceiling, a dist-tag, a workspace protocol, or a URL leaves the version absent. Reporting a number the project never pinned would be read as the installed one.

**A workspace that runs elsewhere is never probed.** Prerequisites are compared against this machine only when the workspace's execution target is `local`. A sandbox workspace reports every requirement `unchecked`, because the host can read what the project requires but not the machine that will satisfy it, and reporting this host's versions there would describe the wrong computer.

### What one read reports

The **technologies** are categorized as `frontend`, `backend`, `database`, and `devtools`, each entry carrying the role it fills (`framework`, `bundler`, `dbms`, `package-manager`, and the rest). Detection reads `package.json` and its lockfiles, `pyproject.toml` and `requirements.txt`, `go.mod`, `Cargo.toml`, the JVM, Ruby, and PHP build manifests, a compose file's service images, and a Prisma schema's datasource provider. One technology is reported once: a store named by both a driver dependency and a compose image is the same store, and the detection closest to the code keeps its evidence.

The **prerequisites** are the tools a manifest proves the project needs — Node.js, Python, Go, Rust, Docker — each with the range it declares and how the machine compares: `satisfied`, `mismatch`, `missing`, or `unchecked`.

The **setup guide** carries a source, the derived steps, and a copyable Quick Start block. Guidance has a precedence: an authored `SETUP.md`, `docs/SETUP.md`, or `CONTRIBUTING.md` outranks a README's own "Getting Started" section, which outranks steps deduced from the detected stack. The derived steps are built either way, because the Quick Start block is made of them and an authored document rarely states the run and test commands in a form a surface can copy. A step whose command nothing states is reported with a note saying so rather than filled with a plausible default: a wrong command costs a newcomer more than a missing one.

### Constraint comparison

The recognized grammar is the intersection of what the manifests actually write: `>=`, `>`, `<=`, `<`, `^`, `~`, PEP 440's `~=`, `||` alternatives, and comma- or space-separated conjunctions. A bare version pins the precision it states, so `3.11` asks for 3.11.x. No published range library spans both npm's `^22.19 || >=24` and Python's `>=3.11,<4`, so this subset is owned here rather than approximated by translating one ecosystem into the other. A constraint outside it leaves the status `unchecked` rather than claiming a mismatch.

## Configuration

| Key | Default | Meaning |
| --- | --- | --- |
| `maxFileBytes` | `262144` | Ceiling on bytes read from one manifest; a larger file is read truncated. |
| `probeTimeoutMs` | `3000` | Budget for one `--version` invocation; a tool that has not answered counts as absent. |
| `probeEnvironment` | `true` | Whether a read may spawn probes at all. A deployment that forbids the host from starting processes turns this off and receives every prerequisite `unchecked` rather than a failed read. |

## Model Experience

None, as the package registers no tool, prompt section, or session event: a description is assembled for a person reading the Info surface and never reaches a model request.

#### KV Cache effect

Independent: no operation contributes request tokens, so nothing here can invalidate a reusable prefix.

## Known Limitations and Deferred Work

- **Detection is a fixed signature table** — a technology no table entry names is not reported, however plainly a manifest declares it. Adding one means adding its signature and its evidence file to the read list; there is no way for a deployment to contribute its own.
- **The read is shallow** — only the listed root paths and `prisma/schema.prisma` are opened, so a monorepo's per-package manifests, a nested service's `docker-compose.yml`, and a Django app's settings module contribute nothing. A workspace whose real stack lives one directory down reports the root's stack only.
- **A declared version is not an installed one** — a technology's version comes from what the manifest declares, not from the lockfile that resolved it or the `node_modules` tree that holds it, so a project pinned to `^18.2.0` and running 18.3.1 reports 18.2.0.
- **Probes trust `PATH`** — a version comes from whichever binary the spawned process resolves, which is not necessarily the one a person's shell, version manager, or project-local environment would select for the setup commands.
- **No incremental read** — every read repeats the whole scan and every probe; there is no fingerprint that lets an unchanged workspace skip the work, which is the cost of storing nothing.
