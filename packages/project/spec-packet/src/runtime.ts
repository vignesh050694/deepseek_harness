/**
 * Runtime constructors and error vocabulary for the spec-packet domain.
 * @module @deepseek-ai/dsh-spec-packet/runtime
 */

import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { SpecBundleId as SpecBundleIdType, SpecPacketId as SpecPacketIdType } from './types.ts'

/**
 * Stable error codes for rejected spec-packet operations.
 *
 * Parsing itself is deliberately not in this list. A packet the parser only
 * half understood is recorded with warnings, because a bundle a person can
 * read and correct beats an import that refused. What remains here are the
 * conditions where there is genuinely nothing to store: an archive that is not
 * one, an archive with no packets in it, or bounds a hostile archive exceeded.
 */
export type SpecPacketErrorCode =
  | 'SPEC_BUNDLE_NOT_FOUND'
  | 'SPEC_PACKET_NOT_FOUND'
  | 'SPEC_BUNDLE_UNREADABLE'
  | 'SPEC_BUNDLE_EMPTY'
  | 'SPEC_BUNDLE_TOO_LARGE'
  | 'SPEC_BUNDLE_UNSAFE_PATH'
  | 'SPEC_BUNDLE_PROJECT_NOT_FOUND'
  | 'SPEC_PACKET_STORY_FAILED'

/**
 * Brand a string as a bundle id.
 * @param id - raw bundle identifier.
 * @returns the same string with the compile-time brand.
 */
export function SpecBundleId(id: string): SpecBundleIdType {
  return id as SpecBundleIdType
}

/**
 * Brand a string as a packet id.
 * @param id - raw packet identifier.
 * @returns the same string with the compile-time brand.
 */
export function SpecPacketId(id: string): SpecPacketIdType {
  return id as SpecPacketIdType
}

/** Error returned by the spec-packet domain boundary. */
export class SpecPacketError extends HarnessError {
  /**
   * @param message - human-readable rejection reason; never carries archive content.
   * @param code - stable machine-routable classification.
   */
  // Keep the constructor to narrow HarnessError's string code at this boundary.
  // oxlint-disable-next-line typescript/no-useless-constructor -- type-only narrowing
  constructor(message: string, code: SpecPacketErrorCode) {
    super(message, code)
  }
}
