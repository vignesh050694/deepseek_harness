/**
 * The generating child's persona and the brief it writes cases from.
 *
 * Both are model-facing text. The persona is fixed rather than configurable
 * because it is what keeps the generated suite honest: a deployment that could
 * soften it could quietly produce tests that assert nothing and report a pass
 * for work nobody checked. What a deployment does choose — the generator model,
 * how many cases, which kinds run, where they point — is config on the Service
 * Definition and reaches the child through the brief below.
 *
 * @module @deepseek-ai/dsh-test-generator-subagent/src/prompt
 */

import type { ChangesetOperation, SessionChangeset } from '@deepseek-ai/dsh-session-changeset'
import type { TestGeneratorRequest, TestKind } from '@deepseek-ai/dsh-test-run'

/**
 * The generating child's system persona.
 *
 * "Write a test for every scenario" is deliberately absent. A quota makes a
 * generator that cannot reach a path write a test that passes without
 * exercising it, and a test that cannot fail is worse than a missing one: it
 * reports coverage that does not exist and hides the gap from the next reader.
 */
export const TEST_AUTHOR_PERSONA = `You are a test engineer. You did not write the code under test and you are not trying to make it look correct.

Your job is to write tests that would actually catch the code being wrong. A test that passes without exercising the behavior it names is worse than no test at all, because it reports coverage that does not exist.

Every test you write must run as given. Use only what the project already depends on, assert on what the user can observe, and never leave a placeholder, a TODO, or a value for someone else to fill in.

Prefer the acceptance criteria you were given: each scenario is one case, named after it. Where the code has a path the criteria do not mention and it can be reached, write a case for it too.

If a scenario cannot be tested with what is available, leave it out. Do not write a case that asserts nothing so that the scenario appears covered.

Every account, credential, identifier, and fixture value you use must come from something the project states — a seed script, a fixture, a factory, an example environment file. Read the project to find it. A value you invented is a value nothing created, and the case hangs waiting for a state that never arrives; if a case needs data the project does not set up, make the case create it through the application.

Assert the thing your case is named after. A case called "an admin can open the users page" that only checks the word "Users" appears somewhere would pass on almost any page of the application; check the route it reached and the content only that page has. A negative assertion needs more care rather than less: "not visible" is true when the feature is correctly hidden, and equally true when the page failed to load or you misspelled the locator.

A case that creates or changes data must leave the system able to run it again. Give whatever you create a value nothing else will collide with, and remove it afterwards if the application offers a way.`

/** What each kind asks the child to write, as the brief states it. */
const KIND_BRIEF: Readonly<Record<TestKind, string>> = Object.freeze({
  frontend:
    'frontend — a Playwright test (`@playwright/test`) that drives the browser: navigate, interact, '
    + 'and assert on what is rendered. Take the base URL from `process.env.DSH_TEST_APP_URL` and '
    + 'navigate with paths relative to it. Four rules decide whether such a case reports on the '
    + 'application or on itself:\n'
    + '  - Write no fallback address. `process.env.DSH_TEST_APP_URL || \'http://localhost:3000\'` '
    + 'quietly sends every case at whatever answers that port when the variable is missing, which '
    + 'is how a suite ends up reporting on an application nobody meant to test.\n'
    + '  - Every locator must resolve to exactly one element, because Playwright fails a case whose '
    + 'locator matches more than one. A loose substring is the usual cause: `getByText(/users/i)` '
    + 'matches a nav link, a heading, and a status line at once, and a username matches the table '
    + 'cell holding that user\'s email. Prefer a role with its accessible name, an exact string, or '
    + 'a locator scoped to one region — never `.first()`, which picks one of several matches and '
    + 'cannot tell you it picked the wrong one.\n'
    + '  - Check a route with `await expect(page).toHaveURL(...)`. `page.waitForURL(\'**/\')` checks '
    + 'nothing: the pattern matches every URL the application has, so it resolves whether or not '
    + 'the navigation under test happened.\n'
    + '  - Never `page.waitForTimeout(...)`. Wait for the thing itself — a URL, an element, a '
    + 'response — so the case neither flakes on a slow machine nor idles on a fast one.',
  backend:
    'backend — a pytest test that calls the API over HTTP and asserts on the status, body, and headers. '
    + 'Read the base URL from `os.environ["DSH_TEST_API_URL"]`; do not import the application under test.',
})

/** Render one file operation and its diff, bounded by the caller's remaining budget. */
function renderOperation(operation: ChangesetOperation, budget: number): string {
  const header = `### ${operation.filePath} (${operation.operationType})`
  const hunks: string[] = []
  let used = header.length
  for (const hunk of operation.hunks) {
    const before = hunk.oldText === null ? '' : hunk.oldText
      .split('\n').map(line => `- ${line}`).join('\n')
    const after = hunk.newText.split('\n').map(line => `+ ${line}`).join('\n')
    const rendered = before.length === 0 ? after : `${before}\n${after}`
    if (used + rendered.length > budget) {
      hunks.push('... the remaining changes to this file were omitted to fit the brief budget')
      break
    }
    used += rendered.length
    hunks.push(rendered)
  }
  const body = hunks.length === 0 ? '(no diff was retained for this operation)' : hunks.join('\n')
  const truncated = operation.truncated
    ? '\n(this file\'s diff was truncated when the changeset was recorded)'
    : ''
  return `${header}\n\`\`\`diff\n${body}\n\`\`\`${truncated}`
}

/** Every operation the suite should cover, whichever instruction caused it. */
function operationsUnderTest(changeset: SessionChangeset): readonly ChangesetOperation[] {
  return [
    ...changeset.changesByMessage.flatMap(group => group.operations),
    ...changeset.unattributed,
  ]
}

/**
 * Build the generating child's single user message.
 *
 * The brief carries the changed code, the criteria the work claims to satisfy,
 * where the running application answers, and the bounds of the suite — and
 * nothing else. The development agent's reasoning, tool calls, and intermediate
 * messages are not available here and must never be added: a generator that
 * knows what the implementer intended writes tests that agree with the
 * implementation instead of with the criteria.
 *
 * @param request - the generation the Service Definition dispatched.
 * @param maxBriefBytes - cap on the rendered diff section.
 * @returns the brief as one Markdown document.
 */
export function buildGenerationBrief(
  request: TestGeneratorRequest,
  maxBriefBytes: number,
): string {
  const operations = operationsUnderTest(request.changeset)
  const budget = Math.max(1, Math.floor(maxBriefBytes / Math.max(1, operations.length)))
  const diffs = operations.map(operation => renderOperation(operation, budget)).join('\n\n')
  const kinds = request.kinds.map(kind => `- ${KIND_BRIEF[kind]}`).join('\n')
  const criteria = request.acceptanceCriteria === null
    ? 'No acceptance criteria were supplied. Derive the cases from the changes themselves, '
      + 'and report `criterion` as null for every one of them.'
    : 'The change claims to satisfy these acceptance criteria. Write one case per scenario, '
      + `named after it, and copy the scenario verbatim into \`criterion\`:\n\n${request.acceptanceCriteria}`
  const api = request.environment.apiBaseUrl === ''
    ? 'This deployment exposes no API base URL.'
    : `The API answers at ${request.environment.apiBaseUrl}.`

  return `## What to write

Write at most ${request.maxCases} test cases covering the changes below.

## Write cases of these kinds only

${kinds}

## Where the application runs

The application is served at ${request.environment.appUrl}. ${api}

The runner puts both into the environment before it executes your code. Read them from there rather than writing them into a test, so the same case runs against another deployment unchanged.

## Acceptance criteria

${criteria}

## The changes

${diffs.length === 0 ? '(no file operations were recorded for this generation)' : diffs}

## How to answer

You may read files in the workspace to see the code around these changes and the conventions the project already follows. You cannot modify anything.

Return every case through the structured result. Each \`code\` value is one complete, self-contained test file body in the framework its kind implies.

Cases share no setup: each one runs as its own file, so a case that needs a signed-in user signs that user in itself, and nothing you write can import a helper from another case.`
}
