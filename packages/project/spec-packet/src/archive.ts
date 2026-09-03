/**
 * Recovering files from an uploaded archive, safely.
 *
 * Real SpecWiz deliveries are archives of archives: one download holds a
 * folder of per-family zips, each holding one or more packet directories. So
 * expansion recurses, and every guard here exists because an archive is
 * attacker-shaped input even when the person uploading it is not.
 *
 * Four bounds, all of them the caller's to set: total entries, total
 * uncompressed bytes, one file's bytes, and nesting depth. A zip bomb fails
 * the byte ceiling long before it fails the host.
 *
 * Two path rules, neither of them negotiable: a path may not be absolute and
 * may not traverse upward. Both are checked on the NORMALIZED path, after
 * backslashes are folded, because `..\\..\\etc` is the same attack as
 * `../../etc` and only one of them looks like it.
 *
 * @module @deepseek-ai/dsh-spec-packet/src/archive
 */

import { unzipSync } from 'fflate'
import { SpecPacketError } from './runtime.ts'
import type { ArchiveEntry, ArchiveLimits } from './types.ts'

/** Bounds an ordinary import runs under. */
export const DEFAULT_ARCHIVE_LIMITS: ArchiveLimits = {
  maxEntries: 5000,
  maxTotalBytes: 256 * 1024 * 1024,
  maxFileBytes: 32 * 1024 * 1024,
  maxDepth: 3,
}

/** Whether a name looks like a nested archive worth descending into. */
function isArchive(path: string): boolean {
  return path.toLowerCase().endsWith('.zip')
}

/**
 * Fold an archive path to its canonical relative form, or refuse it.
 *
 * Returns `undefined` for entries that are not files to store — directory
 * markers and macOS resource forks — and throws for the two shapes that are
 * an escape attempt rather than noise.
 *
 * @param raw - the path exactly as the archive recorded it.
 * @returns the normalized relative path, or `undefined` when the entry is not a file.
 * @throws {@link SpecPacketError} when the path is absolute or traverses upward.
 */
export function normalizeArchivePath(raw: string): string | undefined {
  const folded = raw.replaceAll('\\', '/')
  if (folded.endsWith('/')) return undefined
  // Archive tooling on macOS ships a parallel `__MACOSX/` tree of resource
  // forks that mirrors every real path; storing it would double the packet
  // count and put `._SPEC.md` beside every document.
  if (folded.startsWith('__MACOSX/') || folded.includes('/__MACOSX/')) return undefined
  if (folded.split('/').at(-1)?.startsWith('._') === true) return undefined
  if (folded === '' || folded === '.') return undefined

  if (folded.startsWith('/') || /^[a-zA-Z]:/.test(folded)) {
    throw new SpecPacketError(
      `archive entry "${raw}" is an absolute path`,
      'SPEC_BUNDLE_UNSAFE_PATH',
    )
  }
  const segments = folded.split('/').filter(segment => segment.length > 0 && segment !== '.')
  if (segments.includes('..')) {
    throw new SpecPacketError(
      `archive entry "${raw}" traverses outside the archive`,
      'SPEC_BUNDLE_UNSAFE_PATH',
    )
  }
  return segments.join('/')
}

/** Mutable tally shared across every nesting level of one expansion. */
interface Budget {
  entries: number
  bytes: number
}

/** Expand one archive level, appending its files and recursing into nested archives. */
function expandInto(
  out: ArchiveEntry[],
  data: Uint8Array,
  prefix: string,
  depth: number,
  limits: ArchiveLimits,
  budget: Budget,
): void {
  let unzipped: Record<string, Uint8Array>
  try {
    unzipped = unzipSync(data)
  } catch (error) {
    throw new SpecPacketError(
      prefix === ''
        ? `the upload is not a readable zip archive: ${error instanceof Error ? error.message : String(error)}`
        : `nested archive "${prefix}" is not readable and was skipped`,
      'SPEC_BUNDLE_UNREADABLE',
    )
  }

  for (const [raw, bytes] of Object.entries(unzipped)) {
    const relative = normalizeArchivePath(raw)
    if (relative === undefined) continue

    if (bytes.length > limits.maxFileBytes) {
      throw new SpecPacketError(
        `archive entry "${relative}" is ${String(bytes.length)} bytes, over the ${String(limits.maxFileBytes)}-byte per-file ceiling`,
        'SPEC_BUNDLE_TOO_LARGE',
      )
    }
    budget.bytes += bytes.length
    if (budget.bytes > limits.maxTotalBytes) {
      throw new SpecPacketError(
        `the archive expands past the ${String(limits.maxTotalBytes)}-byte ceiling`,
        'SPEC_BUNDLE_TOO_LARGE',
      )
    }

    // A nested archive is descended into and NOT stored: its own entries are
    // the files, and keeping the container as well would double every byte.
    if (isArchive(relative) && depth < limits.maxDepth) {
      const nested = prefix === '' ? relative : `${prefix}/${relative}`
      expandInto(out, bytes, nested.slice(0, -'.zip'.length), depth + 1, limits, budget)
      continue
    }

    budget.entries += 1
    if (budget.entries > limits.maxEntries) {
      throw new SpecPacketError(
        `the archive holds more than ${String(limits.maxEntries)} files`,
        'SPEC_BUNDLE_TOO_LARGE',
      )
    }
    out.push({ path: prefix === '' ? relative : `${prefix}/${relative}`, data: bytes })
  }
}

/**
 * Recover every file from an archive, descending into nested archives.
 *
 * Nested archives are replaced by their contents rather than kept beside
 * them, so the result is one flat file list whose paths still say where each
 * file came from.
 *
 * @param data - the uploaded archive's bytes.
 * @param limits - the bounds this expansion runs under.
 * @returns every recovered file, in the order the archives listed them.
 * @throws {@link SpecPacketError} when the archive is unreadable, unsafe, or over a bound.
 */
export function expandArchive(
  data: Uint8Array,
  limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS,
): readonly ArchiveEntry[] {
  const out: ArchiveEntry[] = []
  expandInto(out, data, '', 1, limits, { entries: 0, bytes: 0 })
  return out
}
