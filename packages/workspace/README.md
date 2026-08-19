# workspace/ — workspace entity family

This family owns persistent workspaces: user directories with titles and ordered session membership.

| Package | Role | ctx key |
|---|---|---|
| [`workspace/`](workspace/README.md) | Registers workspaces and accounts for their sessions | `ctx.workspaceRegistry` |
| [`project-info/`](project-info/README.md) | Describes what one workspace is built from and how to set it up | `ctx.projectInfo` |

The [workspace package reference](workspace/README.md) owns lifecycle, persistence, and deletion semantics. The [project-info reference](project-info/README.md) owns detection evidence, constraint comparison, and setup-guidance precedence; it stores nothing, deriving every description from the workspace directory it is asked about.

The subsystem reference — the entity, realpath canon, registration/resolution — is [docs/subsystems/workspace.md](../../docs/subsystems/workspace.md); storage design in the [domain KV storage Agent Note](../../.agents/notes/proposed/architecture/2026-07-24-domain-kv-storage-and-workspace.md).
