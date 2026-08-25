/**
 * Request and result payloads for the Project domain and Remote API.
 * @module @deepseek-ai/dsh-project-management/types
 */

/** Repository reference linked to a project. */
export interface ProjectRepository {
  readonly fullName: string
  readonly name?: string
  readonly url?: string
  readonly defaultBranch?: string
}

export type StoryPriority = 'high' | 'medium' | 'low'
export type StoryStatus = 'backlog' | 'planning' | 'coding' | 'testing' | 'deploying' | 'done'

/** Stored Story item within a project. */
export interface ProjectStory {
  readonly id: string
  readonly projectId: string
  readonly title: string
  readonly description?: string
  readonly priority: StoryPriority
  readonly status: StoryStatus
  readonly repository?: string
  readonly branch?: string
  readonly baseBranch?: string
  readonly createdAt: number
  readonly updatedAt: number
}

/** One stored project entity. */
export interface Project {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly repositories: readonly ProjectRepository[]
  readonly stories?: readonly ProjectStory[]
  readonly createdAt: number
  readonly updatedAt: number
}

/** Request payload to create a new project. */
export interface CreateProjectRequest {
  readonly name: string
  readonly description?: string
  readonly repositories?: readonly ProjectRepository[]
}

/** Response payload from creating a project. */
export interface CreateProjectResult {
  readonly project: Project
}

/** Request payload to delete a project. */
export interface DeleteProjectRequest {
  readonly id: string
}

/** Response payload from deleting a project. */
export interface DeleteProjectResult {
  readonly ok: boolean
}

/** Request payload to create a story in a project. */
export interface CreateStoryRequest {
  readonly projectId: string
  readonly title: string
  readonly description?: string
  readonly priority?: StoryPriority
  readonly repository?: string
  readonly branch?: string
  readonly baseBranch?: string
}

/** Response payload from creating a story. */
export interface CreateStoryResult {
  readonly story: ProjectStory
}

/** Request payload to update a story's status. */
export interface UpdateStoryStatusRequest {
  readonly projectId: string
  readonly storyId: string
  readonly status: StoryStatus
}

/** Response payload from updating a story's status. */
export interface UpdateStoryStatusResult {
  readonly ok: boolean
}

/** Request payload to delete a story. */
export interface DeleteStoryRequest {
  readonly projectId: string
  readonly storyId: string
}

/** Response payload from deleting a story. */
export interface DeleteStoryResult {
  readonly ok: boolean
}

/** The raw stored project list. */
export interface ProjectListValue {
  readonly projects: readonly Project[]
}

/** Response payload from listing projects. */
export interface ProjectListResult {
  readonly projects: readonly Project[]
}
