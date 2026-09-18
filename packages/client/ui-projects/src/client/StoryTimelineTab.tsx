/**
 * StoryTimelineTab: where the run is, as a vertical rail of phases with a
 * progress read-out and, once it exists, the pull request it opened.
 *
 * It carries no activity log. Two views of the same commands is one too many,
 * and the Terminal is the one that can show a command's output; the Timeline
 * answers the narrower question this tab is for — which phase, and how far.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/StoryTimelineTab
 */

import { useEffect, useState } from 'react'
import clsx from 'clsx'
import type { StoryRun } from '@deepseek-ai/dsh-story-run/client'
import {
  PHASE_DETAIL,
  PHASE_NAME,
  PHASE_ORDER,
  humanElapsed,
  isWorking,
  phaseDurations,
  phaseStartedAt,
  reachedIndex,
  runElapsed,
  standingOf,
} from './phase-view.ts'
import { isAwaitingAnswers } from './story-run-controller.ts'
import css from './StoryWorkspace.module.css'

/** Props of the timeline surface. */
export interface StoryTimelineTabProps {
  /** The run being followed, absent before one is started. */
  run: StoryRun | undefined
}

/** The badge the current step carries. */
function badgeFor(run: StoryRun): { text: string; tone: 'active' | 'done' | 'stopped' } {
  if (run.phase === 'failed') return { text: 'stopped', tone: 'stopped' }
  if (run.phase === 'done') return { text: 'complete', tone: 'done' }
  if (isAwaitingAnswers(run)) return { text: 'your turn', tone: 'active' }
  return { text: 'running', tone: 'active' }
}

/**
 * The timeline tab.
 * @param props - the run to follow.
 * @returns the progress head, the pull request, and the phase rail.
 */
export function StoryTimelineTab({ run }: StoryTimelineTabProps) {
  const reached = reachedIndex(run)
  const activeIndex = PHASE_ORDER.findIndex((_, index) => standingOf(index, run) === 'active')
  const complete = PHASE_ORDER.filter((_, index) => standingOf(index, run) === 'done').length
  const working = isWorking(run)
  const startedAt = run === undefined ? 0 : phaseStartedAt(run)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!working) return
    const timer = setInterval(() => { setNow(Date.now()) }, 1000)
    return () => { clearInterval(timer) }
  }, [working])

  const durations = phaseDurations(run, now)
  const total = runElapsed(run, now)
  const pulls = run?.pullRequests ?? []

  return (
    <div className={css.tlWrap}>
      <div className={css.tlTop}>
        <div className={css.tlHeading}>
          <h3 className={css.tlTitle}>Pipeline</h3>
          <p className={css.tlWhere}>
            {run === undefined
              ? "No run yet. Starting one clones this story's repositories into your sandbox."
              : run.sandbox !== undefined && run.sandbox.workdir.length > 0
                ? `${run.sandbox.repositories.map(checkout => checkout.repository).join(', ')} · ${run.sandbox.sandboxName}:${run.sandbox.workdir}`
                : 'Preparing the sandbox checkout.'}
          </p>
        </div>
        <div className={css.tlProgress}>
          <span className={css.tlProgressNum}>{complete}</span>
          <span className={css.tlProgressOf}>{` / ${String(PHASE_ORDER.length)}`}</span>
          <span className={css.tlProgressLabel}>complete</span>
          {run !== undefined && (
            <span className={css.tlProgressTotal}>{`${humanElapsed(total)} total`}</span>
          )}
        </div>
      </div>

      <div className={css.tlBar}>
        <div
          className={css.tlBarFill}
          style={{ width: `${String(Math.round((complete / PHASE_ORDER.length) * 100))}%` }}
        />
      </div>

      {pulls.map(pr => (
        <a
          key={pr.url}
          className={css.tlPr}
          href={pr.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          <span className={css.tlPrMark}>↗</span>
          <span className={css.tlPrText}>
            <span className={css.tlPrTitle}>
              {`Pull request #${String(pr.number)} is open on ${pr.repository}`}
            </span>
            <span className={css.tlPrUrl}>{pr.url}</span>
          </span>
          <span className={css.tlPrGo}>→</span>
        </a>
      ))}

      <ol className={css.tlList}>
        {PHASE_ORDER.map((phase, index) => {
          const standing = standingOf(index, run)
          const active = index === activeIndex && reached >= 0
          return (
            <li key={phase} className={clsx(css.tlStep, standing === 'done' && css.tlStepDone)}>
              <span
                className={clsx(
                  css.tlNode,
                  standing === 'done' && css.tlNodeDone,
                  standing === 'active' && css.tlNodeActive,
                )}
              >
                {standing === 'done' ? '✓' : String(index + 1)}
              </span>
              <div className={clsx(css.tlBody, active && css.tlBodyActive)}>
                <div className={css.tlRow}>
                  <p
                    className={clsx(
                      css.tlName,
                      standing === 'done' && css.tlNameDone,
                      standing === 'pending' && css.tlNamePending,
                    )}
                  >
                    {PHASE_NAME[phase]}
                  </p>
                  {active && run !== undefined && (
                    <span
                      className={clsx(
                        css.tlBadge,
                        badgeFor(run).tone === 'done' && css.tlBadgeDone,
                        badgeFor(run).tone === 'stopped' && css.tlBadgeStopped,
                      )}
                    >
                      {badgeFor(run).text}
                    </span>
                  )}
                  {active && working
                    ? <span className={css.tlElapsed}>{humanElapsed(now - startedAt)}</span>
                    : standing !== 'pending' && phase !== 'done' && durations.has(phase) && (
                      // A dash rather than a number when the log's head was
                      // dropped: this run no longer knows, and saying `0s`
                      // would be a confident wrong answer.
                      <span className={css.tlTook}>
                        {durations.get(phase) === undefined
                          ? '—'
                          : humanElapsed(durations.get(phase) ?? 0)}
                      </span>
                    )}
                </div>
                <p className={clsx(css.tlDesc, standing === 'pending' && css.tlDescPending)}>
                  {PHASE_DETAIL[phase]}
                </p>
              </div>
            </li>
          )
        })}
      </ol>

      {run?.failure !== undefined && (
        <p className={css.tlFailure}>
          {`${PHASE_NAME[run.failure.phase]} failed — ${run.failure.message}`}
        </p>
      )}
    </div>
  )
}
