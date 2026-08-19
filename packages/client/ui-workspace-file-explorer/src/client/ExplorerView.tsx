/**
 * ExplorerView: a read-only IDE-style file explorer panel registered as a
 * conversation view tab. Shows the workspace directory tree with lazy-loaded
 * expansion and a read-only file preview pane with syntax highlighting for
 * text and inline rendering for images.
 *
 * When "Show Changes" is active, the explorer highlights files that were
 * modified during the session, shows which message triggered each change,
 * and provides a summary panel grouped by message.
 *
 * Uses React state directly — no cordis store registration needed since the
 * explorer's view-local state (expanded dirs, selected file, loaded entries)
 * does not need to survive remounts or be shared across entries.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { CodeBlock, MarkdownText, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SessionId, WorkspaceExplorerEntry, WorkspaceId } from '@deepseek-ai/dsh-client-runtime/client'

/** What one operation did to the file it names (mirrored from session-changeset). */
type ChangesetOperationType = 'created' | 'modified' | 'deleted'

/**
 * One applied contextual hunk (mirrored from session-changeset). `oldText` is
 * `null` for a pure insertion within a file; a created file carries no hunks at
 * all, because its content is the tool call's own argument.
 */
interface ChangesetHunk {
  readonly oldText: string | null
  readonly newText: string
}

/** One file mutation, attributed to the message that caused it (mirrored from session-changeset). */
interface ChangesetOperation {
  readonly filePath: string
  readonly operationType: ChangesetOperationType
  readonly timestamp: number
  readonly tool: string | null
  readonly triggerMessageId: unknown
  readonly sessionId: SessionId
  readonly hunks: readonly ChangesetHunk[]
  readonly truncated: boolean
}

/** Every operation one message triggered (mirrored from session-changeset). */
interface ChangesetMessageGroup {
  readonly messageId: unknown
  readonly operations: readonly ChangesetOperation[]
}

/** Whole-changeset totals (mirrored from session-changeset). */
interface ChangesetSummary {
  readonly filesChanged: number
  readonly operations: number
  readonly functionsAdded: number
  readonly functionsModified: number
}

/** Complete per-message record of one session's file operations (mirrored from session-changeset). */
export type ExplorerChangeset = {
  readonly sessionId: SessionId
  readonly changesByMessage: readonly ChangesetMessageGroup[]
  readonly unattributed: readonly ChangesetOperation[]
  readonly summary: ChangesetSummary
}

/**
 * Outcome of one changeset read. A failure carries the reason so the review
 * panel reports it; silently substituting an empty changeset would render the
 * same as a session that genuinely changed nothing.
 */
export type ExplorerChangesetResult =
  | { readonly ok: true; readonly changeset: ExplorerChangeset }
  | { readonly ok: false; readonly message: string }
import type { ExplorerKey } from './locales.ts'
import css from './ExplorerView.module.css'

/** One directory level as the workspace explorer RPC returns it. */
export interface ExplorerListing {
  /** Direct children kept after `.gitignore` and built-in ignore filtering. */
  entries: readonly WorkspaceExplorerEntry[]
  /** Whether the host's per-level entry cap cut this listing short. */
  truncated: boolean
}

/** One file's content as the workspace explorer RPC returns it. */
export interface ExplorerFileContent {
  /** UTF-8 text, or base64 bytes for images and binary files. */
  content: string
  encoding: 'utf8' | 'base64'
  /** MIME media type inferred from the extension; absent for unknown types. */
  mediaType: string | undefined
  size: number
  /** Whether the host declined to send content because the file exceeds its cap. */
  truncated: boolean
}

/** Injected business face of the explorer view. */
export interface ExplorerViewInjected {
  /** List entries in a workspace directory. */
  listEntries: (workspaceId: WorkspaceId, path?: string, signal?: AbortSignal) => Promise<ExplorerListing>
  /** Read a file within a workspace. */
  readFile: (workspaceId: WorkspaceId, path: string, signal?: AbortSignal) => Promise<ExplorerFileContent>
  /** Read the full changeset for a session. */
  readChangeset: (sessionId: SessionId) => Promise<ExplorerChangesetResult>
}

/** Bound locale reader passed down the tree. */
type Translate = (key: ExplorerKey, params?: Record<string, unknown>) => string

/** Per-directory listing state, keyed in {@link ExplorerView} by relative path (`''` is the root). */
interface DirState {
  loading: boolean
  entries: readonly WorkspaceExplorerEntry[]
  truncated: boolean
  error: string | undefined
}

/**
 * Files one review section renders before its "show all" control. A whole-tree
 * git observation can name thousands of paths, and rendering every row at once
 * is what makes opening the review pane stall.
 */
const REVIEW_FILE_PAGE = 200

/** Extensions rendered inline as images by both the tree icon and the preview pane. */
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif']

/** Indent one tree level; rows are flat DOM siblings, so depth is padding. */
function indent(depth: number): { paddingLeft: string } {
  return { paddingLeft: `${8 + depth * 16}px` }
}

/** Lower-cased extension of a path, without the dot; `''` when there is none. */
function extensionOf(path: string): string {
  const base = path.split('/').pop() ?? path
  const dot = base.lastIndexOf('.')
  return dot <= 0 ? '' : base.slice(dot + 1).toLowerCase()
}

/** Render a thrown wire failure as the message the tree and preview show. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** One rendered line of a unified diff. */
interface DiffRow {
  readonly kind: 'context' | 'added' | 'removed'
  readonly text: string
}

/** Added and removed line totals of one file or group. */
interface DiffCounts {
  readonly added: number
  readonly removed: number
}

/**
 * Split diff text into lines, dropping the empty element a trailing newline
 * leaves behind so a hunk ending in a newline does not render a blank row.
 * @param text - one side of a hunk.
 * @returns the lines it contains.
 */
function diffLines(text: string): string[] {
  const lines = text.split('\n')
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

/**
 * Expand one applied hunk into unified-diff rows.
 *
 * A hunk carries whole before/after blocks that share the producing tool's
 * context lines, so the shared leading and trailing lines are the context and
 * everything between them is the change. Peeling them here is what keeps a
 * three-line-context hunk from rendering its context twice, once as a deletion
 * and once as an insertion.
 * @param hunk - one applied hunk.
 * @returns its rows in file order.
 */
function hunkRows(hunk: ChangesetHunk): DiffRow[] {
  const before = hunk.oldText === null ? [] : diffLines(hunk.oldText)
  const after = diffLines(hunk.newText)
  let head = 0
  while (head < before.length && head < after.length && before[head] === after[head]) head += 1
  let tail = 0
  while (
    tail < before.length - head
    && tail < after.length - head
    && before[before.length - 1 - tail] === after[after.length - 1 - tail]
  ) tail += 1
  const rows: DiffRow[] = []
  for (const text of before.slice(0, head)) rows.push({ kind: 'context', text })
  for (const text of before.slice(head, before.length - tail)) rows.push({ kind: 'removed', text })
  for (const text of after.slice(head, after.length - tail)) rows.push({ kind: 'added', text })
  for (const text of before.slice(before.length - tail)) rows.push({ kind: 'context', text })
  return rows
}

/**
 * Count the lines one operation added and removed.
 * @param operations - every operation recorded against one file or group.
 * @returns the combined totals.
 */
function countDiff(operations: readonly ChangesetOperation[]): DiffCounts {
  let added = 0
  let removed = 0
  for (const operation of operations) {
    for (const hunk of operation.hunks) {
      for (const row of hunkRows(hunk)) {
        if (row.kind === 'added') added += 1
        if (row.kind === 'removed') removed += 1
      }
    }
  }
  return { added, removed }
}

/** Stable review-panel anchor id for one file, so a tree click can scroll to its diff. */
function diffAnchorId(groupKey: string, filePath: string): string {
  return `dsh-explorer-diff-${groupKey}-${filePath}`
}

/** One file's operations within one message group, in the order they were applied. */
interface ReviewFile {
  readonly filePath: string
  readonly operationType: ChangesetOperationType
  readonly operations: readonly ChangesetOperation[]
  readonly counts: DiffCounts
  /** Whether any operation's hunks were cut by the host's per-file line budget. */
  readonly truncated: boolean
}

/** One review section: the message that triggered its files, or the unattributed tail. */
interface ReviewGroup {
  /** Anchor-stable key: the 0-based message index, or `'unattributed'`. */
  readonly key: string
  /** 0-based index into `changesByMessage`, absent for the unattributed group. */
  readonly messageIndex: number | undefined
  readonly messageId: string | undefined
  readonly files: readonly ReviewFile[]
  readonly counts: DiffCounts
}

/**
 * Fold one operation list into per-file review rows.
 * @param operations - the group's operations in applied order.
 * @returns one row per file, first-touch order preserved.
 */
function reviewFiles(operations: readonly ChangesetOperation[]): ReviewFile[] {
  const byPath = new Map<string, ChangesetOperation[]>()
  for (const operation of operations) {
    const existing = byPath.get(operation.filePath)
    if (existing === undefined) byPath.set(operation.filePath, [operation])
    else existing.push(operation)
  }
  return [...byPath].map(([filePath, fileOperations]) => ({
    filePath,
    operationType: getOperationTypeForFile(fileOperations) ?? 'modified',
    operations: fileOperations,
    counts: countDiff(fileOperations),
    truncated: fileOperations.some(operation => operation.truncated),
  }))
}

/**
 * Project a changeset into the review sections the panel renders.
 * @param changeset - the changeset to project.
 * @returns one section per triggering message, plus the unattributed tail when non-empty.
 */
function reviewGroups(changeset: ExplorerChangeset): ReviewGroup[] {
  const groups: ReviewGroup[] = changeset.changesByMessage.map((group, index) => {
    const files = reviewFiles(group.operations)
    return {
      key: String(index),
      messageIndex: index,
      messageId: typeof group.messageId === 'string' ? group.messageId : undefined,
      files,
      counts: countDiff(group.operations),
    }
  })
  if (changeset.unattributed.length > 0) {
    groups.push({
      key: 'unattributed',
      messageIndex: undefined,
      messageId: undefined,
      files: reviewFiles(changeset.unattributed),
      counts: countDiff(changeset.unattributed),
    })
  }
  return groups
}

/**
 * Resolve the Workspace this session belongs to. Accounted membership
 * (`sessionIds`) is the Host's own rule and the primary match; the `cwd`
 * comparison behind it covers a session the Host has not accounted yet, whose
 * summary already carries the canonical directory the Workspace registered.
 * @param sessionId - the framework-resolved current session.
 * @param useSessions - session-list standard hook (carries each summary's `cwd`).
 * @param useWorkspaces - workspace-list standard hook.
 * @returns the owning workspace id and display title; the id is absent until
 *   both baselines carry this session.
 */
function useWorkspaceForSession(
  sessionId: SessionId,
  useSessions: ConvViewProps['useSessions'],
  useWorkspaces: ConvViewProps['useWorkspaces'],
): { workspaceId: WorkspaceId | undefined; title: string } {
  const cwd = useSessions(state => state.byId[sessionId]?.cwd)
  // Selector returns a store-owned item reference (or undefined), never a
  // fresh object — uSES compares it by identity across renders.
  const workspace = useWorkspaces(state => state.items.find(item => item.sessionIds.includes(sessionId))
    ?? (cwd === undefined ? undefined : state.items.find(item => item.path === cwd)))
  return workspace === undefined
    ? { workspaceId: undefined, title: '' }
    : { workspaceId: workspace.workspaceId, title: workspace.title }
}

/** Information about which messages triggered changes to a file. */
interface FileChangeInfo {
  operations: ChangesetOperation[]
  /** Indices into the changesByMessage array (0-based) for messages that touched this file. */
  messageIndices: number[]
}

/**
 * Build a lookup from file path to all operations that touched it.
 * For each file, tracks which message group indices triggered changes.
 */
function buildFileChangeIndex(
  changeset: ExplorerChangeset | null,
): Map<string, FileChangeInfo> {
  const index = new Map<string, FileChangeInfo>()
  if (changeset === null) return index

  changeset.changesByMessage.forEach((group, groupIndex) => {
    for (const operation of group.operations) {
      const existing = index.get(operation.filePath)
      if (existing === undefined) {
        index.set(operation.filePath, {
          operations: [operation],
          messageIndices: [groupIndex],
        })
      } else {
        existing.operations.push(operation)
        if (!existing.messageIndices.includes(groupIndex)) {
          existing.messageIndices.push(groupIndex)
        }
      }
    }
  })

  // Also index unattributed operations
  for (const operation of changeset.unattributed) {
    const existing = index.get(operation.filePath)
    if (existing === undefined) {
      index.set(operation.filePath, {
        operations: [operation],
        messageIndices: [],
      })
    } else {
      existing.operations.push(operation)
    }
  }

  return index
}

/**
 * Get the operation type for a file from the changeset.
 * Returns the most significant operation (deleted > modified > created).
 */
function getOperationTypeForFile(
  operations: ChangesetOperation[],
): ChangesetOperationType | null {
  if (operations.length === 0) return null
  // Priority: deleted > modified > created
  if (operations.some(op => op.operationType === 'deleted')) return 'deleted'
  if (operations.some(op => op.operationType === 'modified')) return 'modified'
  return 'created'
}

/**
 * Build a tooltip for a changed file showing which messages triggered it.
 */
function buildChangeTooltip(
  fileChange: FileChangeInfo,
  t: Translate,
): string {
  if (fileChange.messageIndices.length === 0) {
    return t('explorer.changes.tooltip.modifiedBy') + ': ' + t('explorer.changes.summary.unattributed')
  }

  if (fileChange.messageIndices.length === 1) {
    const index = fileChange.messageIndices[0]
    return t('explorer.changes.tooltip.triggeredBy', { number: (index ?? 0) + 1 })
  }

  // Multiple messages
  const labels = fileChange.messageIndices.map(index =>
    t('explorer.changes.tooltip.message', { number: index + 1 }),
  )

  const joined = labels.length === 2
    ? labels.join(` ${t('explorer.changes.tooltip.and')} `)
    : labels.join(', ')
  return `${t('explorer.changes.tooltip.modifiedBy')}: ${joined}`
}

/** Icon for a directory or file entry. */
function EntryIcon({ entry }: { entry: WorkspaceExplorerEntry }): ReactNode {
  if (entry.kind === 'directory') return <span className={css.treeIcon}>📁</span>
  const ext = extensionOf(entry.name)
  if (IMAGE_EXTENSIONS.includes(ext)) return <span className={css.treeIcon}>🖼️</span>
  if (['json', 'yaml', 'yml', 'toml', 'xml'].includes(ext)) return <span className={css.treeIcon}>⚙️</span>
  if (['js', 'ts', 'jsx', 'tsx', 'mjs', 'cjs'].includes(ext)) return <span className={css.treeIcon}>📜</span>
  return <span className={css.treeIcon}>📄</span>
}

/** Operation type icon for changed files. */
function ChangeIcon({ operationType }: { operationType: ChangesetOperationType }): ReactNode {
  switch (operationType) {
    case 'created': return <span className={css.changeIconCreated}>+</span>
    case 'modified': return <span className={css.changeIconModified}>~</span>
    case 'deleted': return <span className={css.changeIconDeleted}>−</span>
  }
}

/** The tree row for one entry. */
const TreeRow = memo(function TreeRow({
  entry,
  depth,
  expanded,
  selected,
  onSelect,
  onToggleDir,
  showChanges,
  fileChange,
  tooltip,
}: {
  entry: WorkspaceExplorerEntry
  depth: number
  expanded: boolean
  selected: boolean
  onSelect: (path: string) => void
  onToggleDir: (path: string) => void
  showChanges: boolean
  fileChange: FileChangeInfo | undefined
  tooltip: string | undefined
}) {
  const handleClick = useCallback(() => {
    if (entry.kind === 'directory') onToggleDir(entry.path)
    else onSelect(entry.path)
  }, [entry.path, entry.kind, onSelect, onToggleDir])

  const operationType = showChanges && fileChange !== undefined
    ? getOperationTypeForFile(fileChange.operations)
    : null

  const rowClass = [
    css.treeRow,
    selected ? css.treeRowSelected : '',
    operationType === 'created' ? css.treeRowCreated : '',
    operationType === 'modified' ? css.treeRowModified : '',
    operationType === 'deleted' ? css.treeRowDeleted : '',
  ].filter(Boolean).join(' ')

  return (
    <div
      className={rowClass}
      style={indent(depth)}
      onClick={handleClick}
      title={tooltip}
    >
      {entry.kind === 'directory'
        ? <span className={css.treeIcon}>{expanded ? '▼' : '▶'}</span>
        : <span className={css.treeIcon} />}
      <EntryIcon entry={entry} />
      {operationType !== null && <ChangeIcon operationType={operationType} />}
      <span className={css.treeName}>{entry.name}</span>
    </div>
  )
})

/** Render one directory level's body: its loading, error, empty, or entry rows. */
function DirectoryBody({
  dirPath,
  state,
  depth,
  t,
  ...shared
}: {
  dirPath: string
  state: DirState | undefined
  depth: number
  t: Translate
} & TreeShared): ReactNode {
  if (state === undefined || state.loading) {
    return <div className={css.treeLoading} style={indent(depth)}>{t('explorer.loading')}</div>
  }
  if (state.error !== undefined) {
    return <div className={css.treeError} style={indent(depth)}>{state.error}</div>
  }
  if (state.entries.length === 0) {
    return <div className={css.treeEmpty} style={indent(depth)}>{t('explorer.empty')}</div>
  }
  return (
    <>
      {state.entries.map(entry => (
        <TreeNode key={entry.path} entry={entry} depth={depth} t={t} {...shared} />
      ))}
      {state.truncated && <div className={css.treeLoading} style={indent(depth)} aria-label={`${dirPath} truncated`}>…</div>}
    </>
  )
}

/** Tree-wide state and callbacks every node level reads. */
interface TreeShared {
  selectedFile: string | undefined
  expandedDirs: readonly string[]
  dirStates: Readonly<Record<string, DirState>>
  onSelect: (path: string) => void
  onToggleDir: (path: string) => void
  showChanges: boolean
  fileChangeIndex: Map<string, FileChangeInfo>
}

/** One entry row plus, for an expanded directory, its children below it. */
function TreeNode({
  entry,
  depth,
  t,
  ...shared
}: { entry: WorkspaceExplorerEntry; depth: number; t: Translate } & TreeShared): ReactNode {
  const expanded = entry.kind === 'directory' && shared.expandedDirs.includes(entry.path)
  const fileChange = shared.fileChangeIndex.get(entry.path)
  const tooltip = shared.showChanges && fileChange !== undefined
    ? buildChangeTooltip(fileChange, t)
    : undefined

  return (
    <>
      <TreeRow
        entry={entry}
        depth={depth}
        expanded={expanded}
        selected={shared.selectedFile === entry.path}
        onSelect={shared.onSelect}
        onToggleDir={shared.onToggleDir}
        showChanges={shared.showChanges}
        fileChange={fileChange}
        tooltip={tooltip}
      />
      {expanded && (
        <DirectoryBody dirPath={entry.path} state={shared.dirStates[entry.path]} depth={depth + 1} t={t} {...shared} />
      )}
    </>
  )
}

/** The file preview pane. */
const PreviewPane = memo(function PreviewPane({
  content,
  path: filePath,
  t,
}: {
  content: ExplorerFileContent | null
  path: string
  t: Translate
}) {
  const [copiedPath, setCopiedPath] = useState(false)

  const handleCopyPath = useCallback(() => {
    if (copiedPath) return
    void writeClipboard(filePath).then((ok) => {
      if (!ok) return
      setCopiedPath(true)
      window.setTimeout(() => { setCopiedPath(false) }, 1500)
    })
  }, [filePath, copiedPath])

  const ext = extensionOf(filePath)
  const isImage = IMAGE_EXTENSIONS.includes(ext)

  return (
    <div className={css.preview}>
      <div className={css.previewHeader}>
        <span className={css.previewPath}>{filePath}</span>
        <span className={css.previewBadge}>{t('explorer.preview.readOnly')}</span>
        <button type="button" className={css.copyButton} onClick={handleCopyPath}>
          {copiedPath ? t('explorer.preview.copiedPath') : t('explorer.preview.copyPath')}
        </button>
      </div>
      {content?.truncated === true && <div className={css.previewTruncated}>{t('explorer.preview.truncated')}</div>}
      <div className={css.previewBody}>
        {content === null ? (
          <div className={css.previewEmpty}>{t('explorer.loading')}</div>
        ) : content.truncated ? (
          <div className={css.previewEmpty}>{t('explorer.preview.tooLarge')}</div>
        ) : content.encoding === 'base64' && isImage ? (
          <img className={css.previewImage} src={`data:${content.mediaType ?? 'image/png'};base64,${content.content}`} alt={filePath} />
        ) : content.encoding === 'base64' ? (
          <div className={css.previewEmpty}>{t('explorer.preview.noPreview')}</div>
        ) : ext === 'md' ? (
          <MarkdownText text={content.content} />
        ) : (
          <CodeBlock code={content.content} lang={ext} />
        )}
      </div>
    </div>
  )
})

/** Signed line totals, rendered the way a pull-request file row shows them. */
function DiffStat({ counts }: { counts: DiffCounts }): ReactNode {
  return (
    <span className={css.diffStat}>
      <span className={css.diffStatAdded}>+{counts.added}</span>
      <span className={css.diffStatRemoved}>−{counts.removed}</span>
    </span>
  )
}

/** One hunk rendered as unified-diff rows. */
function DiffHunk({ hunk }: { hunk: ChangesetHunk }): ReactNode {
  const rows = hunkRows(hunk)
  return (
    <div className={css.diffHunk}>
      {rows.map((row, index) => (
        <div
          key={`${String(index)}-${row.kind}`}
          className={[
            css.diffRow,
            row.kind === 'added' ? css.diffRowAdded : '',
            row.kind === 'removed' ? css.diffRowRemoved : '',
          ].filter(Boolean).join(' ')}
        >
          <span className={css.diffMarker}>
            {row.kind === 'added' ? '+' : row.kind === 'removed' ? '-' : ' '}
          </span>
          <span className={css.diffText}>{row.text === '' ? '\u00a0' : row.text}</span>
        </div>
      ))}
    </div>
  )
}

/** One file's review card: the pull-request file header plus its expanded diff. */
const FileDiffCard = memo(function FileDiffCard({
  groupKey,
  file,
  collapsed,
  selected,
  onToggle,
  t,
}: {
  groupKey: string
  file: ReviewFile
  collapsed: boolean
  selected: boolean
  onToggle: (fileKey: string) => void
  t: Translate
}) {
  const fileKey = `${groupKey}\u0000${file.filePath}`
  const handleToggle = useCallback(() => { onToggle(fileKey) }, [onToggle, fileKey])
  const hunks = file.operations.flatMap(operation => operation.hunks)
  // A file with no recorded hunks has no body to open: a creation's content is
  // the tool call's own argument, and a working-tree observation never had one.
  const expandable = hunks.length > 0
  const cut = file.filePath.lastIndexOf('/')

  return (
    <div
      id={diffAnchorId(groupKey, file.filePath)}
      className={[css.diffFile, selected ? css.diffFileSelected : ''].filter(Boolean).join(' ')}
    >
      <div className={css.diffFileHeader} onClick={expandable ? handleToggle : undefined}>
        <span className={css.diffChevron}>{expandable ? (collapsed ? '▶' : '▼') : ''}</span>
        <ChangeIcon operationType={file.operationType} />
        <span className={css.diffFilePath} title={file.filePath}>
          {cut >= 0 && <span className={css.diffFileDir}>{file.filePath.slice(0, cut + 1)}</span>}
          <span className={css.diffFileName}>{file.filePath.slice(cut + 1)}</span>
        </span>
        <span className={css.diffFileBadge}>
          {file.operationType === 'created' && t('explorer.changes.summary.created')}
          {file.operationType === 'modified' && t('explorer.changes.summary.modified')}
          {file.operationType === 'deleted' && t('explorer.changes.summary.deleted')}
        </span>
        {expandable && <DiffStat counts={file.counts} />}
      </div>
      {expandable && !collapsed && (
        <div className={css.diffBody}>
          {hunks.map((hunk, index) => <DiffHunk key={`hunk-${String(index)}`} hunk={hunk} />)}
          {file.truncated && <div className={css.diffNote}>{t('explorer.changes.diff.truncated')}</div>}
        </div>
      )}
    </div>
  )
})

/**
 * Pull-request style review of everything one session changed, sectioned by
 * the message that triggered it.
 */
function ChangesReviewPanel({
  changeset,
  collapsedFiles,
  expandedGroups,
  selectedFile,
  onToggleFile,
  onExpandGroup,
  onFilterMessage,
  t,
}: {
  changeset: ExplorerChangeset
  /** File keys the reader collapsed; every other file renders its diff. */
  collapsedFiles: ReadonlySet<string>
  /** Group keys the reader lifted the {@link REVIEW_FILE_PAGE} cap on. */
  expandedGroups: ReadonlySet<string>
  selectedFile: string | undefined
  onToggleFile: (fileKey: string) => void
  onExpandGroup: (groupKey: string) => void
  onFilterMessage: (messageIndex: number) => void
  t: Translate
}): ReactNode {
  const groups = useMemo(() => reviewGroups(changeset), [changeset])
  const totals = useMemo(
    () => groups.reduce<DiffCounts>(
      (sum, group) => ({ added: sum.added + group.counts.added, removed: sum.removed + group.counts.removed }),
      { added: 0, removed: 0 },
    ),
    [groups],
  )

  if (groups.length === 0) {
    return <div className={css.reviewEmpty}>{t('explorer.changes.review.empty')}</div>
  }

  return (
    <div className={css.review}>
      <div className={css.reviewHeader}>
        <span className={css.reviewTitle}>{t('explorer.changes.review.title')}</span>
        <span className={css.reviewCount}>
          {t('explorer.changes.review.filesChanged', { count: changeset.summary.filesChanged })}
        </span>
        <DiffStat counts={totals} />
      </div>
      <div className={css.reviewBody}>
        {groups.map(group => (
          <section key={group.key} className={css.reviewGroup}>
            <div className={css.reviewGroupHeader}>
              <span className={css.reviewGroupTitle}>
                {group.messageIndex === undefined
                  ? t('explorer.changes.summary.unattributed')
                  : t('explorer.changes.tooltip.message', { number: group.messageIndex + 1 })}
              </span>
              {group.messageId !== undefined && (
                <span className={css.reviewGroupId} title={group.messageId}>{group.messageId}</span>
              )}
              <span className={css.reviewGroupCount}>
                {t('explorer.changes.review.filesChanged', { count: group.files.length })}
              </span>
              <DiffStat counts={group.counts} />
              {group.messageIndex !== undefined && (
                <button
                  type="button"
                  className={css.reviewGroupButton}
                  onClick={() => { onFilterMessage(group.messageIndex ?? 0) }}
                >
                  {t('explorer.changes.review.onlyThis')}
                </button>
              )}
            </div>
            {group.messageIndex === undefined && (
              <div className={css.reviewGroupNote}>{t('explorer.changes.review.unattributedNote')}</div>
            )}
            {(expandedGroups.has(group.key) ? group.files : group.files.slice(0, REVIEW_FILE_PAGE)).map(file => (
              <FileDiffCard
                key={file.filePath}
                groupKey={group.key}
                file={file}
                collapsed={collapsedFiles.has(`${group.key}\u0000${file.filePath}`)}
                selected={selectedFile === file.filePath}
                onToggle={onToggleFile}
                t={t}
              />
            ))}
            {group.files.length > REVIEW_FILE_PAGE && !expandedGroups.has(group.key) && (
              <button
                type="button"
                className={css.reviewMore}
                onClick={() => { onExpandGroup(group.key) }}
              >
                {t('explorer.changes.review.showAllFiles', { count: group.files.length })}
              </button>
            )}
          </section>
        ))}
      </div>
    </div>
  )
}

/** Filter banner shown when the review is narrowed to one triggering message. */
function FilterBanner({
  messageIndex,
  onShowAll,
  t,
}: {
  /** 0-based index into the changesByMessage array. */
  messageIndex: number
  onShowAll: () => void
  t: Translate
}): ReactNode {
  return (
    <div className={css.filterBanner}>
      <span className={css.filterBannerText}>
        {t('explorer.changes.filter.banner', { number: messageIndex + 1 })}
      </span>
      <button type="button" className={css.filterBannerButton} onClick={onShowAll}>
        {t('explorer.changes.filter.showAll')}
      </button>
    </div>
  )
}

/** Main explorer view component. */
export const ExplorerView = memo(function ExplorerView({
  sessionId, useSessions, useWorkspaces,
  listEntries, readFile, readChangeset, t,
}: ConvViewProps & InjectFace<ExplorerViewInjected> & PropsLocale<'explorer'>) {
  const { workspaceId, title } = useWorkspaceForSession(sessionId, useSessions, useWorkspaces)

  const [expandedDirs, setExpandedDirs] = useState<readonly string[]>([])
  const [selectedFile, setSelectedFile] = useState<string | undefined>(undefined)
  const [dirStates, setDirStates] = useState<Readonly<Record<string, DirState>>>({})
  const [fileContent, setFileContent] = useState<ExplorerFileContent | null>(null)
  const [showChanges, setShowChanges] = useState(false)
  const [changeset, setChangeset] = useState<ExplorerChangeset | null>(null)
  const [changesError, setChangesError] = useState<string | null>(null)
  const [changesLoading, setChangesLoading] = useState(false)
  const [filterMessageIndex, setFilterMessageIndex] = useState<number | null>(null)
  /** Review cards the reader collapsed, keyed `<groupKey>\u0000<path>`; absent means expanded. */
  const [collapsedFiles, setCollapsedFiles] = useState<ReadonlySet<string>>(() => new Set())
  /** Review sections the reader lifted the per-group file cap on. */
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(() => new Set())
  /** Which right-panel face is showing: the read-only preview or the change review. */
  const [rightPane, setRightPane] = useState<'preview' | 'changes'>('preview')
  /** In-flight listing per directory path, so a re-expand supersedes its own request. */
  const listControllersRef = useRef(new Map<string, AbortController>())
  const readControllerRef = useRef<AbortController | null>(null)
  // Toggling reads the current listing/expansion state without joining the
  // callback's dependencies — a stable handler keeps the memoized rows from
  // re-rendering on every load.
  const dirStatesRef = useRef(dirStates)
  dirStatesRef.current = dirStates
  const expandedDirsRef = useRef(expandedDirs)
  expandedDirsRef.current = expandedDirs
  /** Current change index, read by the stable select handler without joining its dependencies. */
  const fileChangeIndexRef = useRef(new Map<string, FileChangeInfo>())

  // Build file change index from changeset
  const fileChangeIndex = useMemo(() => {
    if (!showChanges || changeset === null) {
      return new Map<string, FileChangeInfo>()
    }
    return buildFileChangeIndex(changeset)
  }, [showChanges, changeset])
  fileChangeIndexRef.current = fileChangeIndex

  // Filter changeset by selected message if filter is active
  const filteredChangeset = useMemo(() => {
    if (changeset === null || filterMessageIndex === null) return changeset
    const group = changeset.changesByMessage[filterMessageIndex]
    if (group === undefined) return null
    return {
      ...changeset,
      changesByMessage: [group],
      // Narrowing to one message drops the unattributed tail: no message
      // claims it, so it belongs to no filtered view.
      unattributed: [],
      summary: {
        filesChanged: new Set(group.operations.map(op => op.filePath)).size,
        operations: group.operations.length,
        functionsAdded: 0,
        functionsModified: 0,
      },
    }
  }, [changeset, filterMessageIndex])

  // Update file change index when filter changes
  const filteredFileChangeIndex = useMemo(() => {
    if (filteredChangeset === null) {
      return new Map<string, FileChangeInfo>()
    }
    return buildFileChangeIndex(filteredChangeset)
  }, [filteredChangeset])

  const loadDir = useCallback((dirPath: string) => {
    if (workspaceId === undefined) return
    listControllersRef.current.get(dirPath)?.abort()
    const controller = new AbortController()
    listControllersRef.current.set(dirPath, controller)
    setDirStates(prev => ({ ...prev, [dirPath]: { loading: true, entries: [], truncated: false, error: undefined } }))
    listEntries(workspaceId, dirPath === '' ? undefined : dirPath, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        setDirStates(prev => ({
          ...prev,
          [dirPath]: { loading: false, entries: result.entries, truncated: result.truncated, error: undefined },
        }))
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setDirStates(prev => ({ ...prev, [dirPath]: { loading: false, entries: [], truncated: false, error: messageOf(error) } }))
      })
      .finally(() => {
        if (listControllersRef.current.get(dirPath) === controller) listControllersRef.current.delete(dirPath)
      })
  }, [workspaceId, listEntries])

  // Every workspace change restarts the tree at its root listing; the cleanup
  // abandons the previous workspace's in-flight reads so their late responses
  // cannot write rows belonging to a directory that is no longer shown.
  useEffect(() => {
    if (workspaceId === undefined) return
    setExpandedDirs([])
    setSelectedFile(undefined)
    setFileContent(null)
    setDirStates({})
    loadDir('')
    const controllers = listControllersRef.current
    return () => {
      for (const controller of controllers.values()) controller.abort()
      controllers.clear()
    }
  }, [workspaceId, loadDir])

  useEffect(() => () => { readControllerRef.current?.abort() }, [])

  // Load the changeset when "Show Changes" is toggled on. A read failure is
  // kept and shown: an empty review would otherwise be indistinguishable from a
  // session that changed nothing.
  useEffect(() => {
    if (!showChanges) {
      setChangeset(null)
      setChangesError(null)
      return
    }

    let cancelled = false
    setChangesLoading(true)
    setChangesError(null)
    readChangeset(sessionId)
      .then((result) => {
        if (cancelled) return
        setChangeset(result.ok ? result.changeset : null)
        setChangesError(result.ok ? null : result.message)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setChangeset(null)
        setChangesError(messageOf(error))
      })
      .finally(() => {
        if (!cancelled) setChangesLoading(false)
      })

    return () => { cancelled = true }
  }, [showChanges, sessionId, readChangeset])

  const handleToggleDir = useCallback((dirPath: string) => {
    const expanded = expandedDirsRef.current.includes(dirPath)
    setExpandedDirs(prev => expanded ? prev.filter(path => path !== dirPath) : [...prev, dirPath])
    if (expanded) return
    // Collapsing keeps a loaded level cached; expanding loads it once, and
    // retries a level whose previous listing failed.
    const state = dirStatesRef.current[dirPath]
    if (state === undefined || state.error !== undefined) loadDir(dirPath)
  }, [loadDir])

  const handleExpandGroup = useCallback((groupKey: string) => {
    setExpandedGroups(prev => new Set(prev).add(groupKey))
  }, [])

  const handleToggleDiffFile = useCallback((fileKey: string) => {
    setCollapsedFiles((prev) => {
      const next = new Set(prev)
      if (!next.delete(fileKey)) next.add(fileKey)
      return next
    })
  }, [])

  const handleSelectFile = useCallback((filePath: string) => {
    setSelectedFile(filePath)
    // A changed file opens its review card; anything else falls back to the
    // read-only preview, so one tree click always lands on the pane that can
    // actually show the file.
    if (showChanges && fileChangeIndexRef.current.has(filePath)) {
      setRightPane('changes')
      setCollapsedFiles((prev) => {
        const next = new Set([...prev].filter(key => !key.endsWith(`\u0000${filePath}`)))
        return next.size === prev.size ? prev : next
      })
      window.requestAnimationFrame(() => {
        for (const element of document.querySelectorAll(`[id$="-${CSS.escape(filePath)}"]`)) {
          if (element.id.startsWith('dsh-explorer-diff-')) {
            element.scrollIntoView({ block: 'start' })
            break
          }
        }
      })
    } else {
      setRightPane('preview')
    }
    if (workspaceId === undefined) return
    readControllerRef.current?.abort()
    const controller = new AbortController()
    readControllerRef.current = controller
    setFileContent(null)
    readFile(workspaceId, filePath, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        setFileContent(result)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setFileContent({ content: messageOf(error), encoding: 'utf8', mediaType: undefined, size: 0, truncated: false })
      })
  }, [workspaceId, readFile, showChanges])

  const handleShowAllChanges = useCallback(() => {
    setFilterMessageIndex(null)
  }, [])

  const handleToggleShowChanges = useCallback((next: boolean) => {
    setShowChanges(next)
    setFilterMessageIndex(null)
    setRightPane(next ? 'changes' : 'preview')
  }, [])

  const activeFileChangeIndex = filterMessageIndex !== null ? filteredFileChangeIndex : fileChangeIndex

  const shared: TreeShared = {
    selectedFile, expandedDirs, dirStates,
    onSelect: handleSelectFile,
    onToggleDir: handleToggleDir,
    showChanges,
    fileChangeIndex: activeFileChangeIndex,
  }

  return (
    <div className={css.container}>
      <div className={css.header}>
        <span className={css.treeIcon}>📁</span>
        <span className={css.headerTitle}>{title === '' ? t('explorer.title') : title}</span>
        <label className={css.toggleLabel}>
          <input
            type="checkbox"
            className={css.toggleInput}
            checked={showChanges}
            onChange={(e) => { handleToggleShowChanges(e.target.checked) }}
          />
          <span className={css.toggleText}>{t('explorer.changes.toggle')}</span>
        </label>
        {changesLoading && <span className={css.loadingIndicator}>⏳</span>}
      </div>
      {filterMessageIndex !== null && (
        <FilterBanner
          messageIndex={filterMessageIndex}
          onShowAll={handleShowAllChanges}
          t={t}
        />
      )}
      <div className={css.body}>
        <div className={css.tree}>
          {workspaceId === undefined
            ? <div className={css.treeEmpty}>{t('explorer.empty')}</div>
            : <DirectoryBody dirPath="" state={dirStates['']} depth={0} t={t} {...shared} />}
        </div>
        <div className={css.rightPanel}>
          {showChanges && (
            <div className={css.paneTabs}>
              <button
                type="button"
                className={[css.paneTab, rightPane === 'preview' ? css.paneTabActive : ''].filter(Boolean).join(' ')}
                onClick={() => { setRightPane('preview') }}
              >
                {t('explorer.pane.preview')}
              </button>
              <button
                type="button"
                className={[css.paneTab, rightPane === 'changes' ? css.paneTabActive : ''].filter(Boolean).join(' ')}
                onClick={() => { setRightPane('changes') }}
              >
                {t('explorer.pane.changes')}
              </button>
            </div>
          )}
          {showChanges && rightPane === 'changes'
            ? changesLoading
              ? <div className={css.reviewEmpty}>{t('explorer.loading')}</div>
              : changesError !== null
                ? <div className={css.reviewError}>{t('explorer.changes.review.failed')}: {changesError}</div>
                : filteredChangeset === null
                  ? <div className={css.reviewEmpty}>{t('explorer.changes.review.empty')}</div>
                  : (
                    <ChangesReviewPanel
                      changeset={filteredChangeset}
                      collapsedFiles={collapsedFiles}
                      expandedGroups={expandedGroups}
                      selectedFile={selectedFile}
                      onToggleFile={handleToggleDiffFile}
                      onExpandGroup={handleExpandGroup}
                      onFilterMessage={setFilterMessageIndex}
                      t={t}
                    />
                  )
            : selectedFile === undefined
              ? <div className={css.preview}><div className={css.previewEmpty}>{t('explorer.preview.noPreview')}</div></div>
              : <PreviewPane content={fileContent} path={selectedFile} t={t} />}
        </div>
      </div>
    </div>
  )
})
