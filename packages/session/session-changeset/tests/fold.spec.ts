import { describe, expect, it } from 'vitest'
import { MessageId } from '@deepseek-ai/dsh-llm/brand'
import { SessionId } from '@deepseek-ai/dsh-session'
import '@deepseek-ai/dsh-agent-presets/session'
import {
  anchorAt,
  changesetAnchors,
  foldSessionChangeset,
  mergeOperations,
  reanchorOperations,
  relativizePath,
  summarize,
  withGitObservations,
} from '../src/fold.ts'
import { LARGE_CHANGESET_NOTE } from '../src/constants.ts'
import type { ChangesetOperation, SessionChangeset } from '../src/types.ts'
import {
  FIXTURE_CWD,
  TEST_CONFIG,
  appendAnswer,
  appendFileTool,
  appendInjection,
  appendPrompt,
  appendToolResultRewrite,
  fixtureSession,
} from './helpers.ts'

/** Fold a detached fixture session with the shared bounds. */
function fold(
  session: ReturnType<typeof fixtureSession>,
  skipOperationsBefore?: number,
): SessionChangeset {
  return foldSessionChangeset(
    { header: session.header, events: session.events },
    {
      maxDiffLinesPerFile: TEST_CONFIG.maxDiffLinesPerFile,
      ...(skipOperationsBefore === undefined ? {} : { skipOperationsBefore }),
    },
  )
}

describe('message attribution', () => {
  it('attributes every tool call in one response to the triggering message', () => {
    const session = fixtureSession('attribution-one-message')
    const prompt = appendPrompt(session, 'Add a login endpoint')
    appendAnswer(session, 'Writing three files')
    appendFileTool(session, { path: '/workspace/auth.py', operation: 'create', hunks: [] })
    appendFileTool(session, { path: '/workspace/routes.py', operation: 'create', hunks: [] })
    appendFileTool(session, { path: '/workspace/tests/test_auth.py', operation: 'create', hunks: [] })

    const changeset = fold(session)
    expect(changeset.changesByMessage).toHaveLength(1)
    const group = changeset.changesByMessage[0]
    expect(group?.messageId).toBe(prompt)
    expect(group?.operations.map(operation => operation.filePath)).toEqual([
      'auth.py',
      'routes.py',
      'tests/test_auth.py',
    ])
    expect(group?.operations.every(operation => operation.triggerMessageId === prompt)).toBe(true)
    expect(changeset.summary).toEqual({
      filesChanged: 3,
      operations: 3,
      functionsAdded: 0,
      functionsModified: 0,
    })
  })

  it('keeps three separate instructions in three distinct groups', () => {
    const session = fixtureSession('attribution-three-messages')
    const first = appendPrompt(session, 'Add login')
    appendFileTool(session, { path: '/workspace/auth.py', operation: 'create', hunks: [] })
    const second = appendPrompt(session, 'Add logout')
    appendFileTool(session, { path: '/workspace/auth.py', operation: 'update', hunks: [{ oldText: 'v1', newText: 'v2' }] })
    const third = appendPrompt(session, 'Fix the login bug')
    appendFileTool(session, {
      tool: 'edit',
      path: '/workspace/auth.py', operation: 'update', hunks: [{ oldText: 'v2', newText: 'v3' }],
    })

    const changeset = fold(session)
    expect(changeset.changesByMessage.map(group => group.messageId)).toEqual([first, second, third])
    expect(changeset.changesByMessage.map(group => group.operations.length)).toEqual([1, 1, 1])
    expect(changeset.summary.filesChanged).toBe(1)
    expect(changeset.summary.operations).toBe(3)
  })

  it('reports the first write to a file as created and later writes as modified', () => {
    const session = fixtureSession('attribution-operation-types')
    appendPrompt(session, 'Create then edit')
    appendFileTool(session, { path: '/workspace/a.py', operation: 'create', hunks: [] })
    appendFileTool(session, { path: '/workspace/a.py', operation: 'update', hunks: [{ oldText: 'new', newText: 'edited' }] })

    const operations = fold(session).changesByMessage[0]?.operations ?? []
    expect(operations.map(operation => operation.operationType)).toEqual(['created', 'modified'])
    expect(operations.map(operation => operation.tool)).toEqual(['write', 'write'])
  })

  it('does not re-anchor on a synthetic injection between the prompt and the work', () => {
    const session = fixtureSession('attribution-injection')
    const prompt = appendPrompt(session, 'Refactor the parser')
    const injected = appendInjection(session, 'Reminder: the workspace has uncommitted changes')
    appendFileTool(session, { path: '/workspace/parser.py', operation: 'update', hunks: [{ oldText: 'old', newText: 'new' }] })

    const changeset = fold(session)
    expect(changeset.changesByMessage.map(group => group.messageId)).toEqual([prompt])
    expect(changeset.changesByMessage[0]?.operations[0]?.triggerMessageId).toBe(prompt)
    expect(changeset.changesByMessage[0]?.operations[0]?.triggerMessageId).not.toBe(injected)
  })

  it('drops absent and unparseable metadata, and work before any prompt', () => {
    const session = fixtureSession('attribution-non-file-work')
    appendFileTool(session, { path: '/workspace/early.py', operation: 'create', hunks: [] })
    appendPrompt(session, 'List the files')
    appendFileTool(session, { tool: 'glob', meta: null })
    appendFileTool(session, { tool: 'grep', meta: { diffs: 'not-an-array' } })
    appendFileTool(session, { tool: 'read', meta: { path: '/workspace/a.py', operation: 'create' } })
    appendFileTool(session, { tool: 'read', meta: { path: '', operation: 'create', diffs: [] } })
    appendFileTool(session, { tool: 'read', meta: { path: '/w/a', operation: 'moved', diffs: [] } })
    appendFileTool(session, { tool: 'read', meta: { path: '/w/a', operation: 'update', diffs: [null] } })
    appendFileTool(session, { tool: 'read', meta: { path: '/w/a', operation: 'update', diffs: [{ newText: 7 }] } })
    appendFileTool(session, {
      tool: 'read',
      meta: { path: '/w/a', operation: 'update', diffs: [{ oldText: 7, newText: 'x' }] },
    })
    appendFileTool(session, { tool: 'read', meta: 'scalar' })

    expect(fold(session).changesByMessage).toEqual([])
  })

  it('treats a pure-insertion hunk as a modification, not a file creation', () => {
    // `computeHunkDiffs` marks a hunk that only inserts with `oldText: null`.
    // Reading that as "file created" is exactly the confusion `operation`
    // exists to prevent, so an edit that only adds lines stays `modified`.
    const session = fixtureSession('attribution-pure-insertion')
    appendPrompt(session, 'Add a docstring')
    appendFileTool(session, {
      tool: 'edit',
      path: '/workspace/auth.py',
      operation: 'update',
      hunks: [{ oldText: null, newText: 'Auth helpers.' }],
    })

    const operations = fold(session).changesByMessage[0]?.operations ?? []
    expect(operations[0]?.operationType).toBe('modified')
    expect(operations[0]?.hunks).toEqual([{ oldText: null, newText: 'Auth helpers.' }])
  })

  it('records an overwrite that changed nothing, which reports no hunks', () => {
    const session = fixtureSession('attribution-noop-overwrite')
    appendPrompt(session, 'Rewrite the file with the same content')
    appendFileTool(session, { path: '/workspace/noop.py', operation: 'update', hunks: [] })

    const operations = fold(session).changesByMessage[0]?.operations ?? []
    expect(operations).toHaveLength(1)
    expect(operations[0]?.operationType).toBe('modified')
    expect(operations[0]?.hunks).toEqual([])
  })

  it('records no tool name when the result has no logged call', () => {
    const session = fixtureSession('attribution-orphan-result')
    appendPrompt(session, 'Write the file')
    appendFileTool(session, {
      skipCall: true,
      path: '/workspace/a.py', operation: 'create', hunks: [],
    })

    expect(fold(session).changesByMessage[0]?.operations[0]?.tool).toBeNull()
  })

  it('ignores a replacement-origin tool result so compaction cannot duplicate work', () => {
    const session = fixtureSession('attribution-replacement')
    appendPrompt(session, 'Write the file')
    const applied = appendFileTool(session, {
      path: '/workspace/a.py', operation: 'create', hunks: [],
    })
    appendToolResultRewrite(session, applied)

    expect(fold(session).summary.operations).toBe(1)
  })
})

describe('sub-agent attribution', () => {
  it('skips a forked seed so the parent operations are not counted twice', () => {
    const parent = fixtureSession('subagent-parent')
    appendPrompt(parent, 'Implement the feature')
    appendFileTool(parent, { path: '/workspace/impl.py', operation: 'create', hunks: [] })

    const child = fixtureSession('subagent-child', {
      parentSession: SessionId('subagent-parent'),
      seed: parent,
    })
    appendFileTool(child, { path: '/workspace/impl.py', operation: 'update', hunks: [{ oldText: 'v1', newText: 'v2' }] })

    const full = fold(child)
    expect(full.summary.operations).toBe(2)

    const seeded = fold(child, child.header.seedLength)
    expect(seeded.summary.operations).toBe(1)
    expect(seeded.changesByMessage[0]?.operations[0]?.filePath).toBe('impl.py')
    expect(seeded.changesByMessage[0]?.operations[0]?.operationType).toBe('modified')
  })

  it('re-anchors a spawned child onto the parent instruction and keeps its own session', () => {
    const child = fixtureSession('subagent-spawned')
    appendPrompt(child, 'Review the diff adversarially')
    appendFileTool(child, { path: '/workspace/impl.py', operation: 'update', hunks: [{ oldText: 'v1', newText: 'v2' }] })

    const parentMessage = MessageId('parent-instruction')
    const reanchored = reanchorOperations(
      fold(child).changesByMessage[0]?.operations ?? [],
      parentMessage,
    )
    expect(reanchored).toHaveLength(1)
    expect(reanchored[0]?.triggerMessageId).toBe(parentMessage)
    expect(reanchored[0]?.sessionId).toBe(SessionId('subagent-spawned'))
  })

  it('leaves a child that started before any instruction unattributed', () => {
    const child = fixtureSession('subagent-early')
    appendPrompt(child, 'Do the work')
    appendFileTool(child, { path: '/workspace/a.py', operation: 'create', hunks: [] })

    const operations = reanchorOperations(fold(child).changesByMessage[0]?.operations ?? [], null)
    const merged = mergeOperations(fold(fixtureSession('subagent-empty-parent')), operations)
    expect(merged.changesByMessage).toEqual([])
    expect(merged.unattributed).toHaveLength(1)
    expect(merged.summary.operations).toBe(1)
  })
})

describe('anchors', () => {
  it('lists human prompts and skips synthetic injections', () => {
    const session = fixtureSession('anchor-resolution')
    const first = appendPrompt(session, 'First')
    appendInjection(session, 'Injected')
    const second = appendPrompt(session, 'Second')

    expect(changesetAnchors(session.events).map(anchor => anchor.messageId))
      .toEqual([first, second])
  })

  it('resolves the instruction live at a moment, and none before the first', () => {
    const anchors = [
      { messageId: MessageId('m1'), time: 100 },
      { messageId: MessageId('m2'), time: 200 },
    ]
    expect(anchorAt(anchors, 99)).toBeUndefined()
    expect(anchorAt(anchors, 100)).toBe(MessageId('m1'))
    expect(anchorAt(anchors, 150)).toBe(MessageId('m1'))
    expect(anchorAt(anchors, 200)).toBe(MessageId('m2'))
    expect(anchorAt(anchors, 5_000)).toBe(MessageId('m2'))
    expect(anchorAt([], 0)).toBeUndefined()
  })
})

describe('truncation', () => {
  it('drops whole hunks past the per-file budget and records the note once', () => {
    const session = fixtureSession('truncation-over-budget')
    appendPrompt(session, 'Rewrite everything')
    const big = Array.from({ length: 40 }, (_, index) => `line ${index}`).join('\n')
    appendFileTool(session, { path: '/workspace/big.py', operation: 'update', hunks: [{ oldText: 'seed', newText: big }] })
    appendFileTool(session, { path: '/workspace/big.py', operation: 'update', hunks: [{ oldText: 'seed', newText: big }] })

    const changeset = foldSessionChangeset(
      { header: session.header, events: session.events },
      { maxDiffLinesPerFile: 45 },
    )
    const operations = changeset.changesByMessage[0]?.operations ?? []
    expect(operations[0]?.truncated).toBe(false)
    expect(operations[0]?.hunks).toHaveLength(1)
    expect(operations[1]?.truncated).toBe(true)
    expect(operations[1]?.hunks).toHaveLength(0)
    expect(changeset.notes).toEqual([LARGE_CHANGESET_NOTE])
  })

  it('budgets each file and each message independently', () => {
    const session = fixtureSession('truncation-independent')
    const text = Array.from({ length: 20 }, (_, index) => `line ${index}`).join('\n')
    appendPrompt(session, 'First')
    appendFileTool(session, { path: '/workspace/a.py', operation: 'update', hunks: [{ oldText: 'seed', newText: text }] })
    appendFileTool(session, { path: '/workspace/b.py', operation: 'update', hunks: [{ oldText: 'seed', newText: text }] })
    appendPrompt(session, 'Second')
    appendFileTool(session, { path: '/workspace/a.py', operation: 'update', hunks: [{ oldText: 'seed', newText: text }] })

    const changeset = foldSessionChangeset(
      { header: session.header, events: session.events },
      { maxDiffLinesPerFile: 25 },
    )
    const truncated = changeset.changesByMessage
      .flatMap(group => group.operations)
      .map(operation => operation.truncated)
    expect(truncated).toEqual([false, false, false])
    expect(changeset.notes).toEqual([])
  })
})

describe('workspace paths and log bounds', () => {
  it('relativizes inside the workspace and preserves everything else', () => {
    expect(relativizePath('/workspace/src/a.ts', FIXTURE_CWD)).toBe('src/a.ts')
    expect(relativizePath('src/a.ts', FIXTURE_CWD)).toBe('src/a.ts')
    expect(relativizePath('/workspace/src/a.ts', undefined)).toBe('/workspace/src/a.ts')
    expect(relativizePath('/etc/passwd', FIXTURE_CWD)).toBe('/etc/passwd')
    expect(relativizePath(FIXTURE_CWD, FIXTURE_CWD)).toBe(FIXTURE_CWD)
  })

  it('reports the log bounds, the workspace path, and the logged agent preset', () => {
    const blank = fixtureSession('bounds-empty', { cwd: null })
    const empty = foldSessionChangeset(
      { header: blank.header, events: [] },
      { maxDiffLinesPerFile: TEST_CONFIG.maxDiffLinesPerFile },
    )
    expect(empty.startTime).toBeNull()
    expect(empty.endTime).toBeNull()
    expect(empty.workspacePath).toBeNull()
    expect(empty.workspaceId).toBeNull()
    expect(empty.git).toBeNull()

    const session = fixtureSession('bounds-preset')
    session.append('agent-preset/selected', { agentPreset: 'implementer' })
    appendPrompt(session, 'Work')
    appendFileTool(session, { path: '/workspace/a.py', operation: 'create', hunks: [] })

    const changeset = fold(session)
    expect(changeset.workspacePath).toBe(FIXTURE_CWD)
    expect(changeset.startTime).toBe(session.events[0]?.time)
    expect(changeset.endTime).toBe(session.events[session.events.length - 1]?.time)
    expect(changeset.changesByMessage[0]?.operations[0]?.agentType).toBe('implementer')
  })
})

describe('composition helpers', () => {
  const operation = (
    overrides: Partial<ChangesetOperation> = {},
  ): ChangesetOperation => Object.freeze({
    filePath: 'a.py',
    operationType: 'modified' as const,
    timestamp: 10,
    tool: 'write',
    triggerMessageId: MessageId('m1'),
    sessionId: SessionId('s1'),
    hunks: Object.freeze([]),
    truncated: false,
    symbols: null,
    ...overrides,
  })

  it('totals symbol counts when an extractor has populated them', () => {
    expect(summarize(
      [{
        messageId: MessageId('m1'),
        operations: [operation({
          symbols: { added: ['login'], modified: ['auth', 'verify'], removed: [] },
        })],
      }],
      [operation({ filePath: 'b.py', symbols: { added: ['x'], modified: [], removed: ['y'] } })],
    )).toEqual({
      filesChanged: 2,
      operations: 2,
      functionsAdded: 2,
      functionsModified: 2,
    })
  })

  it('merges operations into existing and new groups in timestamp order', () => {
    const base = mergeOperations(fold(fixtureSession('merge-base')), [
      operation({ triggerMessageId: MessageId('m1'), timestamp: 20 }),
    ])
    const merged = mergeOperations(base, [
      operation({ triggerMessageId: MessageId('m1'), timestamp: 5, filePath: 'early.py' }),
      operation({ triggerMessageId: MessageId('m2'), filePath: 'other.py' }),
      operation({ triggerMessageId: null, filePath: 'swept.py' }),
    ])
    expect(merged.changesByMessage.map(group => group.messageId)).toEqual([
      MessageId('m1'),
      MessageId('m2'),
    ])
    expect(merged.changesByMessage[0]?.operations.map(entry => entry.filePath))
      .toEqual(['early.py', 'a.py'])
    expect(merged.unattributed.map(entry => entry.filePath)).toEqual(['swept.py'])
    expect(merged.summary.operations).toBe(4)
  })

  it('attaches a git observation and leaves the workspace id alone when omitted', () => {
    const base = fold(fixtureSession('git-attach'))
    const withGit = withGitObservations(base, {
      git: { baseCommitSha: 'abc123' },
      unattributed: [operation({ filePath: 'deleted.py', operationType: 'deleted', triggerMessageId: null })],
      workspaceId: 'ws-1',
    })
    expect(withGit.git).toEqual({ baseCommitSha: 'abc123' })
    expect(withGit.workspaceId).toBe('ws-1')
    expect(withGit.summary.operations).toBe(1)

    const withoutWorkspace = withGitObservations(base, { git: null, unattributed: [] })
    expect(withoutWorkspace.workspaceId).toBeNull()
    expect(withoutWorkspace.git).toBeNull()
  })
})
