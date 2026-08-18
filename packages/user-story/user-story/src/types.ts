/**
 * Pure types of the user-story domain: the root-scoped, cross-session story
 * store's payload vocabulary, free of this package's host-side imports
 * (cordis services, storage-domain). Two namespace projections serve it —
 * `./types` for host consumers and `./client` (the browser half-entry's
 * re-export) for client aggregates — with zero content duplication. The
 * host-side storage declaration lives in ./spec.ts.
 *
 * @module @deepseek-ai/dsh-user-story/types
 */

import type { Branded } from '@deepseek-ai/dsh-brand'

/** Identifies one user story across its durable history. */
export type UserStoryId = Branded<'UserStoryId'>

/** The three business priority levels a story may carry. */
export type UserStoryPriority = 'low' | 'medium' | 'high'

/** The durable lifecycle status of one story; every newly created story opens at `'open'`. */
export type UserStoryStatus = 'open' | 'in_progress' | 'done'

/** The fields a person supplies when adding one story. */
export interface CreateUserStoryRequest {
  /** Human-visible story title; non-empty and normalized. */
  readonly title: string
  /** Free-form background or intent. */
  readonly description?: string
  /** Free-form conditions the finished story must satisfy. */
  readonly acceptanceCriteria?: string
  /** Business priority; defaults to `'medium'` when omitted. */
  readonly priority?: UserStoryPriority
  /** Lifecycle status; defaults to `'open'` when omitted. */
  readonly status?: UserStoryStatus
}

/** Full durable state of one user story. */
export interface UserStory {
  /** Stable identity. */
  readonly id: UserStoryId
  /** Story title (non-empty, normalized). */
  readonly title: string
  /** Story background or intent, absent when none was supplied. */
  readonly description?: string
  /** Acceptance conditions, absent when none were supplied. */
  readonly acceptanceCriteria?: string
  /** Business priority. */
  readonly priority: UserStoryPriority
  /** Lifecycle status. */
  readonly status: UserStoryStatus
  /** Epoch milliseconds of the create mutation. */
  readonly createdAt: number
}

/** Wire-safe acknowledgement of one created story. */
export interface CreateUserStoryResult {
  /** The durable story identity. */
  readonly id: UserStoryId
}

/** The whole root-scoped story list, in creation order. */
export interface UserStoryListValue {
  /** Every story recorded so far, in creation order. */
  readonly stories: readonly UserStory[]
}

/** Result of the session-less `list` Remote: the whole shared story list. */
export type UserStoryListResult = UserStoryListValue
