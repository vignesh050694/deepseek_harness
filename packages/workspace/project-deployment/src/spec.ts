/**
 * The project-deployment domain declaration: the durable configuration record
 * and the `defineDomain` spec the runtime opens.
 * @module @deepseek-ai/dsh-project-deployment/src/spec
 */

import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type { DeploymentStepKind } from './types.ts'

/** Runtime schema for the closed step-kind vocabulary. */
export const deploymentStepKindSchema = z.union([
  z.literal('install'),
  z.literal('build'),
  z.literal('migrate'),
  z.literal('start'),
  z.literal('custom'),
]) satisfies z.ZodType<DeploymentStepKind>

/**
 * Durable shape of one saved step. Evidence is absent by construction: a
 * derived step is never stored, and a step a person saved is proven by nothing
 * in the project.
 */
export const deploymentStepRecord = z.object({
  kind: deploymentStepKindSchema,
  description: z.string(),
  command: z.string(),
  workingDirectory: z.string(),
})

/**
 * Durable shape of the steps a person saved: the list itself, and the
 * fingerprint of the derivation it was saved against, which is what a later
 * read compares the current derivation to.
 */
export const savedStepsRecord = z.object({
  steps: z.array(deploymentStepRecord),
  derivedFingerprint: z.string(),
})

/**
 * Durable shape of one workspace's deployment configuration. The workspace id
 * is the record key, so it is not repeated in the record.
 *
 * `steps` is `null` until a person saves a list, which is the difference
 * between a workspace whose steps are derived on every read and one that
 * deliberately has none: a saved empty list is a person deleting every step.
 *
 * Variables are stored as names only. Each value lives in the credential store
 * under the reference `credentialRefFor` derives, which is why this record can
 * be read, copied, and logged without exposing a secret.
 */
export const deploymentConfigRecord = z.object({
  steps: savedStepsRecord.nullable(),
  variableKeys: z.array(z.string()),
  updatedAt: z.string(),
})

/** One stored deployment configuration, inferred from {@link deploymentConfigRecord}. */
export type DeploymentConfigRecord = z.infer<typeof deploymentConfigRecord>

/**
 * The project-deployment domain spec: one `configs` table keyed by
 * {@link WorkspaceId}, with no global singleton — a deployment configuration
 * belongs to exactly one workspace and nothing orders them.
 */
export const deploymentDomainSpec = defineDomain({
  name: 'project_deployment',
  version: 0,
  tables: { configs: domainTable<WorkspaceId, DeploymentConfigRecord>(deploymentConfigRecord) },
})
