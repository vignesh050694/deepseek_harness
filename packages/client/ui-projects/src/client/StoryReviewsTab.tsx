/**
 * StoryReviewsTab: what the correctness review and the adversarial review
 * found, pass by pass.
 * @module @deepseek-ai/dsh-client-ui-projects/StoryReviewsTab
 */

import clsx from 'clsx'
import type { StoryReview, StoryRun } from '@deepseek-ai/dsh-story-run/client'
import { WorkingStrip } from './WorkingStrip.tsx'
import css from './StoryWorkspace.module.css'

/** Props of the reviews surface. */
export interface StoryReviewsTabProps {
  /** The run whose reviews are shown, absent before one is started. */
  run: StoryRun | undefined
}

/** The heading one review carries. */
function reviewTitle(review: StoryReview): string {
  const name = review.kind === 'adversarial' ? 'Adversarial review' : 'Code review'
  return `${name} · pass ${String(review.pass)}`
}

/**
 * The reviews tab.
 * @param props - the run to read the reviews from.
 * @returns one card per completed review pass.
 */
export function StoryReviewsTab({ run }: StoryReviewsTabProps) {
  const reviews = run?.reviews ?? []

  if (reviews.length === 0) {
    return (
      <div className={css.tabContent}>
        <WorkingStrip run={run} label="Reviewing the change" />
        <p className={css.sectionText}>
          {run === undefined
            ? 'This story has no run yet.'
            : run.phase === 'reviewing'
              ? 'The reviewers are reading the change.'
              : 'No review has completed yet.'}
        </p>
      </div>
    )
  }

  return (
    <div className={css.tabContent}>
      <WorkingStrip run={run} label="Reviewing the change" />
      {reviews.map(review => (
        <section key={`${review.kind}-${String(review.pass)}`} className={css.phaseCard}>
          <div className={css.phaseCardHeader}>
            <span className={css.phaseName}>{reviewTitle(review)}</span>
            <span
              className={clsx(
                css.phaseStatusBadge,
                review.verdict === 'approved' ? css.badgeDone : css.badgeActive,
              )}
            >
              {review.verdict === 'approved' ? 'approved' : 'changes requested'}
            </span>
          </div>

          {review.findings.length === 0
            ? <p className={css.sectionText}>Nothing found.</p>
            : (
              <ul className={css.checklist}>
                {review.findings.map(finding => (
                  <li key={finding.id} className={css.checkItem}>
                    <span
                      className={clsx(
                        css.checkBadge,
                        finding.severity === 'blocker' ? css.badgeModified : css.badgeAdded,
                      )}
                    >
                      {finding.severity}
                    </span>
                    <div>
                      <p className={css.stepTitle}>{finding.summary}</p>
                      {finding.file !== undefined && (
                        <p className={css.stepTime}>
                          {finding.line === undefined
                            ? finding.file
                            : `${finding.file}:${String(finding.line)}`}
                        </p>
                      )}
                      <p className={css.checkDesc}>{finding.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
        </section>
      ))}
    </div>
  )
}
