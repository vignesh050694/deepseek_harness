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
  StoryReviewKind,
  StoryRun,
} from '@deepseek-ai/dsh-story-run/client'

/**
 * What each reviewer is called here.
 *
 * Spelled out in this bundle rather than imported from the story-run package:
 * the client bundle admits type-only imports across plugins, and a shared
 * constant would be a value. Keyed by {@link StoryReviewKind}, so a reviewer
 * added there fails this file to compile rather than rendering under another
 * reviewer's name.
 */
const REVIEW_NAMES: Readonly<Record<StoryReviewKind, string>> = {
  'code-review': 'Code review',
  adversarial: 'Adversarial review',
  sonarqube: 'SonarQube',
}
import { WorkingStrip } from './WorkingStrip.tsx'
import css from './StoryWorkspace.module.css'

/** Props of the reviews surface. */
export interface StoryReviewsTabProps {
  /** The run whose reviews are shown, absent before one is started. */
  run: StoryRun | undefined
}

/** The heading one review carries. */
function reviewTitle(review: StoryReview): string {
  const name = REVIEW_NAMES[review.kind]
  return `${name} · pass ${String(review.pass)}`
}

/** How one finding was answered, from the pass that followed its review. */
function outcomeOf(
  run: StoryRun,
  review: StoryReview,
  finding: StoryReviewFinding,
): { outcome: StoryFixOutcome; resolved: boolean; accounted: boolean } | undefined {
  // The pass AFTER this review is the one that was given its findings.
  const pass = run.fixes.find(entry => entry.pass === review.pass + 1)
  if (pass === undefined) return undefined
  const fixed = pass.fixed.find(item => item.findingId === finding.id)
  if (fixed !== undefined) return { outcome: fixed, resolved: true, accounted: true }
  const unresolved = pass.unresolved.find(item => item.findingId === finding.id)
  if (unresolved !== undefined) return { outcome: unresolved, resolved: false, accounted: true }
  // '(all)' names no finding: it is what a pass that produced no accounting
  // leaves behind. The pass may well have changed this code — its work is
  // committed either way — so this says nobody reported, not nothing happened.
  const whole = pass.unresolved.find(item => item.findingId === '(all)')
  return whole === undefined ? undefined : { outcome: whole, resolved: false, accounted: false }
}

/**
 * What is happening to a finding no fix pass has answered yet.
 *
 * Three different situations used to read as one line. A finding the agent is
 * editing RIGHT NOW, one queued behind this pass's batch, and one the run gave
 * up on at its pass ceiling are each worth a different sentence — whoever is
 * watching wants to know whether to wait.
 *
 * @param run - the run the finding belongs to.
 * @param finding - the finding with no recorded outcome.
 * @returns the sentence to show under it.
 */
function statusOf(run: StoryRun, finding: StoryReviewFinding): string {
  const active = run.activeFix
  if (active !== undefined && active.findingIds.includes(finding.id)) {
    return '⏳ The coding agent is working on this now.'
  }
  if (run.phase === 'coding' || run.phase === 'reviewing') {
    return active === undefined
      ? '• Queued for the next fix pass.'
      : '• Queued — this pass is holding other findings first.'
  }
  // The run has stopped. Whether it stopped at the ceiling or simply never
  // sent a pass, nothing further is coming for this finding on its own.
  return run.phase === 'done' || run.phase === 'publishing'
    ? '• Left unaddressed when the run finished; run the story again to send it back.'
    : 'Recorded; no fix pass followed this review.'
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
  const inFlight = run.activeFix?.findingIds.length ?? 0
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
              : `${String(total)} finding${total === 1 ? '' : 's'} · ${String(addressed)} addressed`
                + (inFlight === 0 ? '' : ` · ${String(inFlight)} in progress`),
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
                              {statusOf(run, finding)}
                            </p>
                          )
                          : (
                            <div className={clsx(css.fixNote, answer.resolved && css.fixNoteDone)}>
                              <span className={css.fixLabel}>
                                {answer.resolved
                                  ? '✓ Fixed'
                                  : answer.accounted ? '○ Not changed' : '⚠ Not reported'}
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
