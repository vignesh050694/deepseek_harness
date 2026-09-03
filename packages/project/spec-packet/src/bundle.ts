/**
 * Reducing an expanded archive to the packets a project board is built from.
 *
 * This is where the archive stops being files and becomes work: directories
 * holding a `packet.yaml` are packets, everything beside one belongs to it,
 * duplicates are collapsed, and the survivors are ordered by the dependencies
 * they declare.
 *
 * The duplicate rule is the one worth stating. A SpecWiz delivery ships each
 * family's zip with its prerequisites included, so the same packet legitimately
 * arrives twice — in one real bundle `ncr-coq-posting-01` appears in both
 * `mrb-disposition-01.zip` and its own. Identical copies are the normal case
 * and are collapsed silently by content hash. Copies that DIFFER are the
 * abnormal case: the first is kept and the collision is reported, because
 * picking one silently would hide that two versions of a specification are in
 * circulation.
 *
 * @module @deepseek-ai/dsh-spec-packet/src/bundle
 */

import { createHash } from 'node:crypto'
import { orderPackets } from './graph.ts'
import { PACKET_MANIFEST, normalizeFileName, parsePacketManifest, roleOf } from './packet.ts'
import type {
  ArchiveEntry,
  SpecBundleConflict,
  SpecDependency,
  SpecPacketFile,
} from './types.ts'
import type { ParsedManifest } from './packet.ts'

/** One packet recovered from an archive, before durable ids are minted. */
export interface DraftPacket {
  /** `packet_id`, or the directory name when the manifest named none. */
  readonly key: string
  /** The directory this packet was found in, bundle-relative. */
  readonly directory: string
  /** Everything the manifest declared. */
  readonly manifest: ParsedManifest
  /** The manifest text, verbatim. */
  readonly raw: string
  /** This packet's files, manifest included. */
  readonly files: readonly SpecPacketFile[]
  /** Content of each file, keyed by bundle-relative path. */
  readonly contents: ReadonlyMap<string, string>
  /** Hash over every file, used to recognise an identical duplicate. */
  readonly digest: string
}

/** Everything one archive reduced to. */
export interface DraftBundle {
  /** The packets, in dependency order. */
  readonly packets: readonly DraftPacket[]
  /** Duplicate or contradictory packets found while reducing. */
  readonly conflicts: readonly SpecBundleConflict[]
  /** Bundle-level notes, distinct from any one packet's warnings. */
  readonly warnings: readonly string[]
}

/** Text file extensions stored as text; everything else is stored base64. */
const TEXT_EXTENSIONS = new Set([
  'md', 'markdown', 'yaml', 'yml', 'json', 'txt', 'html', 'htm', 'css', 'csv',
  'js', 'ts', 'sql', 'toml', 'ini', 'cfg', 'xml', 'svg',
])

/** SHA-256 of some bytes, hex-encoded. */
function sha256(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

/** Whether a file is stored as text rather than base64. */
function isTextFile(name: string): boolean {
  const extension = name.toLowerCase().split('.').at(-1) ?? ''
  return TEXT_EXTENSIONS.has(extension)
}

/** The directory part of a bundle-relative path, `''` at the root. */
function directoryOf(path: string): string {
  const cut = path.lastIndexOf('/')
  return cut === -1 ? '' : path.slice(0, cut)
}

/** The base name of a bundle-relative path. */
function baseNameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/**
 * Reduce expanded archive entries to ordered packets.
 *
 * @param entries - every file recovered from the archive.
 * @returns the packets in dependency order, plus what could not be reconciled.
 */
export function reduceBundle(entries: readonly ArchiveEntry[]): DraftBundle {
  const warnings: string[] = []
  const conflicts: SpecBundleConflict[] = []

  const byDirectory = new Map<string, ArchiveEntry[]>()
  for (const entry of entries) {
    const directory = directoryOf(entry.path)
    const bucket = byDirectory.get(directory)
    if (bucket === undefined) byDirectory.set(directory, [entry])
    else bucket.push(entry)
  }

  const manifestDirectories = [...byDirectory.entries()]
    .filter(([, files]) => files.some(file => normalizeFileName(baseNameOf(file.path)) === normalizeFileName(PACKET_MANIFEST)))
    .map(([directory]) => directory)

  if (manifestDirectories.length === 0) {
    return {
      packets: [],
      conflicts: [],
      warnings: ['no packet.yaml was found anywhere in the archive'],
    }
  }

  const decoder = new TextDecoder()
  const drafts: DraftPacket[] = []

  for (const directory of manifestDirectories) {
    const files = byDirectory.get(directory) ?? []
    const contents = new Map<string, string>()
    const metadata: SpecPacketFile[] = []
    let raw = ''

    // Sorted so the digest is stable regardless of the order the archive
    // listed them: an identical duplicate must hash identically.
    for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
      const name = baseNameOf(file.path)
      const text = isTextFile(name)
      metadata.push({
        role: roleOf(name),
        path: file.path,
        name,
        bytes: file.data.length,
        sha256: sha256(file.data),
        binary: !text,
      })
      contents.set(
        file.path,
        text ? decoder.decode(file.data) : Buffer.from(file.data).toString('base64'),
      )
      if (normalizeFileName(name) === normalizeFileName(PACKET_MANIFEST)) {
        raw = decoder.decode(file.data)
      }
    }

    const manifest = parsePacketManifest(raw)
    const key = manifest.key ?? baseNameOf(directory)
    if (manifest.key === undefined) {
      warnings.push(`packet in "${directory}" names no packet_id; its directory name was used`)
    }

    drafts.push({
      key,
      directory,
      manifest,
      raw,
      files: metadata,
      contents,
      // Hashed on the name WITHIN the packet directory, never the bundle path:
      // the same packet ships inside two family archives at two different
      // paths, and hashing the path would make every such copy a conflict.
      digest: sha256(Buffer.from(
        metadata
          .map(file => `${file.path.slice(directory.length + 1)}:${file.sha256}`)
          .join('\n'),
      )),
    })
  }

  const kept = new Map<string, DraftPacket>()
  for (const draft of drafts) {
    const existing = kept.get(draft.key)
    if (existing === undefined) {
      kept.set(draft.key, draft)
      continue
    }
    if (existing.digest === draft.digest) continue
    conflicts.push({
      key: draft.key,
      reason: 'the archive holds two different versions of this packet; the first was kept',
      paths: [existing.directory, draft.directory],
    })
  }

  const survivors = [...kept.values()]
  const known = new Set(survivors.map(packet => packet.key))
  const { order, cycle } = orderPackets(survivors.map(packet => ({
    key: packet.key,
    dependsOn: packet.manifest.dependsOn.map(dependency => dependency.ref),
  })))

  if (cycle.length > 0) {
    conflicts.push({
      key: cycle.join(', '),
      reason: 'these packets depend on each other, so no build order satisfies them all',
      paths: survivors.filter(packet => cycle.includes(packet.key)).map(packet => packet.directory),
    })
  }

  const position = new Map(order.map((key, index) => [key, index]))
  const ordered = [...survivors].sort((a, b) =>
    (position.get(a.key) ?? 0) - (position.get(b.key) ?? 0))

  const external = new Set(
    survivors.flatMap(packet => packet.manifest.dependsOn.map(dependency => dependency.ref))
      .filter(ref => !known.has(ref)),
  )
  if (external.size > 0) {
    warnings.push(
      `these prerequisites are not in the archive and are treated as already present: ${[...external].sort().join(', ')}`,
    )
  }

  return { packets: ordered, conflicts, warnings }
}

/**
 * Mark each declared dependency with whether the bundle satisfies it.
 * @param dependencies - the packet's declared prerequisites.
 * @param known - every packet key in the same bundle.
 * @returns the dependencies, each carrying its resolution.
 */
export function resolveDependencies(
  dependencies: readonly Omit<SpecDependency, 'resolved'>[],
  known: ReadonlySet<string>,
): readonly SpecDependency[] {
  return dependencies.map(dependency => ({ ...dependency, resolved: known.has(dependency.ref) }))
}
