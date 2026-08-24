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

/** One stored project entity. */
export interface Project {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly repositories: readonly ProjectRepository[]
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

/** The raw stored project list. */
export interface ProjectListValue {
  readonly projects: readonly Project[]
}

/** Response payload from listing projects. */
export interface ProjectListResult {
  readonly projects: readonly Project[]
}
