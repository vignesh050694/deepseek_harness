/**
 * Delivers a workspace's project-memory digest to each session that works in
 * it: composed once at the session's first step, as a durable message the log
 * can replay.
 * @module @deepseek-ai/dsh-project-memory-context
 */

import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-project-memory'
import { digestIdentity, renderProjectMemory } from './render.ts'

export { digestIdentity, escapeReminderClose, renderProjectMemory } from './render.ts'

/** Attribution carried by an injected project-memory message. */
export interface ProjectMemoryMessageSource {
  readonly kind: 'project-memory'
  /** Workspace whose digest this is. */
  readonly workspaceId: WorkspaceId
  /** ISO-8601 instant the digest text was produced. */
  readonly generatedAt: string
  /** Identity of the delivered text, so a resume can tell delivered from changed. */
  readonly digestSha: string
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'project-memory': ProjectMemoryMessageSource
  }
}

/** Cordis plugin name. */
export const name = 'project-memory-context'
/** The digest and the workspace it belongs to are both required to compose one. */
export const inject = ['projectMemory', 'workspaceRegistry']

/** Whether one durable message is a project-memory delivery. */
function isProjectMemory(message: { source: { kind: string } }): boolean {
  return message.source.kind === 'project-memory'
}

/**
 * Deliver each workspace's digest to the sessions that work in it.
 * @param ctx - Plugin context (must inject `projectMemory` and `workspaceRegistry`).
 */
export function apply(ctx: Context): void {
  /**
   * Compose the message this agent should receive, or `undefined` when there
   * is no digest, no workspace, or the session already holds this exact one.
   */
  const compose = async (agent: Agent): Promise<UserMessage | undefined> => {
    const cwd = agent.session.header.cwd
    if (cwd === undefined) return undefined
    const workspace = await ctx.workspaceRegistry.resolveByPath(cwd)
    if (workspace === undefined) return undefined
    const memory = ctx.projectMemory.get(workspace.id)
    if (memory === undefined) return undefined
    const digestSha = digestIdentity(memory.digest)
    // A resumed session that already carries this exact digest needs no
    // second copy; a session that carries an older one receives the new text,
    // because the digest it was given no longer describes the workspace.
    const delivered = agent.session.events.some(event =>
      event.type === 'user/message'
      && isProjectMemory(event.data)
      && (event.data.source as ProjectMemoryMessageSource).digestSha === digestSha)
    if (delivered) return undefined
    return createUserMessage({
      content: [{
        type: 'text',
        text: renderProjectMemory({
          digest: memory.digest,
          generatedAt: memory.generatedAt,
          workspaceTitle: workspace.title,
        }),
      }],
      source: {
        kind: 'project-memory',
        workspaceId: workspace.id,
        generatedAt: memory.generatedAt,
        digestSha,
      },
    })
  }

  ctx.on('agent/pre-step', async (
    { agent, messages, step, signal },
    next,
  ): Promise<PreStepDecision> => {
    const decision = await next()
    // The digest describes the workspace a session opens in, so it belongs to
    // the session's first admitted request and nowhere else. A later step
    // already has it, and a rejected or empty first claim owns a turn that
    // spends no step — attaching context there would make a standalone
    // request out of a turn that deliberately has none.
    if (step !== 1 || decision.kind === 'reject' || decision.messages.length === 0) return decision
    signal.throwIfAborted()
    const memory = await compose(agent)
    if (memory === undefined) return decision
    // Fold it directly after the claimed batch, so the person's own prompt
    // precedes it and the driver-appended runtime context follows it.
    const lastClaimedIndex = decision.messages.findLastIndex(message => messages.includes(message))
    return { kind: 'enter', messages: decision.messages.toSpliced(lastClaimedIndex + 1, 0, memory) }
  })
}
