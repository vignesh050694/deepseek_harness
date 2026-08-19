/**
 * Result-time contextual diff presentation for write and edit. Storage returns before/after
 * text; this model-facing layer derives one three-line-context card per applied hunk.
 * @module @deepseek-ai/dsh-tool-fs/src/diff
 */

import { structuredPatch } from 'diff'
import type { FileDiff } from '@deepseek-ai/dsh-tools'

/** Context lines shown on each side of an applied hunk. */
export const DIFF_CONTEXT = 3

/** What one applied `write` or `edit` did to the file it names. */
export type FsMutationOperation = 'create' | 'update'

/**
 * The `write`/`edit` tools' `tool/result` `meta` payload: the mutated file,
 * what happened to it, and the applied contextual-diff hunks. Attached
 * opaquely (as `unknown`) on the tool result and persisted with the session
 * log — it must be JSON-serializable (the session validates this at `append`),
 * so `presentResult` reproduces the diff card on replay. The producing tool
 * owns and narrows this shape.
 *
 * `diffs` is empty for a creation and for an overwrite that changed nothing:
 * a create's full content is already the `tool/call` arguments, and repeating
 * it here would store every created file twice in the log. `path` and
 * `operation` therefore carry the facts a reader cannot recover from `diffs`
 * alone, and a hunk's `oldText: null` continues to mean a pure insertion
 * WITHIN a file rather than the creation of one.
 */
export type FsDiffMeta = {
  /** Backend-resolved path of the mutated file. */
  path: string
  /** Whether the call created the file or updated an existing one. */
  operation: FsMutationOperation
  /** Applied hunks; empty for a creation or a no-op overwrite. */
  diffs: FileDiff[]
}

/**
 * Compute one {@link FileDiff} per hunk between `before` and `after`, each carrying the
 * applied change plus {@link DIFF_CONTEXT} context lines. Pure insertions use `oldText: null`,
 * patch-only no-newline markers are omitted, and scattered replacements remain separate hunks.
 *
 * @param path - the path stamped on every produced diff (the model-facing `file_path`; the
 *   bridge relativizes it).
 * @param before - the file text before the change (the backend's LF-normalized diff basis).
 * @param after - the file text after the change, on the same basis.
 * @returns one diff per applied hunk, in file order; empty when the texts are identical.
 */
export function computeHunkDiffs(path: string, before: string, after: string): FileDiff[] {
  const patch = structuredPatch('', '', before, after, undefined, undefined, { context: DIFF_CONTEXT })
  const diffs: FileDiff[] = []
  for (const hunk of patch.hunks) {
    const oldLines: string[] = []
    const newLines: string[] = []
    for (const line of hunk.lines) {
      // The unified-diff marker for a missing trailing newline annotates the
      // patch, not the content — skip it so it never leaks into a diff block.
      if (line.startsWith('\\')) continue
      const text = line.slice(1)
      if (line.startsWith('-')) {
        oldLines.push(text)
      } else if (line.startsWith('+')) {
        newLines.push(text)
      } else {
        // A context (unchanged) line appears on both sides.
        oldLines.push(text)
        newLines.push(text)
      }
    }
    diffs.push({ path, oldText: oldLines.length > 0 ? oldLines.join('\n') : null, newText: newLines.join('\n') })
  }
  return diffs
}

/** Whether `value` is a valid {@link FileDiff} (defensive narrowing from opaque `meta`). */
function isFileDiff(value: unknown): value is FileDiff {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const { path, oldText, newText } = value as Record<string, unknown>
  return typeof path === 'string'
    && (oldText === null || typeof oldText === 'string')
    && typeof newText === 'string'
}

/**
 * Narrow opaque live or replayed result metadata to non-empty file diffs. Malformed metadata
 * returns `undefined` so presentation can fall back instead of throwing during replay.
 * @param meta - result metadata.
 * @returns validated hunks, or `undefined` for absent or malformed data.
 */
export function diffsFromMeta(meta: unknown): FileDiff[] | undefined {
  if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) return undefined
  const diffs = (meta as Record<string, unknown>).diffs
  if (!Array.isArray(diffs) || diffs.length === 0 || !diffs.every(isFileDiff)) return undefined
  return diffs
}

/**
 * Narrow opaque live or replayed result metadata to the mutated file and what
 * happened to it. Independent of {@link diffsFromMeta} because a creation
 * carries this record with no hunks at all.
 * @param meta - result metadata.
 * @returns the resolved path and operation, or `undefined` for absent or malformed data.
 */
export function mutationFromMeta(
  meta: unknown,
): { path: string; operation: FsMutationOperation } | undefined {
  if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) return undefined
  const record = meta as Record<string, unknown>
  const path = record.path
  const operation = record.operation
  if (typeof path !== 'string' || path === '') return undefined
  if (operation !== 'create' && operation !== 'update') return undefined
  return { path, operation }
}
