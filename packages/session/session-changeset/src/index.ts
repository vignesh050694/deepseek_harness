/**
 * Per-message changeset service: which file operations each human instruction
 * caused, for any live or persisted session.
 * @module @deepseek-ai/dsh-session-changeset
 */

import { Context, Service } from '@deepseek-ai/cordis'
import s from '@deepseek-ai/schemastery'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { Session } from '@deepseek-ai/dsh-session'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionLineageNode, SessionLogSnapshot } from '@deepseek-ai/dsh-session-query'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
// Type-only: makes `ctx.get('workspaceRegistry')` resolve to the registry
// augmentation. The seam stays optional at runtime.
import type {} from '@deepseek-ai/dsh-workspace'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import {
  anchorAt,
  changesetAnchors,
  foldSessionChangeset,
  mergeOperations,
  reanchorOperations,
  withGitObservations,
} from './fold.ts'
import { observeWorkspace } from './git.ts'
import type { GitStatusEntry } from './git.ts'
import { sessionChangesetDomainSpec } from './spec.ts'
import type { SessionChangesetIdentity, SessionChangesetRow } from './spec.ts'
import { NO_CHANGES_NOTE } from './constants.ts'
import type {
  ChangesetOperation,
  SessionChangeset,
  SessionChangesetByMessageRequest,
  SessionChangesetByMessageResult,
  SessionChangesetByMessageValue,
  SessionChangesetFailure,
  SessionChangesetReadRequest,
  SessionChangesetReadResult,
  SessionChangesetRejected,
  SessionChangesetSessionNotFound,
  SessionChangesetSuccess,
} from './types.ts'

export type * from './types.ts'
export { LARGE_CHANGESET_NOTE, NO_CHANGES_NOTE } from './constants.ts'
export {
  anchorAt,
  changesetAnchors,
  foldSessionChangeset,
  mergeOperations,
  reanchorOperations,
  relativizePath,
  summarize,
  withGitObservations,
} from './fold.ts'
export type { ChangesetAnchor, ChangesetSource, FoldChangesetOptions } from './fold.ts'
export { GIT_GRACE_MS, observeWorkspace, parsePorcelainStatus } from './git.ts'
export type { GitObservation, GitObserveOptions, GitStatusEntry } from './git.ts'
export {
  changesetGitSchema,
  changesetHunkSchema,
  changesetMessageGroupSchema,
  changesetOperationSchema,
  changesetOperationTypeSchema,
  changesetSummarySchema,
  sessionChangesetDomainSpec,
  sessionChangesetIdentitySchema,
  sessionChangesetRowSchema,
  sessionChangesetSchema,
  symbolChangesSchema,
} from './spec.ts'
export type { SessionChangesetIdentity, SessionChangesetRow } from './spec.ts'

/** Required deployment policy for changeset bounds and git observation. */
export interface Config {
  /** Maximum diff lines retained per file per message. */
  readonly maxDiffLinesPerFile: number
  /** Whole-millisecond cap on one git command. */
  readonly gitTimeoutMs: number
  /** Cap on collected output bytes for one git command. */
  readonly gitOutputMaxBytes: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    sessionChangeset: SessionChangesetService
  }
}

/** Immutable empty operation list reused only as an input to caller-owned copying. */
const EMPTY_OPERATIONS: readonly ChangesetOperation[] = Object.freeze([])

/** Build a frozen success branch. */
function success<T>(value: T): SessionChangesetSuccess<T> {
  return Object.freeze({ ok: true, value })
}

/** Build a frozen business-failure branch. */
function rejected<E extends SessionChangesetFailure>(error: E): SessionChangesetRejected<E> {
  return Object.freeze({ ok: false, error: Object.freeze(error) })
}

/** Project the Session fields that distinguish one persisted log lifecycle. */
function identityOf(header: SessionHeader): SessionChangesetIdentity {
  return Object.freeze({
    createdAt: header.createdAt,
    ...(header.cwd === undefined ? {} : { cwd: header.cwd }),
  })
}

/** Flatten a lineage trace into every descendant header, parents before children. */
function flattenDescendants(nodes: readonly SessionLineageNode[]): SessionHeader[] {
  const headers: SessionHeader[] = []
  for (const node of nodes) {
    headers.push(node.session.header)
    headers.push(...flattenDescendants(node.descendants))
  }
  return headers
}

/**
 * Turn git-observed paths into operations, dropping the ones a logged
 * operation already claims. A path the file tools reported is attributed to
 * the message that caused it; reporting it again from the working tree would
 * add an unattributed duplicate of work the changeset already explains.
 */
function unclaimedGitOperations(
  entries: readonly GitStatusEntry[],
  claimed: ReadonlySet<string>,
  sessionId: SessionId,
  timestamp: number,
): ChangesetOperation[] {
  const operations: ChangesetOperation[] = []
  for (const entry of entries) {
    if (claimed.has(entry.path)) continue
    operations.push(Object.freeze({
      filePath: entry.path,
      operationType: entry.operationType,
      timestamp,
      tool: null,
      triggerMessageId: null,
      sessionId,
      hunks: Object.freeze([]),
      truncated: false,
      symbols: null,
    }))
  }
  return operations
}

/** Every file path a changeset's existing operations already explain. */
function claimedPaths(changeset: SessionChangeset): Set<string> {
  const paths = new Set<string>()
  for (const group of changeset.changesByMessage) {
    for (const operation of group.operations) paths.add(operation.filePath)
  }
  for (const operation of changeset.unattributed) paths.add(operation.filePath)
  return paths
}

/**
 * Per-message changeset service.
 *
 * Every changeset is derived from the session log rather than recorded as the
 * agent works, so attribution costs nothing at tool-call time and sessions
 * written before this package existed fold correctly. The persisted sidecar is
 * a cache of that derivation: losing it costs a recomputation, never a fact.
 */
export class SessionChangesetService extends TypertRemoteService {
  static inject = ['sessionQuery', 'storageDomain', 'sessions']

  /** Loader validation for the required changeset bounds. */
  static Config: s<Config> = s.object({
    maxDiffLinesPerFile: s.number().step(1).min(1).required(),
    gitTimeoutMs: s.number().step(1).min(1).required(),
    gitOutputMaxBytes: s.number().step(1).min(1).required(),
  })

  private readonly config: Config
  private table?: KvTable<SessionId, SessionChangesetRow>

  /**
   * @param ctx - Host context carrying session query, storage-domain, and the session store.
   * @param config - Required changeset bounds and git command limits.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'sessionChangeset')
    this.config = config
  }

  /** Open the changeset sidecar domain and persist on every durability checkpoint. */
  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(sessionChangesetDomainSpec)
    this.ctx.effect(() => async () => { await domain.close() }, 'session-changeset.domainClose')
    this.table = domain.table('sessions')
    this.ctx.on('session/flush', (session: Session) => this.persist(session.id))
    this.ctx.on('session/disposed', (session: Session) => { void this.persist(session.id) })
  }

  /**
   * Read the complete changeset for one session, including the work its
   * sub-agents performed under the same instructions.
   * @param request - the session to fold.
   * @returns the changeset, or `session-not-found` for an unresolvable id.
   */
  @Remote('read')
  async read(request: SessionChangesetReadRequest): Promise<SessionChangesetReadResult> {
    const changeset = await this.build(request.sessionId)
    return changeset === null ? rejected(this.notFound(request.sessionId)) : success(changeset)
  }

  /**
   * Read only the operations one message triggered. An unrecognized message id
   * is answered with the empty result and its note rather than trusted: ids are
   * minted by the fold from the log, never accepted from a caller.
   * @param request - the session and triggering message to select.
   * @returns that message's operations, or `session-not-found`.
   */
  @Remote('byMessage')
  async byMessage(
    request: SessionChangesetByMessageRequest,
  ): Promise<SessionChangesetByMessageResult> {
    const changeset = await this.build(request.sessionId)
    if (changeset === null) return rejected(this.notFound(request.sessionId))
    return success(selectMessage(changeset, request.messageId))
  }

  /**
   * Write one session's current changeset to its durable sidecar.
   *
   * A session that cannot be read has nothing to persist, and a derived cache
   * has nothing to recover, so an unresolvable id resolves without writing.
   * @param sessionId - the session whose changeset should be stored.
   * @returns resolution once the row is committed or deliberately skipped.
   */
  async persist(sessionId: SessionId): Promise<void> {
    const snapshot = await this.load(sessionId)
    if (snapshot === null) return
    const changeset = await this.assemble(snapshot)
    await this.requireTable().put(sessionId, Object.freeze({
      session: identityOf(snapshot.session),
      changeset,
    }))
  }

  /**
   * Read the changeset stored for one session, ignoring a row left by a
   * different lifecycle that reused the same id.
   * @param sessionId - the session whose stored row should be read.
   * @param header - the current session header the row must match.
   * @returns the stored changeset, or `undefined` when absent or stale.
   */
  storedFor(sessionId: SessionId, header: SessionHeader): SessionChangeset | undefined {
    const row = this.requireTable().get(sessionId)
    if (row === undefined) return undefined
    return row.session.createdAt === header.createdAt && row.session.cwd === header.cwd
      ? row.changeset
      : undefined
  }

  /** Fold one session and everything its sub-agents did under it. */
  private async build(sessionId: SessionId): Promise<SessionChangeset | null> {
    const snapshot = await this.load(sessionId)
    return snapshot === null ? null : this.assemble(snapshot)
  }

  /** Fold, merge sub-agent work, and attach the git observation. */
  private async assemble(snapshot: SessionLogSnapshot): Promise<SessionChangeset> {
    const base = foldSessionChangeset(
      { header: snapshot.session, events: snapshot.events },
      { maxDiffLinesPerFile: this.config.maxDiffLinesPerFile },
    )
    const withChildren = await this.mergeSubagents(snapshot, base)
    return this.observe(snapshot.session, withChildren)
  }

  /** Load one logical session log, treating an unresolvable id as absence. */
  private async load(sessionId: SessionId): Promise<SessionLogSnapshot | null> {
    try {
      return await this.ctx.sessionQuery.readSession(sessionId)
    } catch {
      // The session is not in the live store and persistence does not hold it.
      return null
    }
  }

  /**
   * Fold every descendant session and attribute its operations to the parent
   * instruction that was live when the descendant started.
   */
  private async mergeSubagents(
    snapshot: SessionLogSnapshot,
    changeset: SessionChangeset,
  ): Promise<SessionChangeset> {
    const trace = await this.traceDescendants(snapshot.session.id)
    if (trace.length === 0) return changeset
    const anchors = changesetAnchors(snapshot.events)
    const operations: ChangesetOperation[] = []
    for (const header of trace) {
      const child = await this.load(header.id)
      if (child === null) continue
      const folded = foldSessionChangeset(
        { header: child.session, events: child.events },
        {
          maxDiffLinesPerFile: this.config.maxDiffLinesPerFile,
          skipOperationsBefore: child.session.seedLength ?? 0,
        },
      )
      const anchor = anchorAt(anchors, child.session.createdAt) ?? null
      for (const group of folded.changesByMessage) {
        operations.push(...reanchorOperations(group.operations, anchor))
      }
    }
    return operations.length === 0 ? changeset : mergeOperations(changeset, operations)
  }

  /** List every descendant header, treating an untraceable lineage as none. */
  private async traceDescendants(sessionId: SessionId): Promise<SessionHeader[]> {
    try {
      const trace = await this.ctx.sessionQuery.traceSession(sessionId)
      return flattenDescendants(trace.descendants)
    } catch {
      // Lineage is unreadable; the session's own operations remain complete.
      return []
    }
  }

  /** Attach the git observation, the workspace id, and the paths only git saw. */
  private async observe(
    header: SessionHeader,
    changeset: SessionChangeset,
  ): Promise<SessionChangeset> {
    const workspaceId = await this.resolveWorkspaceId(header.cwd)
    const subprocess = this.ctx.get('subprocess')
    if (header.cwd === undefined || subprocess === undefined) {
      return withGitObservations(changeset, { git: null, unattributed: [], workspaceId })
    }
    const observation = await observeWorkspace({
      subprocess,
      cwd: header.cwd,
      timeoutMs: this.config.gitTimeoutMs,
      outputMaxBytes: this.config.gitOutputMaxBytes,
    })
    if (observation.baseCommitSha === null) {
      return withGitObservations(changeset, { git: null, unattributed: [], workspaceId })
    }
    return withGitObservations(changeset, {
      git: Object.freeze({ baseCommitSha: observation.baseCommitSha }),
      unattributed: unclaimedGitOperations(
        observation.entries,
        claimedPaths(changeset),
        header.id,
        changeset.endTime ?? header.createdAt,
      ),
      workspaceId,
    })
  }

  /** Resolve the registered workspace owning the session directory, when one exists. */
  private async resolveWorkspaceId(cwd: string | undefined): Promise<string | null> {
    const registry = this.ctx.get('workspaceRegistry')
    if (cwd === undefined || registry === undefined) return null
    try {
      return (await registry.resolveByPath(cwd))?.id ?? null
    } catch {
      // The directory is unregistered or no longer resolvable; the path still identifies it.
      return null
    }
  }

  /** Build the one business failure this service reports. */
  private notFound(sessionId: SessionId): SessionChangesetSessionNotFound {
    return { code: 'session-not-found', sessionId }
  }

  /** The opened sidecar table, available for every call after service init. */
  private requireTable(): KvTable<SessionId, SessionChangesetRow> {
    const table = this.table
    /* v8 ignore next -- Service.init opens the domain before any method can run */
    if (table === undefined) throw new Error('session-changeset: storage domain is not open')
    return table
  }
}

/**
 * Select one message's operations from a folded changeset. A group exists only
 * once an operation lands in it, so a present group always has operations.
 * @param changeset - the changeset to read.
 * @param messageId - the triggering message to select.
 * @returns that message's operations, or the empty result and its note.
 */
export function selectMessage(
  changeset: SessionChangeset,
  messageId: MessageId,
): SessionChangesetByMessageValue {
  const group = changeset.changesByMessage.find(entry => entry.messageId === messageId)
  return group === undefined
    ? Object.freeze({ operations: EMPTY_OPERATIONS, note: NO_CHANGES_NOTE })
    : Object.freeze({ operations: group.operations })
}

export default SessionChangesetService
