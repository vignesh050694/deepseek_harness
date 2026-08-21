/**
 * The workspace-variable contributor: which session receives which workspace's
 * variables, and what it reports as a secret.
 */

import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { CallId } from '@deepseek-ai/dsh-llm'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { ShellEnvRegistry } from '@deepseek-ai/dsh-shell-env'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import * as DeploymentEnv from '../src/index.ts'

const testToolSignal = new AbortController().signal

/** One tool execution, optionally belonging to a session. */
function execution(sessionId?: string): ToolExecution {
  return {
    signal: testToolSignal,
    token: Symbol('deployment-env-test') as ToolExecution['token'],
    callId: CallId('deployment-env-call'),
    rootCallId: CallId('deployment-env-call'),
    name: 'bash',
    arguments: { command: 'true' },
    ...sessionId === undefined
      ? {}
      : { agent: { session: { id: sessionId, header: { version: 0, id: sessionId, createdAt: 0 } } } as Agent },
  }
}

/** Compose the contributor over registry and deployment doubles. */
async function harness(workspaces: Array<{ id: string; sessionIds: string[] }>, stored: Record<string, Record<string, string>>) {
  const ctx = new Context()
  const registry = new ShellEnvRegistry(ctx)
  ctx.provide('workspaceRegistry', { list: () => workspaces } as never)
  ctx.provide('projectDeployment', {
    resolveEnvironment: (id: WorkspaceId) => Promise.resolve(stored[id] ?? {}),
  } as never)
  await ctx.plugin(DeploymentEnv)
  return { ctx, registry }
}

describe('the workspace variables one command runs with', () => {
  it('supplies the variables of the workspace holding the calling session', async () => {
    const { registry } = await harness(
      [{ id: 'ws-1', sessionIds: ['s-1'] }, { id: 'ws-2', sessionIds: ['s-2'] }],
      { 'ws-1': { DATABASE_URL: 'postgres://one' }, 'ws-2': { DATABASE_URL: 'postgres://two' } },
    )

    expect(await registry.collectOrdinary(execution('s-2'))).toEqual({
      env: { DATABASE_URL: 'postgres://two' },
      secrets: ['postgres://two'],
    })
  })

  it('supplies nothing to a session outside every workspace, or to a call with no agent', async () => {
    const { registry } = await harness([{ id: 'ws-1', sessionIds: ['s-1'] }], { 'ws-1': { TOKEN: 'abc' } })

    expect(await registry.collectOrdinary(execution('s-other'))).toEqual({ env: {}, secrets: [] })
    expect(await registry.collectOrdinary(execution())).toEqual({ env: {}, secrets: [] })
  })

  it('reports every value as a secret so a consumer can redact it', async () => {
    const { registry } = await harness(
      [{ id: 'ws-1', sessionIds: ['s-1'] }],
      { 'ws-1': { DATABASE_URL: 'postgres://one', API_TOKEN: 'abc123' } },
    )

    const resolved = await registry.collectOrdinary(execution('s-1'))

    expect(new Set(resolved.secrets)).toEqual(new Set(['postgres://one', 'abc123']))
  })

  it('re-resolves on every call, so a changed value reaches the next command', async () => {
    const stored: Record<string, Record<string, string>> = { 'ws-1': { TOKEN: 'first' } }
    const { registry } = await harness([{ id: 'ws-1', sessionIds: ['s-1'] }], stored)

    expect((await registry.collectOrdinary(execution('s-1'))).env).toEqual({ TOKEN: 'first' })
    stored['ws-1'] = { TOKEN: 'second' }
    expect((await registry.collectOrdinary(execution('s-1'))).env).toEqual({ TOKEN: 'second' })
  })

  it('removes its contribution when the plugin fiber is disposed', async () => {
    const { ctx, registry } = await harness([{ id: 'ws-1', sessionIds: ['s-1'] }], { 'ws-1': { TOKEN: 'abc' } })

    expect((await registry.collectOrdinary(execution('s-1'))).env).toEqual({ TOKEN: 'abc' })
    await ctx.fiber.dispose()
    expect((await registry.collectOrdinary(execution('s-1'))).env).toEqual({})
  })
})
