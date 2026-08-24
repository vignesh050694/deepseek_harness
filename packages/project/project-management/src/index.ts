/**
 * Root-scoped project management domain: durable multi-repository project store
 * behind the Web Projects management surface.
 * @module @deepseek-ai/dsh-project-management
 */

import { randomUUID } from 'node:crypto'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import type { DomainGlobal } from '@deepseek-ai/dsh-storage-domain'
import type {} from '@deepseek-ai/dsh-storage-domain'
import { projectDomainSpec } from './spec.ts'
import { ProjectError } from './runtime.ts'
import type {
  CreateProjectRequest,
  CreateProjectResult,
  DeleteProjectRequest,
  DeleteProjectResult,
  Project,
  ProjectListResult,
  ProjectListValue,
  ProjectRepository,
} from './types.ts'

export type * from './types.ts'
export { projectDomainSpec, projectListSchema, projectSchema, projectRepositorySchema } from './spec.ts'
export { ProjectError } from './runtime.ts'
export type { ProjectErrorCode } from './runtime.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    projects: ProjectService
  }
}

/** Deployment configuration for project management. */
export interface Config {}

export const Config: z<Config> = z.object({})

export const name = 'project-management'
export const inject = ['storageDomain']

function resolveName(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ProjectError('project name must be a non-empty string', 'PROJECT_INVALID_NAME')
  }
  return value.trim()
}

function resolveOptional(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function snapshotProject(project: Project): Project {
  return Object.freeze({
    id: project.id,
    name: project.name,
    ...project.description !== undefined ? { description: project.description } : {},
    repositories: Object.freeze([...project.repositories]),
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  })
}

function snapshotList(value: ProjectListValue): ProjectListResult {
  return Object.freeze({ projects: Object.freeze(value.projects.map(snapshotProject)) })
}

/**
 * The ProjectService: manages projects and multi-repo bindings in storage.
 */
export class ProjectService extends TypertRemoteService {
  static inject = ['storageDomain']
  static Config: z<Config> = Config

  private store?: DomainGlobal<ProjectListValue>

  constructor(ctx: Context, readonly config: Config = {}) {
    super(ctx, 'projects')
  }

  /** Open and own the root-scoped project domain global. */
  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(projectDomainSpec)
    this.ctx.effect(() => async () => {
      await domain.close()
    }, 'project-management.domainClose')
    this.store = domain.global
  }

  private requireStore(): DomainGlobal<ProjectListValue> {
    if (this.store === undefined) {
      throw new Error('project-management: durable domain is not initialized')
    }
    return this.store
  }

  /**
   * List all stored projects.
   */
  @Remote('list')
  list(): Promise<ProjectListResult> {
    const store = this.requireStore()
    return Promise.resolve(snapshotList(store.get()))
  }

  /**
   * Create a new project with optional linked repositories.
   */
  @Remote('create')
  async create(request: CreateProjectRequest): Promise<CreateProjectResult> {
    const name = resolveName(request.name)
    const description = resolveOptional(request.description)

    const repositories: ProjectRepository[] = Array.isArray(request.repositories)
      ? request.repositories.map((r: ProjectRepository) => ({
        fullName: String(r.fullName).trim(),
        ...typeof r.name === 'string' && r.name.trim().length > 0 ? { name: r.name.trim() } : {},
        ...typeof r.url === 'string' && r.url.trim().length > 0 ? { url: r.url.trim() } : {},
        ...typeof r.defaultBranch === 'string' && r.defaultBranch.trim().length > 0
          ? { defaultBranch: r.defaultBranch.trim() }
          : {},
      }))
      : []

    const now = Date.now()
    const project: Project = Object.freeze({
      id: randomUUID(),
      name,
      ...description !== undefined ? { description } : {},
      repositories: Object.freeze(repositories),
      createdAt: now,
      updatedAt: now,
    })

    const store = this.requireStore()
    const current = store.get()
    await store.set(Object.freeze({
      projects: Object.freeze([...current.projects, project]),
    }))

    return { project: snapshotProject(project) }
  }

  /**
   * Delete a project by id.
   */
  @Remote('delete')
  async delete(request: DeleteProjectRequest): Promise<DeleteProjectResult> {
    if (typeof request.id !== 'string' || request.id.length === 0) {
      throw new ProjectError('project id is required', 'PROJECT_NOT_FOUND')
    }
    const store = this.requireStore()
    const current = store.get()
    await store.set(Object.freeze({
      projects: Object.freeze(current.projects.filter(p => p.id !== request.id)),
    }))
    return { ok: true }
  }
}

export function apply(ctx: Context, config: Config) {
  ctx.plugin(ProjectService, config)
}

export default ProjectService
