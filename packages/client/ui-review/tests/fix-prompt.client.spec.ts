/**
 * The text one finding becomes when the reader hands it to the coding agent.
 * The prompt is model-facing, so it is pinned here verbatim in the parts that
 * change what the agent does.
 */
import { describe, expect, it } from 'vitest'
import { formatFixPrompt } from '../src/client/fix-prompt.ts'
import type { ReviewComment, ReviewCommentId } from '../src/client/ReviewView.tsx'

/** Build one finding, defaulting every field a test does not exercise. */
function comment(overrides: Partial<ReviewComment> = {}): ReviewComment {
  return {
    commentId: 'c1' as ReviewCommentId,
    filePath: 'src/auth.ts',
    startLine: 42,
    endLine: 48,
    severity: 'blocker',
    category: 'security',
    description: 'The login endpoint does not validate the email format.',
    recommendation: 'Validate the address before the lookup.',
    state: 'open',
    note: null,
    updatedAt: 0,
    ...overrides,
  }
}

describe('the repair prompt', () => {
  it('carries the defect, the recommendation, and how to weigh them', () => {
    const prompt = formatFixPrompt(comment())
    expect(prompt).toContain('Location: src/auth.ts:42-48')
    expect(prompt).toContain('Severity: blocker')
    expect(prompt).toContain('Category: security')
    expect(prompt).toContain('The login endpoint does not validate the email format.')
    expect(prompt).toContain('Validate the address before the lookup.')
    expect(prompt).toContain('Fix the underlying problem rather than only silencing the symptom.')
  })

  it('tells the agent the reviewer may be wrong rather than to comply', () => {
    // A reviewer is an independent judge, not an authority: an agent that
    // silently "fixes" a finding it believes is mistaken makes the code worse.
    expect(formatFixPrompt(comment()))
      .toContain('if you disagree with the finding, explain why instead of changing the code')
  })

  it('names a single line without a range', () => {
    expect(formatFixPrompt(comment({ startLine: 7, endLine: 7 })))
      .toContain('Location: src/auth.ts:7')
    expect(formatFixPrompt(comment({ startLine: 7, endLine: null })))
      .toContain('Location: src/auth.ts:7')
  })

  it('names the file alone for a whole-file finding rather than inventing a line', () => {
    expect(formatFixPrompt(comment({ startLine: null, endLine: null })))
      .toContain('Location: src/auth.ts\n')
  })

  it('mentions no review tab, panel, or transport the agent cannot act on', () => {
    const prompt = formatFixPrompt(comment())
    for (const term of ['tab', 'panel', 'Remote', 'RPC', 'button']) {
      expect(prompt).not.toContain(term)
    }
  })
})
