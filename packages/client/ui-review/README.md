# @deepseek-ai/dsh-client-ui-review

The adversarial review dashboard: a `conversation.view` tab, registered under id `review` at order 16, that sits beside the file explorer's `explore` tab.

The panel shows the latest run's status and verdict, its findings ranked most severe first, and the decision the reader recorded against each one. It presents runs the host already settled and never decides a verdict or a severity of its own; everything it shows comes from one `adversarialReview` Remote read, so what a reader sees is what the durable record holds.

The node half is an empty `apply` so the plugin appears in the host `cordis.yml`; the browser half ships through `exports["./client"]`, discovered from the package's `dsh.client` declaration.

## What the panel presents

The verdict and the findings are separate facts and are shown as separate facts: the findings are the evidence, the verdict is the reviewer's conclusion about the work as a whole. A reader who disagrees with a finding records that against the finding — the verdict stays what the reviewer said.

Each business failure the seam reports has its own copy. "No reviewer configured", "nothing changed to review", and "a review is already running" are opposite instructions to a reader, so the panel names the seam's own code rather than collapsing them into one message. A transport fault gets a code of its own instead of borrowing one from the business vocabulary.

A finding names its file and line range, or says `whole file` when the reviewer reported one without a range. Reader decisions — acknowledge, mark fixed, ignore — write straight through `adversarialReview.annotate`, and a decided finding dims and offers a reopen.

## Composition

```yaml
- id: ui-review
  name: '@deepseek-ai/dsh-client-ui-review'
```

The browser half injects `slots`, `sessions`, `locale`, `remote`, and `remote.adversarialReview`. Cordis refuses a namespace property the plugin did not inject, so naming `remote` alone would leave every read throwing. Without the host's `adversarial-review` row composed, the namespace is absent and the plugin does not load.

The package imports the review ids as types only, so the browser bundle carries no host code while a finding id still cannot be passed where a run id belongs.

## Model Experience

### Browser review dashboard

#### What the model sees

Nothing. The plugin registers a view tab and reads a Host sidecar; it contributes no tool, prompt section, model-facing context, or Session event.

#### Token effect

Zero. Nothing the panel renders or writes enters a model request. The reviewing child agent belongs to `@deepseek-ai/dsh-adversarial-review-subagent` and is documented there.

#### KV Cache effect

Independent. Opening the tab, running a review, or recording a decision does not touch the reviewed Session's model request prefix.

## Known Limitations and Deferred Work

- **No auto-refresh while a run is under way** — `run` resolves only when the examination settles, and the panel does not poll, so a review started elsewhere appears on the next tab mount rather than as it progresses.
- **No stage progress** — the run button shows a single busy state; the seam reports no intermediate stage for the panel to render.
- **Findings do not open the explorer** — a file path and line range are shown as text. Deep-linking into the `explore` tab needs an entry point that package does not currently expose.
- **No "Fix with Agent"** — the panel records reader decisions but cannot hand a finding back to the development agent as work.
- **History is a count, not a list** — completed runs are counted, but selecting an earlier run and the pass-rate trend are not built; the seam already stores and returns the history they need.
- **Reader notes are not editable from the panel** — `annotate` accepts a note and the seam stores one, but no surface collects it, so every decision is recorded with a `null` note.
- **Whole-session scope only** — the panel always requests a review of the whole changeset; the seam's per-message scope is unreachable from here.
