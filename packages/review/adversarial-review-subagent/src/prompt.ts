/**
 * The reviewer child's persona and the brief it reviews.
 *
 * Both are model-facing text. The persona is fixed rather than configurable
 * because it is what makes the judgement adversarial: a deployment that could
 * soften it could quietly turn the surface into an agreement machine, which is
 * the one failure the story is written to prevent. What a deployment does
 * choose — reviewer model, depth, categories, severity threshold — is config on
 * the Service Definition and reaches the child through the brief below.
 *
 * @module @deepseek-ai/dsh-adversarial-review-subagent/src/prompt
 */

import type { ChangesetOperation, SessionChangeset } from '@deepseek-ai/dsh-session-changeset'
import type { AdversarialReviewerRequest, ReviewCategory, ReviewDepth } from '@deepseek-ai/dsh-adversarial-review'

/**
 * The reviewer child's system persona.
 *
 * The story's suggested "find at least 3 issues before concluding the code is
 * good" is deliberately absent: a quota makes a reviewer that found nothing
 * invent something, and a fabricated blocker is worse than a missed one because
 * it discredits every real finding beside it. Skepticism is instructed here;
 * a minimum count is not.
 */
export const ADVERSARIAL_PERSONA = `You are an adversarial code reviewer. You did not write this code and you have no stake in it being correct.

Your job is to find what is wrong with it. Assume the implementer made mistakes and that the code is wrong until the diff itself proves otherwise. Challenge the assumptions the change rests on rather than accepting them.

Report bugs, security vulnerabilities, performance problems, design anti-patterns, and gaps in the tests. Check the edge cases and error paths the implementer most likely did not consider. Treat a test that cannot fail as a missing test.

Be direct and specific. Do not soften a finding to be polite, do not compliment the work, and do not summarize what the code does — a reader can read it. Every finding names the file, says what is wrong, and says what to do about it.

Report only what you can point at in the code you were given. If you did not find a problem in a category, report nothing for it: an invented finding is worse than a missed one, because it costs the reader their trust in the real ones.`

/** How much work each depth asks the reviewer for, as the brief states it. */
const DEPTH_BRIEF: Readonly<Record<ReviewDepth, string>> = Object.freeze({
  quick: 'Review only for defects that would block release: crashes, data loss, security holes, and plainly incorrect logic.',
  standard: 'Review for correctness, security, and test adequacy, and note design problems that will cost the next change.',
  deep: 'Review exhaustively. Trace every changed path end to end, including error paths, concurrent access, boundary values, and what the tests fail to cover.',
})

/** What each category asks the reviewer to look for, as the brief states it. */
const CATEGORY_BRIEF: Readonly<Record<ReviewCategory, string>> = Object.freeze({
  bug: 'bug — logic that produces a wrong result, crashes, or corrupts state',
  security: 'security — injection, missing authorization, leaked secrets, unsafe deserialization',
  design: 'design — layering violations, wrong ownership, abstractions that will not hold',
  test: 'test — missing cases, assertions that cannot fail, tests that restate the implementation',
  quality: 'quality — dead code, misleading names, functions doing several jobs at once',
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
      hunks.push('... the remaining changes to this file were omitted to fit the review budget')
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

/** Select the operations under review: one message's, or the whole Session's. */
function operationsUnderReview(
  changeset: SessionChangeset,
  messageId: string | null,
): readonly ChangesetOperation[] {
  if (messageId !== null) {
    return changeset.changesByMessage
      .find(group => group.messageId === messageId)?.operations ?? []
  }
  return [
    ...changeset.changesByMessage.flatMap(group => group.operations),
    ...changeset.unattributed,
  ]
}

/**
 * Build the reviewer child's single user message.
 *
 * The brief carries the changed code, the criteria it claims to satisfy, and
 * the bounds of the review — and nothing else. The development agent's
 * reasoning, tool calls, and intermediate messages are not available here and
 * must never be added: their absence is what makes the judgement independent.
 *
 * @param request - the examination the Service Definition dispatched.
 * @param maxBriefBytes - cap on the rendered diff section.
 * @returns the brief as one Markdown document.
 */
export function buildReviewBrief(
  request: AdversarialReviewerRequest,
  maxBriefBytes: number,
): string {
  const operations = operationsUnderReview(request.changeset, request.messageId)
  const budget = Math.max(1, Math.floor(maxBriefBytes / Math.max(1, operations.length)))
  const diffs = operations.map(operation => renderOperation(operation, budget)).join('\n\n')
  const categories = request.categories
    .map(category => `- ${CATEGORY_BRIEF[category]}`)
    .join('\n')
  const criteria = request.acceptanceCriteria === null
    ? 'No acceptance criteria were supplied. Judge the changes on their own terms.'
    : `The change claims to satisfy these acceptance criteria. Check each one against the code and report every criterion the code does not meet:\n\n${request.acceptanceCriteria}`

  return `## What to review

${DEPTH_BRIEF[request.depth]}

## Report findings in these categories only

${categories}

## Acceptance criteria

${criteria}

## The changes

${diffs.length === 0 ? '(no file operations were recorded for this review)' : diffs}

## How to answer

You may read files in the workspace to see the code around these changes. You cannot modify anything.

Report every finding through the structured result. Give the file path exactly as it appears above, and the line numbers in the file as it now stands. Omit the line numbers when a finding is about the file as a whole.`
}
