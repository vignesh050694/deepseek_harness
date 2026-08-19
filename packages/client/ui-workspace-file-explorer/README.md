# @deepseek-ai/dsh-client-ui-workspace-file-explorer

Read-only IDE-style workspace file explorer: a tree view with file preview registered as a conversation view tab. The tree shows the workspace directory structure with lazy-loaded expansion and `.gitignore` filtering; the preview pane renders text with syntax highlighting, markdown as formatted content, and images inline.

## Which Workspace the tree shows

The view has no Workspace of its own: it resolves the one owning the current session, because `listFiles`/`readFile` are workspace-scoped. Accounted membership (the Workspace's `sessionIds`) is the Host's own rule and matches first; a session the Host has not accounted yet falls back to comparing the session summary's `cwd` against the Workspace's canonical `path`. Both facts come from the framework standard kit's `useSessions` and `useWorkspaces` stores — the conversation snapshot behind `useSession` carries no `cwd`. Until one of the two matches, the tree renders its empty state rather than issuing a listing.

## Model Experience

None, as the explorer is a GUI-only read-only file browsing panel; nothing here reaches a model request.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

- **No file editing** — the explorer is strictly read-only; file editing is deferred to a dedicated editor plugin.
- **Simple `.gitignore` support** — only unanchored exact-name patterns and directory-suffix patterns are matched; glob wildcards are not yet supported.
- **No virtualization** — large directories render all entries; virtual scrolling for very large trees is deferred.
- **No context-menu actions beyond copy path** — right-click file operations (open in OS, copy relative path) are deferred.
- **Unsorted levels** — each level renders in the order the Host's directory scan returns, so directories are not grouped before files and names are not collated; ordering is deferred to the listing service so every explorer surface shares one rule.
- **No listing refresh** — a level is fetched once per expansion and cached until the Workspace changes; the tree does not follow filesystem writes made after it loaded.
