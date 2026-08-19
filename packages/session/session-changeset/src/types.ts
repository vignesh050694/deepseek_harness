/**
 * Public request, value, and failure vocabulary for per-message changesets.
 * This module contains types only so generated Remote clients can consume it
 * without importing Host runtime code; the advisory note strings live in
 * `constants.ts`.
 * @module @deepseek-ai/dsh-session-changeset/types
 */

import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** What one operation did to the file it names. */
export type ChangesetOperationType = 'created' | 'modified' | 'deleted'

/**
 * One applied contextual-diff hunk. The owning operation names the file, so a
 * hunk carries only the two texts; `oldText` is `null` for a pure insertion.
 */
export interface ChangesetHunk {
  /** Replaced text, or `null` when the hunk only inserts. */
  readonly oldText: string | null
  /** Text present after the hunk applied. */
  readonly newText: string
}

/**
 * Declaration-level effect of one operation. Every field is empty until a
 * symbol-extractor provider is mounted; the fold never populates it.
 */
export interface SymbolChanges {
  /** Names of declarations the operation introduced. */
  readonly added: readonly string[]
  /** Names of declarations the operation changed in place. */
  readonly modified: readonly string[]
  /** Names of declarations the operation removed. */
  readonly removed: readonly string[]
}

/** One file mutation, attributed to the message that caused it. */
export interface ChangesetOperation {
  /** Path relative to the session workspace root when the root is known, else the absolute path. */
  readonly filePath: string
  /** What happened to the file. */
  readonly operationType: ChangesetOperationType
  /** Unix epoch milliseconds taken from the recording session event. */
  readonly timestamp: number
  /** Tool that performed the mutation, or `null` for a git-observed change no tool reported. */
  readonly tool: string | null
  /** Triggering human message, or `null` for a git-observed change no message claims. */
  readonly triggerMessageId: MessageId | null
  /** Agent preset that performed the mutation; absent when the deployment composes none. */
  readonly agentType?: string
  /** Session that recorded the mutation — the child session for a sub-agent operation. */
  readonly sessionId: SessionId
  /** Applied hunks, capped by the per-file line budget. */
  readonly hunks: readonly ChangesetHunk[]
  /** Whether the per-file line budget dropped hunks from this operation. */
  readonly truncated: boolean
  /** Declaration-level effect, or `null` when no extractor produced one. */
  readonly symbols: SymbolChanges | null
}

/** Every operation one message triggered, in log order. */
export interface ChangesetMessageGroup {
  /** The triggering human message. */
  readonly messageId: MessageId
  /** Operations caused by that message, oldest first. */
  readonly operations: readonly ChangesetOperation[]
}

/** Whole-changeset totals. */
export interface ChangesetSummary {
  /** Distinct file paths touched by any operation. */
  readonly filesChanged: number
  /** Total operation count across every message and the unattributed bucket. */
  readonly operations: number
  /** Declarations added; `0` until a symbol-extractor provider is mounted. */
  readonly functionsAdded: number
  /** Declarations modified; `0` until a symbol-extractor provider is mounted. */
  readonly functionsModified: number
}

/** Git facts about the workspace this session ran against. */
export interface ChangesetGit {
  /** `HEAD` when the changeset's git observation was taken. */
  readonly baseCommitSha: string
}

/** Complete per-message record of one session's file operations. */
export interface SessionChangeset {
  /** Session the changeset describes. */
  readonly sessionId: SessionId
  /** Registered workspace owning the session directory, or `null` when unresolved. */
  readonly workspaceId: string | null
  /** Session working directory, or `null` when the header records none. */
  readonly workspacePath: string | null
  /** Time of the first event in the log, or `null` for an empty log. */
  readonly startTime: number | null
  /** Time of the last event in the log, or `null` for an empty log. */
  readonly endTime: number | null
  /** Operation groups in first-trigger order. */
  readonly changesByMessage: readonly ChangesetMessageGroup[]
  /** Git-observed operations that no logged message claims. */
  readonly unattributed: readonly ChangesetOperation[]
  /** Git observation, or `null` when git was unavailable or the workspace is not a repository. */
  readonly git: ChangesetGit | null
  /** Whole-changeset totals. */
  readonly summary: ChangesetSummary
  /** Advisory notes about how this changeset was produced. */
  readonly notes: readonly string[]
}

/** Read the complete changeset for one session. */
export interface SessionChangesetReadRequest {
  /** Live or persisted session to fold. */
  readonly sessionId: SessionId
}

/** Read only the operations one message triggered. */
export interface SessionChangesetByMessageRequest {
  /** Live or persisted session that owns the message. */
  readonly sessionId: SessionId
  /** Triggering message to select. */
  readonly messageId: MessageId
}

/** Operations for one message, with a note when there are none. */
export interface SessionChangesetByMessageValue {
  /** Operations that message triggered, oldest first. */
  readonly operations: readonly ChangesetOperation[]
  /** Present only when `operations` is empty. */
  readonly note?: string
}

/** No live or persisted session exists for the requested id. */
export interface SessionChangesetSessionNotFound {
  /** Closed business-failure discriminant. */
  readonly code: 'session-not-found'
  /** The unresolvable session id. */
  readonly sessionId: SessionId
}

/** Every business failure this service reports. */
export type SessionChangesetFailure = SessionChangesetSessionNotFound

/** Fulfilled business outcome. */
export interface SessionChangesetSuccess<T> {
  /** Success discriminant. */
  readonly ok: true
  /** The fulfilled value. */
  readonly value: T
}

/** Rejected business outcome. */
export interface SessionChangesetRejected<E extends SessionChangesetFailure> {
  /** Failure discriminant. */
  readonly ok: false
  /** The explicit business failure. */
  readonly error: E
}

/** Result of `sessionChangeset.read`. */
export type SessionChangesetReadResult =
  | SessionChangesetSuccess<SessionChangeset>
  | SessionChangesetRejected<SessionChangesetSessionNotFound>

/** Result of `sessionChangeset.byMessage`. */
export type SessionChangesetByMessageResult =
  | SessionChangesetSuccess<SessionChangesetByMessageValue>
  | SessionChangesetRejected<SessionChangesetSessionNotFound>
