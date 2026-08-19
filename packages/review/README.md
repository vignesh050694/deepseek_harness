# review/ — independent judgement about produced code

The review family answers a question the chat log cannot: is the code the agent just wrote actually correct? It is deliberately separate from [`feedback/`](../feedback/README.md), which records what a *person* thought — a review is a judgement produced by an agent that had no part in the work.

| Package | Role | ctx key |
|---|---|---|
| `adversarial-review/` | Service Definition: reviewer registry, durable run history, Host `adversarialReview.list/run/annotate` Remote contract | `adversarialReview` |
| `adversarial-review-subagent/` | Service Provider: examines a changeset with an isolated read-only child agent | — |

The browser surface over this seam is [`client/ui-review`](../client/ui-review), a `conversation.view` tab beside the file explorer.

Independence is enforced by the composition, not requested by a prompt. The Service Definition hands a reviewer the folded changeset and nothing else — no path exists from the development agent's reasoning, tool calls, or intermediate messages into a reviewer request. The shipped provider adds two more fences: it refuses a subagent provider whose children inherit parent history, and it reaches the child through the tools registry's scoped restriction so a tool it was not granted is absent from the child's prompt and refuses to execute.

A reviewer reports findings; it does not declare a verdict. The Service Definition derives the verdict from the severities reported, so a reviewer cannot report blockers and call the work acceptable in the same run. That agreement is asserted by the definition package's invariant companion over the `adversarial-review/settled` stream.

Reviews are not Session log content. They live in the `adversarial_reviews` storage domain, one row per reviewed Session, and nothing in this family enters a model request for the reviewed Session.
