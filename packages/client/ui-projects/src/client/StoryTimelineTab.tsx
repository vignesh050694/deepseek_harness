/**
 * StoryTimelineTab: where a run is, and every line it recorded getting there.
 * @module @deepseek-ai/dsh-client-ui-projects/StoryTimelineTab
 */

import clsx from 'clsx'
import type { StoryRun, StoryRunPhase } from '@deepseek-ai/dsh-story-run/client'
import css from './StoryWorkspace.module.css'

/** Props of the timeline surface. */
export interface StoryTimelineTabProps {
  /** The run being followed, absent before one is started. */
  run: StoryRun | undefined
}

/** The phases in the order a run passes through them. */
const ORDER: readonly StoryRunPhase[] = [
  'provisioning',
  'clarifying',
  'planning',
  'coding',
  'reviewing',
  'done',
]

/** What each phase is called on this surface. */
const LABELS: Readonly<Record<StoryRunPhase, string>> = {
  provisioning: 'Clone into sandbox',
  clarifying: 'Clarify the requirement',
  planning: 'Plan against the repository',
  coding: 'Write the code',
  reviewing: 'Review and adversarial review',
  done: 'Done',
  failed: 'Stopped',
}

/** How far along a run is, for the phase rail. */
function progressOf(run: StoryRun | undefined): number {
  if (run === undefined) return -1
  if (run.phase === 'failed') {
    const last = run.events.at(-1)?.phase
    return last === undefined ? 0 : ORDER.indexOf(last)
  }
  return ORDER.indexOf(run.phase)
}

/**
 * The timeline tab.
 * @param props - the run to follow.
 * @returns the phase rail and the run's activity log.
 */
export function StoryTimelineTab({ run }: StoryTimelineTabProps) {
  const reached = progressOf(run)

  return (
    <div className={css.tabContent}>
      <div className={css.timelineHeader}>
        <h3 className={css.timelineTitle}>Pipeline</h3>
        <p className={css.timelineSubtitle}>
          {run === undefined
            ? 'No run has been started for this story.'
            : run.sandbox !== undefined && run.sandbox.workdir.length > 0
              ? `${run.sandbox.repository} on ${run.sandbox.sandboxName}:${run.sandbox.workdir}`
              : 'Preparing the sandbox checkout.'}
        </p>
      </div>

      <ul className={css.timelineList}>
        {ORDER.map((phase, index) => (
          <li key={phase} className={css.timelinePhase}>
            <span
              className={clsx(
                css.phaseDot,
                index < reached && css.phaseDotDone,
                index === reached && css.phaseDotActive,
              )}
            />
            <span className={clsx(css.phaseLine, index < reached && css.phaseLineDone)} />
            <span className={css.phaseName}>{LABELS[phase]}</span>
          </li>
        ))}
      </ul>

      {run?.failure !== undefined && (
        <p className={clsx(css.runNotice, css.runFailure)}>
          {`${LABELS[run.failure.phase]} failed — ${run.failure.message}`}
        </p>
      )}

      {run !== undefined && run.events.length > 0 && (
        <section className={css.planSection}>
          <div className={css.planHeader}>
            <h3 className={css.planTitle}>Activity</h3>
          </div>
          <ul className={css.stepList}>
            {[...run.events].reverse().map(event => (
              <li key={event.seq} className={css.stepItem}>
                <span
                  className={clsx(
                    css.stepDot,
                    event.kind === 'phase' && css.stepDotActive,
                    event.kind === 'error' && css.stepDotDone,
                  )}
                />
                <div>
                  <p className={css.stepTitle}>{event.text}</p>
                  <p className={css.stepTime}>
                    {`${LABELS[event.phase]} · ${new Date(event.at).toLocaleTimeString()}`}
                    {event.exitCode === undefined ? '' : ` · exit ${String(event.exitCode)}`}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
