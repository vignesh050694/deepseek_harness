/**
 * StoryTimelineTab: the pipeline as a vertical rail — one node per phase, a
 * connector that fills in as the run advances, and the run's own activity
 * beneath it.
 *
 * Vertical rather than horizontal because the phase names are sentences and
 * the list grows downward with the activity feed under it; a row of five
 * columns would truncate every label.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/StoryTimelineTab
 */

import clsx from 'clsx'
import type { StoryRun } from '@deepseek-ai/dsh-story-run/client'
import { PHASE_DETAIL, PHASE_NAME, PHASE_ORDER, standingOf } from './phase-view.ts'
import { isAwaitingAnswers } from './story-run-controller.ts'
import { WorkingStrip } from './WorkingStrip.tsx'
import css from './StoryWorkspace.module.css'

/** Props of the timeline surface. */
export interface StoryTimelineTabProps {
  /** The run being followed, absent before one is started. */
  run: StoryRun | undefined
}

/** The badge one active step carries, when it has something to say. */
function badgeFor(run: StoryRun): { text: string; tone: 'active' | 'done' | 'stopped' } | undefined {
  if (run.phase === 'failed') return { text: 'stopped', tone: 'stopped' }
  if (run.phase === 'done') return { text: 'complete', tone: 'done' }
  if (isAwaitingAnswers(run)) return { text: 'your turn', tone: 'active' }
  return { text: 'running', tone: 'active' }
}

/**
 * The timeline tab.
 * @param props - the run to follow.
 * @returns the phase rail and the activity feed.
 */
export function StoryTimelineTab({ run }: StoryTimelineTabProps) {
  const badge = run === undefined ? undefined : badgeFor(run)
  const activeIndex = PHASE_ORDER.findIndex((_, index) => standingOf(index, run) === 'active')

  return (
    <div className={css.tlWrap}>
      <WorkingStrip run={run} />

      <header className={css.tlHead}>
        <h3 className={css.tlTitle}>Pipeline</h3>
        <p className={css.tlSub}>
          {run === undefined
            ? 'No run yet. Starting one clones the repository into your sandbox, then the agent reads the '
              + 'requirement and asks what it needs before planning.'
            : run.sandbox !== undefined && run.sandbox.workdir.length > 0
              ? `${run.sandbox.repository} on ${run.sandbox.sandboxName}:${run.sandbox.workdir}`
              : 'Preparing the sandbox checkout.'}
        </p>
      </header>

      <ol className={css.tlList}>
        {PHASE_ORDER.map((phase, index) => {
          const standing = standingOf(index, run)
          return (
            <li
              key={phase}
              className={clsx(css.tlStep, standing === 'done' && css.tlStepDone)}
            >
              <span
                className={clsx(
                  css.tlNode,
                  standing === 'done' && css.tlNodeDone,
                  standing === 'active' && css.tlNodeActive,
                )}
              >
                {standing === 'done' ? '✓' : String(index + 1)}
              </span>
              <div className={css.tlBody}>
                <p className={clsx(css.tlName, standing === 'pending' && css.tlNamePending)}>
                  {PHASE_NAME[phase]}
                  {index === activeIndex && badge !== undefined && (
                    <span
                      className={clsx(
                        css.tlBadge,
                        badge.tone === 'done' && css.tlBadgeDone,
                        badge.tone === 'stopped' && css.tlBadgeStopped,
                      )}
                    >
                      {badge.text}
                    </span>
                  )}
                </p>
                <p className={css.tlDesc}>{PHASE_DETAIL[phase]}</p>
              </div>
            </li>
          )
        })}
      </ol>

      {run?.failure !== undefined && (
        <p className={clsx(css.runNotice, css.runFailure)}>
          {`${PHASE_NAME[run.failure.phase]} failed — ${run.failure.message}`}
        </p>
      )}

      {run !== undefined && run.events.length > 0 && (
        <>
          <div className={css.feedHead}>
            <h3 className={css.feedTitle}>Activity</h3>
            <span className={css.feedCount}>{`${String(run.events.length)} entries`}</span>
          </div>
          <ul className={css.feedList}>
            {[...run.events].reverse().map(event => (
              <li
                key={event.seq}
                className={clsx(
                  css.feedItem,
                  event.kind === 'error' && css.feedItemError,
                  event.kind === 'phase' && css.feedItemPhase,
                )}
              >
                <span className={css.feedTime}>
                  {new Date(event.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </span>
                <div>
                  <p className={css.feedText}>{event.text}</p>
                  <p className={css.feedMeta}>
                    {PHASE_NAME[event.phase]}
                    {event.exitCode === undefined ? '' : ` · exit ${String(event.exitCode)}`}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
