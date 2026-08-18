/** Runtime constructors and error vocabulary for the user-story domain. */

import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { UserStoryId as UserStoryIdType } from './types.ts'

/** Stable error codes for rejected user-story mutations. */
export type UserStoryErrorCode =
  | 'USER_STORY_INVALID_TITLE'
  | 'USER_STORY_INVALID_PRIORITY'
  | 'USER_STORY_INVALID_STATUS'

/**
 * Brand a string as a user-story id.
 * @param id - raw user-story identifier.
 * @returns the same string with the compile-time brand.
 */
export function UserStoryId(id: string): UserStoryIdType {
  return id as UserStoryIdType
}

/** Error returned by the user-story domain boundary. */
export class UserStoryError extends HarnessError {
  /**
   * @param message - human-readable rejection reason.
   * @param code - stable machine-routable classification.
   */
  // Keep the constructor to narrow HarnessError's string code at this boundary.
  // oxlint-disable-next-line typescript/no-useless-constructor -- type-only narrowing
  constructor(message: string, code: UserStoryErrorCode) {
    super(message, code)
  }
}
