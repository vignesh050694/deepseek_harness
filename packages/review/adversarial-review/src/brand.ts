/**
 * The ids this package owns: their branded types and their factories, together
 * in one module so a name is both a type and a value, and separate from
 * `./index.ts` so a Consumer can build an id without loading the service.
 *
 * @module @deepseek-ai/dsh-adversarial-review/src/brand
 */

import type { Branded } from '@deepseek-ai/dsh-brand'

/** Identifies one review run within the reviewed Session's sidecar. */
export type ReviewId = Branded<'AdversarialReviewId'>

/**
 * Brand a string as a {@link ReviewId}.
 * @param id - the raw run id.
 * @returns the same string, branded.
 */
export function ReviewId(id: string): ReviewId {
  return id as ReviewId
}

/** Identifies one finding within its review run. */
export type ReviewCommentId = Branded<'AdversarialReviewCommentId'>

/**
 * Brand a string as a {@link ReviewCommentId}.
 * @param id - the raw finding id.
 * @returns the same string, branded.
 */
export function ReviewCommentId(id: string): ReviewCommentId {
  return id as ReviewCommentId
}
