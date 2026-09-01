/**
 * The strip every tab shows while the host is advancing a run.
 *
 * One component rather than six copies: "is it actually doing something?" is
 * the question a reader asks in whichever tab they happen to be on, and it has
 * to be answered the same way in all of them.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/WorkingStrip
 */

import { useEffect, useState } from 'react'
import type { StoryRun } from '@deepseek-ai/dsh-story-run/client'
import { PHASE_NAME, humanElapsed, isWorking, phaseStartedAt } from './phase-view.ts'
import css from './StoryWorkspace.module.css'

/** Props of the working strip. */
export interface WorkingStripProps {
  /** The run being watched, absent before one is started. */
  run: StoryRun | undefined
  /** What this tab says the phase is doing, when it wants to be specific. */
  label?: string
}

/**
 * The live-work strip, or nothing when no phase is in flight.
 * @param props - the run and an optional tab-specific label.
 * @returns the strip, or null when the run is at rest.
 */
export function WorkingStrip({ run, label }: WorkingStripProps) {
  const working = isWorking(run)
  const startedAt = run === undefined ? 0 : phaseStartedAt(run)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!working) return
    // A ticking clock is the cheapest honest proof of life: it keeps moving
    // between polls, so a reader never mistakes a slow phase for a dead one.
    const timer = setInterval(() => { setNow(Date.now()) }, 1000)
    return () => { clearInterval(timer) }
  }, [working])

  if (!working || run === undefined) return null

  return (
    <div className={css.workingStrip}>
      <span className={css.workingDot} />
      <span className={css.workingLabel}>{label ?? PHASE_NAME[run.phase]}</span>
      <span>— running now</span>
      <span className={css.workingElapsed}>{humanElapsed(now - startedAt)}</span>
    </div>
  )
}
