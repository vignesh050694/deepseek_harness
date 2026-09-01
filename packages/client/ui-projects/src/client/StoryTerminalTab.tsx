/**
 * StoryTerminalTab: the commands this run's pipeline itself ran on the sandbox.
 *
 * The phase agents' own shell calls are not here — those live in each phase
 * session's transcript, which the workspace links to. What this shows is the
 * pipeline's own work: the clone, the commit, and the diff read-back.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/StoryTerminalTab
 */

import clsx from 'clsx'
import type { StoryRun } from '@deepseek-ai/dsh-story-run/client'
import css from './StoryWorkspace.module.css'

/** Props of the terminal surface. */
export interface StoryTerminalTabProps {
  /** The run whose commands are shown, absent before one is started. */
  run: StoryRun | undefined
}

/**
 * The terminal tab.
 * @param props - the run to read commands from.
 * @returns the command lines with their exit status.
 */
export function StoryTerminalTab({ run }: StoryTerminalTabProps) {
  const commands = (run?.events ?? []).filter(event => event.kind === 'command' || event.kind === 'error')

  return (
    <div className={css.terminalContainer}>
      <div className={css.terminalTopBar}>
        <span className={css.terminalDotRed} />
        <span className={css.terminalDotYellow} />
        <span className={css.terminalDotGreen} />
        <div className={css.terminalTitleRow}>
          <span className={css.terminalTitle}>
            {run?.sandbox !== undefined && run.sandbox.workdir.length > 0
              ? `${run.sandbox.sandboxName}:${run.sandbox.workdir}`
              : 'sandbox'}
          </span>
          {run?.sandbox !== undefined && run.sandbox.workBranch.length > 0 && (
            <span className={css.sandboxStatus}>{run.sandbox.workBranch}</span>
          )}
        </div>
      </div>

      <div className={css.terminalBody}>
        {commands.length === 0
          ? (
            <div className={css.commandOutput}>
              {run === undefined
                ? 'No run has been started for this story.'
                : 'The pipeline has not run a command on the sandbox yet.'}
            </div>
          )
          : commands.map(event => (
            <div key={event.seq} className={css.terminalStep}>
              <div className={css.commandLine}>
                <span className={css.promptSymbol}>{event.kind === 'error' ? '!' : '$'}</span>
                <span className={clsx(css.commandText, event.kind === 'error' && css.statDel)}>
                  {event.text}
                </span>
              </div>
              {event.exitCode !== undefined && (
                <div className={css.commandOutput}>{`exit ${String(event.exitCode)}`}</div>
              )}
            </div>
          ))}
      </div>
    </div>
  )
}
