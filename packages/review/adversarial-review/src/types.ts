/**
 * The adversarial-review seam's consumer-facing contracts: the durable review
 * run and finding vocabularies, the reviewer-provider interface every Service
 * Provider implements, and the request/result unions the Remote face returns.
 *
 * A review is deliberately NOT a session event. The chat log records what the
 * development agent did; a review is an independent judgement ABOUT that log,
 * produced by an agent with no part in it, and the story requires the two stay
 * separate. Findings therefore live in this package's durable sidecar, keyed by
 * the reviewed Session, and never reach a model request from here.
 *
 * @module @deepseek-ai/dsh-adversarial-review/types
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { SessionChangeset } from '@deepseek-ai/dsh-session-changeset'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ReviewCommentId, ReviewId } from './brand.ts'

export type { ReviewCommentId, ReviewId } from './brand.ts'

/**
 * Lifecycle of one review run. `in-progress` is durable rather than in-memory
 * so a run interrupted by a host restart is still visible as unfinished rather
 * than silently absent.
 */
export type ReviewStatus = 'in-progress' | 'completed' | 'failed' | 'timeout'

/**
 * The reviewer's conclusion, distinct from its findings: findings are the
 * evidence, the verdict is what the reviewer conclusively says about the work.
 * Only a `completed` run carries one.
 */
export type ReviewVerdict = 'pass' | 'changes-requested'

/** How much a finding should block acceptance, most severe first. */
export type ReviewSeverity = 'blocker' | 'critical' | 'major' | 'minor'

/** What kind of defect a finding reports. */
export type ReviewCategory = 'bug' | 'security' | 'design' | 'test' | 'quality'

/**
 * What the reader decided about a finding. The reviewer only ever produces
 * `open`; the other three are recorded by the person reading the review.
 */
export type ReviewCommentState = 'open' | 'acknowledged' | 'fixed' | 'ignored'

/**
 * One finding as the reviewer produced it, before this package assigns identity
 * and reader state. Line numbers are 1-based and optional because a finding
 * about a whole file ("no tests exist for this module") has no line to point at.
 */
export interface ReviewFinding {
  /** Workspace-relative path of the reviewed file. */
  readonly filePath: string
  /** 1-based first line of the finding's range, or null for a whole-file finding. */
  readonly startLine: number | null
  /** 1-based last line of the range; equals `startLine` for a single line, null with it. */
  readonly endLine: number | null
  readonly severity: ReviewSeverity
  readonly category: ReviewCategory
  /** What is wrong, in the reviewer's words. */
  readonly description: string
  /** What the reviewer says to do about it. */
  readonly recommendation: string
}

/** One stored finding: a {@link ReviewFinding} plus its identity and reader state. */
export interface AdversarialReviewComment extends ReviewFinding {
  readonly commentId: ReviewCommentId
  readonly state: ReviewCommentState
  /** The reader's reason for the current state, or null while none was given. */
  readonly note: string | null
  /** When the state last changed; equal to the run's start for an untouched finding. */
  readonly updatedAt: number
}

/** Finding counts per category, derived on read from a run's stored findings. */
export type ReviewCategoryCounts = Readonly<Record<ReviewCategory, number>>

/** Finding counts per severity, derived on read from a run's stored findings. */
export type ReviewSeverityCounts = Readonly<Record<ReviewSeverity, number>>

/** Whole-run totals, derived on read so stored counts can never disagree with stored findings. */
export interface ReviewSummary {
  /** Findings in the run, whatever their reader state. */
  readonly total: number
  /** Findings still in the `open` state. */
  readonly open: number
  readonly byCategory: ReviewCategoryCounts
  readonly bySeverity: ReviewSeverityCounts
}

/** One durable review run over one Session. */
export interface AdversarialReview {
  readonly reviewId: ReviewId
  readonly sessionId: SessionId
  /**
   * The message whose work was reviewed, or null for a run over the Session's
   * whole changeset. This is what lets the tab show the review that belongs to
   * a given point in the chat.
   */
  readonly messageId: MessageId | null
  readonly status: ReviewStatus
  /** The conclusion; null unless `status` is `completed`. */
  readonly verdict: ReviewVerdict | null
  readonly startedAt: number
  /** When the run settled; null while `in-progress`. */
  readonly endedAt: number | null
  /**
   * Which reviewer provider ran, recorded so a reader can tell whether a run
   * predates a reviewer or model change.
   */
  readonly reviewer: string
  /** The model the reviewer used, or null when the provider did not name one. */
  readonly reviewerModel: string | null
  /** Why a `failed` or `timeout` run settled that way; null otherwise. */
  readonly failure: string | null
  readonly comments: readonly AdversarialReviewComment[]
  readonly summary: ReviewSummary
}

/** How thoroughly a reviewer should work; providers map this to their own effort. */
export type ReviewDepth = 'quick' | 'standard' | 'deep'

/**
 * What a reviewer is asked to examine. The changeset and criteria are the
 * reviewer's ONLY view of the work: the seam never hands over the development
 * agent's own reasoning, tool calls, or intermediate messages, which is what
 * makes the judgement independent.
 */
export interface AdversarialReviewerRequest {
  /**
   * The reviewed Session's agent. A provider uses it as the delegation parent
   * and to locate the workspace; it must not deliver anything into this agent's
   * conversation.
   */
  readonly parent: Agent
  readonly sessionId: SessionId
  /** The message under review, or null for the Session's whole changeset. */
  readonly messageId: MessageId | null
  /** The file operations to review, folded from the reviewed Session's log. */
  readonly changeset: SessionChangeset
  /**
   * The acceptance criteria the work claims to satisfy, when the caller knows
   * them. Absent, the reviewer judges the changes on their own terms.
   */
  readonly acceptanceCriteria: string | null
  readonly depth: ReviewDepth
  /** Categories the reviewer should report; a finding outside them is dropped. */
  readonly categories: readonly ReviewCategory[]
  /** Cancellation from the caller, which fires on request or on the run deadline. */
  readonly signal: AbortSignal
}

/** What a reviewer returns for one completed examination. */
export interface AdversarialReviewerResult {
  readonly findings: readonly ReviewFinding[]
  /** The model that produced the findings, or null when the provider has no single one. */
  readonly reviewerModel: string | null
}

/**
 * A Service Provider that produces findings for one examination. Providers
 * register under a unique name; a deployment composes exactly the reviewers it
 * wants and the Service Definition picks by configured name.
 */
export interface AdversarialReviewer {
  /** Registry name a deployment selects this reviewer by. */
  readonly name: string
  /**
   * Examine one changeset and report what is wrong with it.
   * @param request - the work to review and the bounds to review it under.
   * @returns the findings and the model that produced them.
   * @throws when the examination cannot be completed; the seam records the run as `failed`.
   */
  review(request: AdversarialReviewerRequest): Promise<AdversarialReviewerResult>
}

/** Successful branch of a Remote call. */
export interface AdversarialReviewSuccess<T> {
  readonly ok: true
  readonly value: T
}

/** Business-failure branch of a Remote call. */
export interface AdversarialReviewRejected<E extends AdversarialReviewFailure> {
  readonly ok: false
  readonly error: E
}

/** The addressed Session has no live or persisted log. */
export interface AdversarialReviewSessionNotFound {
  readonly code: 'session-not-found'
  readonly sessionId: SessionId
}

/** The addressed review run is absent from the Session's sidecar. */
export interface AdversarialReviewNotFound {
  readonly code: 'review-not-found'
  readonly sessionId: SessionId
  readonly reviewId: ReviewId
}

/** The addressed finding is absent from its run. */
export interface AdversarialReviewCommentNotFound {
  readonly code: 'comment-not-found'
  readonly reviewId: ReviewId
  readonly commentId: ReviewCommentId
}

/** No reviewer is registered under the configured name. */
export interface AdversarialReviewNoReviewer {
  readonly code: 'no-reviewer'
  readonly reviewer: string
}

/** A run is already under way for this Session; the caller reads it instead of starting a second. */
export interface AdversarialReviewAlreadyRunning {
  readonly code: 'already-running'
  readonly sessionId: SessionId
  readonly reviewId: ReviewId
}

/** The Session has no file changes, so there is nothing for a reviewer to examine. */
export interface AdversarialReviewNothingToReview {
  readonly code: 'nothing-to-review'
  readonly sessionId: SessionId
}

/** A reader-supplied note exceeded the configured byte bound. */
export interface AdversarialReviewNoteTooLarge {
  readonly code: 'note-too-large'
  readonly maxBytes: number
  readonly actualBytes: number
}

/** Every business failure this seam reports. */
export type AdversarialReviewFailure =
  | AdversarialReviewSessionNotFound
  | AdversarialReviewNotFound
  | AdversarialReviewCommentNotFound
  | AdversarialReviewNoReviewer
  | AdversarialReviewAlreadyRunning
  | AdversarialReviewNothingToReview
  | AdversarialReviewNoteTooLarge

/** Address one Session's review history. */
export interface AdversarialReviewListRequest {
  readonly sessionId: SessionId
}

/** One Session's runs, newest first. */
export interface AdversarialReviewListValue {
  readonly reviews: readonly AdversarialReview[]
}

/** Runs for the addressed Session, or `session-not-found`. */
export type AdversarialReviewListResult =
  | AdversarialReviewSuccess<AdversarialReviewListValue>
  | AdversarialReviewRejected<AdversarialReviewSessionNotFound>

/**
 * Ask for a new examination of one Session's changes. The Session is named by
 * the agent the call resolves, so this carries only what narrows the review.
 */
export interface AdversarialReviewRunRequest {
  /** Restrict the review to one message's operations, or null for the whole Session. */
  readonly messageId: MessageId | null
  /** The criteria the work claims to satisfy, when the caller knows them. */
  readonly acceptanceCriteria: string | null
}

/** The settled run, or an explicit reason no run was started. */
export type AdversarialReviewRunResult =
  | AdversarialReviewSuccess<AdversarialReview>
  | AdversarialReviewRejected<
    | AdversarialReviewSessionNotFound
    | AdversarialReviewNoReviewer
    | AdversarialReviewAlreadyRunning
    | AdversarialReviewNothingToReview
  >

/** Record what the reader decided about one finding. */
export interface AdversarialReviewAnnotateRequest {
  readonly sessionId: SessionId
  readonly reviewId: ReviewId
  readonly commentId: ReviewCommentId
  readonly state: ReviewCommentState
  /** The reader's reason, or null to clear the stored one. */
  readonly note: string | null
}

/** The updated finding, or an explicit business failure. */
export type AdversarialReviewAnnotateResult =
  | AdversarialReviewSuccess<AdversarialReviewComment>
  | AdversarialReviewRejected<
    | AdversarialReviewSessionNotFound
    | AdversarialReviewNotFound
    | AdversarialReviewCommentNotFound
    | AdversarialReviewNoteTooLarge
  >
