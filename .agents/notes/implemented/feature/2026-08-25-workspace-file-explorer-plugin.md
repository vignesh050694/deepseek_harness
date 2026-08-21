# Agent Note: Workspace file explorer plugin

Status: implemented

## Problem

The web GUI could open a workspace and converse about it, but offered no way to see what the workspace contained. Reading a file meant asking the model to print it, which spends tokens on content the user could read directly and puts file bodies into the session log for no model-visible reason.

## Decision

Add a read-only IDE-style file explorer as a Cordis plugin: a host service that reads the workspace, API and runtime extensions that carry the data across the wire, and a browser UI plugin that renders it.

### Host package (`packages/host/workspace-file-explorer`)

- `WorkspaceFileExplorer` service on `ctx.workspaceFileExplorer`.
- `listEntries(workspaceId, relDir?, signal?)` — directory listing filtered by `.gitignore` and a built-in ignore set.
- `readFile(workspaceId, relPath, signal)` — text, image, and binary content with size caps.
- Path containment enforcement, rejecting traversal attempts.
- Recursive `.gitignore` parsing for unanchored exact-name patterns.

### API extensions (`packages/host/apiproxy`)

- `workspace.listFiles` and `workspace.readFile`, each with zod schemas, RPC map entries, handler routes, and client methods.

### Runtime extensions (`packages/client/runtime`)

- `IWorkspaces.listFiles()` and `IWorkspaces.readFile()` on the workspace service contract, implemented by `WorkspaceRuntime` against the wire API.
- `WorkspaceExplorerEntry` re-exported through the connection/API chain.

### Client UI plugin (`packages/client/ui-workspace-file-explorer`)

- A `conversation.view` entry with id `'explore'` at order 15.
- Tree view with lazy directory expansion, and a preview pane using CodeBlock for syntax highlighting, MarkdownText for Markdown, and inline images.
- Copy-path action on the preview header; workspace-scoped state that resets on workspace switch.

### Bundle integration

- Host row `workspace-file-explorer` and client row `ui-workspace-file-explorer` in `packages/bundle/web-app/cordis.patch.yml`, with the matching dependencies and tsconfig references.

## Consequences

Browsing a workspace is model-free: the explorer reads through the host service and never enters the session log, so no explorer interaction is model-visible and none of it needs a session event.

The four accepted limits are scale and fidelity, not correctness. `.gitignore` support covers unanchored exact-name patterns only, so a repository relying on glob patterns shows ignored files. Binary detection is extension-based, so an unknown extension falls back to a text-read attempt. Directory rendering is unvirtualized, so a very large directory renders every entry. The surface is strictly read-only.

Path containment lives in the host service rather than the UI, so the traversal guard holds for every caller of the seam, including a future editing plugin.

## Alternatives considered

**Serve the file tree through an existing tool rather than a new seam.** The filesystem tool capability already reads workspace files, but it reads them *for the model* — every listing and body would land in the session log and count against context. A browsing surface has the opposite requirement, so it needs its own host service.

**Full glob `.gitignore` semantics, content-sniffed binary detection, and a virtualized tree.** Each was deferred rather than rejected on principle; the note records them as accepted limits, and the record does not show whether an implementation was attempted first.

**Read-write from the start.** Editing was deferred to a separate plugin so the read path could ship without also settling write conflicts, save semantics, and the model-visibility question that writing a file raises.

## Testing

- `pnpm vitest run packages/host/workspace-file-explorer/tests/` — 6 tests.
- `pnpm vitest run packages/host/apiproxy/tests/` — 377 tests.
- `npm run build:lib:host && npm run build:lib:client` — clean typecheck.
