import { afterEach, describe, expect, it } from 'vitest'
import { MessageId } from '@deepseek-ai/dsh-llm/brand'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import { remoteMethods } from '@deepseek-ai/dsh-typert-protocol'
import { NO_CHANGES_NOTE } from '../src/constants.ts'
import { sessionChangesetRowSchema } from '../src/spec.ts'
import type { SessionChangeset } from '../src/types.ts'
import {
  TEST_CONFIG,
  appendFileTool,
  appendPrompt,
  setupHarness,
  type TestHarness,
} from './helpers.ts'

const harnesses: TestHarness[] = []

async function harness(): Promise<TestHarness> {
  const value = await setupHarness()
  harnesses.push(value)
  return value
}

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(value => value.dispose()))
})

/** Unwrap a successful read, failing the test on a business rejection. */
function value(
  result: { ok: true; value: SessionChangeset } | { ok: false; error: { code: string } },
): SessionChangeset {
  if (!result.ok) throw new Error(`expected a changeset, got ${result.error.code}`)
  return result.value
}

/** Create one live session in the harness store. */
function liveSession(harnessValue: TestHarness, rawId: string): Session {
  return harnessValue.ctx.sessions.create(SessionId(rawId), {
    meta: { createdAt: 1_700_000_000_000, cwd: '/workspace' },
  })
}

describe('service contract', () => {
  it('publishes the exact Gateway namespace and Remote method names', async () => {
    const { ctx } = await harness()
    const binding = ctx.sessionChangeset.typertRemote
    expect(binding.serviceKey).toBe('sessionChangeset')
    expect(binding.namespace).toBe('sessionChangeset')
    expect(remoteMethods(ctx.sessionChangeset)).toEqual([
      { method: 'read', invocation: { kind: 'direct' } },
      { method: 'byMessage', invocation: { kind: 'direct' } },
    ])
  })

  it('rejects an unresolvable session from both reads', async () => {
    const { ctx } = await harness()
    const sessionId = SessionId('never-existed')
    const expected = { ok: false, error: { code: 'session-not-found', sessionId } }
    await expect(ctx.sessionChangeset.read({ sessionId })).resolves.toEqual(expected)
    await expect(ctx.sessionChangeset.byMessage({ sessionId, messageId: MessageId('m') }))
      .resolves.toEqual(expected)
  })
})

describe('querying by message', () => {
  it('returns only the operations one message triggered', async () => {
    const value_ = await harness()
    const session = liveSession(value_, 'by-message')
    const first = appendPrompt(session, 'Add login')
    appendFileTool(session, { path: '/workspace/auth.py', operation: 'create', hunks: [] })
    const second = appendPrompt(session, 'Add logout')
    appendFileTool(session, { path: '/workspace/auth.py', operation: 'update', hunks: [{ oldText: 'v1', newText: 'v2' }] })
    appendFileTool(session, { path: '/workspace/routes.py', operation: 'create', hunks: [] })

    const one = await value_.ctx.sessionChangeset.byMessage({
      sessionId: session.id,
      messageId: first,
    })
    expect(one.ok).toBe(true)
    if (!one.ok) return
    expect(one.value.operations.map(operation => operation.filePath)).toEqual(['auth.py'])
    expect(one.value.operations[0]?.operationType).toBe('created')
    expect(one.value.note).toBeUndefined()

    const two = await value_.ctx.sessionChangeset.byMessage({
      sessionId: session.id,
      messageId: second,
    })
    expect(two.ok).toBe(true)
    if (!two.ok) return
    expect(two.value.operations.map(operation => operation.filePath))
      .toEqual(['auth.py', 'routes.py'])
    expect(two.value.operations[0]?.operationType).toBe('modified')
  })

  it('answers an unrecognized or non-mutating message with the note and no operations', async () => {
    const value_ = await harness()
    const session = liveSession(value_, 'by-message-empty')
    const prompt = appendPrompt(session, 'What files exist?')

    const known = await value_.ctx.sessionChangeset.byMessage({
      sessionId: session.id,
      messageId: prompt,
    })
    expect(known).toEqual({ ok: true, value: { operations: [], note: NO_CHANGES_NOTE } })

    const spoofed = await value_.ctx.sessionChangeset.byMessage({
      sessionId: session.id,
      messageId: MessageId('../../other-session/message'),
    })
    expect(spoofed).toEqual({ ok: true, value: { operations: [], note: NO_CHANGES_NOTE } })
  })

  it('keeps per-message attribution distinct while the session totals net changes', async () => {
    const value_ = await harness()
    const session = liveSession(value_, 'same-file-twice')
    const add = appendPrompt(session, 'Add login to auth.py')
    appendFileTool(session, { path: '/workspace/auth.py', operation: 'create', hunks: [] })
    appendPrompt(session, 'Unrelated question')
    const fix = appendPrompt(session, 'Fix the login bug')
    appendFileTool(session, {
      tool: 'edit',
      path: '/workspace/auth.py', operation: 'update', hunks: [{ oldText: 'login', newText: 'login fixed' }],
    })

    const changeset = value(await value_.ctx.sessionChangeset.read({ sessionId: session.id }))
    expect(changeset.changesByMessage.map(group => group.messageId)).toEqual([add, fix])
    expect(changeset.changesByMessage[0]?.operations[0]?.operationType).toBe('created')
    expect(changeset.changesByMessage[0]?.operations[0]?.hunks).toEqual([])
    expect(changeset.changesByMessage[1]?.operations[0]?.hunks)
      .toEqual([{ oldText: 'login', newText: 'login fixed' }])
    expect(changeset.summary).toEqual({
      filesChanged: 1,
      operations: 2,
      functionsAdded: 0,
      functionsModified: 0,
    })
  })
})

describe('sub-agent work', () => {
  it('attributes a forked child\'s operations to the parent instruction', async () => {
    const value_ = await harness()
    const parent = liveSession(value_, 'fork-parent')
    const instruction = appendPrompt(parent, 'Implement and review the feature')
    appendFileTool(parent, { path: '/workspace/impl.py', operation: 'create', hunks: [] })

    const child = value_.ctx.sessions.fork(parent, undefined, SessionId('fork-child'))
    appendFileTool(child, {
      tool: 'edit',
      path: '/workspace/impl.py', operation: 'update', hunks: [{ oldText: 'v1', newText: 'v2' }],
    })

    const changeset = value(await value_.ctx.sessionChangeset.read({ sessionId: parent.id }))
    expect(changeset.changesByMessage).toHaveLength(1)
    const operations = changeset.changesByMessage[0]?.operations ?? []
    expect(operations.map(operation => operation.sessionId)).toEqual([
      SessionId('fork-parent'),
      SessionId('fork-child'),
    ])
    expect(operations.every(operation => operation.triggerMessageId === instruction)).toBe(true)
    expect(changeset.summary.operations).toBe(2)
  })

  it('leaves a childless session untouched and survives an untraceable lineage', async () => {
    const value_ = await harness()
    const session = liveSession(value_, 'no-children')
    appendPrompt(session, 'Do the work')
    appendFileTool(session, { path: '/workspace/a.py', operation: 'create', hunks: [] })

    expect(value(await value_.ctx.sessionChangeset.read({ sessionId: session.id }))
      .summary.operations).toBe(1)
  })
})

describe('persistence', () => {
  it('stores a schema-valid row on flush and rereads it for the same lifecycle', async () => {
    const value_ = await harness()
    const session = liveSession(value_, 'persisted')
    appendPrompt(session, 'Write a file')
    appendFileTool(session, { path: '/workspace/a.py', operation: 'create', hunks: [] })

    await value_.ctx.sessions.flush(session)
    const stored = value_.ctx.sessionChangeset.storedFor(session.id, session.header)
    expect(stored?.summary.operations).toBe(1)
    expect(sessionChangesetRowSchema.safeParse({
      session: { createdAt: session.header.createdAt, cwd: session.header.cwd },
      changeset: stored,
    }).success).toBe(true)
  })

  it('treats a row written by another lifecycle as absent', async () => {
    const value_ = await harness()
    const session = liveSession(value_, 'reused-id')
    appendPrompt(session, 'Write a file')
    appendFileTool(session, { path: '/workspace/a.py', operation: 'create', hunks: [] })
    await value_.ctx.sessions.flush(session)

    expect(value_.ctx.sessionChangeset.storedFor(session.id, {
      ...session.header,
      createdAt: session.header.createdAt + 1,
    })).toBeUndefined()
    expect(value_.ctx.sessionChangeset.storedFor(SessionId('never-stored'), session.header))
      .toBeUndefined()
  })

  it('skips persisting a session that cannot be read', async () => {
    const { ctx } = await harness()
    await expect(ctx.sessionChangeset.persist(SessionId('absent'))).resolves.toBeUndefined()
    expect(ctx.sessionChangeset.storedFor(SessionId('absent'), {
      version: 0,
      id: SessionId('absent'),
      createdAt: 1,
    })).toBeUndefined()
  })
})

describe('composition', () => {
  it('removes the service and closes its domain when the fiber disposes', async () => {
    const value_ = await setupHarness(TEST_CONFIG)
    expect(value_.ctx.get('sessionChangeset')).toBeDefined()
    await value_.dispose()
    expect(value_.ctx.get('sessionChangeset')).toBeUndefined()
  })
})
