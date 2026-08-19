/**
 * Finding the manifests an analysis reads. Project info's own read is fixed
 * and shallow — the workspace root and nothing else — which is exactly what
 * leaves a monorepo whose manifests all sit one directory below it with no
 * detected stack at all. This walk is the wider net: the same manifest
 * basenames, found at any depth the budget reaches.
 * @module @deepseek-ai/dsh-project-info-llm/walk
 */

import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
// The filesystem seam's `ctx.fs` declaration comes with the entry type its
// listings return. The walk lists through the seam rather than node:fs, so a
// workspace served by a routed provider is walked the same way a local one is.
import type { FsDirEntry } from '@deepseek-ai/dsh-fs'
import { MANIFEST_PATHS } from '@deepseek-ai/dsh-project-info'

/**
 * Basenames the walk collects, taken from project info's own read list so the
 * two halves of the feature look for the same evidence. A path in that list
 * that names a directory (`prisma/schema.prisma`) contributes its basename,
 * which is what finds the same file nested under a package directory.
 */
export const MANIFEST_BASENAMES: ReadonlySet<string> = new Set(
  MANIFEST_PATHS.map(path => path.slice(path.lastIndexOf('/') + 1)),
)

/**
 * Directories never descended into. Every entry is either machine-generated
 * output or a dependency tree: a manifest inside one describes a dependency's
 * project rather than this one, and `node_modules` alone would exhaust any
 * file budget before the workspace's own packages were reached. Directories
 * whose name starts with `.` are skipped by the same rule and are not listed.
 */
export const SKIP_DIRECTORIES: ReadonlySet<string> = new Set([
  'node_modules',
  'bower_components',
  'vendor',
  'dist',
  'build',
  'out',
  'lib',
  'target',
  'coverage',
  'venv',
  'env',
  '__pycache__',
  'site-packages',
  'tmp',
])

/** One manifest the walk found. */
export interface ManifestFile {
  /** Workspace-relative path, `/`-separated. */
  readonly path: string
  /** The filesystem provider's opaque freshness token for it. */
  readonly version: string
}

/** What one walk found, and whether its budget cut the search short. */
export interface ManifestWalk {
  /** The manifests found, shallowest first. */
  readonly files: readonly ManifestFile[]
  /** Whether a budget stopped the walk before the workspace was exhausted. */
  readonly truncated: boolean
}

/** How wide and how deep one walk may search. */
export interface WalkLimits {
  /** Directory levels below the workspace root the walk descends. */
  readonly maxDepth: number
  /** Ceiling on manifests collected; reaching it stops the walk. */
  readonly maxFiles: number
  /** Ceiling on directories listed, which bounds a workspace of many shallow packages. */
  readonly maxDirectories: number
  /** Cancellation for the listings. */
  readonly signal: AbortSignal
}

/** One directory still to list, with the prefix its children's paths carry. */
interface Pending {
  /** Workspace-relative prefix every child path of this directory carries; empty at the root. */
  readonly prefix: string
  /** Levels below the workspace root, which is what the depth budget bounds. */
  readonly depth: number
}

/**
 * Walk a workspace breadth-first and collect every manifest it holds.
 *
 * Breadth-first is what makes the budget spend well: a workspace's own
 * `package.json` and its `frontend/package.json` are found before anything
 * deeper, so a truncated walk still carries the manifests that describe the
 * project rather than an arbitrary corner of it.
 * @param ctx - Plugin context carrying the filesystem seam.
 * @param root - Canonical workspace directory.
 * @param limits - Depth, count, and cancellation budgets for the walk.
 * @returns the manifests found, and whether a budget cut the walk short.
 */
export async function walkManifests(ctx: Context, root: string, limits: WalkLimits): Promise<ManifestWalk> {
  const files: ManifestFile[] = []
  let frontier: Pending[] = [{ prefix: '', depth: 0 }]
  let listed = 0
  let truncated = false
  while (frontier.length > 0) {
    const next: Pending[] = []
    for (const pending of frontier) {
      limits.signal.throwIfAborted()
      if (listed >= limits.maxDirectories) {
        truncated = true
        return { files, truncated }
      }
      listed += 1
      const entries = await listChildren(ctx, root, pending.prefix, limits.signal)
      for (const entry of entries) {
        // A dot-directory is a tool's own state, and a dot-file is not one of
        // the manifest basenames, so one rule covers both.
        if (entry.name.startsWith('.')) continue
        if (entry.type === 'directory') {
          if (pending.depth + 1 <= limits.maxDepth && !SKIP_DIRECTORIES.has(entry.name)) {
            next.push({ prefix: `${pending.prefix}${entry.name}/`, depth: pending.depth + 1 })
          }
          continue
        }
        if (entry.type !== 'file' || !MANIFEST_BASENAMES.has(entry.name)) continue
        if (files.length >= limits.maxFiles) {
          truncated = true
          return { files, truncated }
        }
        files.push({
          path: `${pending.prefix}${entry.name}`,
          version: await freshnessToken(ctx, entry, limits.signal),
        })
      }
    }
    frontier = next
  }
  return { files, truncated }
}

/**
 * The children of one directory, or none when it cannot be listed. A
 * directory that vanished, or one the filesystem policy refuses, contributes
 * nothing: an analysis describes what it could list, and one unreadable
 * directory is never a reason to refuse the whole walk.
 * @param ctx - Plugin context carrying the filesystem seam.
 * @param root - Canonical workspace directory the prefix is relative to.
 * @param prefix - Workspace-relative directory prefix; empty at the root.
 * @param signal - Cancellation, which is rethrown rather than swallowed.
 * @returns the direct children, or an empty list.
 */
async function listChildren(
  ctx: Context,
  root: string,
  prefix: string,
  signal: AbortSignal,
): Promise<readonly FsDirEntry[]> {
  try {
    const target = await ctx.fs.resolve(prefix === '' ? '.' : prefix, { cwd: root, signal })
    return await ctx.fs.listDir(target, signal)
  } catch (error) {
    // Cancellation is the caller's, not this directory's: swallowing it would
    // return a half-walked workspace as a complete one.
    if (signal.aborted) throw error
    return []
  }
}

/**
 * The filesystem provider's freshness token for one child. A listing that
 * carries it costs nothing extra; one that does not is asked, because the
 * token is what makes an unchanged workspace skip its next analysis.
 * @param ctx - Plugin context carrying the filesystem seam.
 * @param entry - The listed child.
 * @param signal - Cancellation for the stat.
 * @returns the token, or the empty string when the provider reports none.
 */
async function freshnessToken(ctx: Context, entry: FsDirEntry, signal: AbortSignal): Promise<string> {
  if (entry.version !== undefined) return String(entry.version)
  const info = await ctx.fs.stat(entry.target, signal)
  return info === undefined ? '' : String(info.version)
}

/**
 * Identity of the manifests one walk found. It changes when a manifest's
 * content changes, when one appears or disappears, and not otherwise — which
 * is the set an analysis reads, so an unchanged identity means a stored
 * answer still describes the workspace.
 * @param files - The manifests one walk found, in any order.
 * @returns the hex identity.
 */
export function manifestFingerprint(files: readonly ManifestFile[]): string {
  const lines = files.map(file => `${file.path}\t${file.version}`).sort()
  return createHash('sha1').update(lines.join('\n')).digest('hex')
}
