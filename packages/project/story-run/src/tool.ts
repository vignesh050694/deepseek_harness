/**
 * The one shell a story-run phase agent gets: a command runner bound to the
 * run's own checkout on its sandbox.
 *
 * It exists instead of `tool-bash` because the `ctx.shell` seam resolves to
 * whatever executor a deployment composed, and only some of those route. On a
 * Windows-hosted harness the composed executor is local PowerShell, so a phase
 * agent given `tool-bash` there would run the run's commands on the operator's
 * own machine, against a directory that is not the checkout. This tool has no
 * local arm at all: it resolves the calling session's sandbox binding and
 * refuses when there is none, so "runs in the wrong place" is not a state it
 * can reach on any platform.
 *
 * It is registered per agent through `CreateAgentOptions.setup`, so it lives in
 * that phase agent's scoped catalog and disappears with it.
 *
 * @module @deepseek-ai/dsh-story-run/src/tool
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
// Type-only: resolves ctx.tools for the scoped registration and ctx.remoteHosts
// for the per-session target lookup.
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-remote-host'
import { StoryRunError } from './runtime.ts'
import { runSandboxCommand } from './sandbox.ts'

/** The name the model sees. */
export const SANDBOX_BASH_NAME = 'bash'

/** Budgets one sandbox command runs under. */
export interface SandboxToolBudget {
  /** Per-stream capture budget in bytes. */
  readonly maxBytes: number
  /** Default whole-command deadline; a call may ask for less, never more. */
  readonly timeoutMs: number
}

/** One repository the run works in, and the directory it sits in. */
export interface SandboxRepository {
  /** `owner/name` of the repository. */
  readonly repository: string
  /** Its directory name, relative to the directory every command starts in. */
  readonly directory: string
}

/** The description the model is given, stated from inside the run's directory. */
function describe(repositories: readonly SandboxRepository[], workBranch: string): string {
  const listed = repositories.map(entry => `- ${entry.directory}/ — ${entry.repository}`).join('\n')
  return [
    `Execute a bash command on this story's sandbox machine, on branch ${workBranch}, and return`,
    'its stdout and stderr.',
    '',
    repositories.length === 1
      ? "Every call starts in the directory holding this story's checkout:"
      : "Every call starts in the directory holding this story's checkouts, one per repository:",
    listed,
    '',
    'Paths are relative to that directory, so name the repository directory first. No state (cwd,',
    'variables, functions) carries between',
    'calls, so pass an absolute path or a `cd … && …` chain rather than expecting a previous `cd` to',
    'hold. A non-zero exit is reported as `[exit code: N]` and is information, not a crash — read the',
    'output and decide.',
    '',
    'This is the only way to reach them. There is no file-editing tool: read files with',
    '`cat`/`sed -n`, search with `grep`/`rg`, and write with a heredoc or `python3 -`. Long output is',
    'truncated to the capture budget.',
  ].join('\n')
}

/** The shape one command answers with. */
interface CommandValue {
  exitCode: number
  stdout: string
  stderr: string
  truncated: boolean
}

/**
 * Told what one phase agent ran, so a surface can show the work as it happens.
 * The agent's own session log already holds every call, but that log is not
 * what a story surface reads — the run's activity is.
 */
export type SandboxCommandReporter = (command: string) => SandboxCommandSettled

/**
 * Told how one reported command ended. Split from the start so a surface can
 * show a command WHILE it runs: a long one that only appeared on completion is
 * indistinguishable from a stalled agent, which is exactly what a reader
 * watching a slow coding phase concludes.
 */
export type SandboxCommandSettled = (exitCode: number, output: string) => void

/**
 * Build the run-scoped shell tool for one phase agent.
 * @param ctx - the host context carrying `ctx.remoteHosts`.
 * @param repository - `owner/name` of the checkout, for the model-facing description.
 * @param workBranch - the branch the run works on, for the same description.
 * @param budget - capture and deadline budgets for one command.
 * @param report - told when each command starts, and answers with a callback told how it ended.
 * @returns the tool definition to register on the agent's scoped catalog.
 */
export function createSandboxBashTool(
  ctx: Context,
  repositories: readonly SandboxRepository[],
  workBranch: string,
  budget: SandboxToolBudget,
  report?: SandboxCommandReporter,
): ToolDefinition {
  return defineTool({
    name: SANDBOX_BASH_NAME,
    description: describe(repositories, workBranch),
    parameters: {
      command: {
        type: 'string',
        required: true,
        description: 'The bash command to run in the run directory holding the checkouts.',
      },
      description: {
        type: 'string',
        required: true,
        description: 'One short sentence naming what this command is for.',
      },
      timeoutMs: {
        type: 'number',
        description: 'Deadline for this command in milliseconds; capped at the run\'s own budget.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          exitCode: { type: 'number', required: true, description: 'Exit status; -1 when a signal ended the command.' },
          stdout: { type: 'string', required: true, description: 'Captured stdout, truncated at the budget.' },
          stderr: { type: 'string', required: true, description: 'Captured stderr, truncated at the budget.' },
          truncated: { type: 'boolean', required: true, description: 'Whether output past the budget was dropped.' },
        },
      },
      render: (_args, value) => {
        const body = [value.stdout, value.stderr].filter(part => part.length > 0).join('\n')
        const status = value.exitCode === 0 ? '' : `\n[exit code: ${String(value.exitCode)}]`
        const cut = value.truncated ? '\n[output truncated]' : ''
        return [{ type: 'text', text: `${body.length > 0 ? body : '(no output)'}${status}${cut}` }]
      },
    },
    execute: async (args, exec): Promise<CommandValue> => {
      const target = ctx.remoteHosts.resolveForSession(exec.agent?.session)
      if (target?.workdir === undefined) {
        // Not a defensive check against a hostile caller: it is the one
        // condition under which running the command would be wrong rather than
        // merely failing, so it refuses instead of falling back to anything.
        throw new StoryRunError(
          'this session is not bound to a story-run checkout, so there is nowhere on the sandbox to run',
          'STORY_RUN_SHELL_NOT_ROUTED',
        )
      }
      const { connection } = await ctx.remoteHosts.connect(target)
      const settled = report?.(args.command)
      const outcome = await runSandboxCommand(
        connection,
        args.command,
        target.workdir,
        {
          maxBytes: budget.maxBytes,
          timeoutMs: args.timeoutMs === undefined
            ? budget.timeoutMs
            : Math.min(args.timeoutMs, budget.timeoutMs),
          signal: exec.signal,
        },
      )
      const exitCode = outcome.exitCode ?? -1
      settled?.(
        exitCode,
        [outcome.stdout, outcome.stderr].filter(part => part.trim().length > 0).join('\n'),
      )
      return {
        exitCode,
        stdout: outcome.stdout,
        stderr: outcome.stderr,
        truncated: outcome.stdout.length >= budget.maxBytes || outcome.stderr.length >= budget.maxBytes,
      }
    },
    // The card names the checkout it ran in, so a reader is never left guessing
    // which machine the output came from.
    presentCall: args => ({
      card: 'terminal',
      title: args.command,
      description: args.description,
      cwd: repositories.length === 1
        ? `${repositories[0]?.repository ?? ''} (${workBranch}) on the run sandbox`
        : `${String(repositories.length)} repositories (${workBranch}) on the run sandbox`,
    }),
  })
}

/**
 * Mount the run-scoped shell on one phase agent's world.
 *
 * The tool is registered by a plugin rather than by touching `agentCtx.tools`
 * directly: the cordis property proxy serves `ctx.<service>` only to a fiber
 * whose `inject` names it, and the agent's own scope declares no such set. A
 * one-row plugin declaring `inject: ['tools']` is the same path every preset's
 * tool rows take, and its registration is an effect, so the tool unwinds with
 * the agent.
 * @param agentCtx - the agent's scoped context, as `CreateAgentOptions.setup` receives it.
 * @param tool - the shell built by {@link createSandboxBashTool}.
 * @returns resolution once the tool is registered on that agent's catalog.
 */
export async function installSandboxShell(agentCtx: Context, tool: ToolDefinition): Promise<void> {
  await agentCtx.plugin({
    name: 'story-run-sandbox-shell',
    inject: ['tools'],
    apply: (toolCtx: Context) => {
      toolCtx.effect(() => toolCtx.tools.register(tool), 'story-run.sandboxShell')
    },
  })
}
