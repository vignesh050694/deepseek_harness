/**
 * Runtime constructors and error vocabulary for the GitHub-integration domain.
 * @module @deepseek-ai/dsh-github/runtime
 */

import { HarnessError } from '@deepseek-ai/dsh-llm'

/** Stable error codes for rejected GitHub mutations. */
export type GithubErrorCode =
  | 'GITHUB_NOT_CONFIGURED'
  | 'GITHUB_MISSING_TOKEN'
  | 'GITHUB_TOKEN_INVALID'
  | 'GITHUB_DEVICE_FLOW_INACTIVE'
  | 'GITHUB_DEVICE_FLOW_EXPIRED'
  | 'GITHUB_API_ERROR'
  | 'GITHUB_REPO_NOT_FOUND'
  | 'GITHUB_REPO_FORBIDDEN'
  | 'GITHUB_CLONE_CONFLICT'
  | 'GITHUB_CLONE_FAILED'
  | 'GITHUB_PULL_FAILED'

/** Error returned by the GitHub domain boundary. */
export class GithubError extends HarnessError {
  /**
   * HTTP status of the refusal this error reports, when it came from a GitHub
   * response. Callers classify by status where the code alone cannot: the same
   * request is a missing repository at 404 and an out-of-scope one at 403.
   */
  readonly status: number | undefined

  /**
   * @param message - human-readable rejection reason.
   * @param code - stable machine-routable classification.
   * @param status - HTTP status, when the refusal came from a GitHub response.
   */
  constructor(message: string, code: GithubErrorCode, status?: number) {
    super(message, code)
    this.status = status
  }
}
