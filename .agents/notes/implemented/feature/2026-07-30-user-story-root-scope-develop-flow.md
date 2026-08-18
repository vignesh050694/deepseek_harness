# Agent Note: user-story root-scope shared list and develop flow

Status: implemented

## Problem

The user-story surface was built with a session-scoped projection that required routing and per-session storage. The design needed a durable, workspace-agnostic shared list visible across the whole GUI, a footer-action trigger in the left sidebar, and a full-screen take-over page for creating and managing stories without URL/router/modal semantics. The develop verb must spin a fresh development conversation out of a story by resolving the owning workspace, connecting a blank session, and sending the story as the opening prompt.

## Decision

Move the story store to root scope as a global shared list. Register the trigger in `sidebar.footer.action` with `scope: 'root'` and the full-screen page in `shell.overlay` with `scope: 'root'`. Both entries share a single `UserStoryController` and a shared page store for open/closed state. The Develop flow implements Option B: new session per story. `developStory` resolves the workspace via current session workspace or `recentWorkspaceId`, calls `ctx.workspaces.connectWorkspace`, opens the fresh session via `sessions.open`, and prompts with `formatStoryPrompt`. On success the page closes; on `PROMPT_FAILED` the page stays open and the error is surfaced.

## Alternatives considered

**Session-scoped list with router.** Rejected: adds URL state, requires per-session persistence, and conflicts with the root-scope global list requirement.

**Develop in-place modal.** Rejected: requirement specifies full-screen take-over page, no modal, no router.

**Option A — reuse current session for develop.** Rejected per user decision; Option B (fresh session per story) provides isolation and matches workspace resolution semantics.

## Consequences

The story list is now durable across sessions and workspaces. The sidebar footer action and full-screen page share the same controller, so create/load verbs operate on the global store. The Develop flow uses workspace resolution mirroring `startSession`, connects a blank session, and sends the formatted story prompt verbatim. Error codes `NO_WORKSPACE`, `CONNECT_FAILED`, `NO_SESSION`, `PROMPT_FAILED` are surfaced. Tests cover controller disposal guards, form validation, card rendering, page open/close, trigger badge, and apply-world session orchestration.
