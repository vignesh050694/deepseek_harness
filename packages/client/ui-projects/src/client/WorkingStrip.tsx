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
}

/**
 * The live-work strip, or nothing when no phase is in flight.
 *
 * It names the phase the run is actually in, never the tab it is rendered in.
 * A per-tab label was worse than no label: the Reviews tab announced
 * "Reviewing the change" while the run was still coding, which is not a
 * cosmetic slip but a false statement about what the machine is doing.
 * @param props - the run to report on.
 * @returns the strip, or null when the run is at rest.
 */
export function WorkingStrip({ run }: WorkingStripProps) {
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
      <span className={css.workingLabel}>{PHASE_NAME[run.phase]}</span>
      <span>— running now</span>
      <span className={css.workingElapsed}>{humanElapsed(now - startedAt)}</span>
    </div>
  )
}
