/**
 * StoryDiffTab: the change a run actually made, parsed from the `git diff` its
 * sandbox checkout reported.
 * @module @deepseek-ai/dsh-client-ui-projects/StoryDiffTab
 */

import { useMemo, useState } from 'react'
import clsx from 'clsx'
import type { StoryRun } from '@deepseek-ai/dsh-story-run/client'
import { diffTotals, parseUnifiedDiff } from './diff.ts'
import { WorkingStrip } from './WorkingStrip.tsx'
import css from './StoryWorkspace.module.css'

/** Props of the diff surface. */
export interface StoryDiffTabProps {
  /** The run whose diff is shown, absent before one is started. */
  run: StoryRun | undefined
}

/**
 * The diff tab.
 * @param props - the run to read the diff from.
 * @returns the file list and the selected file's lines.
 */
export function StoryDiffTab({ run }: StoryDiffTabProps) {
  const files = useMemo(() => parseUnifiedDiff(run?.diff ?? ''), [run?.diff])
  const totals = useMemo(() => diffTotals(files), [files])
  const [selected, setSelected] = useState(0)

  if (files.length === 0) {
    return (
      <div className={css.tabContent}>
        <WorkingStrip run={run} />
        <div className={css.emptyDiff}>
          {run === undefined
            ? 'This story has no run yet.'
            : run.phase === 'provisioning' || run.phase === 'clarifying' || run.phase === 'planning'
              ? 'No code has been written yet — the run is still ahead of its coding phase.'
              : 'The run has produced no file changes.'}
        </div>
      </div>
    )
  }

  const active = files[Math.min(selected, files.length - 1)]

  return (
    <div className={css.diffContainer}>
      <aside className={css.diffSidebar}>
        <div className={css.diffSidebarHeader}>
          <span className={css.diffFilesCount}>{`${String(files.length)} file(s)`}</span>
          <span className={css.diffStats}>
            <span className={css.statAdd}>{`+${String(totals.additions)}`}</span>
            <span className={css.statDel}>{`-${String(totals.deletions)}`}</span>
          </span>
        </div>
        {run?.sandbox !== undefined && (
          <div className={css.diffRepoLabel}>
            {`${run.sandbox.repositories.map(checkout => checkout.repository).join(', ')} · ${run.sandbox.workBranch}`}
          </div>
        )}
        <ul className={css.diffFileList}>
          {files.map((file, index) => (
            <li key={file.path}>
              <button
                type="button"
                className={clsx(css.diffFileItem, index === selected && css.diffFileItemActive)}
                onClick={() => { setSelected(index) }}
              >
                <span className={css.diffFilePath}>{file.path}</span>
                <span className={css.diffStats}>
                  <span className={css.statAdd}>{`+${String(file.additions)}`}</span>
                  <span className={css.statDel}>{`-${String(file.deletions)}`}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <section className={css.diffViewer}>
        {active !== undefined && (
          <>
            <header className={css.diffViewerHeader}>
              <span className={css.diffViewerPath}>{active.path}</span>
              <span className={css.statusBadge}>{active.status}</span>
            </header>
            <div className={css.diffLinesContainer}>
              {active.lines.map((line, index) => (
                <div
                  // Diff lines have no identity of their own: two identical
                  // context lines in one file are genuinely the same text, so
                  // the position IS the key.
                  key={`${String(index)}-${line.kind}`}
                  className={clsx(
                    css.diffLine,
                    line.kind === 'add' && css.diffLineAdd,
                    line.kind === 'del' && css.diffLineDel,
                  )}
                >
                  <span className={css.lineNumber}>{line.oldLine ?? ''}</span>
                  <span className={css.lineNumber}>{line.newLine ?? ''}</span>
                  <span className={css.linePrefix}>
                    {line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}
                  </span>
                  <span className={css.lineContent}>{line.content}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  )
}
