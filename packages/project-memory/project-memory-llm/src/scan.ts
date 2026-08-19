/**
 * Workspace enumeration and sampling for the project-memory summarizer: which
 * files exist, which of them the model is allowed to read, which are worth
 * reading first, and the fingerprint that decides whether to summarize at all.
 * @module @deepseek-ai/dsh-project-memory-llm/scan
 */

import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { SubprocessOutcome } from '@deepseek-ai/dsh-subprocess'

/**
 * Version-control directories excluded from every scan. Their contents are
 * machine state, not project description, and `.git` alone can hold more
 * objects than the rest of a workspace put together.
 */
export const VCS_EXCLUDE_GLOBS: readonly string[] = ['.git', '.svn', '.hg', '.bzr', '.jj', '.sl']

/**
 * Paths whose contents must never reach the summarizer. The digest is stored
 * durably and injected into every later session, so a credential read here
 * would be copied into a database row and into model requests indefinitely.
 * Exclusion happens in the enumeration arguments, so an excluded file is
 * never opened rather than merely never quoted.
 */
export const SECRET_EXCLUDE_GLOBS: readonly string[] = [
  '.env',
  '.env.*',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  'id_rsa*',
  'id_ecdsa*',
  'id_ed25519*',
  '.npmrc',
  '.netrc',
  '.pgpass',
  '.credentials.yaml',
  '*credentials*.json',
  '*secret*.json',
  '*.keystore',
  '*.jks',
]

/**
 * Files read first because they describe the project rather than implement
 * it. Matched against the workspace-relative path, case-insensitively, in
 * this order; everything else is ordered by path after them.
 */
export const PRIORITY_PATTERNS: readonly RegExp[] = [
  /^readme(\.[^/]+)?$/i,
  /^(package\.json|pyproject\.toml|go\.mod|cargo\.toml|pom\.xml|build\.gradle(\.kts)?|gemfile|composer\.json|pubspec\.yaml)$/i,
  /^(docker-compose\.ya?ml|dockerfile|makefile|justfile)$/i,
  /^(agents\.md|claude\.md|contributing\.md|architecture\.md)$/i,
  /^(tsconfig\.json|vite\.config\.[jt]s|next\.config\.[jt]s|nest-cli\.json)$/i,
  /^(src\/)?(main|index|app|server|cli)\.[jt]sx?$/i,
  /^(src\/)?(main|app|__init__|manage)\.py$/i,
]

/** One enumerated file and the freshness token that fingerprints it. */
export interface ScannedFile {
  /** Workspace-relative path, POSIX separators as ripgrep emits them. */
  readonly path: string
  /** Opaque freshness token from the filesystem provider. */
  readonly version: string
}

/** What one enumeration found, before any content is read. */
export interface Enumeration {
  /** Every path the scan found, in ripgrep's order, up to the ceiling. */
  readonly paths: readonly string[]
  /** How many paths the enumeration produced before the ceiling applied. */
  readonly totalFiles: number
}

/**
 * Build the ripgrep argument vector for one enumeration.
 * @param excludeGlobs - Globs whose matches must not be listed.
 * @returns the argument vector, without the binary or `--no-config`.
 */
export function buildEnumerationArgv(excludeGlobs: readonly string[]): string[] {
  const argv = ['--files', '--hidden', '--sort=path']
  for (const glob of excludeGlobs) {
    argv.push(`--glob=!${glob}`, `--glob=!**/${glob}`)
  }
  return argv
}

/**
 * Enumerate the workspace's files through the packaged ripgrep binary.
 * Ripgrep's default ignore rules apply, so `.gitignore` is honoured without
 * this package parsing it; `--no-config` is prepended because a host
 * `RIPGREP_CONFIG_PATH` could otherwise inject `--pre` and make ripgrep
 * execute an arbitrary program during a background refresh.
 * @param ctx - Plugin context carrying `ctx.subprocess`.
 * @param path - Canonical workspace directory to enumerate.
 * @param excludeGlobs - Globs whose matches must not be listed.
 * @param maxFiles - Ceiling on listed paths; beyond it the list is cut.
 * @param signal - Cancellation for the spawned process.
 * @returns the enumerated paths and the count found before the ceiling.
 */
export async function enumerateFiles(
  ctx: Context,
  path: string,
  excludeGlobs: readonly string[],
  maxFiles: number,
  signal: AbortSignal,
): Promise<Enumeration> {
  const { rgPath } = await import('@vscode/ripgrep')
  const handle = ctx.subprocess.spawn({
    argv: [rgPath, '--no-config', ...buildEnumerationArgv(excludeGlobs)],
    cwd: path,
    stdio: {
      stdin: 'ignore',
      // One path per line; the cap bounds a pathological workspace before the
      // line split rather than after it.
      stdout: { maxBytes: maxFiles * 4096 },
      stderr: { maxBytes: 65_536 },
    },
    graceMs: 2000,
    signal,
  })
  let outcome: SubprocessOutcome
  try {
    outcome = await handle.done
  } catch (error) {
    throw new Error(`project-memory: enumerating "${path}" failed to start`, { cause: error })
  }
  // Ripgrep exits 1 when it matched nothing, which for `--files` means a
  // workspace with no listable file — an answer, not a failure.
  if (outcome.exitCode !== 0 && outcome.exitCode !== 1) {
    const stderr = handle.collected.stderr?.readFrom(0).text ?? ''
    throw new Error(
      `project-memory: enumerating "${path}" failed: ${stderr.trim() === '' ? `exit ${String(outcome.exitCode)}` : stderr.trim()}`,
    )
  }
  const stdout = handle.collected.stdout?.readFrom(0).text ?? ''
  const all = stdout.split('\n').map(line => line.trim()).filter(line => line.length > 0)
  return { paths: all.slice(0, maxFiles), totalFiles: all.length }
}

/**
 * Rank one path by how well it describes the project; lower sorts earlier.
 * @param path - Workspace-relative path.
 * @returns the matched pattern's index, or one past the last for no match.
 */
export function priorityRank(path: string): number {
  const index = PRIORITY_PATTERNS.findIndex(pattern => pattern.test(path))
  return index === -1 ? PRIORITY_PATTERNS.length : index
}

/**
 * Order enumerated paths so the files that describe the project are read
 * first and the rest follow by path, then keep at most `limit` of them.
 * @param paths - Enumerated workspace-relative paths.
 * @param limit - How many paths may be read.
 * @returns the sampled paths in read order.
 */
export function sampleFiles(paths: readonly string[], limit: number): string[] {
  return [...paths]
    .sort((left, right) => {
      const byRank = priorityRank(left) - priorityRank(right)
      return byRank === 0 ? left.localeCompare(right) : byRank
    })
    .slice(0, limit)
}

/**
 * Fingerprint the sampled files. Freshness tokens come from the filesystem
 * provider, so the fingerprint changes when any sampled file's content
 * changes, is added, or is removed — and does not change when an unsampled
 * file does, which is exactly the set the digest describes.
 * @param files - Sampled files with their freshness tokens.
 * @param totalFiles - How many files the enumeration found.
 * @returns the scan identity.
 */
export function fingerprint(files: readonly ScannedFile[], totalFiles: number): string {
  const hash = createHash('sha1')
  hash.update(`${String(totalFiles)}\n`)
  for (const file of [...files].sort((left, right) => left.path.localeCompare(right.path))) {
    hash.update(`${file.path} ${file.version}\n`)
  }
  return hash.digest('hex')
}
