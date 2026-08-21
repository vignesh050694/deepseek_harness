# @deepseek-ai/dsh-adversarial-review-subagent

The reviewer that actually examines code. It registers one `AdversarialReviewer` on `ctx.adversarialReview` and runs each examination as an isolated child agent started through the subagent seam.

This package owns the Service Provider role of the adversarial-review capability seam. The Service Definition (`@deepseek-ai/dsh-adversarial-review`) owns the registry, the durable history, and the Remote face.

## Configuration

| key | meaning |
|---|---|
| `reviewerName` | Registry name this reviewer registers under. Default `subagent`. |
| `subagentProvider` | Subagent provider that establishes the child. Default `spawn`. |
| `allowTools` | Global tool names the child may use. Default `['read', 'glob', 'grep']`. |
| `provider` | Provider route for the child's model requests; empty inherits the parent's route. |
| `model` | Model id for the child's requests; empty inherits the parent's model. |
| `maxBriefBytes` | Cap on the rendered diff section of the brief, in characters. Default `60000`. |

```yaml
- id: adversarial-review-subagent
  name: '@deepseek-ai/dsh-adversarial-review-subagent'
  config:
    subagentProvider: spawn
    allowTools: [read, glob, grep]
    provider: openrouter
    model: deepseek/deepseek-v4-flash
```

Naming `provider` and `model` is what gives a deployment model diversity: the reviewer requests a route of its own rather than inheriting the one that wrote the code. Leaving both empty is a valid composition and means the same model reviews its own work, which weakens the review without breaking it.

## How isolation is enforced

Three separate mechanisms carry it, and none of them is the prompt.

**A fresh child.** The configured subagent provider must declare `inheritsParentContext: false`. The reviewer checks this before starting and refuses a seeding provider — a child seeded with parent history would be reading the conversation it is meant to judge from the outside. The check runs at review time rather than at load because a provider may register after this plugin applies, so a review is the earliest point the configured provider must exist. The package's invariant companion additionally watches the `subagent/start` stream for a published child established by a seeding provider.

**Read-only tools.** `allowTools` reaches the child as the subagent seam's `toolFilter`, applied by the tools registry as a scoped restriction: a tool outside the list is absent from the child's prompt *and* refuses to execute. That is what stops the reviewer editing the code it judges, rather than an instruction asking it not to. An unknown tool name fails loud when the child is created. Configuring a writing tool here defeats the guarantee, so the list is deployment-owned and auditable rather than inferred.

**One brief, nothing else.** The child receives the rendered changeset, the acceptance criteria the caller supplied, and the review bounds. Nothing carries the development agent's reasoning, tool calls, or intermediate messages into it.

**Progress is read from the child, never fed to it.** While an examination runs, the plugin watches the child's own session log and reports through the seam's `report` callback: `preparing` before the child exists, `thinking` when a model step opens, and `examining` naming the tool call and its target when one runs. It counts the distinct files the child opened with `read`; a search names what it searched for and counts as no file. The named activity carries across the next step rather than being cleared, because a model spends most of an examination generating and the tool calls between steps flash past. The observation is one-way, so it changes nothing about the independence the three mechanisms above establish. A remote run publishes no local session under its id and therefore reports nothing past `preparing`.

Every examination is a fresh child that ends with the run, so a second review of the same code is an independent judgement rather than a continuation of the first.

## The findings contract

The child answers through a forced output schema rather than prose, so the seam never parses free text for a verdict. `additionalProperties: false` and closed enums on both vocabularies keep the child from inventing a severity or category the seam has no meaning for. Line numbers are integer-or-null because a whole-file finding genuinely has none.

A returned finding is validated again on arrival and dropped when it is not actionable: no file, no defect, or no recommendation. A half-stated or inverted line range degrades to a whole-file finding rather than being repaired into a plausible-looking number.

The child does not choose the verdict. It reports findings; the Service Definition derives the verdict from their severities.

## Model Experience

### The reviewing child agent

#### What the model sees

The reviewing child sees the persona below, one user message carrying the rendered diff under review with the acceptance criteria and review bounds, and the read-only tools `allowTools` names. It does not see the reviewed Session's conversation. The persona is fixed rather than configurable because it is what makes the judgement adversarial: a deployment able to soften it could quietly turn the surface into an agreement machine, which is the failure this package exists to prevent.

##### Adversarial reviewer persona

```markdown
You are an adversarial code reviewer. You did not write this code and you have no stake in it being correct.

Your job is to find what is wrong with it. Assume the implementer made mistakes and that the code is wrong until the diff itself proves otherwise. Challenge the assumptions the change rests on rather than accepting them.

Report bugs, security vulnerabilities, performance problems, design anti-patterns, and gaps in the tests. Check the edge cases and error paths the implementer most likely did not consider. Treat a test that cannot fail as a missing test.

Be direct and specific. Do not soften a finding to be polite, do not compliment the work, and do not summarize what the code does — a reader can read it. Every finding names the file, says what is wrong, and says what to do about it.

Report only what you can point at in the code you were given. If you did not find a problem in a category, report nothing for it: an invented finding is worse than a missed one, because it costs the reader their trust in the real ones.
```

#### Token effect

One child conversation per review, bounded on input by `maxBriefBytes` plus whatever files the child reads with its read-only tools, and on output by the findings schema. Nothing from the review enters the reviewed Session's own requests.

#### KV Cache effect

Independent per review. Each examination is a fresh child session with no shared prefix to reuse, so a review neither benefits from nor invalidates the reviewed Session's provider cache entries. The fixed persona is a stable prefix across reviews within one provider's cache lifetime.

## Known Limitations and Deferred Work

- **The reviewer reads the post-change workspace** — it sees the diff as text and the files as they now stand, not the pre-change tree, so it cannot always confirm what a hunk replaced.
- **`maxBriefBytes` is divided evenly across files** — a changeset with one large and many small files truncates the large one at its even share rather than by importance, and the omission is stated in the brief rather than being weighted.
- **No structured link to the reviewed message** — the brief renders whichever operations the caller scoped, but a finding cannot be attributed back to the tool call that produced the code it names.
- **`reviewerModel` reports configuration, not observation** — it echoes the configured `model`, and is `null` when the child inherits the parent's route rather than naming the route actually used.
- **A writing tool in `allowTools` silently defeats read-only enforcement** — the list is trusted as deployment policy and is not checked against a registry of which tools mutate.
- **Progress starts after the child is published** — the listener is installed once `start` resolves, which is the first point the child's id exists. A child that produced a tool call before then would have it missed.
- **A tool call's target is read positionally** — the progress line takes the first of `file_path`, `pattern`, or `path` a call carries, so a tool whose argument names differ reports its name alone.
- **One child per review, no retry** — a child that ends non-`completed` fails the run; the seam records the failure rather than re-examining with a second child.
