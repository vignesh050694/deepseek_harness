import { afterEach, describe, expect, it } from 'vitest'
import { SESSION_FORMAT_VERSION, SessionId } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import type { SessionChangeset } from '../src/types.ts'
import {
  FIXTURE_CWD,
  TEST_CONFIG,
  appendFileTool,
  appendPrompt,
  fakeSubprocessPlugin,
  fixtureSession,
  setupHarness,
  type TestHarness,
} from './helpers.ts'

const harnesses: TestHarness[] = []

async function harness(script: readonly { exitCode: number; stdout?: string }[] = []): Promise<TestHarness> {
  const value = await setupHarness(
    TEST_CONFIG,
    script.length === 0 ? [] : [fakeSubprocessPlugin(script)],
  )
  harnesses.push(value)
  return value
}

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(value => value.dispose()))
})

/** Create one live session with the fixture workspace. */
function liveSession(value: TestHarness, rawId: string): Session {
  return value.ctx.sessions.create(SessionId(rawId), {
    meta: { createdAt: 1_700_000_000_000, cwd: FIXTURE_CWD },
  })
}

/** Unwrap a successful read. */
function value(
  result: { ok: true; value: SessionChangeset } | { ok: false; error: { code: string } },
): SessionChangeset {
  if (!result.ok) throw new Error(`expected a changeset, got ${result.error.code}`)
  return result.value
}

describe('lineage resilience', () => {
  it('keeps the session\'s own operations when lineage cannot be traced', async () => {
    const value_ = await harness()
    value_.query.traceFailure = new Error('lineage index unavailable')
    const session = liveSession(value_, 'lineage-untraceable')
    appendPrompt(session, 'Write a file')
    appendFileTool(session, { path: '/workspace/a.py', operation: 'create', hunks: [] })

    expect(value(await value_.ctx.sessionChangeset.read({ sessionId: session.id }))
      .summary.operations).toBe(1)
  })

  it('skips a descendant whose log cannot be read', async () => {
    const value_ = await harness()
    const session = liveSession(value_, 'lineage-unreadable-child')
    appendPrompt(session, 'Write a file')
    appendFileTool(session, { path: '/workspace/a.py', operation: 'create', hunks: [] })
    value_.query.extraDescendants = [{
      version: SESSION_FORMAT_VERSION,
      id: SessionId('vanished-child'),
      createdAt: 1_700_000_000_500,
      cwd: FIXTURE_CWD,
      parentSession: session.id,
    }]

    expect(value(await value_.ctx.sessionChangeset.read({ sessionId: session.id }))
      .summary.operations).toBe(1)
  })

  it('attributes a spawned child with no seed to the instruction live when it started', async () => {
    const value_ = await harness()
    const parent = liveSession(value_, 'lineage-spawn-parent')
    const first = appendPrompt(parent, 'Implement the feature')
    appendFileTool(parent, { path: '/workspace/impl.py', operation: 'create', hunks: [] })

    const child = fixtureSession('lineage-spawn-child', {
      createdAt: Date.now() + 1_000,
      parentSession: parent.id,
    })
    appendPrompt(child, 'Review the implementation')
    appendFileTool(child, {
      tool: 'edit',
      path: '/workspace/impl.py', operation: 'update', hunks: [{ oldText: 'v1', newText: 'v2' }],
    })
    value_.persistence.store(child)

    const changeset = value(await value_.ctx.sessionChangeset.read({ sessionId: parent.id }))
    expect(changeset.changesByMessage).toHaveLength(1)
    expect(changeset.changesByMessage[0]?.messageId).toBe(first)
    expect(changeset.changesByMessage[0]?.operations.map(operation => operation.sessionId))
      .toEqual([SessionId('lineage-spawn-parent'), SessionId('lineage-spawn-child')])
  })

  it('leaves a child that predates every instruction in the unattributed bucket', async () => {
    const value_ = await harness()
    const parent = liveSession(value_, 'lineage-early-parent')
    appendPrompt(parent, 'Later instruction')

    const child = fixtureSession('lineage-early-child', {
      createdAt: 1_700_000_000_001,
      parentSession: parent.id,
    })
    appendPrompt(child, 'Child work')
    appendFileTool(child, { path: '/workspace/early.py', operation: 'create', hunks: [] })
    value_.persistence.store(child)

    const changeset = value(await value_.ctx.sessionChangeset.read({ sessionId: parent.id }))
    expect(changeset.changesByMessage).toEqual([])
    expect(changeset.unattributed.map(operation => operation.filePath)).toEqual(['early.py'])
    expect(changeset.unattributed[0]?.triggerMessageId).toBeNull()
    expect(changeset.unattributed[0]?.sessionId).toBe(SessionId('lineage-early-child'))
  })

  it('does not re-report a swept path an unattributed sub-agent already explains', async () => {
    const value_ = await harness([
      { exitCode: 0, stdout: 'sha9' },
      { exitCode: 0, stdout: [' M early.py', '?? extra.py', ''].join('\0') },
    ])
    const parent = liveSession(value_, 'lineage-sweep-parent')
    appendPrompt(parent, 'Later instruction')

    const child = fixtureSession('lineage-sweep-child', {
      createdAt: 1_700_000_000_001,
      parentSession: parent.id,
    })
    appendPrompt(child, 'Child work')
    appendFileTool(child, { path: '/workspace/early.py', operation: 'create', hunks: [] })
    value_.persistence.store(child)

    const changeset = value(await value_.ctx.sessionChangeset.read({ sessionId: parent.id }))
    expect(changeset.unattributed.map(operation => operation.filePath))
      .toEqual(['early.py', 'extra.py'])
    expect(changeset.unattributed[0]?.tool).toBe('write')
    expect(changeset.unattributed[1]?.tool).toBeNull()
  })

  it('changes nothing when a descendant performed no file operations', async () => {
    const value_ = await harness()
    const parent = liveSession(value_, 'lineage-idle-child-parent')
    appendPrompt(parent, 'Write a file')
    appendFileTool(parent, { path: '/workspace/a.py', operation: 'create', hunks: [] })

    const child = fixtureSession('lineage-idle-child', { parentSession: parent.id })
    appendPrompt(child, 'Summarize the change')
    value_.persistence.store(child)

    expect(value(await value_.ctx.sessionChangeset.read({ sessionId: parent.id }))
      .summary.operations).toBe(1)
  })
})

describe('empty logs', () => {
  it('dates a git-only observation from the session header when the log is empty', async () => {
    const value_ = await harness([
      { exitCode: 0, stdout: 'sha1234' },
      { exitCode: 0, stdout: [' D gone.py', ''].join('\0') },
    ])
    const id = SessionId('empty-log')
    value_.persistence.storeRaw({
      meta: {
        version: SESSION_FORMAT_VERSION,
        id,
        createdAt: 1_700_000_000_000,
        cwd: FIXTURE_CWD,
      },
      events: [],
    })

    const changeset = value(await value_.ctx.sessionChangeset.read({ sessionId: id }))
    expect(changeset.startTime).toBeNull()
    expect(changeset.endTime).toBeNull()
    expect(changeset.unattributed).toEqual([{
      filePath: 'gone.py',
      operationType: 'deleted',
      timestamp: 1_700_000_000_000,
      tool: null,
      triggerMessageId: null,
      sessionId: id,
      hunks: [],
      truncated: false,
      symbols: null,
    }])
  })
})
