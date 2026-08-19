import { afterEach, describe, expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import type { SessionChangeset } from '../src/types.ts'
import {
  TEST_CONFIG,
  appendFileTool,
  appendPrompt,
  fakeSubprocessPlugin,
  fixtureSession,
  fakeWorkspaceRegistryPlugin,
  setupHarness,
  type ScriptedRun,
  type TestHarness,
} from './helpers.ts'

const harnesses: TestHarness[] = []

/** Compose a harness whose git replies from a script. */
async function gitHarness(
  script: readonly ScriptedRun[],
  workspace?: { readonly id?: string; readonly failure?: string },
): Promise<TestHarness> {
  const value = await setupHarness(TEST_CONFIG, [
    fakeSubprocessPlugin(script),
    ...(workspace === undefined ? [] : [fakeWorkspaceRegistryPlugin(workspace)]),
  ])
  harnesses.push(value)
  return value
}

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(value => value.dispose()))
})

/** Create one live session with a workspace directory. */
function liveSession(value: TestHarness, rawId: string, cwd: string | undefined = '/workspace'): Session {
  return value.ctx.sessions.create(SessionId(rawId), {
    meta: { createdAt: 1_700_000_000_000, ...(cwd === undefined ? {} : { cwd }) },
  })
}

/** Unwrap a successful read. */
function value(
  result: { ok: true; value: SessionChangeset } | { ok: false; error: { code: string } },
): SessionChangeset {
  if (!result.ok) throw new Error(`expected a changeset, got ${result.error.code}`)
  return result.value
}

describe('git observation', () => {
  it('records the base commit and the changes only the working tree shows', async () => {
    const harness = await gitHarness([
      { exitCode: 0, stdout: 'deadbeef\n' },
      { exitCode: 0, stdout: [' D removed.py', ' M auth.py', '?? scratch.txt', ''].join('\0') },
    ])
    const session = liveSession(harness, 'git-observed')
    appendPrompt(session, 'Rework auth')
    appendFileTool(session, {
      path: '/workspace/auth.py', operation: 'update', hunks: [{ oldText: 'old', newText: 'new' }],
    })

    const changeset = value(await harness.ctx.sessionChangeset.read({ sessionId: session.id }))
    expect(changeset.git).toEqual({ baseCommitSha: 'deadbeef' })
    expect(changeset.unattributed.map(operation => ({
      filePath: operation.filePath,
      operationType: operation.operationType,
      tool: operation.tool,
      triggerMessageId: operation.triggerMessageId,
    }))).toEqual([
      { filePath: 'removed.py', operationType: 'deleted', tool: null, triggerMessageId: null },
      { filePath: 'scratch.txt', operationType: 'created', tool: null, triggerMessageId: null },
    ])
    expect(changeset.summary.operations).toBe(3)
    expect(changeset.summary.filesChanged).toBe(3)
  })

  it('leaves git null when the workspace is not a repository', async () => {
    const harness = await gitHarness([{ exitCode: 128 }])
    const session = liveSession(harness, 'git-absent')
    appendPrompt(session, 'Write a file')
    appendFileTool(session, { path: '/workspace/a.py', operation: 'create', hunks: [] })

    const changeset = value(await harness.ctx.sessionChangeset.read({ sessionId: session.id }))
    expect(changeset.git).toBeNull()
    expect(changeset.unattributed).toEqual([])
    expect(changeset.summary.operations).toBe(1)
  })

  it('skips git for a persisted session that recorded no workspace directory', async () => {
    const harness = await gitHarness([{ exitCode: 0, stdout: 'sha' }])
    const session = fixtureSession('git-no-cwd', { cwd: null })
    appendPrompt(session, 'Write a file')
    appendFileTool(session, { path: '/abs/a.py', operation: 'create', hunks: [] })
    harness.persistence.store(session)

    const changeset = value(await harness.ctx.sessionChangeset.read({ sessionId: session.id }))
    expect(changeset.git).toBeNull()
    expect(changeset.workspacePath).toBeNull()
    expect(changeset.workspaceId).toBeNull()
    expect(changeset.changesByMessage[0]?.operations[0]?.filePath).toBe('/abs/a.py')

    await harness.ctx.sessionChangeset.persist(session.id)
    expect(harness.ctx.sessionChangeset.storedFor(session.id, session.header)?.workspacePath)
      .toBeNull()
  })
})

describe('workspace resolution', () => {
  it('reports the registered workspace owning the session directory', async () => {
    const harness = await gitHarness([{ exitCode: 128 }], { id: 'ws-42' })
    const session = liveSession(harness, 'workspace-known')
    appendPrompt(session, 'Write')

    expect(value(await harness.ctx.sessionChangeset.read({ sessionId: session.id })).workspaceId)
      .toBe('ws-42')
  })

  it('reports no workspace when the directory is unregistered or unresolvable', async () => {
    const unregistered = await gitHarness([{ exitCode: 128 }], {})
    const first = liveSession(unregistered, 'workspace-unregistered')
    appendPrompt(first, 'Write')
    expect(value(await unregistered.ctx.sessionChangeset.read({ sessionId: first.id })).workspaceId)
      .toBeNull()

    const failing = await gitHarness([{ exitCode: 128 }], { failure: 'ENOENT' })
    const second = liveSession(failing, 'workspace-unresolvable')
    appendPrompt(second, 'Write')
    expect(value(await failing.ctx.sessionChangeset.read({ sessionId: second.id })).workspaceId)
      .toBeNull()
  })
})
