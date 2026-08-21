/**
 * Facts this package computes from stored runs rather than storing: a run's
 * summary counts and the verdict a set of findings implies.
 *
 * Keeping these derived is what stops a stored count from disagreeing with the
 * findings it counts, and stops a reviewer from declaring work acceptable while
 * reporting blockers against it.
 *
 * @module @deepseek-ai/dsh-adversarial-review/src/derive
 */

import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { StoredReview } from './spec.ts'
import type {
  AdversarialReview,
  AdversarialReviewComment,
  ReviewCategory,
  ReviewFinding,
  ReviewProgress,
  ReviewSeverity,
  ReviewSummary,
  ReviewVerdict,
} from './types.ts'

/** Severity order used for thresholds and display ranking, most severe first. */
export const REVIEW_SEVERITY_ORDER: readonly ReviewSeverity[] = Object.freeze([
  'blocker',
  'critical',
  'major',
  'minor',
])

/**
 * Severities that make a run's verdict `changes-requested`. A reviewer does not
 * choose the verdict: it is derived from what the reviewer found, so a reviewer
 * that reports blockers cannot also declare the work acceptable.
 */
export const REVIEW_BLOCKING_SEVERITIES: readonly ReviewSeverity[] = Object.freeze([
  'blocker',
  'critical',
])

/** Every finding category, in the order the summary reports them. */
const REVIEW_CATEGORIES: readonly ReviewCategory[] = Object.freeze([
  'bug',
  'security',
  'design',
  'test',
  'quality',
])

/**
 * Whether a severity is at least as severe as a threshold.
 * @param severity - the finding's severity.
 * @param threshold - the least severe level a caller accepts.
 * @returns true when `severity` ranks at or above `threshold`.
 */
export function meetsSeverityThreshold(severity: ReviewSeverity, threshold: ReviewSeverity): boolean {
  return REVIEW_SEVERITY_ORDER.indexOf(severity) <= REVIEW_SEVERITY_ORDER.indexOf(threshold)
}

/**
 * Rank findings most severe first, keeping the reviewer's order within one
 * severity so a reader sees them as the reviewer grouped them.
 * @param findings - the findings to order.
 * @returns a new ordered array.
 */
export function bySeverity<T extends { readonly severity: ReviewSeverity }>(
  findings: readonly T[],
): T[] {
  return [...findings].sort(
    (left, right) =>
      REVIEW_SEVERITY_ORDER.indexOf(left.severity) - REVIEW_SEVERITY_ORDER.indexOf(right.severity),
  )
}

/**
 * Derive the verdict a set of findings implies. Any blocking-severity finding
 * requires changes; everything else passes, including a run that found nothing.
 * @param findings - the run's findings.
 * @returns the implied verdict.
 */
export function verdictFor(findings: readonly ReviewFinding[]): ReviewVerdict {
  return findings.some(finding => REVIEW_BLOCKING_SEVERITIES.includes(finding.severity))
    ? 'changes-requested'
    : 'pass'
}

/** Build a zeroed count table over a closed vocabulary. */
function zeroed<K extends string>(keys: readonly K[]): Record<K, number> {
  return Object.fromEntries(keys.map(key => [key, 0])) as Record<K, number>
}

/**
 * Compute one run's totals and breakdowns.
 * @param comments - the run's stored findings.
 * @returns the frozen summary.
 */
export function summarize(comments: readonly AdversarialReviewComment[]): ReviewSummary {
  const byCategory = zeroed(REVIEW_CATEGORIES)
  const bySeverityCount = zeroed(REVIEW_SEVERITY_ORDER)
  let open = 0
  for (const comment of comments) {
    byCategory[comment.category] += 1
    bySeverityCount[comment.severity] += 1
    if (comment.state === 'open') open += 1
  }
  return Object.freeze({
    total: comments.length,
    open,
    byCategory: Object.freeze(byCategory),
    bySeverity: Object.freeze(bySeverityCount),
  })
}

/**
 * Copy and freeze one finding before it crosses the service boundary.
 * @param comment - the stored finding.
 * @returns a frozen copy the caller cannot mutate back into the record.
 */
export function snapshotComment(comment: AdversarialReviewComment): AdversarialReviewComment {
  return Object.freeze({
    commentId: comment.commentId,
    filePath: comment.filePath,
    startLine: comment.startLine,
    endLine: comment.endLine,
    severity: comment.severity,
    category: comment.category,
    description: comment.description,
    recommendation: comment.recommendation,
    state: comment.state,
    note: comment.note,
    updatedAt: comment.updatedAt,
  })
}

/**
 * Project one stored run into the public view, attaching the Session identity
 * the record is keyed by, the summary derived from its findings, and the live
 * progress the running examination last reported.
 * @param sessionId - the Session the record belongs to.
 * @param review - the stored run.
 * @param progress - the latest in-memory report for this run, or null when none is held.
 * @returns the frozen public run.
 */
export function projectReview(
  sessionId: SessionId,
  review: StoredReview,
  progress: ReviewProgress | null = null,
): AdversarialReview {
  const comments = Object.freeze(bySeverity(review.comments).map(snapshotComment))
  return Object.freeze({
    reviewId: review.reviewId,
    sessionId,
    messageId: review.messageId,
    status: review.status,
    verdict: review.verdict,
    startedAt: review.startedAt,
    endedAt: review.endedAt,
    reviewer: review.reviewer,
    reviewerModel: review.reviewerModel,
    failure: review.failure,
    progress: review.status === 'in-progress' ? progress : null,
    comments,
    summary: summarize(comments),
  })
}
