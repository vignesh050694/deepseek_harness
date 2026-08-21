/**
 * Bringing a workspace's application up from the steps that workspace states.
 *
 * This package owns the Service Provider role of the test-target seam. It reads
 * the deployment configuration the workspace already carries — the same ordered
 * commands the Deployment surface shows — runs the ones a test run needs, and
 * hands each long-lived process back as something the run's lease can stop.
 *
 * Nothing here invents a command. A workspace that states no way to start
 * itself is refused with that fact, on the rule the deployment derivation
 * itself follows: a wrong start command costs more than a missing one, and the
 * person reading the refusal is the one who can write the right one down.
 *
 * Execution goes through `ctx.shell`, so a started service is confined by
 * whichever executor the deployment composed and inherits the same sandbox
 * policy as the suite that exercises it.
 *
 * @module @deepseek-ai/dsh-test-target-deployment
 */

import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { DeploymentStep, DeploymentStepKind } from '@deepseek-ai/dsh-project-deployment/types'
// Type-only: merges the `projectDeployment` service onto Context.
import type {} from '@deepseek-ai/dsh-project-deployment'
import type { ShellProcess } from '@deepseek-ai/dsh-shell'
// Type-only: merges the `shell` service onto Context.
import type {} from '@deepseek-ai/dsh-shell'
import type {
  StartedTestService,
  TestTargetProvider,
  TestTargetStartRequest,
  TestTargetStartResult,
} from '@deepseek-ai/dsh-test-target'
// Type-only: merges the `testTarget` service onto Context.
import type {} from '@deepseek-ai/dsh-test-target'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
// Type-only: merges the `workspaceRegistry` service onto Context.
import type {} from '@deepseek-ai/dsh-workspace'

/** Cordis plugin name. */
export const name = 'test-target-deployment'
export const inject = ['testTarget', 'projectDeployment', 'workspaceRegistry', 'shell']

/** The step kind whose command is expected to keep running rather than exit. */
const LONG_LIVED: DeploymentStepKind = 'start'

/** Required deployment policy for starting an application under test. */
export interface Config {
  /** Registry name reported when this provider refuses a start. */
  providerName: string
  /**
   * Deployment step kinds a test run executes, in the order the configuration
   * lists them. It is configuration because what a machine must do before the
   * application answers varies with the machine: a checkout that already has
   * its dependencies needs only `start`, and one provisioned per run needs
   * `install` and `build` first. Every kind other than `start` is run to
   * completion before the next step; `start` is left running and becomes what
   * the lease stops.
   */
  stepKinds: DeploymentStepKind[]
  /** Whole-millisecond deadline for one step that must finish before the next begins. */
  prepareTimeoutMs: number
  /** Maximum UTF-8 bytes of one service's output retained for a startup-failure message. */
  outputMaxBytes: number
}

export const Config: z<Config> = z.object({
  providerName: z.string().default('project-deployment'),
  stepKinds: z.array(z.union([
    z.const('install'),
    z.const('build'),
    z.const('migrate'),
    z.const('start'),
    z.const('custom'),
  ] as const)).default(['start']),
  prepareTimeoutMs: z.number().step(1).min(1).default(600_000),
  outputMaxBytes: z.number().step(1).min(1).default(8192),
})

/** Keep the last whole bytes of a text, so a failure message ends with the failure. */
function boundTail(value: string, maxBytes: number): string {
  const bytes = Buffer.from(value, 'utf8')
  if (bytes.byteLength <= maxBytes) return value
  return new TextDecoder('utf8').decode(bytes.subarray(bytes.byteLength - maxBytes))
}

/**
 * One long-lived deployment command, as the seam's lease sees it.
 *
 * Output is accumulated rather than read on demand because
 * {@link ShellProcess.readOutput} consumes: a startup failure and a readiness
 * report both want to see it, and whichever asked second would otherwise find
 * the buffer empty.
 */
class ShellStartedService implements StartedTestService {
  private buffered = ''

  /**
   * @param description - one line naming what this command starts.
   * @param command - the command as it was run.
   * @param process - the live background process.
   * @param maxBytes - bytes of output retained.
   */
  constructor(
    readonly description: string,
    readonly command: string,
    private readonly process: ShellProcess,
    private readonly maxBytes: number,
  ) {}

  /**
   * Whether the command stopped without succeeding. A `start` step that exits
   * `0` did its job and is not a failure: `docker compose up -d` launches its
   * containers and returns, and treating that as a dead service would refuse
   * every run of a workspace that states one.
   */
  get failed(): boolean {
    return this.process.status !== 'running' && this.process.exitCode !== 0
  }

  /**
   * Everything the command has printed, bounded to its retained tail.
   * @returns the retained output.
   */
  output(): string {
    this.buffered = boundTail(this.buffered + this.process.readOutput().delta, this.maxBytes)
    return this.buffered
  }

  /**
   * Kill the command's process group and wait for it to close.
   * @returns when the process tree is gone or was already gone.
   */
  async stop(): Promise<void> {
    this.process.kill()
    await this.process.done
  }
}

/** Service Provider that starts a workspace's application from its own deployment steps. */
class DeploymentTargetProvider implements TestTargetProvider {
  /**
   * @param ctx - the plugin's context, carrying the workspace registry, deployment runtime, and shell seam.
   * @param config - the validated start policy.
   */
  constructor(private readonly ctx: Context, private readonly config: Config) {}

  /** Registry name reported when this provider refuses a start. */
  get name(): string {
    return this.config.providerName
  }

  /**
   * Run the workspace's own steps until its long-lived commands are launched.
   * @param request - the addresses to make answer and the bounds to do it under.
   * @returns the long-lived services the caller now owns.
   * @throws when the Session belongs to no workspace, the configuration could not be
   * read, no step of a configured kind exists, or a preparatory step failed.
   */
  async start(request: TestTargetStartRequest): Promise<TestTargetStartResult> {
    const workspaceId = this.workspaceOf(request)
    const described = await this.ctx.projectDeployment.describe(workspaceId, request.signal)
    if (!described.ok) {
      throw new Error(`the workspace's deployment configuration could not be read: ${described.error.message}`)
    }
    const steps = described.value.steps.filter(step => this.config.stepKinds.includes(step.kind))
    if (steps.length === 0) {
      throw new Error(
        `the workspace states no ${this.config.stepKinds.join(' or ')} step, so there is nothing `
        + 'to start. Add one under Deployment in the workspace menu.',
      )
    }
    const env = await this.ctx.projectDeployment.resolveEnvironment(workspaceId)
    return { services: await this.runSteps(steps, env, request) }
  }

  /**
   * Which workspace's deployment applies, read from the tested Session on the
   * same terms every other workspace-scoped contribution reads it. A Session
   * outside every workspace has no deployment to run, and guessing one from its
   * working directory would run a neighbouring project's commands.
   */
  private workspaceOf(request: TestTargetStartRequest): WorkspaceId {
    const workspace = this.ctx.workspaceRegistry
      .list()
      .find(entry => entry.sessionIds.includes(request.sessionId))
    if (workspace === undefined) {
      throw new Error(
        'this session belongs to no workspace, so no deployment states how to start its '
        + 'application. Open the project as a workspace, or start it yourself.',
      )
    }
    return workspace.id
  }

  /**
   * Execute the selected steps in order, launching the long-lived ones last.
   *
   * A preparatory step that fails stops the start: the steps are ordered
   * because each depends on the one before it, and launching a server whose
   * build failed would report a readiness timeout instead of the build error.
   * Whatever was already launched is stopped before the failure is raised, so a
   * refused start leaves nothing running.
   */
  private async runSteps(
    steps: readonly DeploymentStep[],
    env: Record<string, string>,
    request: TestTargetStartRequest,
  ): Promise<StartedTestService[]> {
    const services: ShellStartedService[] = []
    try {
      for (const step of steps) {
        request.report(`${step.description}…`)
        if (step.kind === LONG_LIVED) services.push(this.launch(step, env, request))
        else await this.prepare(step, env, request)
      }
    } catch (error: unknown) {
      await Promise.all(services.map(service => service.stop()))
      throw error
    }
    return services
  }

  /** Launch one long-lived command and hand back the handle that stops it. */
  private launch(
    step: DeploymentStep,
    env: Record<string, string>,
    request: TestTargetStartRequest,
  ): ShellStartedService {
    const process = this.ctx.shell.start(this.ctx.shell.resolve({
      command: step.command,
      workdir: join(request.cwd, step.workingDirectory),
      env,
      signal: request.signal,
      sandboxPolicy: request.sandboxPolicy,
    }))
    return new ShellStartedService(step.description, step.command, process, this.config.outputMaxBytes)
  }

  /** Run one step that must finish before the next one begins. */
  private async prepare(
    step: DeploymentStep,
    env: Record<string, string>,
    request: TestTargetStartRequest,
  ): Promise<void> {
    const result = await this.ctx.shell.run(this.ctx.shell.resolve({
      command: step.command,
      workdir: join(request.cwd, step.workingDirectory),
      env,
      signal: request.signal,
      sandboxPolicy: request.sandboxPolicy,
      timeoutMs: this.config.prepareTimeoutMs,
    }))
    if (result.exitCode !== 0) {
      throw new Error(
        `${step.command} exited ${String(result.exitCode)}.\n`
        + boundTail(result.stderr.text.length > 0 ? result.stderr.text : result.stdout.text, this.config.outputMaxBytes),
      )
    }
  }
}

/**
 * Register the deployment-backed test-target provider.
 * @param ctx - Cordis context carrying the test-target, deployment, workspace, and shell seams.
 * @param config - the validated start policy.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.effect(
    () => ctx.testTarget.registerProvider(new DeploymentTargetProvider(ctx, config)),
    'test-target-deployment: provider',
  )
}
