/**
 * Runtime constructors and error vocabulary for the story-preview domain.
 * @module @deepseek-ai/dsh-story-preview/runtime
 */

import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { StoryPreviewId as StoryPreviewIdType } from './types.ts'

/**
 * Stable error codes for rejected preview operations.
 *
 * Every code names a condition a person resolves — a run that never got a
 * checkout, a repository with no dev command, a port nothing ever bound — so
 * the service records it and stops rather than retrying a launch that would
 * fail the same way.
 */
export type StoryPreviewErrorCode =
  | 'STORY_PREVIEW_RUN_NOT_FOUND'
  | 'STORY_PREVIEW_NO_CHECKOUT'
  | 'STORY_PREVIEW_NO_COMMAND'
  | 'STORY_PREVIEW_ALREADY_RUNNING'
  | 'STORY_PREVIEW_NOT_RUNNING'
  | 'STORY_PREVIEW_LAUNCH_FAILED'
  | 'STORY_PREVIEW_NOT_REACHABLE'
  | 'STORY_PREVIEW_TUNNEL_FAILED'
  | 'STORY_PREVIEW_PORT_REFUSED'
  | 'STORY_PREVIEW_PORT_IN_USE'
  | 'STORY_PREVIEW_PORT_CONFLICT'

/**
 * Brand a string as a preview-session id.
 * @param id - raw session identifier.
 * @returns the same string with the compile-time brand.
 */
export function StoryPreviewId(id: string): StoryPreviewIdType {
  return id as StoryPreviewIdType
}

/** Error returned by the story-preview domain boundary. */
export class StoryPreviewError extends HarnessError {
  /**
   * @param message - human-readable rejection reason; never carries credential material.
   * @param code - stable machine-routable classification.
   */
  // Keep the constructor to narrow HarnessError's string code at this boundary.
  // oxlint-disable-next-line typescript/no-useless-constructor -- type-only narrowing
  constructor(message: string, code: StoryPreviewErrorCode) {
    super(message, code)
  }
}
