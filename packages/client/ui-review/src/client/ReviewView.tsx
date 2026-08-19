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

/** Actions a reader can record against one finding. */
const FindingActions = memo(function FindingActions({
  comment, reviewId, busy, onDecide, t,
}: {
  comment: ReviewComment
  reviewId: ReviewId
  busy: boolean
  onDecide: (reviewId: ReviewId, commentId: ReviewCommentId, state: ReviewCommentState) => void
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
  comment, reviewId, busy, onDecide, t,
}: {
  comment: ReviewComment
  /** The run this finding belongs to, so a decision always names one. */
  reviewId: ReviewId
  busy: boolean
  onDecide: (reviewId: ReviewId, commentId: ReviewCommentId, state: ReviewCommentState) => void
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
      <div className={css.actions}>
        <FindingActions
          comment={comment}
          reviewId={reviewId}
          busy={busy}
          onDecide={onDecide}
          t={t}
        />
      </div>
    </li>
  )
})

/** The status and verdict line for the selected run. */
const RunHeadline = memo(function RunHeadline({ review, t }: { review: Review; t: T }) {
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
      {review.failure !== null && <div className={css.failure}>{review.failure}</div>}
    </div>
  )
})

/** Main adversarial review dashboard. */
export const ReviewView = memo(function ReviewView({
  sessionId, listReviews, runReview, annotate, t,
}: ConvViewProps & InjectFace<ReviewViewInjected> & PropsLocale<'review'>) {
  const [reviews, setReviews] = useState<readonly Review[]>([])
  const [selectedId, setSelectedId] = useState<ReviewId | null>(null)
  const [running, setRunning] = useState(false)
  const [busyComment, setBusyComment] = useState<ReviewCommentId | null>(null)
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
          setReviews(previous => [result.value, ...previous.filter(r => r.reviewId !== result.value.reviewId)])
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
    setBusyComment(commentId)
    void annotate(sessionId, reviewId, commentId, state, null)
      .then((result) => {
        if (!result.ok) {
          setError(result.code)
          return
        }
        setReviews(previous => previous.map(review => (review.reviewId !== reviewId
          ? review
          : {
            ...review,
            comments: review.comments.map(c => (c.commentId === commentId ? result.value : c)),
          })))
      })
      .finally(() => { setBusyComment(null) })
  }, [sessionId, annotate])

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
                  busy={busyComment === comment.commentId}
                  onDecide={handleDecide}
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
