/** Locale keys for the workspace file explorer plugin. */
export type ExplorerKey =
  | 'view.explorer'
  | 'explorer.title'
  | 'explorer.root'
  | 'explorer.empty'
  | 'explorer.loading'
  | 'explorer.error'
  | 'explorer.preview.readOnly'
  | 'explorer.preview.noPreview'
  | 'explorer.preview.tooLarge'
  | 'explorer.preview.copyPath'
  | 'explorer.preview.copiedPath'
  | 'explorer.preview.truncated'
  | 'explorer.pane.preview'
  | 'explorer.pane.changes'
  | 'explorer.changes.toggle'
  | 'explorer.changes.tooltip.triggeredBy'
  | 'explorer.changes.tooltip.modifiedBy'
  | 'explorer.changes.tooltip.message'
  | 'explorer.changes.tooltip.and'
  | 'explorer.changes.summary.title'
  | 'explorer.changes.summary.created'
  | 'explorer.changes.summary.modified'
  | 'explorer.changes.summary.deleted'
  | 'explorer.changes.summary.unattributed'
  | 'explorer.changes.filter.banner'
  | 'explorer.changes.filter.showAll'
  | 'explorer.changes.review.title'
  | 'explorer.changes.review.filesChanged'
  | 'explorer.changes.review.onlyThis'
  | 'explorer.changes.review.showAllFiles'
  | 'explorer.changes.review.empty'
  | 'explorer.changes.review.failed'
  | 'explorer.changes.review.unattributedNote'
  | 'explorer.changes.diff.noHunks'
  | 'explorer.changes.diff.createdNoHunks'
  | 'explorer.changes.diff.truncated'

/** English dictionary. */
export const en: Record<ExplorerKey, string> = {
  'view.explorer': 'Explore',
  'explorer.title': 'Explorer',
  'explorer.root': 'Root',
  'explorer.empty': 'No files or folders',
  'explorer.loading': 'Loading…',
  'explorer.error': 'Failed to load',
  'explorer.preview.readOnly': 'Read-only',
  'explorer.preview.noPreview': 'Cannot preview this file type',
  'explorer.preview.tooLarge': 'File is too large to preview',
  'explorer.preview.copyPath': 'Copy path',
  'explorer.preview.copiedPath': 'Copied',
  'explorer.preview.truncated': 'File truncated — showing partial content',
  'explorer.pane.preview': 'Preview',
  'explorer.pane.changes': 'Changes',
  'explorer.changes.toggle': 'Show Changes',
  'explorer.changes.tooltip.triggeredBy': 'Triggered by: Message #{number}',
  'explorer.changes.tooltip.modifiedBy': 'Modified by',
  'explorer.changes.tooltip.message': 'Message #{number}',
  'explorer.changes.tooltip.and': 'and',
  'explorer.changes.summary.title': 'Changes Summary',
  'explorer.changes.summary.created': 'Created',
  'explorer.changes.summary.modified': 'Modified',
  'explorer.changes.summary.deleted': 'Deleted',
  'explorer.changes.summary.unattributed': 'Unattributed',
  'explorer.changes.filter.banner': 'Showing changes triggered by Message #{number}',
  'explorer.changes.filter.showAll': 'Show All Changes',
  'explorer.changes.review.title': 'Changes',
  'explorer.changes.review.filesChanged': '{count} files',
  'explorer.changes.review.onlyThis': 'Only this message',
  'explorer.changes.review.showAllFiles': 'Show all {count} files',
  'explorer.changes.review.empty': 'No file changes recorded for this session',
  'explorer.changes.review.failed': 'Could not load changes',
  'explorer.changes.review.unattributedNote':
    'Observed in the working tree after the session ran; no message claims them, so no diff was recorded.',
  'explorer.changes.diff.noHunks': 'No diff recorded for this operation',
  'explorer.changes.diff.createdNoHunks': 'File created — its content is the tool call, not a diff',
  'explorer.changes.diff.truncated': 'Diff truncated — the host\u2019s per-file line budget dropped the remaining hunks',
}

/** Locale namespace. */
export const NS = 'explorer'
