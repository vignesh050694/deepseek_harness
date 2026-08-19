import { describe, expect, it } from 'vitest'
import { sessionChangesetRowSchema } from '../src/spec.ts'

/** One minimal valid operation for schema tests. */
const operation = {
  filePath: 'auth.py',
  operationType: 'modified',
  timestamp: 1_700_000_000_000,
  tool: 'edit',
  triggerMessageId: 'm1',
  sessionId: 's1',
  hunks: [{ oldText: 'a', newText: 'b' }],
  truncated: false,
  symbols: null,
}

/** One durable row wrapping the given message groups. */
function row(changesByMessage: unknown[]): unknown {
  return {
    session: { createdAt: 1_700_000_000_000, cwd: '/workspace' },
    changeset: {
      sessionId: 's1',
      workspaceId: null,
      workspacePath: '/workspace',
      startTime: 1_700_000_000_000,
      endTime: 1_700_000_000_100,
      changesByMessage,
      unattributed: [],
      git: { baseCommitSha: 'abc' },
      summary: { filesChanged: 1, operations: 1, functionsAdded: 0, functionsModified: 0 },
      notes: [],
    },
  }
}

describe('durable row schema', () => {
  it('accepts a complete changeset row', () => {
    expect(sessionChangesetRowSchema.safeParse(
      row([{ messageId: 'm1', operations: [operation] }]),
    ).success).toBe(true)
  })

  it('rejects duplicate message groups, which would make lookup ambiguous', () => {
    const result = sessionChangesetRowSchema.safeParse(row([
      { messageId: 'm1', operations: [operation] },
      { messageId: 'm1', operations: [] },
    ]))
    expect(result.success).toBe(false)
    expect(result.error?.issues.map(issue => issue.message))
      .toContain("duplicate changeset message group 'm1'")
  })

  it('rejects an unknown operation type', () => {
    expect(sessionChangesetRowSchema.safeParse(row([
      { messageId: 'm1', operations: [{ ...operation, operationType: 'renamed' }] },
    ])).success).toBe(false)
  })
})
