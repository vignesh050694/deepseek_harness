/**
 * The project-memory domain declaration: the durable digest record and the
 * `defineDomain` spec the runtime opens.
 * @module @deepseek-ai/dsh-project-memory/src/spec
 */

import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type { ProjectMemorySource, ProjectMemoryStatus } from './types.ts'

const nonNegativeSafeInteger = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)

/** Runtime schema for the closed status vocabulary. */
export const projectMemoryStatusSchema = z.union([
  z.literal('ok'),
  z.literal('empty'),
]) satisfies z.ZodType<ProjectMemoryStatus>

/** Runtime schema for the closed authorship vocabulary. */
export const projectMemorySourceSchema = z.union([
  z.literal('generated'),
  z.literal('user'),
]) satisfies z.ZodType<ProjectMemorySource>

/**
 * Durable shape of one workspace's project memory. The workspace id is the
 * record key, so it is not repeated in the record; the runtime stamps it back
 * on when it projects a {@link ProjectMemoryDigest}.
 */
export const projectMemoryRecord = z.object({
  digest: z.string(),
  status: projectMemoryStatusSchema,
  generatedAt: z.string(),
  checkedAt: z.string(),
  scanFingerprint: z.string(),
  sampledFiles: nonNegativeSafeInteger,
  totalFiles: nonNegativeSafeInteger,
  source: projectMemorySourceSchema,
})

/** One stored digest record, inferred from {@link projectMemoryRecord}. */
export type ProjectMemoryRecord = z.infer<typeof projectMemoryRecord>

/**
 * The project-memory domain spec: one `digests` table keyed by
 * {@link WorkspaceId}, with no global singleton — the registry's workspace
 * order is the only ordering that exists, and it belongs to the workspace
 * domain.
 */
export const projectMemoryDomainSpec = defineDomain({
  name: 'project_memory',
  // 1 adds the required `source` field. A medium stamped 0 rejects at open
  // rather than reading a record whose authorship cannot be established —
  // treating a pre-`source` row as generated would let a sweep overwrite a
  // digest a person may have written.
  version: 1,
  tables: { digests: domainTable<WorkspaceId, ProjectMemoryRecord>(projectMemoryRecord) },
})
