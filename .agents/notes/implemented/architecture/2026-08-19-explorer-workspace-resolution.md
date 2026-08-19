# Agent Note: The file explorer resolves its Workspace from the list stores

Status: implemented

## Problem

The workspace file explorer view rendered `No files or folders` for every session, in every workspace, from the moment it was integrated. Both halves of the seam were correct: the Host service listed and filtered a real tree, `workspace.listFiles`/`workspace.readFile` were served by the api-proxy, and `WorkspaceRuntime` exposed them on `ctx.workspaces`. The view simply never called them.

The view is registered into `conversation.view`, whose scope is `session`, so what it receives is a session — but `listFiles` and `readFile` are workspace-scoped. The view therefore has to resolve which Workspace owns the current session before it can ask anything, and it resolved it like this:

```ts
const cwd = useSession((snapshot: any) => snapshot?.cwd as string | undefined) as string | undefined
const items = useWorkspaces((state: any) => state?.items) as ... | undefined
const match = items.find(item => item.path === cwd)
```

`useSession` reads `ConversationSnapshot`, which has no `cwd` member — `cwd` lives on `SessionSummary`, in the session **list** store behind `useSessions`. The selector therefore returned `undefined` for every session, no workspace ever matched, and the effect that issues the root listing returns early while `workspaceId` is `undefined`. With no listing in flight and no rows, the tree fell through to its empty state, which is the message users saw.

The two `any` casts are why the compiler did not say so. `useSession`'s selector parameter is typed `ConversationSnapshot`; annotating it `any` and asserting the result back to `string | undefined` erased the one check that would have rejected reading a member the snapshot does not declare.

## Decision

**Resolve the Workspace from the two list stores, membership first.** `useWorkspaces` is scanned for the Workspace whose `sessionIds` contains this session — the Host's own accounting rule, and the same one `WorkspaceRuntime.startSession` and `connectWorkspace` use. Behind it, the session summary's `cwd` (read from `useSessions`, where it actually lives) is compared against the Workspace's canonical `path`, which covers a session the Host has registered but not yet accounted. Until one matches, the tree renders its empty state and issues no listing: there is no workspace id to scope the call with, so there is nothing else it could do.

Membership leads because `path` equality is the weaker fact. A Workspace's `path` is a host-side realpath canon while a session's `cwd` is whatever the session started in, so the comparison is exact-string over two independently produced values; `sessionIds` is the relation the Host maintains for exactly this question.

**No `any` at the standard-kit seam.** The selectors are typed by the merged `SessionStandardProps` / `GlobalStandardProps` declarations. The repo already trusts TypeScript at typed same-process boundaries; the casts here were not defending against untrusted input, they were suppressing a real type error.

## The rest of the tree was unreachable, and also wrong

Fixing the resolution exposed that no session had ever rendered a second level, so three further defects had never run:

- The lazy loader called `listEntries(...).then(() => onToggleDir(dirPath, true))` — it **discarded the listing** and called the toggle, which flips expansion. Entries for a subdirectory could never enter `dirStates`, so an expanded directory could only ever show `Loading…`.
- Nested levels were gated on `expandedDirs.includes('')`, and `''` — the root's own key — was never added to `expandedDirs` by any path. The gate was closed permanently.
- Children rendered as a flat block after **all** root rows rather than beneath their parent, so even a successful load would not have read as a tree.

Loading now lives in one place on the view (`loadDir`, keyed by relative path, one `AbortController` per path) and the tree is a recursive node that renders a row and, when expanded, that directory's body directly below it. Expansion state is the single source for whether a level is open; `dirStates` only says what a level contains. A collapsed level keeps its entries, so re-expanding does not re-fetch, while a level whose listing failed retries on the next expand.

## `truncated` meant two different things

`listEntries` set `truncated` both when the `maxEntries` cap cut the level and, in a trailing line, whenever `rawEntries.length > kept.length` — which is true whenever *anything* was filtered. Every directory in a git workspace contains `.git`, so every level reported `truncated: true` and the tree appended a `…` row claiming entries were hidden that were not. `truncated` now reports the cap alone; ignore-filtered children leave a complete level.

## Alternatives considered

**Adding `cwd` to `ConversationSnapshot`**, so the original selector would have been correct. Rejected because it duplicates a fact the session list already owns: `SessionSummary.cwd` arrives from `session.list` and the host frames, and a second copy assembled per-session from the event log would have to be kept in step with it. The repo's one-home-per-fact rule points the reader at the list, not at a mirror.

**Matching on `cwd` alone**, keeping the original intent and only correcting where `cwd` is read. Rejected because it inverts the reliability order: `sessionIds` is the relation the Host maintains to answer exactly this question, while comparing a session's starting directory against a Workspace's realpath canon is string equality over two values produced independently. It also silently mis-attributes when two Workspaces register paths that canonicalize alike.

**Passing the workspace id down as owner props from the conversation body**, so the view receives it rather than deriving it. Rejected because `conversation.view` is a session-scope slot whose owner props serve every registered view; adding a workspace member for one entry shapes a shared slot around a single Consumer. The resolution is three lines over hooks the standard kit already delivers.

**Registering the explorer as a workspace-scope surface instead of a conversation view.** Rejected as out of proportion to the defect: the tab belongs beside Chat and Trajectory, which is what `conversation.view` is for. Should the explorer later need to outlive session selection, `session-maybe` scope is the existing seam for it.

**Keeping the flat render and sorting rows into tree order by path.** Rejected because it recomputes structure the expansion state already encodes, and it makes every level's render depend on all other levels rather than on its own children.

## Consequences

The view depends on the workspace and session baselines rather than on the conversation snapshot, so it shows the empty state (not a spinner) during the window before either baseline lands, and populates when they do. A session belonging to no Workspace — CLI-born at a path no Workspace registered — correctly shows nothing: there is no workspace id to scope a read with, and inventing one would list a directory the user never granted this surface.

Two behaviors are deliberately not added here and are recorded in the package README instead. Levels render in Host scan order, unsorted; sorting belongs in the listing service so every explorer surface shares one rule rather than each client collating differently. And a loaded level is cached until the Workspace changes, so writes made after a level loaded do not appear — refresh needs a decision about whether the Host pushes filesystem change events, which is a larger seam question than this fix.

The regression is now covered where it failed: `tests/explorer-view.client.spec.tsx` renders the view over the real standard-kit stores and asserts the root lists, that membership resolution works for a session carrying no `cwd`, that a directory expands into nested rows and collapses again, and that a level loads once across repeated toggles. Reverting the resolution to the snapshot read fails seven of those nine cases with the original empty-state symptom.
