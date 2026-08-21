/**
 * Finding → repair-prompt formatting. "Fix with Agent" turns one reviewer
 * finding into the text of a follow-up turn in the conversation that produced
 * the code, so the reader acts on a finding instead of retyping it.
 *
 * The prompt names the defect, its location, and the reviewer's recommendation,
 * and it explicitly permits disagreement: a reviewer is an independent judge,
 * not an authority, and an agent that silently "fixes" a finding it believes is
 * wrong produces a worse change than one that says so.
 *
 * Pure and free of client imports, so component tests and any later host caller
 * share one definition of what the coding agent is asked.
 *
 * @module @deepseek-ai/dsh-client-ui-review/client/fix-prompt
 */

import type { ReviewComment } from './ReviewView.tsx'

/** Render one finding's location as the prompt should name it. */
function locationLine(comment: ReviewComment): string {
  if (comment.startLine === null) return comment.filePath
  const range = comment.endLine === null || comment.endLine === comment.startLine
    ? String(comment.startLine)
    : `${comment.startLine}-${comment.endLine}`
  return `${comment.filePath}:${range}`
}

/**
 * Render one finding as the opening text of a repair turn.
 * @param comment - the finding the reader chose to act on.
 * @returns the prompt text, sent verbatim as one text block.
 */
export function formatFixPrompt(comment: ReviewComment): string {
  return [
    'An independent reviewer examined the changes in this session and raised the finding below.',
    '',
    `Location: ${locationLine(comment)}`,
    `Severity: ${comment.severity}`,
    `Category: ${comment.category}`,
    '',
    '## Problem',
    comment.description,
    '',
    '## The reviewer\'s recommendation',
    comment.recommendation,
    '',
    'Fix the underlying problem rather than only silencing the symptom.',
    'The reviewer never saw this conversation and may be wrong: if you disagree with the '
    + 'finding, explain why instead of changing the code.',
  ].join('\n')
}
