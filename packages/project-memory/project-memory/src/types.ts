/**
 * Vocabulary of the project-memory seam: the durable digest, the summarizer
 * provider interface, and the result unions its operations return.
 * @module @deepseek-ai/dsh-project-memory/src/types
 */

import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'

/**
 * What a stored digest describes. `empty` records a workspace with no source
 * files, which is a real answer rather than a missing one, so a session in a
 * fresh checkout still receives context instead of nothing.
 */
export type ProjectMemoryStatus = 'ok' | 'empty'

/** Why a refresh was requested; carried into logs and provider requests. */
export type ProjectMemoryRefreshReason = 'manual' | 'scheduled' | 'initial'

/**
 * Who wrote the digest text in force. `user` marks a digest a person edited
 * by hand, which the summarizer may not silently replace: a scheduled sweep
 * leaves it alone, and only an explicit manual regeneration overwrites it.
 */
export type ProjectMemorySource = 'generated' | 'user'

/** One workspace's current project memory. */
export interface ProjectMemoryDigest {
  /** Workspace this digest describes. */
  readonly workspaceId: WorkspaceId
  /** Markdown digest, model-visible verbatim once a consumer injects it. */
  readonly digest: string
  /** Whether the workspace held source to summarize. */
  readonly status: ProjectMemoryStatus
  /** ISO-8601 instant the digest text was produced. */
  readonly generatedAt: string
  /** ISO-8601 instant the workspace was last scanned, whether or not the digest changed. */
  readonly checkedAt: string
  /** Scan identity the digest was produced from; an equal one skips regeneration. */
  readonly scanFingerprint: string
  /** Files whose content reached the summarizer. */
  readonly sampledFiles: number
  /** Files the scan found before sampling. */
  readonly totalFiles: number
  /** Whether the summarizer or a person wrote the text in force. */
  readonly source: ProjectMemorySource
}

/** Cheap scan identity, computed before any model call. */
export interface ProjectMemoryScan {
  /** Stable identity of the current workspace content. */
  readonly value: string
  /** Files the scan found. */
  readonly totalFiles: number
}

/** A summarizer's finished work, before the runtime stamps and stores it. */
export interface ProjectMemoryDraft {
  /** Markdown digest. */
  readonly digest: string
  /** Whether the workspace held source to summarize. */
  readonly status: ProjectMemoryStatus
  /** Files whose content reached the summarizer. */
  readonly sampledFiles: number
}

/** What a summarizer is given for one workspace. */
export interface ProjectMemoryRequest {
  /** Workspace being summarized. */
  readonly workspaceId: WorkspaceId
  /** Canonical directory to read. */
  readonly path: string
  /** Why the refresh was requested. */
  readonly reason: ProjectMemoryRefreshReason
  /** Cancellation for the whole operation. */
  readonly signal: AbortSignal
}

/**
 * The summarizer half of the seam. One provider serves a composition;
 * registering a second throws, because two digests for one workspace have no
 * defined precedence.
 */
export interface ProjectMemoryProvider {
  /** Provider id, recorded in diagnostics. */
  readonly id: string

  /**
   * Identify the workspace's current content without producing a digest. The
   * runtime compares this with the stored fingerprint and skips generation
   * when they match, so this must be cheaper than {@link generate}.
   * @param request - Workspace, path, reason, and cancellation.
   * @returns the scan identity and file count.
   */
  scan(request: ProjectMemoryRequest): Promise<ProjectMemoryScan>

  /**
   * Produce the digest for a workspace whose scan identity changed.
   * @param request - Workspace, path, reason, and cancellation.
   * @param scan - The scan that justified regeneration.
   * @returns the digest draft.
   */
  generate(request: ProjectMemoryRequest, scan: ProjectMemoryScan): Promise<ProjectMemoryDraft>
}

/** Why a refresh could not produce a digest. */
export type ProjectMemoryFailureCode =
  /** No workspace is registered under the requested id. */
  | 'workspace-not-found'
  /** No summarizer is composed, so nothing can produce a digest. */
  | 'provider-unavailable'
  /** The summarizer threw or the model call failed; any stored digest is untouched. */
  | 'generate-failed'

/** One refusal, with prose a surface can render directly. */
export interface ProjectMemoryFailure {
  /** Stable discriminant. */
  readonly code: ProjectMemoryFailureCode
  /** Diagnostic detail naming the workspace and the cause. */
  readonly message: string
}

/** Accepted outcome of one refresh. */
export interface ProjectMemoryRefreshValue {
  /** The digest now in force. */
  readonly digest: ProjectMemoryDigest
  /**
   * Whether the summarizer ran. `false` means the scan identity was unchanged
   * and only {@link ProjectMemoryDigest.checkedAt} moved — the cost-saving
   * path a scheduled sweep takes for an untouched workspace.
   */
  readonly regenerated: boolean
}

/** Result of one refresh: the digest in force, or an explicit refusal. */
export type ProjectMemoryRefreshResult =
  | { readonly ok: true; readonly value: ProjectMemoryRefreshValue }
  | { readonly ok: false; readonly error: ProjectMemoryFailure }

/** Result of one read: the stored digest, or absence expressed as `null`. */
export type ProjectMemoryReadResult =
  | { readonly ok: true; readonly value: ProjectMemoryDigest | null }
  | { readonly ok: false; readonly error: ProjectMemoryFailure }

/** Result of one hand-edited save: the digest now in force, or a refusal. */
export type ProjectMemorySaveResult =
  | { readonly ok: true; readonly value: ProjectMemoryDigest }
  | { readonly ok: false; readonly error: ProjectMemoryFailure }
