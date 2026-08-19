/**
 * Durable storage-domain declaration for adversarial review runs.
 *
 * One record per reviewed Session id holds that Session's whole run history.
 * Storage-domain exposes no secondary index, so "the runs for this message" is
 * served by scanning the Session's own record rather than by a database index —
 * the same choice `dsh-session-changeset` makes, and for the same reason: the
 * Session is the unit every query in this package addresses.
 *
 * Derived facts are absent by design. A run's summary counts and its category
 * and severity breakdowns are computed from its stored findings on read, so a
 * stored count can never disagree with the findings it counts.
 *
 * @module @deepseek-ai/dsh-adversarial-review/src/spec
 */

import { z } from 'zod'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { ReviewCommentId, ReviewId } from './brand.ts'
import type {
  ReviewCategory,
  ReviewCommentState,
  ReviewSeverity,
  ReviewStatus,
  ReviewVerdict,
} from './types.ts'

const nonNegativeSafeInteger = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const positiveSafeInteger = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)

/** Runtime schema for the closed run-lifecycle vocabulary. */
export const reviewStatusSchema = z.union([
  z.literal('in-progress'),
  z.literal('completed'),
  z.literal('failed'),
  z.literal('timeout'),
]) satisfies z.ZodType<ReviewStatus>

/** Runtime schema for the closed verdict vocabulary. */
export const reviewVerdictSchema = z.union([
  z.literal('pass'),
  z.literal('changes-requested'),
]) satisfies z.ZodType<ReviewVerdict>

/** Runtime schema for the closed severity vocabulary. */
export const reviewSeveritySchema = z.union([
  z.literal('blocker'),
  z.literal('critical'),
  z.literal('major'),
  z.literal('minor'),
]) satisfies z.ZodType<ReviewSeverity>

/** Runtime schema for the closed finding-category vocabulary. */
export const reviewCategorySchema = z.union([
  z.literal('bug'),
  z.literal('security'),
  z.literal('design'),
  z.literal('test'),
  z.literal('quality'),
]) satisfies z.ZodType<ReviewCategory>

/** Runtime schema for the closed reader-state vocabulary. */
export const reviewCommentStateSchema = z.union([
  z.literal('open'),
  z.literal('acknowledged'),
  z.literal('fixed'),
  z.literal('ignored'),
]) satisfies z.ZodType<ReviewCommentState>

/**
 * Runtime schema for one stored finding. A range is either wholly absent (a
 * whole-file finding) or wholly present and ordered; a half-open range would
 * leave the tab unable to say what it should highlight.
 */
// Zod infers transformed branded fields structurally, so it cannot name the
// public interface even though every branded output is created below.
export const storedReviewCommentSchema = z.object({
  commentId: z.string().min(1).transform(value => value as ReviewCommentId),
  filePath: z.string().min(1),
  startLine: positiveSafeInteger.nullable(),
  endLine: positiveSafeInteger.nullable(),
  severity: reviewSeveritySchema,
  category: reviewCategorySchema,
  description: z.string().min(1),
  recommendation: z.string().min(1),
  state: reviewCommentStateSchema,
  note: z.string().min(1).nullable(),
  updatedAt: nonNegativeSafeInteger,
}).superRefine((comment, ctx) => {
  if ((comment.startLine === null) !== (comment.endLine === null)) {
    ctx.addIssue({
      code: 'custom',
      path: ['endLine'],
      message: 'a review finding names both range bounds or neither',
    })
    return
  }
  if (comment.startLine !== null && comment.endLine !== null && comment.endLine < comment.startLine) {
    ctx.addIssue({
      code: 'custom',
      path: ['endLine'],
      message: 'a review finding\'s endLine must not precede its startLine',
    })
  }
})

/** One stored finding inferred from {@link storedReviewCommentSchema}. */
export type StoredReviewComment = z.infer<typeof storedReviewCommentSchema>

/**
 * Runtime schema for one stored run. The status/verdict/endedAt/failure fields
 * are mutually constrained: only a completed run concludes, only a settled run
 * has an end, and only an unsuccessful one explains itself. Storing an
 * inconsistent combination would leave a reader unable to say what happened.
 */
export const storedReviewSchema = z.object({
  reviewId: z.string().min(1).transform(value => value as ReviewId),
  messageId: z.string().min(1).transform(value => value as MessageId).nullable(),
  status: reviewStatusSchema,
  verdict: reviewVerdictSchema.nullable(),
  startedAt: nonNegativeSafeInteger,
  endedAt: nonNegativeSafeInteger.nullable(),
  reviewer: z.string().min(1),
  reviewerModel: z.string().min(1).nullable(),
  failure: z.string().min(1).nullable(),
  comments: z.array(storedReviewCommentSchema),
}).superRefine((review, ctx) => {
  const settled = review.status !== 'in-progress'
  if (settled !== (review.endedAt !== null)) {
    ctx.addIssue({
      code: 'custom',
      path: ['endedAt'],
      message: `a '${review.status}' review ${settled ? 'records' : 'has no'} end time`,
    })
  }
  if (review.endedAt !== null && review.endedAt < review.startedAt) {
    ctx.addIssue({
      code: 'custom',
      path: ['endedAt'],
      message: 'a review\'s endedAt must not precede its startedAt',
    })
  }
  if ((review.status === 'completed') !== (review.verdict !== null)) {
    ctx.addIssue({
      code: 'custom',
      path: ['verdict'],
      message: `only a completed review carries a verdict, got status '${review.status}'`,
    })
  }
  const explains = review.status === 'failed' || review.status === 'timeout'
  if (explains !== (review.failure !== null)) {
    ctx.addIssue({
      code: 'custom',
      path: ['failure'],
      message: `a '${review.status}' review ${explains ? 'records' : 'has no'} failure text`,
    })
  }
  const commentIds = new Set<string>()
  review.comments.forEach((comment, index) => {
    if (commentIds.has(comment.commentId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['comments', index, 'commentId'],
        message: `duplicate review finding id '${comment.commentId}'`,
      })
    }
    commentIds.add(comment.commentId)
  })
})

/** One stored run inferred from {@link storedReviewSchema}. */
export type StoredReview = z.infer<typeof storedReviewSchema>

/** Persisted Session fields that fence a sidecar row to one log lifecycle. */
export const adversarialReviewSessionIdentitySchema = z.object({
  createdAt: nonNegativeSafeInteger,
  cwd: z.string().optional(),
})

/** Persisted lifecycle identity inferred from its durable schema. */
export type AdversarialReviewSessionIdentity = z.infer<typeof adversarialReviewSessionIdentitySchema>

/**
 * One whole-Session sidecar, newest run first. Duplicate run ids would make
 * run lookup ambiguous.
 */
export const adversarialReviewRowSchema = z.object({
  session: adversarialReviewSessionIdentitySchema,
  reviews: z.array(storedReviewSchema),
}).superRefine((row, ctx) => {
  const reviewIds = new Set<string>()
  row.reviews.forEach((review, index) => {
    if (reviewIds.has(review.reviewId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['reviews', index, 'reviewId'],
        message: `duplicate review run id '${review.reviewId}'`,
      })
    }
    reviewIds.add(review.reviewId)
  })
})

/** Durable sidecar row inferred from {@link adversarialReviewRowSchema}. */
export type AdversarialReviewRow = z.infer<typeof adversarialReviewRowSchema>

/** One lifecycle-bound review-history record per Session id. */
export const adversarialReviewDomainSpec = defineDomain({
  name: 'adversarial_reviews',
  version: 0,
  tables: {
    sessions: domainTable<SessionId, AdversarialReviewRow>(adversarialReviewRowSchema),
  },
})
