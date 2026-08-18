/**
 * Durable storage-domain declaration for the root-scoped user-story store.
 * The store is a single global singleton (one shared list across every
 * session), so the spec declares a `global` slot rather than a keyed table.
 * @module @deepseek-ai/dsh-user-story/src/spec
 */

import { z } from 'zod'
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'
import type { UserStory, UserStoryListValue } from './types.ts'

const nonNegativeSafeInteger = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)

/** Runtime schema for one stored story. Branded ids infer structurally. */
export const userStorySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  acceptanceCriteria: z.string().optional(),
  priority: z.union([z.literal('low'), z.literal('medium'), z.literal('high')]),
  status: z.union([z.literal('open'), z.literal('in_progress'), z.literal('done')]),
  createdAt: nonNegativeSafeInteger,
}) as unknown as z.ZodType<UserStory>

/** Runtime schema for the whole shared story list. */
export const userStoryListSchema = z.object({
  stories: z.array(userStorySchema),
}) as unknown as z.ZodType<UserStoryListValue>

/** The root-scoped user-story domain: one global list, no per-session rows. */
export const userStoryDomainSpec = defineDomain({
  name: 'user_story',
  version: 0,
  global: {
    schema: userStoryListSchema,
    initial: { stories: [] },
  },
  tables: {},
})
