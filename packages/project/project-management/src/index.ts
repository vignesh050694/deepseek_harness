/**
 * Root-scoped project management domain: durable multi-repository project store
 * and project stories kanban board behind the Web Projects management surface.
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
  CreateStoryRequest,
  CreateStoryResult,
  DeleteProjectRequest,
  DeleteProjectResult,
  DeleteStoryRequest,
  DeleteStoryResult,
  Project,
  ProjectListResult,
  ProjectListValue,
  ProjectRepository,
  ProjectStory,
  StoryPriority,
  UpdateStoryStatusRequest,
  UpdateStoryStatusResult,
} from './types.ts'

export type * from './types.ts'
export { projectDomainSpec, projectListSchema, projectSchema, projectRepositorySchema, projectStorySchema } from './spec.ts'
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

function snapshotStory(story: ProjectStory): ProjectStory {
  return Object.freeze({
    id: story.id,
    projectId: story.projectId,
    ...story.moduleId !== undefined ? { moduleId: story.moduleId } : {},
    ...story.moduleName !== undefined ? { moduleName: story.moduleName } : {},
    ...story.dependsOn !== undefined ? { dependsOn: story.dependsOn } : {},
    ...story.dependencyType !== undefined ? { dependencyType: story.dependencyType } : {},
    title: story.title,
    ...story.description !== undefined ? { description: story.description } : {},
    priority: story.priority,
    status: story.status,
    ...story.sources !== undefined ? { sources: story.sources } : {},
    ...story.branch !== undefined ? { branch: story.branch } : {},
    ...story.specBundleId !== undefined ? { specBundleId: story.specBundleId } : {},
    ...story.specPacketId !== undefined ? { specPacketId: story.specPacketId } : {},
    ...story.specPacketKey !== undefined ? { specPacketKey: story.specPacketKey } : {},
    createdAt: story.createdAt,
    updatedAt: story.updatedAt,
  })
}

function snapshotProject(project: Project): Project {
  return Object.freeze({
    id: project.id,
    name: project.name,
    ...project.description !== undefined ? { description: project.description } : {},
    ...project.modules !== undefined ? { modules: Object.freeze([...project.modules]) } : {},
    repositories: Object.freeze([...project.repositories]),
    stories: Object.freeze((project.stories ?? []).map(snapshotStory)),
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  })
}

function snapshotList(value: ProjectListValue): ProjectListResult {
  return Object.freeze({ projects: Object.freeze(value.projects.map(snapshotProject)) })
}

/**
 * The ProjectService: manages projects and stories in PostgreSQL storage.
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
   * @returns List of all stored projects.
   */
  @Remote('list')
  list(): Promise<ProjectListResult> {
    const store = this.requireStore()
    return Promise.resolve(snapshotList(store.get()))
  }

  /**
   * Create a new project with optional linked repositories.
   * @param request - Project creation payload with name, description, and repositories.
   * @returns Created project snapshot.
   */
  @Remote('create')
  async create(request: CreateProjectRequest): Promise<CreateProjectResult> {
    const name = resolveName(request.name)
    const description = resolveOptional(request.description)

    const repositories: ProjectRepository[] = Array.isArray(request.repositories)
      ? request.repositories.map((r: ProjectRepository) => ({
        fullName: r.fullName.trim(),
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
      stories: Object.freeze([]),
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
   * @param request - Project identifier payload.
   * @returns Deletion confirmation.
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

  /**
   * Create a story in a project.
   * @param request - Story creation payload including title, priority, branch, and module info.
   * @returns Created story snapshot.
   */
  @Remote('createStory')
  async createStory(request: CreateStoryRequest): Promise<CreateStoryResult> {
    const title = resolveName(request.title)
    const description = resolveOptional(request.description)
    const priority: StoryPriority = request.priority ?? 'medium'
    // Kept only where both halves are named: a source naming a repository with
    // no branch selects nothing, and one naming a branch with no repository
    // cannot be matched to a checkout.
    const sources = (request.sources ?? [])
      .filter(entry => entry.repository.trim().length > 0 && entry.baseBranch.trim().length > 0)
      .map(entry => ({ repository: entry.repository.trim(), baseBranch: entry.baseBranch.trim() }))
    const branch = resolveOptional(request.branch)
    const moduleId = resolveOptional(request.moduleId)
    const moduleName = resolveOptional(request.moduleName)
    const specBundleId = resolveOptional(request.specBundleId)
    const specPacketId = resolveOptional(request.specPacketId)
    const specPacketKey = resolveOptional(request.specPacketKey)

    // A story must carry a requirement from exactly one of the two sources: a
    // description a person typed, or a specification packet. Enforced here
    // rather than in the form because both surfaces reach this method and a
    // story with neither states no work at all — the pipeline would plan
    // against a title.
    if (description === undefined && specPacketId === undefined) {
      throw new ProjectError(
        'a story needs a requirement: either a description, or an imported specification packet',
        'PROJECT_STORY_NO_REQUIREMENT',
      )
    }
    const dependsOn = Array.isArray(request.dependsOn) ? request.dependsOn.filter(d => typeof d === 'string' && d.trim().length > 0) : undefined
    const dependencyType = request.dependencyType ?? 'finish_to_start'

    const now = Date.now()
    const story: ProjectStory = Object.freeze({
      id: randomUUID(),
      projectId: request.projectId,
      ...moduleId !== undefined ? { moduleId } : {},
      ...moduleName !== undefined ? { moduleName } : {},
      ...dependsOn !== undefined && dependsOn.length > 0 ? { dependsOn: Object.freeze(dependsOn) } : {},
      ...dependsOn !== undefined && dependsOn.length > 0 ? { dependencyType } : {},
      title,
      ...description !== undefined ? { description } : {},
      priority,
      status: 'backlog',
      ...sources.length > 0 ? { sources } : {},
      ...branch !== undefined ? { branch } : {},
      ...specBundleId !== undefined ? { specBundleId } : {},
      ...specPacketId !== undefined ? { specPacketId } : {},
      ...specPacketKey !== undefined ? { specPacketKey } : {},
      createdAt: now,
      updatedAt: now,
    })

    const store = this.requireStore()
    const current = store.get()
    const targetProject = current.projects.find(p => p.id === request.projectId)
    if (targetProject === undefined) {
      throw new ProjectError('target project not found', 'PROJECT_NOT_FOUND')
    }

    const updatedProject: Project = Object.freeze({
      ...targetProject,
      stories: Object.freeze([...(targetProject.stories ?? []), story]),
      updatedAt: now,
    })

    await store.set(Object.freeze({
      projects: Object.freeze(current.projects.map(p => p.id === request.projectId ? updatedProject : p)),
    }))

    return { story: snapshotStory(story) }
  }

  /**
   * Update a story's status (e.g. move across kanban columns).
   * @param request - Status update payload with story ID, project ID, and target status.
   * @returns Status update confirmation.
   */
  @Remote('updateStoryStatus')
  async updateStoryStatus(request: UpdateStoryStatusRequest): Promise<UpdateStoryStatusResult> {
    const store = this.requireStore()
    const current = store.get()
    const targetProject = current.projects.find(p => p.id === request.projectId)
    if (targetProject === undefined) {
      throw new ProjectError('target project not found', 'PROJECT_NOT_FOUND')
    }

    const now = Date.now()
    const updatedStories = (targetProject.stories ?? []).map((s) => {
      if (s.id !== request.storyId) return s
      return Object.freeze({
        ...s,
        status: request.status,
        updatedAt: now,
      })
    })

    const updatedProject: Project = Object.freeze({
      ...targetProject,
      stories: Object.freeze(updatedStories),
      updatedAt: now,
    })

    await store.set(Object.freeze({
      projects: Object.freeze(current.projects.map(p => p.id === request.projectId ? updatedProject : p)),
    }))

    return { ok: true }
  }

  /**
   * Delete a story from a project.
   * @param request - Story deletion payload with story ID and project ID.
   * @returns Deletion confirmation.
   */
  @Remote('deleteStory')
  async deleteStory(request: DeleteStoryRequest): Promise<DeleteStoryResult> {
    const store = this.requireStore()
    const current = store.get()
    const targetProject = current.projects.find(p => p.id === request.projectId)
    if (targetProject === undefined) {
      throw new ProjectError('target project not found', 'PROJECT_NOT_FOUND')
    }

    const now = Date.now()
    const updatedStories = (targetProject.stories ?? []).filter(s => s.id !== request.storyId)

    const updatedProject: Project = Object.freeze({
      ...targetProject,
      stories: Object.freeze(updatedStories),
      updatedAt: now,
    })

    await store.set(Object.freeze({
      projects: Object.freeze(current.projects.map(p => p.id === request.projectId ? updatedProject : p)),
    }))

    return { ok: true }
  }
}

export function apply(ctx: Context, config: Config) {
  ctx.plugin(ProjectService, config)
}

export default ProjectService
