/**
 * StoryPreviewTab: the run's checkout actually running, in a frame.
 *
 * Everything else in this workspace shows what the pipeline decided — a plan,
 * a diff, a review. This shows the result behaving, which is the only evidence
 * that settles whether a screen is right. It never claims more than it knows:
 * a preview that failed shows the command's own log rather than a shrug, and
 * the frame appears only once the host reports the tunnel open.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/StoryPreviewTab
 */

import { useEffect, useState } from 'react'
import clsx from 'clsx'
import type { StoryRun } from '@deepseek-ai/dsh-story-run/client'
import type { DetectedPreviewCommand, StoryPreview } from '@deepseek-ai/dsh-story-preview/client'
import type { StoryPreviewActionResult } from './slots.ts'
import css from './StoryPreviewTab.module.css'

/** Props of the preview surface. */
export interface StoryPreviewTabProps {
  /** The run whose checkout is previewed, absent before one is started. */
  run: StoryRun | undefined
  /** The current session, absent when none was ever started for this run. */
  preview: StoryPreview | undefined
  /** What the host would run if asked now, absent when it found nothing runnable. */
  proposal: DetectedPreviewCommand | undefined
  /** Whether a start or stop is in flight. */
  busy: boolean
  /** Starts a preview; an empty command lets the host decide. */
  onStart: (command: string) => Promise<StoryPreviewActionResult>
  /** Stops the running preview. */
  onStop: () => Promise<StoryPreviewActionResult>
}

/** What each state is called, from the reader's point of view. */
const STATE_LABELS: Readonly<Record<StoryPreview['state'], string>> = {
  starting: 'starting',
  ready: 'running',
  stopped: 'stopped',
  failed: 'failed',
}

/**
 * The preview tab.
 * @param props - the run, its session, and the two actions an operator owns.
 * @returns the control strip, and the running app or the reason there is none.
 */
export function StoryPreviewTab({
  run,
  preview,
  proposal,
  busy,
  onStart,
  onStop,
}: StoryPreviewTabProps) {
  const [command, setCommand] = useState('')
  const [error, setError] = useState<string | null>(null)
  // Remounts the frame on demand: a dev server that recompiled serves new
  // bytes at the same URL, and a reader needs a way to ask for them without
  // restarting the preview.
  const [reloads, setReloads] = useState(0)

  // Seed the box from whatever the host proposes, but never overwrite what the
  // operator has typed: their text is the correction, and losing it to a poll
  // that arrived a moment later would be maddening.
  //
  // The TEMPLATE, not the command that ran. They differ by one substitution and
  // it is the one that matters: offering the rendered text hands `--port 5177`
  // back to a host that had written `--port {{port}}`, and a command naming a
  // hard port can no longer be moved off that port when something else holds
  // it. Sessions recorded before the template was kept fall back to it.
  useEffect(() => {
    if (command.length > 0) return
    setCommand(preview?.template ?? preview?.command ?? proposal?.command ?? '')
  }, [preview?.template, preview?.command, proposal?.command, command.length])

  const live = preview !== undefined && (preview.state === 'starting' || preview.state === 'ready')

  const act = async (operation: () => Promise<StoryPreviewActionResult>): Promise<void> => {
    setError(null)
    const result = await operation()
    if (!result.ok) setError(result.error.message)
  }

  if (run?.sandbox === undefined) {
    return (
      <div className={css.tab}>
        <div className={css.empty}>
          {run === undefined
            ? 'No run has been started for this story. A preview runs the checkout a run creates.'
            : 'This run has no checkout yet — a preview needs the repository on the sandbox.'}
        </div>
      </div>
    )
  }

  return (
    <div className={css.tab}>
      <div className={css.bar}>
        <span className={clsx(css.state, css[`state_${preview?.state ?? 'none'}`])}>
          {preview === undefined ? 'no preview' : STATE_LABELS[preview.state]}
        </span>

        <input
          className={css.command}
          value={command}
          onChange={(event) => { setCommand(event.target.value) }}
          placeholder={proposal?.command ?? 'command to run in the checkout'}
          spellCheck={false}
          disabled={busy || live}
          aria-label="Preview command"
        />

        {live
          ? (
            <button
              type="button"
              className={clsx(css.btn, css.btnStop)}
              onClick={() => { void act(onStop) }}
              disabled={busy}
            >
              {busy ? 'Stopping…' : 'Stop'}
            </button>
          )
          : (
            <button
              type="button"
              className={clsx(css.btn, css.btnStart)}
              onClick={() => { void act(() => onStart(command)) }}
              disabled={busy}
            >
              {busy ? 'Starting…' : 'Start preview'}
            </button>
          )}

        {preview?.state === 'ready' && preview.url !== undefined && (
          <>
            <button
              type="button"
              className={css.btn}
              onClick={() => { setReloads(count => count + 1) }}
              disabled={busy}
            >
              Reload
            </button>
            <a className={css.open} href={preview.url} target="_blank" rel="noopener noreferrer">
              {`Open ${preview.url} ↗`}
            </a>
          </>
        )}
      </div>

      {proposal !== undefined && preview === undefined && (
        <div className={clsx(css.note, proposal.confidence === 'low' && css.noteWarn)}>
          {proposal.confidence === 'low'
            ? `Detected from ${proposal.evidence}, but the port is a guess — check the command before starting.`
            : `Detected from ${proposal.evidence}.`}
        </div>
      )}

      {error !== null && <div className={clsx(css.note, css.noteError)}>{error}</div>}

      {preview?.state === 'failed' && (
        <div className={clsx(css.note, css.noteError)}>
          {preview.failure ?? 'The preview did not start.'}
        </div>
      )}

      {preview?.state === 'ready' && preview.url !== undefined
        ? (
          <iframe
            key={`${preview.id}-${String(reloads)}`}
            className={css.frame}
            src={preview.url}
            title="Story preview"
            // The frame runs code from the run's own branch, which no review
            // has necessarily passed yet. Same-origin is withheld so it cannot
            // reach this page's storage or session; scripts and forms are
            // allowed because a dev server that cannot run its own scripts
            // shows nothing worth looking at.
            sandbox="allow-scripts allow-forms allow-popups allow-modals"
          />
        )
        : (
          <div className={css.body}>
            {preview?.log !== undefined && preview.log.length > 0
              ? <pre className={css.log}>{preview.log}</pre>
              : (
                <div className={css.empty}>
                  {preview?.state === 'starting'
                    ? 'Waiting for the dev server to accept a connection…'
                    : proposal === undefined && preview === undefined
                      ? 'Nothing in this checkout names a way to run it. Type a command to preview it.'
                      : 'Start the preview to see this branch running.'}
                </div>
              )}
          </div>
        )}
    </div>
  )
}
