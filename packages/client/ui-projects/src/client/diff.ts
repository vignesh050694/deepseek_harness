/**
 * Unified-diff parsing for the Diff tab.
 *
 * The text comes from `git diff` run in the run's sandbox checkout, so this is
 * a reader of real output rather than a generator: an unrecognized line is
 * carried through as context instead of being dropped, and a diff that names no
 * file at all yields no files rather than an invented one.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/diff
 */

/** How one line of a hunk relates to the two sides. */
export type DiffLineKind = 'add' | 'del' | 'normal' | 'meta'

/** One rendered line of a file's diff. */
export interface DiffLine {
  /** Which side the line belongs to. */
  readonly kind: DiffLineKind
  /** 1-based line number on the old side, absent for an addition. */
  readonly oldLine?: number
  /** 1-based line number on the new side, absent for a deletion. */
  readonly newLine?: number
  /** The line text without its leading marker. */
  readonly content: string
}

/** One file's change within a diff. */
export interface DiffFile {
  /** Repository-relative path, the new side's when the file was renamed. */
  readonly path: string
  /** What happened to the file as a whole. */
  readonly status: 'added' | 'modified' | 'deleted'
  /** Added line count. */
  readonly additions: number
  /** Deleted line count. */
  readonly deletions: number
  /** The file's lines in diff order. */
  readonly lines: readonly DiffLine[]
}

/** One file being accumulated while parsing. */
interface Building {
  path: string
  status: DiffFile['status']
  additions: number
  deletions: number
  lines: DiffLine[]
  oldLine: number
  newLine: number
}

/** Start a file with the path the `diff --git` header names. */
function start(path: string): Building {
  return { path, status: 'modified', additions: 0, deletions: 0, lines: [], oldLine: 0, newLine: 0 }
}

/** Seal one accumulated file. */
function seal(building: Building): DiffFile {
  return {
    path: building.path,
    status: building.status,
    additions: building.additions,
    deletions: building.deletions,
    lines: building.lines,
  }
}

/**
 * The byte ceiling a diff was cut at, absent when the diff is whole.
 *
 * The collector marks a diff it had to cut, but the marker is not a
 * `diff --git` header, so {@link parseUnifiedDiff} folds it into whichever file
 * it was reading at the time. The count in the header then describes what
 * survived while looking exactly like a count of what changed — which is how a
 * seventy-four file pull request comes to be presented as eight. Read off the
 * raw text, before parsing, so the surface can say so.
 *
 * @param diff - the raw diff text as stored on the run.
 * @returns the ceiling in bytes, or `undefined` when nothing was cut.
 */
export function diffTruncation(diff: string): number | undefined {
  const match = /diff truncated at (\d+) bytes/.exec(diff)
  if (match === null) return undefined
  const bytes = Number(match[1])
  return Number.isFinite(bytes) && bytes > 0 ? bytes : undefined
}

/** The `b/` path of a `diff --git` header, falling back to the `a/` path. */
function headerPath(line: string): string | undefined {
  const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line)
  if (match === null) return undefined
  return match[2] ?? match[1]
}

/**
 * Parse one unified diff into per-file line lists.
 * @param diff - the `git diff` output, empty when nothing changed.
 * @returns one entry per file the diff touches, in diff order.
 */
export function parseUnifiedDiff(diff: string): readonly DiffFile[] {
  if (diff.trim().length === 0) return []
  const files: DiffFile[] = []
  let current: Building | undefined

  for (const line of diff.split('\n')) {
    const path = headerPath(line)
    if (path !== undefined) {
      if (current !== undefined) files.push(seal(current))
      current = start(path)
      continue
    }
    if (current === undefined) continue

    if (line.startsWith('new file mode')) {
      current.status = 'added'
      continue
    }
    if (line.startsWith('deleted file mode')) {
      current.status = 'deleted'
      continue
    }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (hunk !== null) {
      current.oldLine = Number(hunk[1])
      current.newLine = Number(hunk[2])
      current.lines.push({ kind: 'meta', content: line })
      continue
    }
    if (line.startsWith('index ') || line.startsWith('--- ') || line.startsWith('+++ ')
      || line.startsWith('similarity index') || line.startsWith('rename ')
      || line.startsWith('old mode') || line.startsWith('new mode')) {
      continue
    }
    if (line.startsWith('+')) {
      current.lines.push({ kind: 'add', newLine: current.newLine, content: line.slice(1) })
      current.newLine++
      current.additions++
      continue
    }
    if (line.startsWith('-')) {
      current.lines.push({ kind: 'del', oldLine: current.oldLine, content: line.slice(1) })
      current.oldLine++
      current.deletions++
      continue
    }
    if (line.startsWith('\\')) {
      // "\ No newline at end of file" belongs to the preceding line and numbers
      // nothing of its own.
      current.lines.push({ kind: 'meta', content: line })
      continue
    }
    const content = line.startsWith(' ') ? line.slice(1) : line
    current.lines.push({
      kind: 'normal',
      oldLine: current.oldLine,
      newLine: current.newLine,
      content,
    })
    current.oldLine++
    current.newLine++
  }

  if (current !== undefined) files.push(seal(current))
  return files
}

/**
 * Total added and deleted lines across a parsed diff.
 * @param files - the parsed files.
 * @returns the two totals.
 */
export function diffTotals(files: readonly DiffFile[]): { additions: number; deletions: number } {
  return files.reduce(
    (totals, file) => ({
      additions: totals.additions + file.additions,
      deletions: totals.deletions + file.deletions,
    }),
    { additions: 0, deletions: 0 },
  )
}
