/**
 * Durable storage-domain declaration for the spec-packet domain.
 *
 * Four tables, not a global list, and the split is the whole design. A real
 * bundle is roughly a megabyte of specification across a hundred-odd files,
 * with single documents near fifty kilobytes. The neighbouring domains
 * (`projects`, `storyRuns`) keep their state in a global singleton, which is
 * rewritten whole on every mutation — putting specification text there would
 * make every kanban drag rewrite a megabyte.
 *
 * So: `bundles` and `packets` hold metadata a listing needs, `files` holds one
 * row per document so reading a bundle never loads its prose, and `sources`
 * holds the uploaded archive itself. The archive is kept because a parser
 * improvement should be re-runnable against what was actually uploaded rather
 * than requiring the operator to find the zip again.
 *
 * @module @deepseek-ai/dsh-spec-packet/src/spec
 */

import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { SpecBundle, SpecPacket } from './types.ts'

const nonNegativeSafeInteger = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)

/** Runtime schema for one file's metadata. */
export const specPacketFileSchema = z.object({
  role: z.union([
    z.literal('packet'), z.literal('spec'), z.literal('scenarios'), z.literal('task'),
    z.literal('help'), z.literal('review'), z.literal('confirmation-a'),
    z.literal('confirmation-b'), z.literal('technical-log'), z.literal('itar-scan'),
    z.literal('prototype'), z.literal('adr'), z.literal('other'),
  ]),
  path: z.string().min(1),
  name: z.string().min(1),
  bytes: nonNegativeSafeInteger,
  sha256: z.string().min(1),
  binary: z.boolean(),
})

/** Runtime schema for one declared prerequisite. */
export const specDependencySchema = z.object({
  ref: z.string().min(1),
  status: z.string().optional(),
  note: z.string().optional(),
  resolved: z.boolean(),
})

/** Runtime schema for one transaction. */
export const specTransactionSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  endpoints: z.array(z.string()),
  ac: z.array(z.string()),
})

/** Runtime schema for one guard. */
export const specGuardSchema = z.object({
  id: z.string().min(1),
  mode: z.string(),
  on: z.array(z.string()),
  rule: z.string(),
  ownerPacket: z.string().optional(),
})

/** Runtime schema for one declared lifecycle. */
export const specStateMachineSchema = z.object({
  entity: z.string().min(1),
  guardPrefix: z.string().optional(),
  states: z.array(z.string()),
  terminal: z.array(z.string()),
  esignTransitions: z.array(z.string()),
  ownerPacket: z.string().optional(),
  note: z.string().optional(),
})

/** Runtime schema for one open decision. */
export const specOpenDecisionSchema = z.object({
  id: z.string().min(1),
  decision: z.string(),
  loadBearing: z.boolean(),
  ruling: z.string().optional(),
  owner: z.string().optional(),
  note: z.string().optional(),
})

/** Runtime schema for one stored packet. */
export const specPacketSchema = z.object({
  id: z.string().min(1),
  bundleId: z.string().min(1),
  key: z.string().min(1),
  title: z.string(),
  family: z.string().optional(),
  module: z.string().optional(),
  status: z.string().optional(),
  shape: z.string().optional(),
  riskTier: z.string().optional(),
  classification: z.object({
    verdict: z.string().optional(),
    packetScope: z.string().optional(),
    usPersonRequired: z.boolean().optional(),
    basis: z.string().optional(),
  }).optional(),
  automation: z.object({
    suitability: z.string().optional(),
    lane: z.string().optional(),
    reason: z.string().optional(),
  }).optional(),
  aiCapability: z.string().optional(),
  contexts: z.array(z.string()),
  dependsOn: z.array(specDependencySchema),
  downstreamConsumers: z.array(z.string()),
  transactions: z.array(specTransactionSchema),
  guards: z.array(specGuardSchema),
  // `.default([])` so a packet stored before lifecycles were modelled still parses.
  stateMachines: z.array(specStateMachineSchema).default([]),
  screens: z.array(z.string()),
  protectedPaths: z.array(z.string()),
  acceptanceIds: z.array(z.string()),
  goldenSet: z.array(z.string()),
  crossCuttingAc: z.array(z.string()),
  openDecisions: z.array(specOpenDecisionSchema),
  doneWhen: z.string().optional(),
  files: z.array(specPacketFileSchema),
  warnings: z.array(z.string()),
  raw: z.string(),
}) as unknown as z.ZodType<SpecPacket>

/** Runtime schema for one stored bundle. */
export const specBundleSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  name: z.string(),
  sourceSha256: z.string(),
  sourceBytes: nonNegativeSafeInteger,
  packetKeys: z.array(z.string()),
  order: z.array(z.string()),
  conflicts: z.array(z.object({
    key: z.string(),
    reason: z.string(),
    paths: z.array(z.string()),
  })),
  warnings: z.array(z.string()),
  importedAt: nonNegativeSafeInteger,
}) as unknown as z.ZodType<SpecBundle>

/** One stored document's content. */
export interface StoredSpecFile {
  /** The packet this file belongs to. */
  readonly packetId: string
  /** Bundle-relative path, matching the packet's file metadata. */
  readonly path: string
  /** Text content, or base64 for a binary file. */
  readonly content: string
}

/** Runtime schema for one stored document. */
export const storedSpecFileSchema = z.object({
  packetId: z.string().min(1),
  path: z.string().min(1),
  content: z.string(),
}) as unknown as z.ZodType<StoredSpecFile>

/** The uploaded archive, kept so a later parser can be re-run against it. */
export interface StoredSpecSource {
  /** The bundle this archive produced. */
  readonly bundleId: string
  /** The archive, base64-encoded. */
  readonly dataBase64: string
  /** Byte length of the decoded archive. */
  readonly bytes: number
  /** SHA-256 of the decoded archive. */
  readonly sha256: string
}

/** Runtime schema for one stored archive. */
export const storedSpecSourceSchema = z.object({
  bundleId: z.string().min(1),
  dataBase64: z.string(),
  bytes: nonNegativeSafeInteger,
  sha256: z.string(),
}) as unknown as z.ZodType<StoredSpecSource>

/** The spec-packet domain: bundles, packets, their documents, and the archives. */
export const specPacketDomainSpec = defineDomain({
  name: 'spec_packet',
  version: 0,
  tables: {
    bundles: domainTable<string, SpecBundle>(specBundleSchema),
    packets: domainTable<string, SpecPacket>(specPacketSchema),
    files: domainTable<string, StoredSpecFile>(storedSpecFileSchema),
    sources: domainTable<string, StoredSpecSource>(storedSpecSourceSchema),
  },
})
