/**
 * StoryReviewsTab: what each review found, and what the fix pass that followed
 * it did about each finding.
 *
 * A finding and its outcome are shown together because separately neither is
 * actionable: a list of defects with no resolution reads as unfinished work,
 * and a list of fixes with no defects reads as unexplained churn. The outcome
 * is the coding agent's own account, never inferred from a later review being
 * silent about it.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/StoryReviewsTab
 */

import clsx from 'clsx'
import type {
  StoryFixOutcome,
  StoryReview,
  StoryReviewFinding,
  StoryRun,
} from '@deepseek-ai/dsh-story-run/client'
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

/** How one finding was answered, from the pass that followed its review. */
function outcomeOf(
  run: StoryRun,
  review: StoryReview,
  finding: StoryReviewFinding,
): { outcome: StoryFixOutcome; resolved: boolean } | undefined {
  // The pass AFTER this review is the one that was given its findings.
  const pass = run.fixes.find(entry => entry.pass === review.pass + 1)
  if (pass === undefined) return undefined
  const fixed = pass.fixed.find(item => item.findingId === finding.id)
  if (fixed !== undefined) return { outcome: fixed, resolved: true }
  const unresolved = pass.unresolved.find(item =>
    item.findingId === finding.id || item.findingId === '(all)')
  return unresolved === undefined ? undefined : { outcome: unresolved, resolved: false }
}

/**
 * The reviews tab.
 * @param props - the run to read the reviews from.
 * @returns one card per completed review pass, each finding with its outcome.
 */
export function StoryReviewsTab({ run }: StoryReviewsTabProps) {
  const reviews = run?.reviews ?? []

  if (run === undefined || reviews.length === 0) {
    return (
      <div className={css.tabContent}>
        <WorkingStrip run={run} />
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

  const total = reviews.flatMap(review => review.findings).length
  const addressed = run.fixes.flatMap(pass => pass.fixed).length
  const incomplete = reviews.filter(review => review.incomplete !== undefined).length

  return (
    <div className={css.tabContent}>
      <WorkingStrip run={run} />

      <div className={css.plStepsHead}>
        <h3 className={css.plStepsTitle}>Reviews</h3>
        <span className={css.plStepsCount}>
          {[
            total === 0
              ? 'nothing found'
              : `${String(total)} finding${total === 1 ? '' : 's'} · ${String(addressed)} addressed`,
            // Counted separately from findings: a review that did not run
            // found nothing BECAUSE it never looked, and a header that folds
            // the two together would report an unreviewed change as a clean one.
            ...incomplete === 0
              ? []
              : [`${String(incomplete)} review${incomplete === 1 ? '' : 's'} did not complete`],
          ].join(' · ')}
        </span>
      </div>

      {reviews.map(review => (
        <section key={`${review.kind}-${String(review.pass)}`} className={css.phaseCard}>
          <div className={css.phaseCardHeader}>
            <span className={css.phaseName}>{reviewTitle(review)}</span>
            <span
              className={clsx(
                css.phaseStatusBadge,
                review.incomplete !== undefined
                  ? css.badgeModified
                  : review.verdict === 'approved' ? css.badgeDone : css.badgeActive,
              )}
            >
              {review.incomplete !== undefined
                ? 'did not complete'
                : review.verdict === 'approved' ? 'approved' : 'changes requested'}
            </span>
          </div>

          {/* A review that never reached a verdict carries no findings, and so
              lands in the same branch as one that found nothing — but it says
              why in its own words instead. Rendering it as "nothing found"
              would present an unreviewed change as a clean one. */}
          {review.findings.length === 0
            ? (
              <p className={review.incomplete === undefined ? css.sectionText : css.reviewIncomplete}>
                {review.incomplete ?? 'Nothing found.'}
              </p>
            )
            : (
              <ul className={css.checklist}>
                {review.findings.map((finding) => {
                  const answer = outcomeOf(run, review, finding)
                  return (
                    <li key={finding.id} className={css.checkItem}>
                      <span
                        className={clsx(
                          css.checkBadge,
                          finding.severity === 'blocker'
                            ? css.badgeModified
                            : finding.severity === 'major' ? css.badgeActive : css.badgeAdded,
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

                        {answer === undefined
                          ? (
                            <p className={css.fixPending}>
                              {run.phase === 'coding'
                                ? 'A fix pass is working on this now.'
                                : 'Recorded; no fix pass followed this review.'}
                            </p>
                          )
                          : (
                            <div className={clsx(css.fixNote, answer.resolved && css.fixNoteDone)}>
                              <span className={css.fixLabel}>
                                {answer.resolved ? '✓ Fixed' : '○ Not changed'}
                              </span>
                              <span className={css.fixText}>{answer.outcome.note}</span>
                            </div>
                          )}
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
        </section>
      ))}
    </div>
  )
}
