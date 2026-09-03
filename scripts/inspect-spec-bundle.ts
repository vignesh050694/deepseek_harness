/**
 * Print what `@deepseek-ai/dsh-spec-packet` makes of one archive, without a
 * database, a sandbox, or the web UI.
 *
 * This exists because the parser meets specification bundles this repository
 * can never contain. Real deliveries are export-controlled and belong nowhere
 * near a git history, so the way to find out whether a new bundle parses is to
 * run this against it locally and read the summary — which carries structure
 * and counts, never specification prose.
 *
 * Usage: `pnpm tsx scripts/inspect-spec-bundle.ts <archive.zip>`
 */

import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { expandArchive } from '../packages/project/spec-packet/src/archive.ts'
import { reduceBundle } from '../packages/project/spec-packet/src/bundle.ts'
import type { DraftPacket } from '../packages/project/spec-packet/src/bundle.ts'

/** Human-readable byte size. */
function humanBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Group packets by the family they declare, preserving build order within each. */
function byFamily(packets: readonly DraftPacket[]): Map<string, DraftPacket[]> {
  const groups = new Map<string, DraftPacket[]>()
  for (const packet of packets) {
    const family = packet.manifest.family ?? packet.manifest.module ?? '(no family)'
    const bucket = groups.get(family)
    if (bucket === undefined) groups.set(family, [packet])
    else bucket.push(packet)
  }
  return groups
}

const target = process.argv[2]
if (target === undefined) {
  console.error('usage: pnpm tsx scripts/inspect-spec-bundle.ts <archive.zip>')
  process.exit(2)
}

const raw = readFileSync(target)
const entries = expandArchive(new Uint8Array(raw))
const draft = reduceBundle(entries)

const known = new Set(draft.packets.map(packet => packet.key))
const lines: string[] = []

lines.push(`Bundle: ${basename(target)}  (${humanBytes(raw.length)} compressed)`)
lines.push(`${String(entries.length)} files expanded, ${String(draft.packets.length)} packets`)
lines.push('')

for (const [family, packets] of byFamily(draft.packets)) {
  lines.push(family)
  for (const packet of packets) {
    const manifest = packet.manifest
    const tags = [
      manifest.status ?? 'no status',
      manifest.shape ?? 'no shape',
      `risk:${manifest.riskTier ?? '?'}`,
      ...manifest.classification?.verdict === undefined ? [] : [`[${manifest.classification.verdict}]`],
      ...manifest.automation?.suitability === undefined ? [] : [manifest.automation.suitability],
      ...manifest.aiCapability === undefined ? [] : [`ai:${manifest.aiCapability}`],
    ]
    lines.push(`  ${packet.key.padEnd(38)} ${tags.join('  ')}`)
    for (const dependency of manifest.dependsOn) {
      lines.push(`    depends_on: ${dependency.ref}${known.has(dependency.ref) ? '' : '   (EXTERNAL — not in bundle)'}`)
    }
    const loadBearing = manifest.openDecisions.filter(decision => decision.loadBearing && decision.ruling === undefined)
    lines.push(
      `    ${String(manifest.transactions.length)} transactions, `
      + `${String(manifest.guards.length)} guards, `
      + `${String(manifest.acceptanceIds.length)} ACs (${String(manifest.goldenSet.length)} golden), `
      + `${String(manifest.openDecisions.length)} open decisions (${String(loadBearing.length)} load-bearing), `
      + `${String(packet.files.length)} files`,
    )
    if (manifest.warnings.length > 0) {
      for (const warning of manifest.warnings) lines.push(`    ! ${warning}`)
    }
  }
  lines.push('')
}

lines.push(`Build order: ${draft.packets.map(packet => packet.key).join(' -> ')}`)

if (draft.conflicts.length > 0) {
  lines.push('')
  lines.push('Conflicts:')
  for (const conflict of draft.conflicts) {
    lines.push(`  ${conflict.key}: ${conflict.reason}`)
    for (const path of conflict.paths) lines.push(`    ${path}`)
  }
}

if (draft.warnings.length > 0) {
  lines.push('')
  lines.push('Warnings:')
  for (const warning of draft.warnings) lines.push(`  ${warning}`)
}

console.log(lines.join('\n'))
