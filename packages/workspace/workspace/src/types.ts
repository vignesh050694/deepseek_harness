/**
 * Public type vocabulary of the workspace entity: the `WorkspaceId` brand and
 * the `Workspace` consumer interface. Types only — the `WorkspaceId` factory
 * lives in `index.ts` (this file carries no runtime code).
 * @module @deepseek-ai/dsh-workspace/src/types
 */

import type { Branded } from '@deepseek-ai/dsh-brand'
// The type subpath, not the root entry: this module is reachable from the
// Client face through `@deepseek-ai/dsh-workspace/types`, and the root entry
// carries the Host `Context.sessions` merge, which would shadow the Client
// runtime's own `sessions` service there.
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/**
 * Identifies one workspace record. A generated uuid, never the path: path
 * normalization rewrites paths, and a reference anchor must stay stable.
 */
export type WorkspaceId = Branded<'WorkspaceId'>

/**
 * Where a workspace's directory came from. `local` is a directory the operator
 * already had; `github` is a working copy this harness cloned, and carries the
 * facts a later refresh needs without re-reading `.git`.
 */
export type WorkspaceSource =
  | { readonly kind: 'local' }
  | {
    readonly kind: 'github'
    /** `owner/name` identity of the cloned repository. */
    readonly fullName: string
    /** Plain HTTPS remote the working copy was cloned from (never token-bearing). */
    readonly remoteUrl: string
    /** Branch checked out at clone time. */
    readonly defaultBranch: string
  }

/**
 * Identifies one remote-sandbox configuration. Deliberately re-declared here
 * rather than imported from `@deepseek-ai/dsh-remote-host`: the registry ships
 * in every profile while the remote-host domain is composed only where a
 * Settings surface can edit it, and the brand string matches, so both sides
 * agree structurally.
 */
export type RemoteHostId = Branded<'RemoteHostId'>

/**
 * Where a workspace's agent commands execute. `local` is the operator's own
 * machine; `sandbox` routes every shell command to a configured remote host.
 *
 * `sandboxName` is the display label recorded at create, beside the id that
 * actually addresses the configuration — the same stamped-at-create rule
 * {@link WorkspaceSource}'s repository facts follow. Renaming a sandbox in
 * Settings therefore does not rewrite the label an existing workspace shows.
 */
export type WorkspaceExecutionTarget =
  | { readonly kind: 'local' }
  | {
    readonly kind: 'sandbox'
    /** The remote-host configuration every command in this workspace routes to. */
    readonly sandboxId: RemoteHostId
    /** Display label recorded when the workspace was created. */
    readonly sandboxName: string
  }

/**
 * One workspace: a stable id over an existing directory, a display title, and
 * an ordered candidate account of sessions. Membership requires both an id in
 * that account and a session header whose canonical cwd equals the workspace
 * path. Consumers only see this interface; the implementation stays private.
 */
export interface Workspace {
  /** Stable record id (generated uuid). */
  readonly id: WorkspaceId

  /**
   * Canonical directory path: the `fs.realpath` of the path given at create
   * time (trailing slashes, `..`, and symlinks all resolved). Never rewritten
   * afterwards, even when the directory disappears (see {@link status}).
   */
  readonly path: string

  /** Display title. Defaults to `basename(path)` at create; duplicates are allowed. */
  readonly title: string

  /**
   * Where this directory came from, stamped at create and never rewritten. A
   * record written before this field existed reads as `{ kind: 'local' }`:
   * every workspace that predates repository provisioning was an adopted
   * local directory.
   */
  readonly source: WorkspaceSource

  /**
   * Where this workspace's agent commands execute, stamped at create and
   * never rewritten. A record written before remote execution existed reads
   * as `{ kind: 'local' }`: every workspace that predates it ran on the
   * operator's own machine.
   */
  readonly executionTarget: WorkspaceExecutionTarget

  /** ISO-8601 creation instant, stamped at create and never rewritten. */
  readonly createdAt: string

  /** ISO-8601 instant of the last durable mutation (create counts as one). */
  readonly updatedAt: string

  /**
   * Header-validated sessions in manually owned order: a new session is
   * prepended at attach, explicit reordering goes through
   * `insertSessionBefore`, and activity never reorders. The durable candidate
   * account is filtered synchronously: missing headers, invalid cwd values,
   * and canonical cwd mismatches are never returned. A subsequent workspace
   * mutation prunes those filtered candidates durably.
   */
  readonly sessionIds: readonly SessionId[]

  /**
   * Replace the display title durably.
   * @param title - New title; any string, duplicates across workspaces allowed.
   * @returns resolution after durability.
   */
  setTitle(title: string): Promise<void>

  /**
   * Prepend a session to this workspace's candidate account. An already
   * accounted id resolves without writing, aside from the durable
   * filtered-candidate prune every accepted mutation performs. A new id's
   * live or persisted
   * header cwd must resolve to an existing directory equal to {@link path};
   * unknown ids, missing or invalid cwd values, and mismatches reject without
   * writing.
   * @param sessionId - The session to record.
   * @returns resolution after durability.
   */
  attachSession(sessionId: SessionId): Promise<void>

  /**
   * Move an accounted session within the manual order, DOM-insertBefore-like:
   * with an anchor the session lands before it, without one it appends to the
   * end. Only the moved id changes position. A session or anchor absent from
   * the account rejects without writing; a move to the current position
   * resolves without writing, aside from the durable filtered-candidate
   * prune every accepted mutation performs; decided on the domain write
   * chain.
   * @param sessionId - The accounted session to move.
   * @param beforeSessionId - Accounted anchor to insert before; omitted appends.
   * @returns resolution after durability.
   */
  insertSessionBefore(sessionId: SessionId, beforeSessionId?: SessionId): Promise<void>

  /**
   * Remove a session from this workspace's account. Idempotent: an id not on
   * the account resolves without writing, aside from the durable
   * filtered-candidate prune every accepted mutation performs; decided on
   * the domain write chain like attach. Never touches the session's own stored log.
   * @param sessionId - The session to remove.
   * @returns resolution after durability.
   */
  detachSession(sessionId: SessionId): Promise<void>

  /**
   * Live directory check, uncached: whether {@link path} currently exists and
   * is a directory. A missing directory never mutates the record — the
   * directory may only be temporarily moved.
   * @returns `'ok'` when the directory exists, `'missing-dir'` otherwise.
   */
  status(): Promise<'ok' | 'missing-dir'>
}
