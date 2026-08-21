/**
 * The Consumer half of workspace deployment variables: what a workspace stored
 * reaches the environment of every shell command its sessions run.
 * @module @deepseek-ai/dsh-project-deployment-env
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type { ShellOrdinaryEnvironment } from '@deepseek-ai/dsh-shell-env'
import type {} from '@deepseek-ai/dsh-shell-env'
import type {} from '@deepseek-ai/dsh-project-deployment'
import type {} from '@deepseek-ai/dsh-workspace'

export const name = 'project-deployment-env'
export const inject = ['shellEnv', 'projectDeployment', 'workspaceRegistry']

/** The empty answer, shared by every execution that belongs to no workspace. */
const NONE: ShellOrdinaryEnvironment = Object.freeze({ env: Object.freeze({}), secrets: Object.freeze([]) })

/**
 * Register the contributor that puts one workspace's stored variables into its
 * commands' environment.
 *
 * Which workspace a command belongs to is read from the calling session on the
 * same terms the remote-execution target is: a session outside every workspace
 * receives nothing, and a session inside one receives exactly that workspace's
 * variables. Values are resolved per call rather than cached, because the
 * credential seam's whole contract is that a changed value reaches the next
 * operation.
 * @param ctx - Host context carrying the shell-env registry, the deployment runtime, and the workspace registry.
 */
export function apply(ctx: Context): void {
  const resolve = async (execution: ToolExecution): Promise<ShellOrdinaryEnvironment> => {
    const session = execution.agent?.session
    if (session === undefined) return NONE
    const workspace = ctx.workspaceRegistry.list().find(entry => entry.sessionIds.includes(session.id))
    if (workspace === undefined) return NONE
    const env = await ctx.projectDeployment.resolveEnvironment(workspace.id)
    return { env, secrets: Object.values(env) }
  }
  ctx.effect(
    () => ctx.shellEnv.registerOrdinary({ name: 'project-deployment', resolve }),
    'project-deployment-env: shell contributor',
  )
}
