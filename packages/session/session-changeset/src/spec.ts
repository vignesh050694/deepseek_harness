/**
 * Durable storage-domain declaration for persisted session changesets.
 * @module @deepseek-ai/dsh-session-changeset/src/spec
 */

import { z } from 'zod'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { SessionChangeset } from './types.ts'

const nonNegativeSafeInteger = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)

/** Runtime schema for one applied hunk. */
export const changesetHunkSchema = z.object({
  oldText: z.string().nullable(),
  newText: z.string(),
})

/** Runtime schema for the declaration-level effect of one operation. */
export const symbolChangesSchema = z.object({
  added: z.array(z.string()),
  modified: z.array(z.string()),
  removed: z.array(z.string()),
})

/** Runtime schema for the closed operation vocabulary. */
export const changesetOperationTypeSchema = z.union([
  z.literal('created'),
  z.literal('modified'),
  z.literal('deleted'),
])

/** Runtime schema for one attributed file mutation. */
export const changesetOperationSchema = z.object({
  filePath: z.string().min(1),
  operationType: changesetOperationTypeSchema,
  timestamp: nonNegativeSafeInteger,
  tool: z.string().min(1).nullable(),
  triggerMessageId: z.string().min(1).transform(value => value as MessageId).nullable(),
  agentType: z.string().min(1).optional(),
  sessionId: z.string().min(1).transform(value => value as SessionId),
  hunks: z.array(changesetHunkSchema),
  truncated: z.boolean(),
  symbols: symbolChangesSchema.nullable(),
})

/** Runtime schema for one message's operation group. */
export const changesetMessageGroupSchema = z.object({
  messageId: z.string().min(1).transform(value => value as MessageId),
  operations: z.array(changesetOperationSchema),
})

/** Runtime schema for whole-changeset totals. */
export const changesetSummarySchema = z.object({
  filesChanged: nonNegativeSafeInteger,
  operations: nonNegativeSafeInteger,
  functionsAdded: nonNegativeSafeInteger,
  functionsModified: nonNegativeSafeInteger,
})

/** Runtime schema for the git observation. */
export const changesetGitSchema = z.object({
  baseCommitSha: z.string().min(1),
})

/**
 * Runtime schema for one persisted changeset. Duplicate message ids would make
 * per-message lookup ambiguous, so they are rejected at the durable boundary.
 */
// Zod infers transformed branded fields structurally, so it cannot name the
// public interface even though every branded output is created above.
export const sessionChangesetSchema = z.object({
  sessionId: z.string().min(1).transform(value => value as SessionId),
  workspaceId: z.string().min(1).nullable(),
  workspacePath: z.string().min(1).nullable(),
  startTime: nonNegativeSafeInteger.nullable(),
  endTime: nonNegativeSafeInteger.nullable(),
  changesByMessage: z.array(changesetMessageGroupSchema),
  unattributed: z.array(changesetOperationSchema),
  git: changesetGitSchema.nullable(),
  summary: changesetSummarySchema,
  notes: z.array(z.string().min(1)),
}).superRefine((changeset, ctx) => {
  const seen = new Set<string>()
  changeset.changesByMessage.forEach((group, index) => {
    if (seen.has(group.messageId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['changesByMessage', index, 'messageId'],
        message: `duplicate changeset message group '${group.messageId}'`,
      })
    }
    seen.add(group.messageId)
  })
}) as unknown as z.ZodType<SessionChangeset>

/** Persisted Session fields that fence a sidecar row to one log lifecycle. */
export const sessionChangesetIdentitySchema = z.object({
  createdAt: nonNegativeSafeInteger,
  cwd: z.string().optional(),
})

/** Persisted lifecycle identity inferred from its durable schema. */
export type SessionChangesetIdentity = z.infer<typeof sessionChangesetIdentitySchema>

/** One whole-Session changeset sidecar. */
export const sessionChangesetRowSchema = z.object({
  session: sessionChangesetIdentitySchema,
  changeset: sessionChangesetSchema,
})

/** Durable sidecar row inferred from {@link sessionChangesetRowSchema}. */
export type SessionChangesetRow = z.infer<typeof sessionChangesetRowSchema>

/**
 * One lifecycle-bound changeset record per Session id.
 *
 * Storage-domain exposes no secondary index, so "query by message id" is
 * served by scanning this one per-session record rather than by a database
 * index; the record holds one session's operations, which is the unit every
 * query in this package addresses.
 */
export const sessionChangesetDomainSpec = defineDomain({
  name: 'session_changesets',
  version: 0,
  tables: {
    sessions: domainTable<SessionId, SessionChangesetRow>(sessionChangesetRowSchema),
  },
})
