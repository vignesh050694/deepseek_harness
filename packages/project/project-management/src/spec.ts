/**
 * Durable storage-domain declaration for the root-scoped project store.
 * The store is a single global singleton (one shared list across every
 * session), so the spec declares a `global` slot rather than a keyed table.
 * @module @deepseek-ai/dsh-project-management/src/spec
 */

import { z } from 'zod'
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'
import type { Project, ProjectListValue, ProjectRepository, ProjectStory, StorySource } from './types.ts'

const nonNegativeSafeInteger = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)

/** Runtime schema for a repository item inside a project. */
export const projectRepositorySchema = z.object({
  fullName: z.string().min(1),
  name: z.string().optional(),
  url: z.string().optional(),
  defaultBranch: z.string().optional(),
}) as unknown as z.ZodType<ProjectRepository>

/** Runtime schema for one repository's source branch on a story. */
export const storySourceSchema = z.object({
  repository: z.string().min(1),
  baseBranch: z.string().min(1),
}) as unknown as z.ZodType<StorySource>

/** Runtime schema for a story item inside a project. */
export const projectStorySchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  // Module grouping and dependency edges are what a board renders columns and
  // arrows from; omitting them here silently stripped both on every reload.
  moduleId: z.string().optional(),
  moduleName: z.string().optional(),
  dependsOn: z.array(z.string()).optional(),
  dependencyType: z.enum(['finish_to_start', 'start_to_start', 'finish_to_finish', 'start_to_finish']).optional(),
  title: z.string().min(1),
  description: z.string().optional(),
  priority: z.enum(['high', 'medium', 'low']).default('medium'),
  status: z.enum(['backlog', 'planning', 'coding', 'testing', 'deploying', 'done']).default('backlog'),
  // One source branch per repository: a story that branched off a
  // prerequisite carries the prerequisite's branch here, and a schema without
  // the field dropped every one of them on the next hydrate.
  sources: z.array(storySourceSchema).optional(),
  branch: z.string().optional(),
  specBundleId: z.string().optional(),
  specPacketId: z.string().optional(),
  specPacketKey: z.string().optional(),
  createdAt: nonNegativeSafeInteger,
  updatedAt: nonNegativeSafeInteger,
}) as unknown as z.ZodType<ProjectStory>

/** Runtime schema for one stored project. */
export const projectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  repositories: z.array(projectRepositorySchema).default([]),
  stories: z.array(projectStorySchema).optional().default([]),
  createdAt: nonNegativeSafeInteger,
  updatedAt: nonNegativeSafeInteger,
}) as unknown as z.ZodType<Project>

/** Runtime schema for the whole shared project list. */
export const projectListSchema = z.object({
  projects: z.array(projectSchema),
}) as unknown as z.ZodType<ProjectListValue>

/** The root-scoped project domain: one global list in PostgreSQL. */
export const projectDomainSpec = defineDomain({
  name: 'project_management',
  version: 0,
  global: {
    schema: projectListSchema,
    initial: { projects: [] },
  },
  tables: {},
})
