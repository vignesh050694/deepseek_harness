# @deepseek-ai/dsh-client-ui-review

The adversarial review dashboard: a `conversation.view` tab, registered under id `review` at order 16, that sits beside the file explorer's `explore` tab.

The panel shows the latest run's status and verdict, its findings ranked most severe first, and the decision the reader recorded against each one. It presents runs the host already settled and never decides a verdict or a severity of its own; everything it shows comes from one `adversarialReview` Remote read, so what a reader sees is what the durable record holds.

The node half is an empty `apply` so the plugin appears in the host `cordis.yml`; the browser half ships through `exports["./client"]`, discovered from the package's `dsh.client` declaration.

## What the panel presents

The verdict and the findings are separate facts and are shown as separate facts: the findings are the evidence, the verdict is the reviewer's conclusion about the work as a whole. A reader who disagrees with a finding records that against the finding — the verdict stays what the reviewer said.

Each business failure the seam reports has its own copy. "No reviewer configured", "nothing changed to review", and "a review is already running" are opposite instructions to a reader, so the panel names the seam's own code rather than collapsing them into one message. A transport fault gets a code of its own instead of borrowing one from the business vocabulary.

A finding names its file and line range, or says `whole file` when the reviewer reported one without a range. Reader decisions — acknowledge, mark fixed, ignore — write straight through `adversarialReview.annotate`, and a decided finding dims, shows the note recorded with it, and offers a reopen.

While a run is under way, the panel re-reads the session's history every 1.5 seconds and renders the activity the host publishes on the run: the stage, the tool call the reviewer is running, and how many files it has opened. It follows a run it started and a run any other surface started, and stops as soon as none is under way. A run this panel already holds settled wins over an in-progress copy from a read that overlapped the settlement, so a finished review is never shown as still running.

**Fix with Agent** hands one finding to the coding agent that produced the code, as an ordinary queued turn in this session's own conversation through the scope-addressed `conversation.send`. The prompt names the defect, its location, and the reviewer's recommendation, and tells the agent the reviewer never saw the conversation and may be wrong — an agent that silently "fixes" a finding it believes is mistaken makes the change worse. Delivering the prompt records the finding as `acknowledged` with a note saying it was sent, because what is known at that point is that the reader acted on it, not that it is fixed. A prompt that could not be delivered records nothing.

## Composition

```yaml
- id: ui-review
  name: '@deepseek-ai/dsh-client-ui-review'
```

The browser half injects `slots`, `sessions`, `locale`, `remote`, and `remote.adversarialReview`. `sessions` resolves the Agent scope one finding's repair prompt is delivered through. Cordis refuses a namespace property the plugin did not inject, so naming `remote` alone would leave every read throwing. Without the host's `adversarial-review` row composed, the namespace is absent and the plugin does not load.

The package imports the review ids as types only, so the browser bundle carries no host code while a finding id still cannot be passed where a run id belongs.

## Model Experience

### Browser review dashboard

#### What the model sees

Only what a reader hands it. The plugin registers a view tab and reads a Host sidecar, contributing no tool, prompt section, or Session event of its own. **Fix with Agent** sends one finding as an ordinary user prompt in the reviewed session — the same channel the composer uses — naming the finding's location, severity, category, defect, and recommendation, and instructing the agent to say so rather than change code it believes is correct.

#### Token effect

Zero unless a reader hands over a finding, which costs one prompt of roughly 150 tokens plus whatever the agent does about it. Reading the panel, running a review, and recording a decision enter no model request. The reviewing child agent belongs to `@deepseek-ai/dsh-adversarial-review-subagent` and is documented there.

#### KV Cache effect

Independent for reads. Opening the tab, running a review, and recording a decision do not touch the reviewed Session's model request prefix. **Fix with Agent** appends a user turn like any other prompt, extending the prefix without invalidating it.

## Known Limitations and Deferred Work

- **Progress is polled, not pushed** — a review is not a Session event, so it reaches no push channel the chat already has. Activity can lag by up to one 1.5-second interval, and a run whose Host process exited shows no activity at all.
- **A queued repair is not followed** — the panel knows the prompt was accepted, not what the agent did with it. The finding stays `acknowledged` until a reader marks it fixed, and a second review is the only thing that says whether it was.
- **Findings do not open the explorer** — a file path and line range are shown as text. Deep-linking into the `explore` tab needs an entry point that package does not currently expose.
- **History is a count, not a list** — completed runs are counted, but selecting an earlier run and the pass-rate trend are not built; the seam already stores and returns the history they need.
- **Reader notes are shown but not written** — the panel renders a stored note and writes one only for a repair hand-off; no surface collects a note the reader typed, so an ordinary decision is recorded with a `null` note.
- **Whole-session scope only** — the panel always requests a review of the whole changeset; the seam's per-message scope is unreachable from here.
