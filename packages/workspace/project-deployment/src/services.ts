/**
 * Service discovery: the directories inside one workspace that hold a build
 * manifest of their own, which is what makes a monorepo more than one
 * deployable.
 * @module @deepseek-ai/dsh-project-deployment/src/services
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-fs'

/**
 * A manifest at the root of a directory is what marks that directory as
 * something deployable on its own. The list is the intersection of the
 * ecosystems the step derivation can write commands for; a manifest outside it
 * would mark a service whose commands nothing here could state.
 */
export const SERVICE_MANIFESTS: readonly string[] = [
  'package.json',
  'pyproject.toml',
  'requirements.txt',
  'go.mod',
  'Cargo.toml',
]

/**
 * Directories the scan never descends into: build output, dependency trees,
 * and virtual environments all hold manifests that describe someone else's
 * project, and a service derived from one would deploy a dependency. Hidden
 * directories are excluded wholesale by the scan itself, which covers `.git`,
 * `.venv`, and every framework cache alongside them.
 */
const SKIPPED = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  'target',
  'venv',
  '__pycache__',
  'coverage',
])

/** The workspace root's own directory name in every workspace-relative path. */
export const ROOT_DIRECTORY = '.'

/**
 * Find the directories inside one workspace that hold a build manifest.
 *
 * The scan is bounded on both axes because it runs on every read of the
 * Deployment surface: it descends `maxDepth` levels and stops after
 * `maxServices` directories, in breadth-first order, so a workspace with more
 * services than the cap reports the shallowest ones rather than an arbitrary
 * subset. The root is always first when it holds a manifest of its own, since
 * that is the service a single-project workspace has.
 *
 * A directory that cannot be listed contributes nothing rather than failing
 * the scan: a permission-refused subdirectory is a service this surface cannot
 * describe, not a workspace it cannot read.
 * @param ctx - Host context carrying the filesystem seam.
 * @param path - Canonical workspace directory.
 * @param maxDepth - How many levels below the root to descend; `0` reads the root only.
 * @param maxServices - Ceiling on the number of directories reported.
 * @param signal - Cancellation for the whole scan.
 * @returns workspace-relative directories, the root reported as `.`.
 */
export async function discoverServiceRoots(
  ctx: Context,
  path: string,
  maxDepth: number,
  maxServices: number,
  signal: AbortSignal,
): Promise<string[]> {
  const found: string[] = []
  let frontier: string[] = [ROOT_DIRECTORY]
  for (let depth = 0; depth <= maxDepth && frontier.length > 0 && found.length < maxServices; depth += 1) {
    const next: string[] = []
    for (const directory of frontier) {
      signal.throwIfAborted()
      const entries = await listDirectory(ctx, path, directory, signal)
      if (entries.some(entry => entry.type === 'file' && SERVICE_MANIFESTS.includes(entry.name))) {
        found.push(directory)
        if (found.length === maxServices) return found
      }
      for (const entry of entries) {
        if (entry.type !== 'directory' || SKIPPED.has(entry.name) || entry.name.startsWith('.')) continue
        next.push(directory === ROOT_DIRECTORY ? entry.name : `${directory}/${entry.name}`)
      }
    }
    frontier = next.sort()
  }
  return found
}

/** List one workspace-relative directory, reporting an unreadable one as empty. */
async function listDirectory(
  ctx: Context,
  path: string,
  directory: string,
  signal: AbortSignal,
): Promise<Array<{ name: string; type: 'file' | 'directory' | 'other' }>> {
  try {
    const target = await ctx.fs.resolve(directory, { cwd: path, signal })
    return await ctx.fs.listDir(target, signal)
  } catch {
    // Missing, not a directory, or refused by the filesystem policy — all
    // three mean this directory contributes no service. An abort that lands
    // mid-listing is reported by the scan's own `throwIfAborted` on the next
    // directory rather than here.
    return []
  }
}
