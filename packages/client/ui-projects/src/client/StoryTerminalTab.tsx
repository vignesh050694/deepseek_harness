/**
 * StoryTerminalTab: everything the run has executed on the sandbox, with the
 * output each command produced, newest at the bottom and following the tail as
 * the run works.
 *
 * This is the run's whole command history: the pipeline's own git work AND
 * every `bash` call the phase agents made in the checkout. Showing only the
 * former is what once made a working coding phase look idle.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/StoryTerminalTab
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import type { StoryRun } from '@deepseek-ai/dsh-story-run/client'
import { isWorking } from './phase-view.ts'
import { WorkingStrip } from './WorkingStrip.tsx'
import css from './StoryWorkspace.module.css'

/** Props of the terminal surface. */
export interface StoryTerminalTabProps {
  /** The run whose commands are shown, absent before one is started. */
  run: StoryRun | undefined
}

/**
 * The terminal tab.
 * @param props - the run to read commands from.
 * @returns the command history with its output.
 */
export function StoryTerminalTab({ run }: StoryTerminalTabProps) {
  const entries = (run?.events ?? []).filter(event =>
    event.kind === 'command' || event.kind === 'error' || event.kind === 'note')
  const body = useRef<HTMLDivElement>(null)
  const [pinned, setPinned] = useState(true)

  // Follow the tail, but stop following the moment a reader scrolls up: an
  // auto-scroll that fights the person reading older output is worse than none.
  useLayoutEffect(() => {
    const element = body.current
    if (element === null || !pinned) return
    element.scrollTop = element.scrollHeight
  }, [entries.length, pinned])

  useEffect(() => {
    const element = body.current
    if (element === null) return
    const onScroll = (): void => {
      const distance = element.scrollHeight - element.scrollTop - element.clientHeight
      setPinned(distance < 40)
    }
    element.addEventListener('scroll', onScroll)
    return () => { element.removeEventListener('scroll', onScroll) }
  }, [])

  const live = isWorking(run)

  return (
    <div className={css.tabContent}>
      <WorkingStrip run={run} />

      <div className={css.tmShell}>
        <div className={css.tmBar}>
          <span className={clsx(css.tmDot, css.tmDotRed)} />
          <span className={clsx(css.tmDot, css.tmDotYellow)} />
          <span className={clsx(css.tmDot, css.tmDotGreen)} />
          <span className={css.tmWhere}>
            {run?.sandbox !== undefined && run.sandbox.workdir.length > 0
              ? `${run.sandbox.sandboxName}:${run.sandbox.workdir}`
              : 'sandbox'}
          </span>
          {live && (
            <span className={css.tmLive}>
              <span className={css.tmLiveDot} />
              live
            </span>
          )}
        </div>

        <div className={css.tmBody} ref={body}>
          {entries.length === 0
            ? (
              <div className={css.tmEmpty}>
                {run === undefined
                  ? 'No run has been started for this story.'
                  : 'Nothing has run on the sandbox yet.'}
              </div>
            )
            : entries.map(event => (
              <div key={event.seq} className={css.tmEntry}>
                <div className={css.tmCmd}>
                  <span className={clsx(css.tmPrompt, event.kind === 'error' && css.tmPromptErr)}>
                    {event.kind === 'command' ? '$' : event.kind === 'error' ? '!' : '#'}
                  </span>
                  <span className={css.tmCmdText}>{event.text}</span>
                </div>
                {event.output !== undefined && event.output.length > 0 && (
                  <pre className={css.tmOut}>{event.output}</pre>
                )}
                {event.exitCode !== undefined && event.exitCode !== 0 && (
                  <div className={clsx(css.tmExit, css.tmExitBad)}>
                    {`[exit code: ${String(event.exitCode)}]`}
                  </div>
                )}
                {event.kind === 'command' && event.exitCode === undefined && (
                  <div className={css.tmExit}>
                    <span className={css.tmLiveDot} />
                    {' running…'}
                  </div>
                )}
              </div>
            ))}
          {live && (
            <div className={css.tmCmd}>
              <span className={css.tmPrompt}>$</span>
              <span className={css.tmCaret} />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
