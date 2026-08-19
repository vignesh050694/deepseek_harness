# Workspace File Explorer Plugin

**Date:** 2026-08-25
**PR:** [TBD]
**Status:** implemented

## Decision

Add a read-only IDE-style file explorer to the DeepSeek Harness web GUI, implemented as a Cordis plugin with a host service and a browser UI component.

## What was built

### Host package (`packages/host/workspace-file-explorer`)

- `WorkspaceFileExplorer` service: `ctx.workspaceFileExplorer`
- `listEntries(workspaceId, relDir?, signal?)` — directory listing filtered by `.gitignore` and built-in ignore set
- `readFile(workspaceId, relPath, signal)` — text/image/binary file content with size caps
- Path containment enforcement (rejects traversal attempts)
- `.gitignore` recursive parsing (unanchored exact-name patterns)

### API extensions (`packages/host/apiproxy`)

- `workspace.listFiles` — list directory entries within a workspace
- `workspace.readFile` — read file content within a workspace
- Zod schemas, RPC map entries, handler routes, and client methods

### Runtime extensions (`packages/client/runtime`)

- `IWorkspaces.listFiles()` and `IWorkspaces.readFile()` on the workspace service contract
- `WorkspaceRuntime` implementation delegating to the wire API
- `WorkspaceExplorerEntry` type re-exported through the connection/API chain

### Client UI plugin (`packages/client/ui-workspace-file-explorer`)

- Registered as a `conversation.view` entry with id `'explore'` and order 15
- Tree view with lazy-loaded directory expansion
- File preview pane with syntax highlighting (CodeBlock), markdown rendering (MarkdownText), and inline images
- Copy-path action on preview header
- Workspace-scoped: resets on workspace switch

### Bundle integration

- Host row `workspace-file-explorer` in `packages/bundle/web-app/cordis.patch.yml`
- Client row `ui-workspace-file-explorer` in the browser roster
- Dependencies and tsconfig references added

## Tradeoffs

- **Simple `.gitignore`**: only unanchored exact-name patterns; glob wildcards deferred
- **Extension-based binary detection**: unknown extensions fall back to text-read attempt
- **No virtualization**: large directories render all entries; deferred for scale
- **No editing**: strictly read-only; editing deferred to a separate plugin

## Verification

- `pnpm vitest run packages/host/workspace-file-explorer/tests/` — 6 tests passing
- `pnpm vitest run packages/host/apiproxy/tests/` — 377 tests passing
- `npm run build:lib:host && npm run build:lib:client` — clean typecheck
