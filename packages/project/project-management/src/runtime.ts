/**
 * Project error types and identity helpers.
 * @module @deepseek-ai/dsh-project-management/runtime
 */

export type ProjectErrorCode =
  | 'PROJECT_INVALID_NAME'
  | 'PROJECT_NOT_FOUND'
  | 'PROJECT_STORAGE_ERROR'

export class ProjectError extends Error {
  readonly code: ProjectErrorCode
  constructor(message: string, code: ProjectErrorCode) {
    super(message)
    this.name = 'ProjectError'
    this.code = code
  }
}
