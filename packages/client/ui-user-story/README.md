# dsh-client-ui-user-story

Browser surface for the [`@deepseek-ai/dsh-user-story`](../../user-story/user-story/README.md)
domain. It contributes a root-scope global shared list with a sidebar trigger
and a full-screen take-over page in `shell.overlay`.

- A **sidebar footer action** (`sidebar.footer.action`) shows a live count badge
  and opens the module page.
- The **full-screen page** (`shell.overlay`) renders a form for creating stories
  (Title, Description, Acceptance criteria, Priority Low/Medium/High, Status
  default Open) and a read-only list of the global stories.
- Creating a story calls the root-scoped `remote.userStories.create` Remote.
- Each story card includes a **Develop** action that spins a fresh conversation
  against the current/recent workspace: `workspaces.connectWorkspace`, `sessions.open`,
  then `session.prompt` with a formatted story prompt. Success closes the page.

The surface is root-scoped, session-less, and model-free for creation; the
Develop action is model-visible and opens a new session.

## Model Experience

Creating a story costs no model tokens. Developing a story sends a single
opening prompt to a fresh session:

```
Implement the following user story.
# <title>
## Description
...
## Acceptance criteria
...
Priority: <p>
```

The prompt is queued (`mode: 'queue'`), so the model sees the story as the first
turn in the new conversation. No tokens are spent for listing or creating.

## Composition

This is a Web Client plugin package. It must be composed through the three
surfaces the Web profile uses: a `dsh.client` row in
`packages/bundle/web-app/cordis.patch.yml`, a dependency in
`packages/bundle/web-app/package.json`, and a `tsconfig.client.json` reference.
Composing the package out removes the whole surface.

## Known Limitations and Deferred Work

- Stories are created and listed only; there is no edit, delete, or status
  transition from the surface.
- The Develop flow reuses the workspace's existing blank session if present,
  otherwise creates a new one; repeated develops before any turns land in the
  same conversation.
