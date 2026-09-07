/**
 * StoryDiffTab: the change a run actually made.
 *
 * Two sources, deliberately. The file LIST comes from the run's inventory,
 * which is complete; the LINES come from the stored `git diff`, which is capped
 * so that neither a reviewer nor a model is handed megabytes. Reading both from
 * the diff, as this once did, meant a change whose text outgrew the cap was
 * shown as a change to however many files happened to fit — a seventy-four file
 * pull request rendered as eight, with nothing to say so.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/StoryDiffTab
 */

import { useMemo, useState } from 'react'
import clsx from 'clsx'
import type { StoryRun } from '@deepseek-ai/dsh-story-run/client'
import type { DiffLine } from './diff.ts'
import { diffTruncation, parseUnifiedDiff } from './diff.ts'
import { WorkingStrip } from './WorkingStrip.tsx'
import css from './StoryWorkspace.module.css'

/** Props of the diff surface. */
export interface StoryDiffTabProps {
  /** The run whose diff is shown, absent before one is started. */
  run: StoryRun | undefined
}

/** One row of the file list: what changed, and its lines when they were kept. */
interface DiffRow {
  /** Repository-relative path. */
  readonly path: string
  /** What happened to the file as a whole. */
  readonly status: 'added' | 'modified' | 'deleted'
  /** Added line count. */
  readonly additions: number
  /** Deleted line count. */
  readonly deletions: number
  /** Whether git reported the change as binary. */
  readonly binary: boolean
  /** The file's lines, absent when its content is not in the stored diff. */
  readonly lines?: readonly DiffLine[]
}

/**
 * Say why a file that certainly changed has no lines to show.
 *
 * A row with nothing under it invites the reading that nothing happened, which
 * is the failure this whole surface exists to avoid — so each of the three ways
 * content goes missing says which one it was.
 *
 * @param row - the file being opened.
 * @param truncatedAt - the byte ceiling the diff was cut at, when it was.
 * @returns the sentence to show in place of the lines.
 */
function omissionReason(row: DiffRow, truncatedAt: number | undefined): string {
  if (row.binary) return 'Binary file — git reports no line-level change for it.'
  if (truncatedAt !== undefined) {
    return `This file changed, but its content fell past the ${String(Math.round(truncatedAt / 1024))} KB `
      + 'the stored diff keeps. The pull request has it in full.'
  }
  return 'This file changed, but its content is not kept in the stored diff. '
    + 'Generated lockfiles are left out so the rest of the change stays readable.'
}

/**
 * The diff tab.
 * @param props - the run to read the diff from.
 * @returns the file list and the selected file's lines.
 */
export function StoryDiffTab({ run }: StoryDiffTabProps) {
  const parsed = useMemo(() => parseUnifiedDiff(run?.diff ?? ''), [run?.diff])
  // Read from the raw text rather than from the parsed files, which cannot know
  // what was never in them.
  const truncatedAt = useMemo(() => diffTruncation(run?.diff ?? ''), [run?.diff])

  const files = useMemo<readonly DiffRow[]>(() => {
    const inventory = run?.diffFiles
    // A run recorded before the inventory existed has only its diff, and the
    // old behaviour is the best that can be done for it.
    if (inventory === undefined || inventory.length === 0) return parsed.map(file => ({ ...file, binary: false }))
    const lines = new Map(parsed.map(file => [file.path, file.lines]))
    return inventory.map((entry) => {
      // Read once and narrowed here: under exactOptionalPropertyTypes a
      // `has`-guarded `get` is still `T | undefined` to the compiler, and
      // spreading that would declare the property present but possibly absent.
      const kept = lines.get(entry.path)
      return {
        path: entry.path,
        status: entry.status,
        additions: entry.additions,
        deletions: entry.deletions,
        binary: entry.binary,
        ...kept === undefined ? {} : { lines: kept },
      }
    })
  }, [parsed, run?.diffFiles])

  // Counted off the inventory, so the header describes the change rather than
  // the part of it that fitted.
  const totals = useMemo(
    () => files.reduce(
      (sum, file) => ({ additions: sum.additions + file.additions, deletions: sum.deletions + file.deletions }),
      { additions: 0, deletions: 0 },
    ),
    [files],
  )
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
        {truncatedAt !== undefined && (
          <div className={css.diffTruncated}>
            {`Every changed file is listed, but only the first ${String(Math.round(truncatedAt / 1024))} KB `
              + 'of content is kept — files past that open without their lines. The pull request has them in full.'}
          </div>
        )}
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
                  {file.binary
                    ? <span className={css.diffFilesCount}>bin</span>
                    : (
                      <>
                        <span className={css.statAdd}>{`+${String(file.additions)}`}</span>
                        <span className={css.statDel}>{`-${String(file.deletions)}`}</span>
                      </>
                    )}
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
            {active.lines === undefined
              ? <div className={css.emptyDiff}>{omissionReason(active, truncatedAt)}</div>
              : (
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
              )}
          </>
        )}
      </section>
    </div>
  )
}
