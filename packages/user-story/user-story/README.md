# dsh-user-story

Event-sourced user-story domain for the DeepSeek Harness. It owns a durable
root-scoped storage domain (`user_story`) with `list` and `create` Remote
operations exposed via `remote.userStories`. The Web client surface
[`@deepseek-ai/dsh-client-ui-user-story`](../../client/ui-user-story/README.md)
renders a global shared list with a full-screen page and Develop flow.

## Data model

A user story is a durable record with a `title`, an optional `description`, an
optional `acceptanceCriteria`, a `priority` (`low` | `medium` | `high`), a
`status` (`open` | `in_progress` | `done`), and a `createdAt` timestamp. Every
new story opens at `status: 'open'`; `priority` defaults to `medium` (overridable
as `defaultPriority`).

Stories are **created** through the Remote and never rewritten. The domain
stores a global `{ stories: [] }` list; the client controller reads it via
`list` and appends via `create`. The package invariant companion rejects
malformed payloads.

## Model Experience

The service does not round-trip the model for creation: creating a story is a
storage write with no model-visible event. Developing a story is performed by
the client UI, which opens a fresh session against the workspace and sends a
formatted opening prompt. The domain itself remains model-free.

## Config

| Key | Default | Meaning |
|---|---|---|
| `defaultPriority` | `medium` | Priority applied when a create request omits `priority`. |

## Extension points

- `user_story/create` — durable session event (`@deepseek-ai/dsh-session`).
- `userStories` — session projection key (`@deepseek-ai/dsh-session-projection`).
- `ctx.userStories.create(agent, request)` — Remote service method.

## Known Limitations and Deferred Work

- Stories are append-only; there is no edit, delete, or status-transition verb
  yet. The Web surface renders created stories as read-only cards.
- The projection carries the full story list; a session with a very large
  number of stories pays the whole-list replay cost.
