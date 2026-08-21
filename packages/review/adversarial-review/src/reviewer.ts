/**
 * The reviewer Service Provider role: what one examination is handed, what it
 * returns, and the interface every provider implements.
 *
 * Separate from `./types.ts` because a request names the delegation parent
 * {@link Agent}, whose declaring module merges the host `Context`. The client
 * face reaches `./types.ts` through the generated Remote declarations and
 * merges the same `Context` keys with its own services, so a host root reached
 * from there collides. Nothing on this role crosses the wire.
 *
 * @module @deepseek-ai/dsh-adversarial-review/reviewer
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { SessionChangeset } from '@deepseek-ai/dsh-session-changeset'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ReviewCategory, ReviewDepth, ReviewFinding, ReviewerProgress } from './types.ts'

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
  /**
   * Publish what this examination is doing now. Best-effort and unordered with
   * respect to the run's settlement: the seam keeps only the latest report and
   * drops it when the run settles, so a late call after settlement is ignored
   * rather than resurrecting a finished run.
   * @param progress - the reviewer's current activity.
   */
  readonly report: (progress: ReviewerProgress) => void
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
