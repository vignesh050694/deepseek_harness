# @deepseek-ai/dsh-project-memory-context

Delivers a workspace's [project-memory](../../project-memory/project-memory/README.md) digest to the sessions that work in it. This is the consumer half of the seam: it decides what a model reads and when, and owns nothing about how the digest was produced.

## Lifecycle

The plugin listens on `agent/pre-step`. At a session's **first** step, it resolves the session's `cwd` to a workspace through `ctx.workspaceRegistry.resolveByPath`, reads that workspace's digest, and folds one durable `user/message` into the entering batch — directly after the messages the step claimed, so the person's own prompt precedes it and the driver-appended runtime context follows it.

Nothing is delivered on a later step, on a rejected claim, or on an empty first claim. A rejected or empty first claim owns a turn that spends no step, and attaching context there would turn a deliberately step-less turn into a standalone model request.

A session receives one delivery per digest identity. The identity is the SHA-1 of the digest text, carried on the message's source, so a resumed session that already holds this exact digest is left alone, while a session holding an older one receives the new text — the digest it was given no longer describes the workspace. There is no hidden state: the durable log is the whole record of what a session has been told.

Switching workspaces needs no code here. A session's `cwd` is fixed in its immutable header and a session belongs to exactly one workspace, so opening another workspace opens that workspace's session and this plugin follows it. One workspace's memory structurally cannot reach another's conversation.

## Model Experience

### The project-memory digest

#### What the model sees

One durable `user/message` at the session's first step, carrying the framing below with the stored digest interpolated. `<workspace title>` is the workspace's display title, `<instant>` its digest's ISO-8601 generation time, and `<digest>` the stored Markdown. Both the title and the digest have any literal `</system-reminder>` defused first: the digest is written by a model from files a repository controls, so it must not be able to close the frame around it.

##### Verbatim text for this message

```markdown
<system-reminder>
Project memory for the workspace "<workspace title>", summarized at <instant>.

This is a generated summary of the project, not a substitute for reading it. It may be out of date, and it may be wrong about details. Prefer what you read in the files, and prefer what the user tells you over both. Do not mention this summary to the user unless they ask about it.

<digest>
</system-reminder>
```

#### Token effect

Retained: one message per session, entering at the first step and staying in history for the rest of it. Its size is the stored digest's, which the summarizer bounds — the shipped instruction asks for under 400 words. A session in a workspace with no digest, or one already carrying this digest, pays nothing.

#### KV Cache effect

Append-only within a session: the message enters once, at the first step, and is never rewritten, so every later request in that session keeps it as a stable prefix. A refresh landing mid-session does not rewrite the delivered message; the newer digest reaches the next session instead.

## Known Limitations and Deferred Work

- **A refresh does not reach a session already running** — the digest is delivered at the first step only, so a session open when the memory changes keeps the text it was given until it ends.
- **A session outside any registered workspace gets nothing** — resolution is by canonical path, so a session whose cwd is a subdirectory of a workspace, rather than its root, receives no memory.
- **A stale digest is delivered as readily as a fresh one** — the framing tells the model the summary may be out of date, but the plugin never withholds one for age.
- **Removal is not modelled** — a workspace whose digest is deleted leaves already-delivered messages in the log, and nothing tells a resumed session the memory no longer applies.
