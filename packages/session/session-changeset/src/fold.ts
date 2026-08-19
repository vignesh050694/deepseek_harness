/**
 * Pure fold from a session log to a per-message changeset.
 *
 * Attribution is derived, never recorded: the log already pairs every
 * `tool/call` with its `tool/result`, and `dsh-tool-fs` already persists the
 * applied hunks in that result's `meta`. Folding those facts costs nothing at
 * tool-call time, replays deterministically, and works on sessions written
 * before this package existed.
 * @module @deepseek-ai/dsh-session-changeset/src/fold
 */

import { isAbsolute, relative } from 'node:path'
import { resolveSessionPreset } from '@deepseek-ai/dsh-agent-presets/session'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import { isAppendSurfaceEvent } from '@deepseek-ai/dsh-session/surface'
import type { SessionEvent, SessionHeader, SessionId } from '@deepseek-ai/dsh-session/types'
import { LARGE_CHANGESET_NOTE } from './constants.ts'
import type {
  ChangesetGit,
  ChangesetHunk,
  ChangesetOperationType,
  ChangesetMessageGroup,
  ChangesetOperation,
  ChangesetSummary,
  SessionChangeset,
} from './types.ts'

/** The header and complete raw log one changeset is folded from. */
export interface ChangesetSource {
  /** Creation header supplying identity and the workspace directory. */
  readonly header: SessionHeader
  /** Complete raw event log, oldest first. */
  readonly events: readonly SessionEvent[]
}

/** Deployment-owned bounds applied while folding. */
export interface FoldChangesetOptions {
  /** Maximum diff lines retained per file per message; whole hunks past it are dropped. */
  readonly maxDiffLinesPerFile: number
  /**
   * Log positions before this index contribute their attribution anchor but no
   * operations. A forked child's seed is a copy of its parent's log, so
   * emitting operations from it would report the parent's work twice under the
   * child; the seed still has to be read, because it carries the human message
   * the child's own work belongs to.
   */
  readonly skipOperationsBefore?: number
}

/** One human instruction and when it was logged. */
export interface ChangesetAnchor {
  /** The human message that attribution anchors on. */
  readonly messageId: MessageId
  /** Unix epoch milliseconds the message was logged. */
  readonly time: number
}

/**
 * Whether an event re-anchors attribution: an append-origin human prompt.
 * @param event - the event to test.
 * @returns true for a human `user/message` on the surface tail.
 */
function isAnchorEvent(
  event: SessionEvent,
): event is SessionEvent<'user/message'> {
  return event.type === 'user/message'
    && isAppendSurfaceEvent(event)
    && event.data.source.kind === 'user'
}

/**
 * List every human instruction in one log, in order.
 * @param events - the complete raw log.
 * @returns each anchor with its log time.
 */
export function changesetAnchors(events: readonly SessionEvent[]): ChangesetAnchor[] {
  const anchors: ChangesetAnchor[] = []
  for (const event of events) {
    if (isAnchorEvent(event)) anchors.push(Object.freeze({ messageId: event.data.id, time: event.time }))
  }
  return anchors
}

/**
 * Select the instruction that was live at one moment.
 * @param anchors - ordered anchors from {@link changesetAnchors}.
 * @param time - Unix epoch milliseconds to resolve against.
 * @returns the latest anchor at or before `time`, or `undefined` before the first one.
 */
export function anchorAt(
  anchors: readonly ChangesetAnchor[],
  time: number,
): MessageId | undefined {
  let found: MessageId | undefined
  for (const anchor of anchors) {
    if (anchor.time > time) break
    found = anchor.messageId
  }
  return found
}

/** One in-flight model-issued call awaiting its result. */
interface PendingCall {
  readonly name: string
}

/**
 * One file mutation recovered from a `tool/result` `meta` payload.
 *
 * The shape is declared structurally rather than imported from
 * `@deepseek-ai/dsh-tool-fs` so a deployment without the file tools still
 * type-checks; that package owns the format and documents it on `FsDiffMeta`.
 */
interface FsMutationShape {
  readonly path: string
  readonly operationType: ChangesetOperationType
  readonly hunks: readonly ChangesetHunk[]
}

/**
 * Narrow a `tool/result` `meta` value to one file mutation.
 *
 * `path` and `operation` are the authoritative facts. A creation carries no
 * hunks at all — its content is already the `tool/call` arguments, and the
 * producing tool deliberately does not store it twice — while a hunk's
 * `oldText: null` marks a pure insertion WITHIN a file rather than the
 * creation of one. Reading `operation` instead of inferring it from a hunk is
 * what keeps those two cases apart.
 * @param meta - the opaque result metadata, absent for most tools.
 * @returns the mutated file and its applied hunks, or `undefined` when this
 *   result reports no file mutation.
 */
function readMutationMeta(meta: unknown): FsMutationShape | undefined {
  if (typeof meta !== 'object' || meta === null) return undefined
  const record = meta as { path?: unknown; operation?: unknown; diffs?: unknown }
  if (typeof record.path !== 'string' || record.path === '') return undefined
  if (record.operation !== 'create' && record.operation !== 'update') return undefined
  if (!Array.isArray(record.diffs)) return undefined
  const hunks: ChangesetHunk[] = []
  for (const diff of record.diffs) {
    if (typeof diff !== 'object' || diff === null) return undefined
    const { oldText, newText } = diff as { oldText?: unknown; newText?: unknown }
    if (typeof newText !== 'string') return undefined
    if (oldText !== null && typeof oldText !== 'string') return undefined
    hunks.push(Object.freeze({ oldText, newText }))
  }
  return {
    path: record.path,
    operationType: record.operation === 'create' ? 'created' : 'modified',
    hunks,
  }
}

/**
 * Express one mutated path against the session workspace root.
 * @param path - the path the tool reported.
 * @param cwd - the session working directory, when the header records one.
 * @returns a workspace-relative path, or the input for a path outside that root.
 */
export function relativizePath(path: string, cwd: string | undefined): string {
  if (cwd === undefined || !isAbsolute(path)) return path
  const rel = relative(cwd, path)
  return rel === '' || rel.startsWith('..') || isAbsolute(rel) ? path : rel
}

/**
 * Count the lines one hunk contributes to its file's budget.
 * @param hunk - the hunk to measure.
 * @returns the combined replaced and inserted line count.
 */
function hunkLines(hunk: ChangesetHunk): number {
  const before = hunk.oldText === null ? 0 : hunk.oldText.split('\n').length
  return before + hunk.newText.split('\n').length
}

/**
 * Apply the per-file-per-message line budget to one operation's hunks. Whole
 * hunks are kept while the running total fits; the first hunk that would
 * exceed the budget and every hunk after it are dropped, so a retained hunk is
 * always complete rather than silently clipped mid-change.
 * @param hunks - the operation's applied hunks in order.
 * @param remaining - lines still available to this file for this message.
 * @returns the retained hunks, the lines they consumed, and whether any dropped.
 */
function applyBudget(
  hunks: readonly ChangesetHunk[],
  remaining: number,
): { kept: ChangesetHunk[]; used: number; truncated: boolean } {
  const kept: ChangesetHunk[] = []
  let used = 0
  for (const hunk of hunks) {
    const lines = hunkLines(hunk)
    if (used + lines > remaining) return { kept, used, truncated: true }
    kept.push(hunk)
    used += lines
  }
  return { kept, used, truncated: false }
}

/**
 * Total one changeset's operations.
 * @param groups - per-message operation groups.
 * @param unattributed - operations no message claims.
 * @returns the whole-changeset totals.
 */
export function summarize(
  groups: readonly ChangesetMessageGroup[],
  unattributed: readonly ChangesetOperation[],
): ChangesetSummary {
  const paths = new Set<string>()
  let operations = 0
  let functionsAdded = 0
  let functionsModified = 0
  const account = (operation: ChangesetOperation): void => {
    paths.add(operation.filePath)
    operations += 1
    functionsAdded += operation.symbols?.added.length ?? 0
    functionsModified += operation.symbols?.modified.length ?? 0
  }
  for (const group of groups) group.operations.forEach(account)
  unattributed.forEach(account)
  return Object.freeze({
    filesChanged: paths.size,
    operations,
    functionsAdded,
    functionsModified,
  })
}

/**
 * Fold one session log into its per-message changeset.
 *
 * A `user/message` re-anchors attribution only when it is append-origin and
 * its `source.kind` is `'user'`. Synthetic injections (`plugin`- and
 * `tool`-sourced user messages, including deferred tool contexts) keep the
 * anchor where the human left it, which is what attributes a whole multi-tool
 * response — and a sub-agent's seeded work — to the instruction that caused it.
 * Replacement-origin surface events are skipped so a landed compaction cannot
 * duplicate operations the reader already accounted for.
 *
 * `workspaceId`, `git`, and `unattributed` are absent from a pure fold; the
 * service supplies them through {@link withGitObservations}.
 * @param source - the header and complete raw log to fold.
 * @param options - the deployment-owned per-file line budget.
 * @returns the folded changeset.
 */
export function foldSessionChangeset(
  source: ChangesetSource,
  options: FoldChangesetOptions,
): SessionChangeset {
  const sessionId: SessionId = source.header.id
  const agentPreset = resolveSessionPreset(source)
  const cwd = source.header.cwd
  const pending = new Map<string, PendingCall>()
  // Insertion order is first-trigger order, so no separate ordering list exists.
  const grouped = new Map<MessageId, ChangesetOperation[]>()
  const budgets = new Map<string, number>()
  const skipBefore = options.skipOperationsBefore ?? 0
  let anchor: MessageId | undefined
  let truncatedAny = false

  for (let index = 0; index < source.events.length; index += 1) {
    const event = source.events[index]
    /* v8 ignore next -- a dense array cannot yield a hole at an in-range index */
    if (event === undefined) continue
    if (event.type === 'user/message') {
      if (isAnchorEvent(event)) anchor = event.data.id
      continue
    }
    if (event.type === 'tool/call') {
      pending.set(event.data.callId, { name: event.data.name })
      continue
    }
    if (event.type !== 'tool/result' || !isAppendSurfaceEvent(event)) continue

    const callId = event.data.message.source.callId
    const call = pending.get(callId)
    pending.delete(callId)
    const mutation = readMutationMeta(event.data.meta)
    if (mutation === undefined || anchor === undefined || index < skipBefore) continue

    const filePath = relativizePath(mutation.path, cwd)
    const budgetKey = `${anchor}\u0000${filePath}`
    const remaining = budgets.get(budgetKey) ?? options.maxDiffLinesPerFile
    const budgeted = applyBudget(mutation.hunks, remaining)
    budgets.set(budgetKey, remaining - budgeted.used)
    truncatedAny ||= budgeted.truncated
    let operations = grouped.get(anchor)
    if (operations === undefined) {
      operations = []
      grouped.set(anchor, operations)
    }
    operations.push(Object.freeze({
      filePath,
      operationType: mutation.operationType,
      timestamp: event.time,
      tool: call?.name ?? null,
      triggerMessageId: anchor,
      ...(agentPreset === undefined ? {} : { agentType: agentPreset }),
      sessionId,
      hunks: Object.freeze(budgeted.kept),
      truncated: budgeted.truncated,
      symbols: null,
    }))
  }

  const changesByMessage = Object.freeze([...grouped].map(([messageId, operations]) =>
    Object.freeze({ messageId, operations: Object.freeze(operations) })))
  const first = source.events[0]
  const last = source.events[source.events.length - 1]
  return Object.freeze({
    sessionId,
    workspaceId: null,
    workspacePath: cwd ?? null,
    startTime: first?.time ?? null,
    endTime: last?.time ?? null,
    changesByMessage,
    unattributed: Object.freeze([]),
    git: null,
    summary: summarize(changesByMessage, []),
    notes: Object.freeze(truncatedAny ? [LARGE_CHANGESET_NOTE] : []),
  })
}

/**
 * Attach the git observation and the operations only git could see, then
 * retotal. Deletions and shell-driven edits never reach `ctx.fs`, so they have
 * no logged message to claim them and stay in the unattributed bucket.
 *
 * Git operations are appended to that bucket rather than replacing it: a
 * sub-agent whose work predates every instruction is already unattributed, and
 * the git observation must not erase it.
 * @param changeset - the folded changeset to extend.
 * @param observation - the git facts and the operations no logged message claims.
 * @returns a new changeset carrying the git observation and updated totals.
 */
export function withGitObservations(
  changeset: SessionChangeset,
  observation: {
    readonly git: ChangesetGit | null
    readonly unattributed: readonly ChangesetOperation[]
    readonly workspaceId?: string | null
  },
): SessionChangeset {
  const unattributed = Object.freeze([...changeset.unattributed, ...observation.unattributed])
  return Object.freeze({
    ...changeset,
    ...(observation.workspaceId === undefined ? {} : { workspaceId: observation.workspaceId }),
    unattributed,
    git: observation.git,
    summary: summarize(changeset.changesByMessage, unattributed),
  })
}

/**
 * Fold already-attributed operations into a changeset, keeping each group in
 * timestamp order. An operation whose `triggerMessageId` is `null` joins the
 * unattributed bucket; one naming a message the changeset has no group for
 * gains a group at the end.
 * @param changeset - the changeset to extend.
 * @param operations - operations carrying their final attribution.
 * @returns a new changeset with the operations merged and totals updated.
 */
export function mergeOperations(
  changeset: SessionChangeset,
  operations: readonly ChangesetOperation[],
): SessionChangeset {
  const order: MessageId[] = changeset.changesByMessage.map(group => group.messageId)
  const grouped = new Map<MessageId, ChangesetOperation[]>(
    changeset.changesByMessage.map(group => [group.messageId, [...group.operations]]),
  )
  const unattributed = [...changeset.unattributed]
  for (const operation of operations) {
    if (operation.triggerMessageId === null) {
      unattributed.push(operation)
      continue
    }
    const existing = grouped.get(operation.triggerMessageId)
    if (existing === undefined) {
      order.push(operation.triggerMessageId)
      grouped.set(operation.triggerMessageId, [operation])
      continue
    }
    existing.push(operation)
  }
  const changesByMessage = Object.freeze(order.map(messageId => Object.freeze({
    messageId,
    /* v8 ignore next -- every ordered id was seeded into the group map above */
    operations: Object.freeze((grouped.get(messageId) ?? [])
      .slice()
      .sort((left, right) => left.timestamp - right.timestamp)),
  })))
  const merged = Object.freeze(unattributed)
  return Object.freeze({
    ...changeset,
    changesByMessage,
    unattributed: merged,
    summary: summarize(changesByMessage, merged),
  })
}

/**
 * Re-attribute a sub-agent's operations to the parent instruction that started
 * it. A spawned child anchors on its own task prompt, which is a real
 * `user/message` in the child log but an implementation detail of the parent's
 * instruction; a forked child needs no rewrite because it inherits the
 * parent's prefix as its seed and already anchors correctly.
 * @param operations - the child's folded operations.
 * @param triggerMessageId - the parent instruction live when the child started,
 *   or `null` when the child started before the parent logged one.
 * @returns the same operations re-anchored, preserving their own `sessionId` and `agentType`.
 */
export function reanchorOperations(
  operations: readonly ChangesetOperation[],
  triggerMessageId: MessageId | null,
): ChangesetOperation[] {
  return operations.map(operation => Object.freeze({ ...operation, triggerMessageId }))
}
