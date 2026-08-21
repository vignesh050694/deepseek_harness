/**
 * ReviewView: the adversarial review dashboard registered as a conversation
 * view tab. Shows the latest run's status and verdict, its findings ranked most
 * severe first, and the decision the reader recorded against each one.
 *
 * The verdict and the findings are presented as separate facts because they are
 * separate facts: the findings are the evidence, the verdict is the reviewer's
 * conclusion about the work as a whole. A reader who disagrees with a finding
 * records that against the finding; the verdict stays what the reviewer said.
 *
 * A run under way is followed by polling `list`, because a review is not a
 * session event and therefore reaches no push channel the chat already has. The
 * host publishes the reviewer's current activity on the in-progress run, so the
 * panel reports what the reviewer is doing rather than only that it is busy.
 *
 * Uses React state directly — no cordis store registration needed, since the
 * panel's state (which run is selected, which findings are expanded, the
 * in-flight run) does not need to survive remounts or be shared across entries.
 */
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-client-runtime/client'
// Type-only, so the browser bundle still carries no host code: the ids must
// round-trip back to the seam that minted them, and mirroring them as plain
// strings would let the panel pass a finding id where a run id belongs.
import type { ReviewCommentId, ReviewId } from '@deepseek-ai/dsh-adversarial-review/brand'
import type { ReviewKey } from './locales.ts'
import css from './ReviewView.module.css'

export type { ReviewCommentId, ReviewId } from '@deepseek-ai/dsh-adversarial-review/brand'

/** Lifecycle of one run (mirrored from adversarial-review). */
export type ReviewStatus = 'in-progress' | 'completed' | 'failed' | 'timeout'

/** The reviewer's conclusion (mirrored from adversarial-review). */
export type ReviewVerdict = 'pass' | 'changes-requested'

/** How much a finding should block acceptance (mirrored from adversarial-review). */
export type ReviewSeverity = 'blocker' | 'critical' | 'major' | 'minor'

/** What kind of defect a finding reports (mirrored from adversarial-review). */
export type ReviewCategory = 'bug' | 'security' | 'design' | 'test' | 'quality'

/** What the reader decided about a finding (mirrored from adversarial-review). */
export type ReviewCommentState = 'open' | 'acknowledged' | 'fixed' | 'ignored'

/** Which phase a running examination is in (mirrored from adversarial-review). */
export type ReviewProgressStage = 'preparing' | 'thinking' | 'examining'

/** What a running examination is doing now (mirrored from adversarial-review). */
export interface ReviewProgress {
  readonly stage: ReviewProgressStage
  readonly detail: string | null
  readonly filesExamined: number
  readonly updatedAt: number
}

/** One stored finding (mirrored from adversarial-review). */
export interface ReviewComment {
  readonly commentId: ReviewCommentId
  readonly filePath: string
  readonly startLine: number | null
  readonly endLine: number | null
  readonly severity: ReviewSeverity
  readonly category: ReviewCategory
  readonly description: string
  readonly recommendation: string
  readonly state: ReviewCommentState
  readonly note: string | null
  readonly updatedAt: number
}

/** Whole-run totals (mirrored from adversarial-review). */
export interface ReviewSummary {
  readonly total: number
  readonly open: number
  readonly byCategory: Readonly<Record<ReviewCategory, number>>
  readonly bySeverity: Readonly<Record<ReviewSeverity, number>>
}

/** One durable run (mirrored from adversarial-review). */
export interface Review {
  readonly reviewId: ReviewId
  readonly sessionId: SessionId
  readonly messageId: string | null
  readonly status: ReviewStatus
  readonly verdict: ReviewVerdict | null
  readonly startedAt: number
  readonly endedAt: number | null
  readonly reviewer: string
  readonly reviewerModel: string | null
  readonly failure: string | null
  /**
   * What the reviewer is doing now, or null for a run carrying no activity.
   * Optional because this arrives over a JSON boundary: a host that predates
   * live progress omits the field, and an absent field means the same thing as
   * an explicit null rather than crashing the tab.
   */
  readonly progress?: ReviewProgress | null
  readonly comments: readonly ReviewComment[]
  readonly summary: ReviewSummary
}

/**
 * Outcome of one panel operation. A failure carries the seam's own code so the
 * panel can name what went wrong; collapsing every failure into one message
 * would render "no reviewer configured" the same as "nothing changed", which
 * are opposite instructions to the reader.
 */
export type ReviewCallResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: string }

/** Injected business face of the review view. */
export interface ReviewViewInjected {
  /** Read a session's review history, newest run first. */
  listReviews: (sessionId: SessionId) => Promise<ReviewCallResult<readonly Review[]>>
  /** Start a new review of the session's changes and settle with its outcome. */
  runReview: (sessionId: SessionId) => Promise<ReviewCallResult<Review>>
  /**
   * Send one finding to the coding agent that produced the code, as a queued
   * follow-up turn in this session's own conversation.
   */
  fixWithAgent: (sessionId: SessionId, comment: ReviewComment) => Promise<ReviewCallResult<void>>
  /** Record the reader's decision about one finding. */
  annotate: (
    sessionId: SessionId,
    reviewId: ReviewId,
    commentId: ReviewCommentId,
    state: ReviewCommentState,
    note: string | null,
  ) => Promise<ReviewCallResult<ReviewComment>>
}

/** Bound locale reader passed down the tree. */
type T = (key: ReviewKey, params?: Record<string, unknown>) => string

/**
 * The one finding-scoped operation in flight. Held as a pair so the card can
 * disable every action while naming the one it is waiting on.
 */
interface PendingOperation {
  readonly commentId: ReviewCommentId
  readonly action: 'decide' | 'fix'
}

/** Severity badge glyphs, most severe first — the ranking the story specifies. */
const SEVERITY_BADGE: Readonly<Record<ReviewSeverity, string>> = {
  blocker: '🔴',
  critical: '🟠',
  major: '🟡',
  minor: '🔵',
}

/** Category glyphs used by the summary strip. */
const CATEGORY_BADGE: Readonly<Record<ReviewCategory, string>> = {
  bug: '🐛',
  security: '🔒',
  design: '📐',
  test: '🧪',
  quality: '🧹',
}

/**
 * How often the panel re-reads a run under way. This is display cadence, not
 * deployment policy: the read is one small local call, and the interval only
 * bounds how stale the reported activity can look.
 */
const POLL_INTERVAL_MS = 1_500

/** Locale key naming each progress stage. */
const PROGRESS_KEY: Readonly<Record<ReviewProgressStage, ReviewKey>> = {
  preparing: 'review.progress.preparing',
  thinking: 'review.progress.thinking',
  examining: 'review.progress.examining',
}

/** Locale key naming each status. */
const STATUS_KEY: Readonly<Record<ReviewStatus, ReviewKey>> = {
  'in-progress': 'review.status.inProgress',
  completed: 'review.status.completed',
  failed: 'review.status.failed',
  timeout: 'review.status.timeout',
}

/** Locale key naming each reader decision. */
const STATE_KEY: Readonly<Record<ReviewCommentState, ReviewKey>> = {
  open: 'review.state.open',
  acknowledged: 'review.state.acknowledged',
  fixed: 'review.state.fixed',
  ignored: 'review.state.ignored',
}

/** Locale key naming each finding category in the summary strip. */
const CATEGORY_KEY: Readonly<Record<ReviewCategory, ReviewKey>> = {
  bug: 'review.category.bug',
  security: 'review.category.security',
  design: 'review.category.design',
  test: 'review.category.test',
  quality: 'review.category.quality',
}

/** Locale key naming each severity badge. */
const SEVERITY_KEY: Readonly<Record<ReviewSeverity, ReviewKey>> = {
  blocker: 'review.severity.blocker',
  critical: 'review.severity.critical',
  major: 'review.severity.major',
  minor: 'review.severity.minor',
}

/** Locale key explaining each business failure the seam reports. */
const ERROR_KEY: Readonly<Record<string, ReviewKey>> = {
  'no-reviewer': 'review.error.noReviewer',
  'already-running': 'review.error.alreadyRunning',
  'nothing-to-review': 'review.error.nothingToReview',
  'session-not-found': 'review.error.sessionNotFound',
  'no-conversation': 'review.error.noConversation',
}

/**
 * Fold a fresh read into what the panel holds. A run only ever moves from
 * `in-progress` to a settled status, so a run this panel already holds settled
 * wins over an in-progress copy from a read that overlapped the settlement —
 * and with it the reader decisions recorded against that run.
 */
function mergeReviews(held: readonly Review[], fresh: readonly Review[]): readonly Review[] {
  const settled = new Map(held
    .filter(review => review.status !== 'in-progress')
    .map(review => [review.reviewId, review] as const))
  return fresh.map(review => settled.get(review.reviewId) ?? review)
}

/** Replace one finding in the run that owns it, leaving every other run untouched. */
function replaceComment(
  reviews: readonly Review[],
  reviewId: ReviewId,
  updated: ReviewComment,
): readonly Review[] {
  return reviews.map(review => (review.reviewId !== reviewId
    ? review
    : {
      ...review,
      comments: review.comments.map(comment =>
        (comment.commentId === updated.commentId ? updated : comment)),
    }))
}

/** Render one finding's location as the reader should read it. */
function locationOf(comment: ReviewComment, t: T): string {
  if (comment.startLine === null) return `${comment.filePath} · ${t('review.finding.wholeFile')}`
  const range = comment.endLine === null || comment.endLine === comment.startLine
    ? String(comment.startLine)
    : `${comment.startLine}-${comment.endLine}`
  return `${comment.filePath}:${range}`
}

/** The summary strip: one entry per category that actually has findings. */
const SummaryStrip = memo(function SummaryStrip({ summary, t }: { summary: ReviewSummary; t: T }) {
  const entries = (Object.keys(CATEGORY_BADGE) as ReviewCategory[])
    .filter(category => summary.byCategory[category] > 0)
  if (entries.length === 0) return <div className={css.summaryClean}>{t('review.summary.clean')}</div>
  return (
    <div className={css.summary}>
      {entries.map(category => (
        <span key={category} className={css.summaryItem}>
          {CATEGORY_BADGE[category]} {summary.byCategory[category]} {t(CATEGORY_KEY[category])}
        </span>
      ))}
    </div>
  )
})

/** The line reporting what a run still under way is doing. */
const ProgressLine = memo(function ProgressLine({ progress, t }: { progress: ReviewProgress; t: T }) {
  return (
    <div className={css.progress}>
      <span className={css.progressStage}>{t(PROGRESS_KEY[progress.stage])}</span>
      {progress.detail !== null && <code className={css.progressDetail}>{progress.detail}</code>}
      {progress.filesExamined > 0 && (
        <span className={css.progressCount}>
          {t('review.progress.filesExamined', { count: progress.filesExamined })}
        </span>
      )}
    </div>
  )
})

/** Actions a reader can take on one finding. */
const FindingActions = memo(function FindingActions({
  comment, reviewId, busy, fixing, onDecide, onFix, t,
}: {
  comment: ReviewComment
  reviewId: ReviewId
  busy: boolean
  /** Whether the in-flight operation on this finding is its hand-off to the agent. */
  fixing: boolean
  onDecide: (reviewId: ReviewId, commentId: ReviewCommentId, state: ReviewCommentState) => void
  onFix: (reviewId: ReviewId, comment: ReviewComment) => void
  t: T
}) {
  const decide = (state: ReviewCommentState) => () => {
    onDecide(reviewId, comment.commentId, state)
  }
  if (comment.state !== 'open') {
    return (
      <button type="button" className={css.action} disabled={busy} onClick={decide('open')}>
        {t('review.action.reopen')}
      </button>
    )
  }
  return (
    <>
      <button
        type="button"
        className={[css.action, css.actionPrimary].join(' ')}
        disabled={busy}
        onClick={() => { onFix(reviewId, comment) }}
      >
        {fixing ? t('review.action.sending') : t('review.action.fixWithAgent')}
      </button>
      <button type="button" className={css.action} disabled={busy} onClick={decide('acknowledged')}>
        {t('review.action.acknowledge')}
      </button>
      <button type="button" className={css.action} disabled={busy} onClick={decide('fixed')}>
        {t('review.action.fixed')}
      </button>
      <button type="button" className={css.action} disabled={busy} onClick={decide('ignored')}>
        {t('review.action.ignore')}
      </button>
    </>
  )
})

/** One finding card: severity, location, defect, recommendation, and the reader's decision. */
const FindingCard = memo(function FindingCard({
  comment, reviewId, busy, fixing, onDecide, onFix, t,
}: {
  comment: ReviewComment
  /** The run this finding belongs to, so a decision always names one. */
  reviewId: ReviewId
  busy: boolean
  fixing: boolean
  onDecide: (reviewId: ReviewId, commentId: ReviewCommentId, state: ReviewCommentState) => void
  onFix: (reviewId: ReviewId, comment: ReviewComment) => void
  t: T
}) {
  const resolved = comment.state !== 'open'
  return (
    <li className={[css.finding, resolved ? css.findingResolved : ''].filter(Boolean).join(' ')}>
      <div className={css.findingHead}>
        <span className={css.severity}>
          {SEVERITY_BADGE[comment.severity]} {t(SEVERITY_KEY[comment.severity])}
        </span>
        <span className={css.location}>{locationOf(comment, t)}</span>
        {resolved && <span className={css.state}>{t(STATE_KEY[comment.state])}</span>}
      </div>
      <p className={css.description}>{comment.description}</p>
      <p className={css.recommendation}>
        <span className={css.recommendationLabel}>{t('review.finding.recommendation')}:</span>{' '}
        {comment.recommendation}
      </p>
      {comment.note !== null && (
        <p className={css.note}>
          <span className={css.noteLabel}>{t('review.finding.note')}:</span> {comment.note}
        </p>
      )}
      <div className={css.actions}>
        <FindingActions
          comment={comment}
          reviewId={reviewId}
          busy={busy}
          fixing={fixing}
          onDecide={onDecide}
          onFix={onFix}
          t={t}
        />
      </div>
    </li>
  )
})

/** The status and verdict line for the selected run. */
const RunHeadline = memo(function RunHeadline({ review, t }: { review: Review; t: T }) {
  const progress = review.progress ?? null
  return (
    <div className={css.headline}>
      <div className={css.statusRow}>
        <span className={css.label}>{t('review.status.label')}:</span>{' '}
        <span className={css.status}>{t(STATUS_KEY[review.status])}</span>
      </div>
      {review.verdict !== null && (
        <div className={css.verdictRow}>
          <span className={css.label}>{t('review.verdict.label')}:</span>{' '}
          <span
            className={[
              css.verdict,
              review.verdict === 'pass' ? css.verdictPass : css.verdictChanges,
            ].join(' ')}
          >
            {review.verdict === 'pass'
              ? `✅ ${t('review.verdict.pass')}`
              : `❌ ${t('review.verdict.changesRequested')}`}
          </span>
        </div>
      )}
      {progress !== null && <ProgressLine progress={progress} t={t} />}
      {review.failure !== null && <div className={css.failure}>{review.failure}</div>}
    </div>
  )
})

/** Main adversarial review dashboard. */
export const ReviewView = memo(function ReviewView({
  sessionId, listReviews, runReview, fixWithAgent, annotate, t,
}: ConvViewProps & InjectFace<ReviewViewInjected> & PropsLocale<'review'>) {
  const [reviews, setReviews] = useState<readonly Review[]>([])
  const [selectedId, setSelectedId] = useState<ReviewId | null>(null)
  const [running, setRunning] = useState(false)
  const [pending, setPending] = useState<PendingOperation | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setReviews([])
    setSelectedId(null)
    setError(null)
    void listReviews(sessionId).then((result) => {
      if (!live) return
      if (result.ok) setReviews(result.value)
      else setError(result.code)
    })
    return () => { live = false }
  }, [sessionId, listReviews])

  // A run this panel started is followed until it settles, and so is one another
  // surface started: `running` covers the window before the first read observes
  // our own run, and the in-progress status covers every run after that.
  const following = running || reviews.some(review => review.status === 'in-progress')

  useEffect(() => {
    if (!following) return undefined
    let live = true
    const read = (): void => {
      void listReviews(sessionId).then((result) => {
        if (!live || !result.ok) return
        setReviews(previous => mergeReviews(previous, result.value))
      })
    }
    read()
    const timer = setInterval(read, POLL_INTERVAL_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [following, sessionId, listReviews])

  const selected = useMemo(
    () => reviews.find(review => review.reviewId === selectedId) ?? reviews[0],
    [reviews, selectedId],
  )

  const handleRun = useCallback(() => {
    setRunning(true)
    setError(null)
    void runReview(sessionId)
      .then((result) => {
        if (result.ok) {
          setReviews(previous =>
            [result.value, ...previous.filter(held => held.reviewId !== result.value.reviewId)])
          setSelectedId(result.value.reviewId)
        } else {
          setError(result.code)
        }
      })
      .finally(() => { setRunning(false) })
  }, [sessionId, runReview])

  const handleDecide = useCallback((
    reviewId: ReviewId,
    commentId: ReviewCommentId,
    state: ReviewCommentState,
  ) => {
    setPending({ commentId, action: 'decide' })
    void annotate(sessionId, reviewId, commentId, state, null)
      .then((result) => {
        if (!result.ok) {
          setError(result.code)
          return
        }
        setReviews(previous => replaceComment(previous, reviewId, result.value))
      })
      .finally(() => { setPending(null) })
  }, [sessionId, annotate])

  const handleFix = useCallback((reviewId: ReviewId, comment: ReviewComment) => {
    setPending({ commentId: comment.commentId, action: 'fix' })
    setError(null)
    void fixWithAgent(sessionId, comment)
      .then(async (sent) => {
        if (!sent.ok) {
          setError(sent.code)
          return
        }
        // The prompt is queued, not answered: acknowledging records that the
        // reader acted on the finding, which is all that is known yet. Whether
        // it is fixed is the agent's answer to give, and the reader's to accept.
        const recorded = await annotate(
          sessionId,
          reviewId,
          comment.commentId,
          'acknowledged',
          t('review.sentToAgent'),
        )
        if (!recorded.ok) {
          setError(recorded.code)
          return
        }
        setReviews(previous => replaceComment(previous, reviewId, recorded.value))
      })
      .finally(() => { setPending(null) })
  }, [sessionId, fixWithAgent, annotate, t])

  const completed = reviews.filter(review => review.status === 'completed').length

  return (
    <div className={css.container}>
      <div className={css.header}>
        <span className={css.headerIcon}>🔍</span>
        <span className={css.headerTitle}>{t('review.title')}</span>
        <button type="button" className={css.runButton} disabled={running} onClick={handleRun}>
          {running ? t('review.running') : t('review.run')}
        </button>
      </div>

      {error !== null && (
        <div className={css.error}>{t(ERROR_KEY[error] ?? 'review.error.generic')}</div>
      )}

      {selected === undefined
        ? (
          <div className={css.empty}>
            {running ? t('review.status.inProgress') : t('review.empty')}
          </div>
        )
        : (
          <div className={css.body}>
            <RunHeadline review={selected} t={t} />
            {selected.status === 'completed' && (
              <div className={css.section}>
                <span className={css.label}>{t('review.summary.label')}:</span>
                <SummaryStrip summary={selected.summary} t={t} />
              </div>
            )}
            <ul className={css.findings}>
              {selected.comments.map(comment => (
                <FindingCard
                  key={comment.commentId}
                  comment={comment}
                  reviewId={selected.reviewId}
                  busy={pending?.commentId === comment.commentId}
                  fixing={pending?.commentId === comment.commentId && pending.action === 'fix'}
                  onDecide={handleDecide}
                  onFix={handleFix}
                  t={t}
                />
              ))}
            </ul>
            {completed > 0 && (
              <div className={css.history}>
                📊 {t('review.history.label')}: {t('review.history.count', { count: completed })}
              </div>
            )}
          </div>
        )}
    </div>
  )
})
