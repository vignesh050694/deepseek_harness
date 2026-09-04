/**
 * Runtime constructors and error vocabulary for the story-run domain.
 * @module @deepseek-ai/dsh-story-run/runtime
 */

import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { StoryRunId as StoryRunIdType } from './types.ts'

/**
 * Stable error codes for rejected story-run operations.
 *
 * The pipeline records a failure against the run and stops rather than
 * retrying: every code here names a condition a person resolves (a
 * disconnected GitHub account, a sandbox that is down, a story with no
 * repository) and that another attempt would hit again.
 */
export type StoryRunErrorCode =
  | 'STORY_RUN_NOT_FOUND'
  | 'STORY_RUN_STORY_NOT_FOUND'
  | 'STORY_RUN_ALREADY_ACTIVE'
  | 'STORY_RUN_NO_REPOSITORY'
  | 'STORY_RUN_NO_SANDBOX'
  | 'STORY_RUN_AMBIGUOUS_SANDBOX'
  | 'STORY_RUN_PROVISION_FAILED'
  | 'STORY_RUN_PHASE_CONFLICT'
  | 'STORY_RUN_ROUND_CONFLICT'
  | 'STORY_RUN_MODEL_OUTPUT_INVALID'
  | 'STORY_RUN_AGENT_FAILED'
  | 'STORY_RUN_CANCELLED'
  | 'STORY_RUN_SHELL_NOT_ROUTED'
  | 'STORY_RUN_NO_MODEL_ROUTE'
  | 'STORY_RUN_NO_CHANGES'
  | 'STORY_RUN_PUSH_FAILED'
  | 'STORY_RUN_PULL_REQUEST_FAILED'

/**
 * Brand a string as a story-run id.
 * @param id - raw run identifier.
 * @returns the same string with the compile-time brand.
 */
export function StoryRunId(id: string): StoryRunIdType {
  return id as StoryRunIdType
}

/** Error returned by the story-run domain boundary. */
export class StoryRunError extends HarnessError {
  /**
   * @param message - human-readable rejection reason; never carries credential material.
   * @param code - stable machine-routable classification.
   */
  // Keep the constructor to narrow HarnessError's string code at this boundary.
  // oxlint-disable-next-line typescript/no-useless-constructor -- type-only narrowing
  constructor(message: string, code: StoryRunErrorCode) {
    super(message, code)
  }
}
