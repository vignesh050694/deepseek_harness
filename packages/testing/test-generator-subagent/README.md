# @deepseek-ai/dsh-test-generator-subagent

The Service Provider that writes test cases for [`@deepseek-ai/dsh-test-run`](../test-run). It registers one generator on `ctx.testRuns` and delegates each generation to a fresh, read-only child agent that never sees the conversation which produced the code.

## What keeps the suite a check rather than an echo

Three mechanisms carry it, and none of them is the prompt.

**The child starts empty.** `generate` refuses a subagent provider whose `inheritsParentContext` is true. A seeding provider would let the implementer's own reasoning decide what the tests assert, so the tests would agree with the implementation instead of with the criteria — which is exactly the failure a generated suite is supposed to catch.

**The child cannot write.** `allowTools` names the read-only tools the child may use, and the tools registry applies it as a scoped restriction: a tool outside the list is absent from the child's prompt *and* refuses to execute. Read-only access is enforced by the executor rather than requested in prose.

**The generation is bounded before it starts.** The brief carries the changed code, the acceptance criteria, where the application answers, and the case bound. It carries no Session log and no path to one.

## What a case must not do to itself

The persona keeps a suite honest about the application. A separate set of rules, carried per kind in the brief, keeps a case honest about *itself* — every one of them written after watching a generated suite report on something other than the software under test.

A **frontend** case must take its base URL from `DSH_TEST_APP_URL` with no `|| 'http://localhost:3000'` fallback, because a fallback aims the suite at whatever answers that port when the variable is missing. Every locator must resolve to exactly one element: Playwright fails a case whose locator matches more than one, a loose `getByText(/users/i)` matches a nav link, a heading, and a status line at once, and `.first()` picks one of those without being able to say it picked wrong. A route is checked with `expect(page).toHaveURL(...)`, never awaited with `page.waitForURL('**/')`, whose pattern matches every URL the application has and therefore resolves whether or not the navigation happened. And nothing waits on `page.waitForTimeout(...)`, which either flakes on a slow machine or idles on a fast one.

These are stated in the brief rather than left to the model because each one produces a case that *looks* like it passed or failed for a reason about the application when it did not, and that is the one failure mode a generated suite cannot be allowed to have.

## What the child returns

One structured result: an array of cases, each naming its kind, the criterion it covers verbatim (or null), the complete test source, and what it treats as a pass. A case without a name, executable code, or a stated expectation is dropped rather than repaired, and so is a case naming a kind no runner is registered for — the seam would drop the latter anyway, and refusing it here is what lets a reader see how many cases went to a framework this deployment does not run.

## Configuration

| key | meaning |
| --- | --- |
| `generatorName` | registry name this generator registers under; `dsh-test-run`'s `generator` selects it |
| `subagentProvider` | provider that establishes the child; must not inherit parent context |
| `allowTools` | read-only tools the child may use, by global tool name |
| `provider` / `model` | the generator's own model route; empty inherits the parent's |
| `maxBriefBytes` | cap on the rendered diff section of the brief |

## Model Experience

### The generating child agent

#### What the model sees

The generating child sees the persona below, one user message carrying the rendered diff with the acceptance criteria, the application and API base URLs, the kinds a runner exists for, and the case bound, plus the read-only tools `allowTools` names. It does not see the tested Session's conversation. The persona is fixed rather than configurable because it is what keeps the suite honest: a deployment able to soften it could quietly produce tests that assert nothing and report a pass for work nobody checked.

##### Test author persona

```markdown
You are a test engineer. You did not write the code under test and you are not trying to make it look correct.

Your job is to write tests that would actually catch the code being wrong. A test that passes without exercising the behavior it names is worse than no test at all, because it reports coverage that does not exist.

Every test you write must run as given. Use only what the project already depends on, assert on what the user can observe, and never leave a placeholder, a TODO, or a value for someone else to fill in.

Prefer the acceptance criteria you were given: each scenario is one case, named after it. Where the code has a path the criteria do not mention and it can be reached, write a case for it too.

If a scenario cannot be tested with what is available, leave it out. Do not write a case that asserts nothing so that the scenario appears covered.

Every account, credential, identifier, and fixture value you use must come from something the project states — a seed script, a fixture, a factory, an example environment file. Read the project to find it. A value you invented is a value nothing created, and the case hangs waiting for a state that never arrives; if a case needs data the project does not set up, make the case create it through the application.

Assert the thing your case is named after. A case called "an admin can open the users page" that only checks the word "Users" appears somewhere would pass on almost any page of the application; check the route it reached and the content only that page has. A negative assertion needs more care rather than less: "not visible" is true when the feature is correctly hidden, and equally true when the page failed to load or you misspelled the locator.

A case that creates or changes data must leave the system able to run it again. Give whatever you create a value nothing else will collide with, and remove it afterwards if the application offers a way.
```

#### Token effect

One child conversation per generation, bounded on input by `maxBriefBytes` plus whatever files the child reads with its read-only tools, and on output by the case schema and `maxCases`. Nothing from the generation enters the tested Session's own requests.

#### KV Cache effect

Independent per generation. Each generation is a fresh child session with no shared prefix to reuse, so it neither benefits from nor invalidates the tested Session's provider cache entries. The fixed persona is a stable prefix across generations within one provider's cache lifetime.

## Known Limitations and Deferred Work

- **The generator reads the post-change workspace** — it sees the diff as text and the files as they now stand, so it cannot check a case against the behavior the code had before.
- **Nothing verifies the generated code runs** — a case that fails to parse or imports something the project lacks is stored and only discovered when the runner executes it, where it is recorded as an `error`.
- **`maxBriefBytes` is divided evenly across files** — a changeset with one large and many small files truncates the large one at its even share rather than by importance.
- **The criteria are matched by the child, not checked** — `criterion` is whatever the child copied, so a case can claim to cover a scenario it does not exercise, and nothing here compares the two.
- **A writing tool in `allowTools` silently defeats read-only enforcement** — the list is trusted as deployment policy and is not checked against a registry of which tools mutate.
- **One child per generation, no retry** — a child that ends non-`completed` fails the generation; the seam reports the failure rather than writing the suite with a second child.
- **No progress while generating** — a generation writes no run record, so it has nowhere durable to publish a stage onto and the caller's own in-flight state is what says it is working.
