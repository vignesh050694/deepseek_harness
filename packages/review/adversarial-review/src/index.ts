/**
 * Adversarial review: independent, durable judgements about the code a Session
 * produced, kept apart from the Session's own conversation.
 *
 * This package owns the Service Definition role of the seam — the reviewer
 * registry, the durable run history, and the Remote face the browser reads.
 * The Service Provider that actually examines code
 * (`@deepseek-ai/dsh-adversarial-review-subagent`) and the surfaces that
 * present findings are separate packages, because a deployment chooses its
 * reviewer independently of whether it stores reviews at all.
 *
 * Independence is a property of this seam, not a hope about a prompt: a
 * reviewer is handed the folded changeset and nothing else, so no path exists
 * from the development agent's reasoning, tool calls, or intermediate messages
 * into the judgement about them.
 *
 * @module @deepseek-ai/dsh-adversarial-review
 */

import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { Context, Service } from '@deepseek-ai/cordis'
import s from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionChangeset } from '@deepseek-ai/dsh-session-changeset'
// Type-only: merges the `sessionChangeset` service onto Context.
import type {} from '@deepseek-ai/dsh-session-changeset'
// Type-only: merges the `sessionPersistence` service onto Context.
import type {} from '@deepseek-ai/dsh-session-persistence'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session/types'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import { meetsSeverityThreshold, projectReview, snapshotComment, verdictFor } from './derive.ts'
import { ReviewCommentId, ReviewId } from './brand.ts'
import { adversarialReviewDomainSpec } from './spec.ts'
import type {
  AdversarialReviewRow,
  AdversarialReviewSessionIdentity,
  StoredReview,
  StoredReviewComment,
} from './spec.ts'
import type { ReviewId as ReviewIdType } from './brand.ts'
import type {
  AdversarialReview,
  AdversarialReviewAnnotateRequest,
  AdversarialReviewAnnotateResult,
  AdversarialReviewFailure,
  AdversarialReviewListRequest,
  AdversarialReviewListResult,
  AdversarialReviewRejected,
  AdversarialReviewRunRequest,
  AdversarialReviewRunResult,
  AdversarialReviewSessionNotFound,
  AdversarialReviewSuccess,
  ReviewCategory,
  ReviewDepth,
  ReviewFinding,
  ReviewProgress,
  ReviewSeverity,
  ReviewerProgress,
} from './types.ts'
import type { AdversarialReviewer, AdversarialReviewerResult } from './reviewer.ts'

export type * from './types.ts'
export type * from './reviewer.ts'
export { ReviewCommentId, ReviewId } from './brand.ts'
export {
  REVIEW_BLOCKING_SEVERITIES,
  REVIEW_SEVERITY_ORDER,
  bySeverity,
  meetsSeverityThreshold,
  projectReview,
  snapshotComment,
  summarize,
  verdictFor,
} from './derive.ts'
export {
  adversarialReviewDomainSpec,
  adversarialReviewRowSchema,
  adversarialReviewSessionIdentitySchema,
  reviewCategorySchema,
  reviewCommentStateSchema,
  reviewSeveritySchema,
  reviewStatusSchema,
  reviewVerdictSchema,
  storedReviewCommentSchema,
  storedReviewSchema,
} from './spec.ts'
export type {
  AdversarialReviewRow,
  AdversarialReviewSessionIdentity,
  StoredReview,
  StoredReviewComment,
} from './spec.ts'

/** Required deployment policy for review runs. */
export interface Config {
  /** Registry name of the reviewer that examines code; a run fails loud when it is absent. */
  readonly reviewer: string
  /** Whole-millisecond deadline for one examination, after which the run is recorded as `timeout`. */
  readonly timeoutMs: number
  /** Maximum findings retained from one examination, most severe first. */
  readonly maxFindings: number
  /** Maximum runs retained per Session; older runs are dropped once exceeded. */
  readonly retainRuns: number
  /** Maximum UTF-8 byte length accepted for one reader note. */
  readonly maxNoteBytes: number
  /** How thoroughly the reviewer should work. */
  readonly depth: ReviewDepth
  /** Finding categories the reviewer reports; a finding outside them is dropped. */
  readonly categories: ReviewCategory[]
  /** Least severe level retained; a finding below it is dropped. */
  readonly minSeverity: ReviewSeverity
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    adversarialReview: AdversarialReviewService
  }

  interface Events {
    /**
     * One review run reached a terminal status and its record is durable.
     * Emitted after the settled record is committed, so an observer that reads
     * the history sees exactly what this payload carries.
     * @param review - the settled run, as `list` would project it.
     * @mode emit
     */
    'adversarial-review/settled'(review: AdversarialReview): void
  }
}

/** Immutable empty history reused only as an input to caller-owned copying. */
const EMPTY_REVIEWS: readonly StoredReview[] = Object.freeze([])

/** Build a frozen success branch. */
function success<T>(value: T): AdversarialReviewSuccess<T> {
  return Object.freeze({ ok: true, value })
}

/** Build a frozen business-failure branch. */
function rejected<E extends AdversarialReviewFailure>(error: E): AdversarialReviewRejected<E> {
  return Object.freeze({ ok: false, error: Object.freeze(error) })
}

/** Project the Session fields that distinguish one persisted log lifecycle. */
function identityOf(header: SessionHeader): AdversarialReviewSessionIdentity {
  return Object.freeze({
    createdAt: header.createdAt,
    ...(header.cwd === undefined ? {} : { cwd: header.cwd }),
  })
}

/** Whether a stored row belongs to the inspected Session lifecycle. */
function sameIdentity(row: AdversarialReviewRow, header: SessionHeader): boolean {
  return row.session.createdAt === header.createdAt && row.session.cwd === header.cwd
}

/** Whether a changeset records any file operation for a reviewer to examine. */
function hasOperations(changeset: SessionChangeset, messageId: string | null): boolean {
  if (messageId === null) {
    return changeset.unattributed.length > 0
      || changeset.changesByMessage.some(group => group.operations.length > 0)
  }
  const group = changeset.changesByMessage.find(candidate => candidate.messageId === messageId)
  return group !== undefined && group.operations.length > 0
}

/**
 * Session inspection reduced to what this package needs: the header that fences
 * a sidecar row to one log lifecycle.
 */
type KnownSession =
  | AdversarialReviewSuccess<SessionHeader>
  | AdversarialReviewRejected<AdversarialReviewSessionNotFound>

/**
 * Storage-domain sidecar service over an independent reviewer. It reads Session
 * history and never appends to a Session log or creates an Agent of its own;
 * the reviewer it dispatches to owns any child agent it needs.
 */
export class AdversarialReviewService extends TypertRemoteService {
  static inject = ['storageDomain', 'sessionPersistence', 'sessions', 'sessionChangeset']

  /** Loader validation for the required review policy. */
  static Config: s<Config> = s.object({
    reviewer: s.string().required(),
    timeoutMs: s.number().step(1).min(1).required(),
    maxFindings: s.number().step(1).min(1).required(),
    retainRuns: s.number().step(1).min(1).required(),
    maxNoteBytes: s.number().step(1).min(1).required(),
    depth: s.union(['quick', 'standard', 'deep'] as const).required(),
    categories: s.array(s.union(['bug', 'security', 'design', 'test', 'quality'] as const)).required(),
    minSeverity: s.union(['blocker', 'critical', 'major', 'minor'] as const).required(),
  })

  private readonly config: Config
  private readonly reviewers = new Map<string, AdversarialReviewer>()
  private table?: KvTable<SessionId, AdversarialReviewRow>
  private readonly operationTails = new Map<SessionId, Promise<void>>()
  private readonly progressByRun = new Map<ReviewIdType, ReviewProgress>()
  private mutationAdmissionOpen = true

  /**
   * @param ctx - Host context carrying persistence, changesets, and the storage-domain form.
   * @param config - Required review policy.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'adversarialReview')
    if (config.categories.length === 0) {
      throw new TypeError('adversarial-review: categories must name at least one finding category')
    }
    this.config = config
  }

  /** Open and own the one review-history sidecar domain. */
  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(adversarialReviewDomainSpec)
    this.ctx.effect(() => async () => {
      this.mutationAdmissionOpen = false
      await Promise.all(this.operationTails.values())
      await domain.close()
    }, 'adversarial-review.domainClose')
    this.table = domain.table('sessions')
  }

  /**
   * Contribute one reviewer under its own name. Registering a second reviewer
   * under a name already taken is a composition mistake, not a fallback.
   * @param reviewer - the Service Provider to register.
   * @returns the registration's disposer.
   */
  registerReviewer(reviewer: AdversarialReviewer): () => void {
    const existing = this.reviewers.get(reviewer.name)
    if (existing !== undefined) {
      throw new Error(`adversarial-review: reviewer '${reviewer.name}' is already registered`)
    }
    this.reviewers.set(reviewer.name, reviewer)
    return () => {
      if (this.reviewers.get(reviewer.name) === reviewer) this.reviewers.delete(reviewer.name)
    }
  }

  /**
   * Read the review history belonging to the current persisted Session
   * lifecycle, newest run first. Runs left by a reused Session id are invisible.
   * @param request - the Session to inspect.
   * @returns the Session's runs or `session-not-found`.
   */
  @Remote('list')
  async list(request: AdversarialReviewListRequest): Promise<AdversarialReviewListResult> {
    const known = await this.inspectSession(request.sessionId)
    if (!known.ok) return known
    const reviews = this.currentReviews(request.sessionId, known.value)
    return success(Object.freeze({
      reviews: Object.freeze(reviews.map(review =>
        projectReview(request.sessionId, review, this.progressByRun.get(review.reviewId) ?? null))),
    }))
  }

  /**
   * Examine one Session's file changes with the configured reviewer and record
   * the outcome. The run is durable before the reviewer starts, so a reader
   * sees it as under way and a host restart leaves it visible rather than lost.
   * @param agent - the reviewed Session's agent, used as the reviewer's delegation parent.
   * @param request - what to review and the criteria it claims to satisfy.
   * @returns the settled run, or an explicit reason no run was started.
   */
  @Remote('run')
  async run(agent: Agent, request: AdversarialReviewRunRequest): Promise<AdversarialReviewRunResult> {
    const reviewer = this.reviewers.get(this.config.reviewer)
    if (reviewer === undefined) return rejected({ code: 'no-reviewer', reviewer: this.config.reviewer })

    const sessionId = agent.id
    const known = await this.inspectSession(sessionId)
    if (!known.ok) return known

    const running = this.currentReviews(sessionId, known.value)
      .find(review => review.status === 'in-progress')
    if (running !== undefined) {
      return rejected({ code: 'already-running', sessionId, reviewId: running.reviewId })
    }

    const read = await this.ctx.sessionChangeset.read({ sessionId })
    if (!read.ok) return rejected({ code: 'session-not-found', sessionId })
    const changeset = read.value
    if (!hasOperations(changeset, request.messageId)) {
      return rejected({ code: 'nothing-to-review', sessionId })
    }

    const reviewId = ReviewId(randomUUID())
    const startedAt = Date.now()
    this.progressByRun.set(reviewId, Object.freeze({
      stage: 'preparing',
      detail: null,
      filesExamined: 0,
      updatedAt: startedAt,
    }))
    await this.commit(sessionId, known.value, reviews => [
      {
        reviewId,
        messageId: request.messageId,
        status: 'in-progress',
        verdict: null,
        startedAt,
        endedAt: null,
        reviewer: reviewer.name,
        reviewerModel: null,
        failure: null,
        comments: [],
      },
      ...reviews,
    ])

    const settled = await this.examine(
      reviewer,
      agent,
      { sessionId, request },
      changeset,
      { reviewId, startedAt },
    )
    // Dropped before the settled record is committed, so no read can observe a
    // finished run still carrying a stage it is no longer in.
    this.progressByRun.delete(reviewId)
    await this.commit(sessionId, known.value, reviews =>
      reviews.map(review => (review.reviewId === reviewId ? settled : review)))
    const projected = projectReview(sessionId, settled)
    this.ctx.emit('adversarial-review/settled', projected)
    return success(projected)
  }

  /**
   * Record what the reader decided about one finding. The finding's text is the
   * reviewer's and never changes; only the reader's state and note do.
   * @param request - the addressed finding and the decision to record.
   * @returns the updated finding, or an explicit business failure.
   */
  @Remote('annotate')
  async annotate(request: AdversarialReviewAnnotateRequest): Promise<AdversarialReviewAnnotateResult> {
    if (request.note !== null) {
      const actualBytes = Buffer.byteLength(request.note, 'utf8')
      if (actualBytes > this.config.maxNoteBytes) {
        return rejected({ code: 'note-too-large', maxBytes: this.config.maxNoteBytes, actualBytes })
      }
    }
    const known = await this.inspectSession(request.sessionId)
    if (!known.ok) return known

    return this.enqueue(request.sessionId, async () => {
      const reviews = this.currentReviews(request.sessionId, known.value)
      const review = reviews.find(candidate => candidate.reviewId === request.reviewId)
      if (review === undefined) {
        return rejected({
          code: 'review-not-found',
          sessionId: request.sessionId,
          reviewId: request.reviewId,
        })
      }
      const comment = review.comments.find(candidate => candidate.commentId === request.commentId)
      if (comment === undefined) {
        return rejected({
          code: 'comment-not-found',
          reviewId: request.reviewId,
          commentId: request.commentId,
        })
      }
      const updated: StoredReviewComment = {
        ...comment,
        state: request.state,
        note: request.note === null || request.note.trim().length === 0 ? null : request.note,
        updatedAt: Date.now(),
      }
      await this.write(request.sessionId, known.value, reviews.map(candidate =>
        candidate.reviewId !== request.reviewId
          ? candidate
          : {
            ...candidate,
            comments: candidate.comments.map(existing =>
              existing.commentId === request.commentId ? updated : existing),
          }))
      return success(snapshotComment(updated))
    })
  }

  /**
   * Run one examination under the configured deadline and map every outcome to
   * a settled record. A reviewer fault is recorded, never thrown at the caller:
   * "the review failed" is part of a Session's review history.
   */
  private async examine(
    reviewer: AdversarialReviewer,
    parent: Agent,
    target: { readonly sessionId: SessionId; readonly request: AdversarialReviewRunRequest },
    changeset: SessionChangeset,
    run: { readonly reviewId: ReviewIdType; readonly startedAt: number },
  ): Promise<StoredReview> {
    const { sessionId, request } = target
    const deadline = AbortSignal.timeout(this.config.timeoutMs)
    const settled = (fields: Partial<StoredReview>): StoredReview => ({
      reviewId: run.reviewId,
      messageId: request.messageId,
      status: 'completed',
      verdict: null,
      startedAt: run.startedAt,
      endedAt: Date.now(),
      reviewer: reviewer.name,
      reviewerModel: null,
      failure: null,
      comments: [],
      ...fields,
    })
    try {
      const result = await reviewer.review({
        parent,
        sessionId,
        messageId: request.messageId,
        changeset,
        acceptanceCriteria: request.acceptanceCriteria,
        depth: this.config.depth,
        categories: this.config.categories,
        signal: deadline,
        report: (progress) => { this.publishProgress(run.reviewId, progress) },
      })
      const comments = this.adopt(result, run.startedAt)
      return settled({
        verdict: verdictFor(comments),
        reviewerModel: result.reviewerModel,
        comments,
      })
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      return deadline.aborted
        ? settled({
          status: 'timeout',
          failure: `the reviewer exceeded its ${this.config.timeoutMs}ms deadline`,
        })
        : settled({ status: 'failed', failure: message.length === 0 ? 'the reviewer failed' : message })
    }
  }

  /**
   * Keep the latest report for a run still under way. A report that arrives
   * after the run settled is dropped rather than reviving a finished run: the
   * seam removes the entry at settlement and never recreates it.
   */
  private publishProgress(reviewId: ReviewIdType, progress: ReviewerProgress): void {
    if (!this.progressByRun.has(reviewId)) return
    this.progressByRun.set(reviewId, Object.freeze({ ...progress, updatedAt: Date.now() }))
  }

  /** Apply the configured category, severity, and count bounds, then assign identity. */
  private adopt(result: AdversarialReviewerResult, updatedAt: number): StoredReviewComment[] {
    const retained: ReviewFinding[] = result.findings.filter(finding =>
      this.config.categories.includes(finding.category)
      && meetsSeverityThreshold(finding.severity, this.config.minSeverity))
    return retained.slice(0, this.config.maxFindings).map(finding => ({
      ...finding,
      commentId: ReviewCommentId(randomUUID()),
      state: 'open',
      note: null,
      updatedAt,
    }))
  }

  /** Read the runs belonging to the inspected lifecycle, newest first. */
  private currentReviews(sessionId: SessionId, header: SessionHeader): readonly StoredReview[] {
    const row = this.requireTable().get(sessionId)
    return row !== undefined && sameIdentity(row, header) ? row.reviews : EMPTY_REVIEWS
  }

  /** Serialize one read/modify/write of a Session's history behind its prior mutation. */
  private commit(
    sessionId: SessionId,
    header: SessionHeader,
    update: (reviews: readonly StoredReview[]) => readonly StoredReview[],
  ): Promise<void> {
    return this.enqueue(sessionId, () =>
      this.write(sessionId, header, update(this.currentReviews(sessionId, header))))
  }

  /** Write the retained window of a Session's history, newest first. */
  private write(
    sessionId: SessionId,
    header: SessionHeader,
    reviews: readonly StoredReview[],
  ): Promise<void> {
    return this.requireTable().put(sessionId, {
      session: identityOf(header),
      reviews: reviews.slice(0, this.config.retainRuns),
    })
  }

  /**
   * Resolve a live owner directly; otherwise use the storage catalog as the
   * existence authority. An inspection failure for a catalogued Session stays
   * an infrastructure failure rather than being guessed into `session-not-found`.
   */
  private async inspectSession(sessionId: SessionId): Promise<KnownSession> {
    const live = this.ctx.sessions.get(sessionId)
    if (live !== undefined) return success(live.header)
    const snapshots = await this.ctx.sessionPersistence.listSnapshots()
    const snapshot = snapshots.find(candidate => candidate.header.id === sessionId)
    if (snapshot === undefined) {
      const late = this.ctx.sessions.get(sessionId)
      if (late === undefined) return rejected({ code: 'session-not-found', sessionId })
      return success(late.header)
    }
    return success(snapshot.header)
  }

  /** Queue a complete read/compare/write mutation behind this Session's prior mutation. */
  private enqueue<T>(sessionId: SessionId, operation: () => Promise<T>): Promise<T> {
    if (!this.mutationAdmissionOpen) {
      return Promise.reject(new Error('adversarial-review: service is disposing'))
    }
    const previous = this.operationTails.get(sessionId) ?? Promise.resolve()
    const result = previous.then(operation)
    const tail = result.then(() => undefined, () => undefined)
    this.operationTails.set(sessionId, tail)
    return result.finally(() => {
      if (this.operationTails.get(sessionId) === tail) this.operationTails.delete(sessionId)
    })
  }

  /** Resolve the initialized durable table or fail a broken service lifecycle. */
  private requireTable(): KvTable<SessionId, AdversarialReviewRow> {
    if (this.table === undefined) {
      throw new Error('adversarial-review: durable domain is not initialized')
    }
    return this.table
  }
}

export default AdversarialReviewService
