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

/**
 * Where one repository's work branches off from.
 *
 * A story does not choose which repositories it touches — a run clones every
 * repository its project holds and the coding phase changes the ones the work
 * actually needs, which it can only know by reading them. What a person does
 * choose is the branch each clone starts at, and a project with two
 * repositories therefore carries two of these.
 */
export interface StorySource {
  /** `owner/name` of the repository. */
  readonly repository: string
  /** The branch this repository's work branches off from. */
  readonly baseBranch: string
}

export type StoryPriority = 'high' | 'medium' | 'low'
export type StoryStatus = 'backlog' | 'planning' | 'coding' | 'testing' | 'deploying' | 'done'

/**
 * Precedence / Dependency relationship types:
 * - finish_to_start (FS): Target cannot start until Prerequisite finishes (Default)
 * - start_to_start (SS): Target runs "Hand-in-Hand" as soon as Prerequisite starts
 * - finish_to_finish (FF): Target cannot finish until Prerequisite finishes
 * - start_to_finish (SF): Target cannot finish until Prerequisite starts
 */
export type DependencyType = 'finish_to_start' | 'start_to_start' | 'finish_to_finish' | 'start_to_finish'

/** Project Module / Feature area for organizing stories. */
export interface ProjectModule {
  readonly id: string
  readonly projectId: string
  readonly name: string
  readonly description?: string
  readonly createdAt: number
}

/** Stored Story item within a project. */
export interface ProjectStory {
  readonly id: string
  readonly projectId: string
  readonly moduleId?: string
  readonly moduleName?: string
  readonly dependsOn?: readonly string[]
  readonly dependencyType?: DependencyType
  readonly title: string
  readonly description?: string
  readonly priority: StoryPriority
  readonly status: StoryStatus
  /** Per-repository source branches, one for each repository the project holds. */
  readonly sources?: readonly StorySource[]
  readonly branch?: string
  /** The imported bundle this story's requirement came from, absent when a person typed it. */
  readonly specBundleId?: string
  /** The stored packet this story realizes, absent when there is none. */
  readonly specPacketId?: string
  /** That packet's own `packet_id`, kept for surfaces that show it. */
  readonly specPacketKey?: string
  readonly createdAt: number
  readonly updatedAt: number
}

/** One stored project entity. */
export interface Project {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly modules?: readonly ProjectModule[]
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
  readonly moduleId?: string
  readonly moduleName?: string
  readonly dependsOn?: readonly string[]
  readonly dependencyType?: DependencyType
  readonly title: string
  readonly description?: string
  readonly priority?: StoryPriority
  /** Per-repository source branches; absent lets each repository use its default. */
  readonly sources?: readonly StorySource[]
  readonly branch?: string
  /** The imported bundle this requirement came from. */
  readonly specBundleId?: string
  /** The stored packet this story realizes. */
  readonly specPacketId?: string
  /** That packet's own `packet_id`. */
  readonly specPacketKey?: string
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

/** List all projects response. */
export interface ProjectListValue {
  readonly projects: readonly Project[]
}

export type ProjectListResult = ProjectListValue
