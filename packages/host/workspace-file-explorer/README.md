# @deepseek-ai/dsh-host-workspace-file-explorer

Workspace-scoped read-only file explorer service: directory listing and file content retrieval confined to the workspace root. Reads are filtered by `.gitignore` rules and a built-in ignore set, and path containment is enforced on every call — path traversal attempts are rejected.

## Service API (`ctx.workspaceFileExplorer`)

Two methods:

- `listEntries(workspaceId, relDir?, signal?)` — list direct children of a directory within the workspace, filtered by `.gitignore` rules and the built-in ignore set. Returns `{ entries: ExplorerEntry[], truncated: boolean }`. `truncated` reports the `maxEntries` cap alone: ignore-filtered children still leave a complete level, so a directory holding a `.git` or a `.gitignore`d name reports `truncated: false`.
- `readFile(workspaceId, relPath, signal)` — read a file within the workspace. Text files are returned as UTF-8; images are base64-encoded with a media-type hint; binary files that fail UTF-8 decoding are returned as base64. Large files exceeding the configured cap report `truncated` and do not load the full content.

Both methods validate the workspace id against the workspace registry and ensure the resolved path stays inside the workspace root.

## Configuration

| Field | Default | Description |
|---|---|---|
| `maxEntries` | 1000 | Complete-result bound per listing level |
| `maxTextBytes` | 524288 | Byte cap for text content returned by `readFile` |
| `maxImageBytes` | 2097152 | Byte cap for image/binary content returned by `readFile` |

## Built-in ignore set

The following patterns are ignored in every directory regardless of `.gitignore`:

- `.git` (directories only)
- `.DS_Store`
- `Thumbs.db`

`.gitignore` rules are read recursively from the workspace root to the target directory. Unanchored names without slashes match any path component; slash-containing or anchored patterns are skipped in the current implementation.

## Model Experience

None, as the service serves the GUI host's file explorer; nothing here reaches a model request.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

- **Simple `.gitignore` support** — only unanchored exact-name patterns and directory-suffix patterns are matched; glob wildcards (`*`, `?`) and anchored or slash-containing patterns are not yet supported.
- **Binary detection is extension-based** — image detection relies on file extensions; unknown extensions attempt a text read and fall back to base64.
