/**
 * The phase machine one story run advances through.
 *
 * It is re-entrant rather than one long function: `advance()` reads the run's
 * stored phase and drives it forward until the run reaches a phase that waits
 * on a person (`clarifying`) or a terminal one. That is what lets a run pause
 * for a clarification round across a process restart and resume from the
 * durable record instead of a live closure.
 *
 * Every phase's content comes from a model reading the real checkout. This
 * module owns the sequence, the budgets, and the parse; it owns none of the
 * answers.
 *
 * @module @deepseek-ai/dsh-story-run/src/pipeline
 */

import { mkdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { BlockAssembler, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { FinishReason, GenerateOptions } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { deadline } from '@deepseek-ai/dsh-timeout'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
// Type-only: resolves ctx.agents, ctx.llm, ctx.github, ctx.remoteHosts, ctx.projects,
// and the scoped ctx.tools the phase agent's shell registers on.
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-github'
import type {} from '@deepseek-ai/dsh-remote-host'
import type {} from '@deepseek-ai/dsh-project-management'
// Type-only: resolves the optional ctx.specPackets a packet-backed run reads.
import type {} from '@deepseek-ai/dsh-spec-packet'
import type {} from '@deepseek-ai/dsh-tools'
// Type-only: resolves the optional ctx.agentDefaultModel the route falls back to.
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type { ProjectStory, StoryStatus } from '@deepseek-ai/dsh-project-management'
import { RemoteHostId, shellQuote } from '@deepseek-ai/dsh-remote-host'
import type { RemoteExecutionRef, SshConnection } from '@deepseek-ai/dsh-remote-host'
import { StoryRunError } from './runtime.ts'
import {
  clarificationOutputSchema,
  fixOutputSchema,
  planOutputSchema,
  reviewOutputSchema,
} from './spec.ts'
import {
  buildClarifyPrompt,
  buildCodePrompt,
  buildFixPrompt,
  buildPlanPrompt,
  buildReviewPrompt,
  extractJson,
  buildCheckFixPrompt,
  nextReviewPass,
  worstFirst,
  outstandingFindings,
  openDecisionQuestions,
  specDigest,
} from './prompts.ts'
import { buildSonarScript, readSonarOutput, sonarProjectKeyFor } from './sonar.ts'
import { REVIEW_NAMES } from './types.ts'
import type { RepositoryContext, SpecBrief, StoryBrief } from './prompts.ts'
import {
  commitWork,
  excludeFromGit,
  joinRemote,
  pathSegment,
  provisionCheckout,
  pushBranch,
  pushFailureMessage,
  readDiff,
  readDiffStat,
  parseDiffStat,
  runSandboxCommand,
  writeRemoteFile,
} from './sandbox.ts'
import type { SandboxCommandBudget } from './sandbox.ts'
import { createSandboxBashTool, installSandboxShell } from './tool.ts'
import { routeFor } from './routes.ts'
import {
  buildCheckScript,
  detectRuntimeCheck,
  detectVerifyCommand,
  latestCheckRound,
  nextCheckPass,
  readCheckVerdict,
  renderCheckCommand,
  runtimeCheckScript,
  verifyFactsFrom,
} from './verify.ts'
import { installStoryRunRoutes } from './routes-settings.ts'
import type { StoryRunAgentPhase, StoryRunRouteSettings } from './routes.ts'
import type {
  ClarificationRound,
  StoryFindingSeverity,
  StoryFixPass,
  StoryPlan,
  StoryQuestion,
  StoryQuestionControl,
  StoryQuestionOption,
  StoryReview,
  StoryReviewFinding,
  StoryReviewKind,
  StoryAcceptanceVerdict,
  StoryRun,
  StoryRunDiffFile,
  StoryRunEvent,
  StoryRunId,
  StoryRunSpec,
  StoryRunPhase,
  StoryRunCheckout,
  StoryRunPullRequest,
  StoryRunCheck,
  StoryRunSandbox,
  StoryRunUsage,
  StoryRunUsageRole,
} from './types.ts'

/**
 * The line that precedes every diff this pipeline stores.
 *
 * Anything dropped from a diff has to be declared in the diff, or a reviewer —
 * a person reading the tab, or a model reading the text — concludes from its
 * absence that nothing changed there. It sits ahead of the first `diff --git`
 * header, which is territory the tab's parser skips and a reader does not.
 */
const DIFF_LOCKFILE_NOTE
  = '(generated dependency lockfiles are omitted from this diff; '
    + 'dependency changes are visible in the manifests that produce them)'

/** Every deployment-owned value one run reads, already defaulted. */
export interface ResolvedStoryRunConfig {
  /** Ceiling on clarification exchanges before planning begins regardless. */
  readonly maxClarificationRounds: number
  /** Ceiling on questions one round may ask. */
  readonly maxQuestionsPerRound: number
  /** Ceiling on coding passes, counting the first; findings past it are reported, not retried. */
  readonly maxCodingPasses: number
  /**
   * The lowest finding severity that sends the work back for another coding
   * pass. `blocker` fixes only what makes the change wrong; `minor` fixes
   * everything the reviews raise.
   */
  readonly fixSeverity: StoryFindingSeverity
  /**
   * Install-and-build command the coding phase must satisfy. Detected from the
   * checkout when absent; empty turns the build check off.
   */
  readonly verifyCommand?: string
  /** Whether to start the app and read its browser console after a clean build. */
  readonly runtimeCheck: boolean
  /** Ceiling on coding passes driven by a failed check, counting the first. */
  readonly maxCheckPasses: number
  /**
   * How many findings one fix pass is handed. The rest wait for the next pass.
   * Bounded so a pass finishes inside its deadline and reports what it did:
   * an unbounded batch is how a pass spends an hour and accounts for nothing.
   */
  readonly maxFindingsPerFixPass: number
  /** Whole-command deadline for one check. */
  readonly checkTimeoutMs: number
  /**
   * Base URL of a self-hosted SonarQube server. Empty turns the scan off, and
   * off is the default: a run must not start failing to reach a server nobody
   * configured.
   */
  readonly sonarUrl: string
  /** Token the scanner and the issues fetch authenticate with. */
  readonly sonarToken: string
  /**
   * Project key every repository reports under. Empty derives one per
   * repository from its `owner/name`, which is what keeps a project comparable
   * against its own history across runs — and is the only correct answer for a
   * story that spans two repositories, since one key for both would merge two
   * codebases into one project.
   */
  readonly sonarProjectKey: string
  /** The scanner binary in the sandbox. */
  readonly sonarScannerCommand: string
  /** Whole-command deadline for one scan. */
  readonly sonarTimeoutMs: number
  /**
   * Whether a finished run pushes its branch and opens a pull request. Off
   * unless a deployment says otherwise: pushing is the one step of this
   * pipeline that leaves the sandbox and becomes visible to everyone with
   * access to the repository.
   */
  readonly openPullRequest: boolean
  /** Absolute directory on the sandbox that every run's checkout is created under. */
  readonly sandboxRoot: string
  /** Directory on THIS machine each run's agents are given as their cwd. */
  readonly localScratchRoot: string
  /** Agent preset every phase agent mounts. */
  readonly agentPreset: string
  /**
   * LLM provider route for the phase agents and the clarification request.
   * Absent inherits the deployment's default selection, read live so a change
   * on the Models page reaches the next request without a restart.
   */
  readonly provider?: string
  /** Model on that provider; absent inherits the default selection with it. */
  readonly model?: string
  /** `user.name` stamped on the run's commits. */
  readonly committerName: string
  /** `user.email` stamped on the run's commits. */
  readonly committerEmail: string
  /** Brief for the clarification request. */
  readonly clarifyBrief: string
  /** Brief for the planning agent. */
  readonly planBrief: string
  /** Brief for the coding agent. */
  readonly codeBrief: string
  /** Brief for the correctness review. */
  readonly reviewBrief: string
  /** Brief for the adversarial review. */
  readonly adversarialBrief: string
  /** Maximum output tokens for the clarification request. */
  readonly clarifyMaxTokens: number
  /** Maximum output tokens for one phase agent's message. */
  readonly agentMaxTokens: number
  /** Deadline for one clarification request. */
  readonly clarifyTimeoutMs: number
  /** Deadline for the clone that provisions a run's checkout. */
  readonly cloneTimeoutMs: number
  /** Deadline for one ordinary sandbox command. */
  readonly commandTimeoutMs: number
  /** Deadline for one phase agent's whole turn. */
  readonly agentTimeoutMs: number
  /** Per-stream capture budget for one sandbox command. */
  readonly maxOutputBytes: number
  /** Ceiling on the stored diff; a larger diff is truncated for the record and the reviews. */
  readonly maxDiffBytes: number
  /** Ceiling on specification text inlined into the clarification request. */
  readonly maxSpecPromptBytes: number
  /** Ceiling on a run's own activity log; the oldest lines are dropped past it. */
  readonly maxEvents: number
  /** Ceiling on the output tail stored beside one command line. */
  readonly maxCommandOutputBytes: number
  /**
   * USD per million tokens per model, overriding what the provider's catalogue
   * publishes for it. Read by surfaces that price recorded usage.
   */
  readonly modelPricing: Readonly<Record<string, {
    input: number
    output: number
    cacheRead?: number
    cacheWrite?: number
  }>>
}

/** What one phase agent's turn produced, and how that turn ended. */
interface PhaseOutcome {
  /** The agent's final answer, empty when it produced none. */
  readonly text: string
  /** The session the phase drove, kept on the run so its log stays findable. */
  readonly sessionId: string
  /**
   * Why the turn stopped short of an answer, absent when it ran to completion.
   * Only meaningful where the answer did not parse: it explains an ABSENT
   * answer and never contradicts one the model actually gave.
   */
  readonly failure?: string
}

/** Durable read/modify access to one run, owned by the service. */
export interface StoryRunStore {
  /**
   * Read one run's current state.
   * @param runId - the run to read.
   * @returns the run, or undefined when no run carries that id.
   */
  read(runId: StoryRunId): StoryRun | undefined
  /**
   * Apply one change to a run and await its durability. Serialized by the
   * store, so a phase never overwrites a concurrent answer.
   * @param runId - the run to change.
   * @param change - pure transformation of the current state.
   * @returns the stored state after the change.
   */
  mutate(runId: StoryRunId, change: (run: StoryRun) => StoryRun): Promise<StoryRun>
}

/** What the pipeline needs from its host. */
export interface PipelineDeps {
  /** Context carrying the agent, llm, github, remote-host, and project services. */
  readonly ctx: Context
  /** The deployment's resolved values. */
  readonly config: ResolvedStoryRunConfig
  /** Durable access to the run being advanced. */
  readonly store: StoryRunStore
}

/**
 * The board status one run phase puts its story in.
 * @param phase - the phase the run just reached.
 * @returns the status to mirror onto the card, or undefined when the phase
 * leaves the card where the operator last put it.
 */
export function storyStatusFor(phase: StoryRunPhase): StoryStatus | undefined {
  switch (phase) {
    case 'provisioning':
    case 'clarifying':
    case 'planning':
      return 'planning'
    case 'coding':
      return 'coding'
    case 'reviewing':
      return 'testing'
    case 'publishing':
      return 'deploying'
    case 'done':
      return 'done'
    case 'failed':
      // A failed run leaves the card where it was: the run record carries the
      // failure, and moving the story backwards would erase the operator's own
      // last placement of it.
      return undefined
    default:
      return undefined
  }
}

/** Await the agent's next return to idle, subscribed before the prompt is queued. */
function waitForIdle(ctx: Context, agent: Agent): Promise<void> {
  return new Promise<void>((resolve) => {
    const dispose = ctx.on('agent/status', ({ agent: subject, status }) => {
      if (subject !== agent || status !== 'idle') return
      dispose()
      resolve()
    })
  })
}

/**
 * Total what every model call in one session reported.
 *
 * Summed from the session's own `assistant/message` events rather than tracked
 * alongside: the log is the authority on what was spent, and a step whose
 * adapter reported no usage simply contributes nothing instead of being
 * guessed at.
 * @param events - the phase session's events.
 * @returns the totals, with cache and reasoning omitted when nothing reported them.
 */
function sumUsage(events: readonly SessionEvent[]): Omit<StoryRunUsage, 'role' | 'provider' | 'model' | 'at'> {
  let inputTokens = 0
  let outputTokens = 0
  let cacheRead = 0
  let cacheWrite = 0
  let reasoning = 0
  for (const event of events) {
    if (event.type !== 'assistant/message') continue
    const usage = event.data.usage
    if (usage === undefined) continue
    inputTokens += usage.inputTokens
    outputTokens += usage.outputTokens
    cacheRead += usage.cacheReadTokens ?? 0
    cacheWrite += usage.cacheWriteTokens ?? 0
    reasoning += usage.reasoningTokens ?? 0
  }
  return {
    inputTokens,
    outputTokens,
    ...cacheRead === 0 ? {} : { cacheReadTokens: cacheRead },
    ...cacheWrite === 0 ? {} : { cacheWriteTokens: cacheWrite },
    ...reasoning === 0 ? {} : { reasoningTokens: reasoning },
  }
}

/**
 * Why a run stopped when its coding phase left the checkout unchanged.
 *
 * Two conditions reach here and an operator has to tell them apart: an agent
 * that ran to completion and wrote nothing, which is a judgement about the
 * story or the prompt, and an agent cut off before it could write, which is a
 * transport failure that says nothing about either. The second names the
 * failure it was cut off by, because that is the part worth acting on.
 * @param agentFailure - what ended the coding turn early, absent when it
 * finished on its own.
 * @returns the message the run fails with.
 */
export function noChangesMessage(agentFailure: string | undefined): string {
  return agentFailure === undefined
    ? 'the coding agent finished without changing any file, so there is nothing to review or publish'
    : `the coding agent stopped before writing anything (${agentFailure}), so there is nothing to`
      + ' review or publish'
}

/**
 * Why a phase agent's turn stopped, when it stopped short of an answer.
 *
 * The loop returns an agent to idle whether its turn completed, hit the output
 * ceiling, or died on a provider refusal, and records which of those it was on
 * `turn/end`. A phase that reads only the last assistant message therefore
 * cannot tell a model that answered in prose from a request the provider never
 * ran — and reporting the second as the first blames the model for a failure
 * it never had a chance to cause.
 *
 * Read only when the answer did not parse: `max-tokens` is sticky across a
 * turn, so an early truncated step must not discredit a later step that
 * answered in full.
 * @param events - the phase session's events.
 * @returns the reason in a reader's words, or undefined when the turn ran to
 * completion and the model itself owns whatever it answered.
 */
export function turnFailure(events: readonly SessionEvent[]): string | undefined {
  const ended = events.findLast(event => event.type === 'turn/end')
  if (ended?.type !== 'turn/end') return 'the agent never opened a turn'
  const reason = ended.data.reason
  switch (reason.kind) {
    case 'error':
      return `the model request failed (${reason.error.code}): ${excerpt(reason.error.message, 600)}`
    case 'max-tokens':
      return 'the model reached its output-token ceiling mid-answer'
    case 'aborted':
      // Every cancel this pipeline issues states its cause when it fires — the
      // phase deadline, or a person stopping the run — so the reason a reader
      // gets is the one that actually applied, not a bare "cancelled".
      return reason.reason.kind === 'hook'
        ? `the turn was cancelled: ${reason.reason.reason}`
        : `the turn was cancelled (${reason.reason.kind}) before the agent answered`
    case 'blocked':
    case 'interrupted':
      return `the turn ended as "${reason.kind}" without an answer`
    default:
      return undefined
  }
}

/** The text of the last assistant message in a session log. */
function finalText(events: readonly SessionEvent[]): string {
  const message = events.findLast(event => event.type === 'assistant/message')
  if (message?.type !== 'assistant/message') return ''
  return message.data.message.content
    .filter(block => block.type === 'text')
    .map(block => block.text)
    .join('')
}

/**
 * What a phase is told when its first answer carried no JSON. Deliberately
 * blunt and repeated verbatim: a model that missed the contract once is not
 * helped by a rephrasing of it.
 */
const JSON_RETRY_NUDGE = 'Your previous reply did not contain the required JSON object. Reply again with '
  + 'ONLY that object, in a ```json fenced block, and no other text.'

/**
 * A bounded single-line excerpt of model output, for a run note or finding.
 * @param text - the model's reply.
 * @param limit - maximum characters to keep.
 * @returns the excerpt, marked when it was cut.
 */
function excerpt(text: string, limit = 400): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length === 0) return '(nothing at all)'
  return flat.length > limit ? `${flat.slice(0, limit)}\u2026` : flat
}

/**
 * The last `limit` characters of a command's output, which is the end a reader
 * needs: a failure prints its reason last.
 * @param text - combined stdout and stderr.
 * @param limit - maximum characters to keep.
 * @returns the tail, marked when earlier output was dropped.
 */
function tail(text: string, limit: number): string {
  const trimmed = text.trimEnd()
  return trimmed.length > limit
    ? `\u2026 earlier output dropped\n${trimmed.slice(trimmed.length - limit)}`
    : trimmed
}

/** Map a terminal finish reason to the error the phase should report. */
function finishError(finish: FinishReason): Error | undefined {
  switch (finish.kind) {
    case 'stop':
    case 'max-tokens':
      return undefined
    case 'error':
    case 'aborted':
      return new StoryRunError(finish.failure.message, 'STORY_RUN_AGENT_FAILED')
    case 'tool-calls':
      return new StoryRunError(
        'the clarification request asked for a tool, which this call offers none of',
        'STORY_RUN_MODEL_OUTPUT_INVALID',
      )
    default:
      return new StoryRunError(
        `unsupported finish reason "${String((finish as { kind?: unknown }).kind)}"`,
        'STORY_RUN_AGENT_FAILED',
      )
  }
}

/**
 * Directory inside a run's checkout the specification packet is written to.
 *
 * Under `.dsh/` rather than at the root so it reads as harness bookkeeping
 * beside the preview domain's own files, and so one `.git/info/exclude` entry
 * covers everything this harness puts in a working copy.
 */
export const SPEC_DIR = '.dsh/spec'

/** The phase machine for one deployment's runs. */
export class StoryRunPipeline {
  /**
   * @param deps - the host services, resolved configuration, and durable store.
   */
  /** Live reader over the per-phase routing settings; `{}` with no settings provider. */
  private readonly routes: () => StoryRunRouteSettings

  constructor(private readonly deps: PipelineDeps) {
    this.routes = installStoryRunRoutes(deps.ctx)
  }

  private get ctx(): Context {
    return this.deps.ctx
  }

  private get config(): ResolvedStoryRunConfig {
    return this.deps.config
  }

  private get store(): StoryRunStore {
    return this.deps.store
  }

  /**
   * The provider and model one request travels on. First match wins: the
   * phase's own pinned route, then the deployment's explicit override, then the
   * default selection every other session already runs on.
   *
   * Read per request, not cached at construction: both the routing settings and
   * `agentDefaultModel` serve the user's settings document live, so a model
   * chosen on a settings screen reaches the next phase without restarting the
   * harness.
   *
   * `phase` is absent for requests that are not one of the four routable agent
   * phases — the clarification helper is the only one — and those keep the
   * resolution they always had rather than borrowing a neighbouring phase's
   * route.
   * @param phase - the agent phase being routed, absent for auxiliary requests.
   * @returns the route to send this request on.
   * @throws {@link StoryRunError} when no source names one.
   */
  private route(phase?: StoryRunAgentPhase): { provider: string; model: string } {
    const pinned = phase === undefined ? undefined : routeFor(this.routes(), phase)
    if (pinned !== undefined) return pinned
    const { provider, model } = this.config
    if (provider !== undefined && model !== undefined) return { provider, model }
    const fallback = this.ctx.get('agentDefaultModel')?.currentSelection()
    if (fallback === undefined) {
      throw new StoryRunError(
        'no model route is available: this deployment configured none for story runs and composes no '
        + 'default model selection',
        'STORY_RUN_NO_MODEL_ROUTE',
      )
    }
    return { provider: fallback.provider, model: fallback.model }
  }

  /**
   * Drive one run forward until it waits on a person or reaches a terminal
   * phase. Safe to call again on a run already at rest.
   * @param runId - the run to advance.
   * @param signal - aborts the run mid-phase; the run is recorded as failed.
   * @returns after the run reaches a resting phase.
   */
  async advance(runId: StoryRunId, signal: AbortSignal): Promise<void> {
    try {
      for (;;) {
        signal.throwIfAborted()
        const run = this.store.read(runId)
        if (run === undefined) return
        if (run.phase === 'done' || run.phase === 'failed') return
        if (run.phase === 'clarifying' && this.openRound(run) !== undefined) return
        await this.step(run, signal)
      }
    } catch (error) {
      await this.recordFailure(runId, error)
    }
  }

  /** The round still awaiting answers, when one is open. */
  private openRound(run: StoryRun): ClarificationRound | undefined {
    return run.clarifications.find(round => round.answers === undefined)
  }

  /** Run exactly one phase transition. */
  private async step(run: StoryRun, signal: AbortSignal): Promise<void> {
    switch (run.phase) {
      case 'provisioning':
        await this.provision(run, signal)
        return
      case 'clarifying':
        await this.clarify(run, signal)
        return
      case 'planning':
        await this.plan(run, signal)
        return
      case 'coding':
        await this.code(run, signal)
        return
      case 'reviewing':
        await this.review(run, signal)
        return
      case 'publishing':
        await this.publish(run, signal)
        return
      case 'done':
      case 'failed':
        return
      default:
        throw new StoryRunError(`unsupported run phase "${String(run.phase)}"`, 'STORY_RUN_PHASE_CONFLICT')
    }
  }

  /**
   * Clone every repository this run works in, side by side under one directory.
   *
   * A story that names a repository gets that one. A story that names none gets
   * every repository its project holds, because a change spanning a front end
   * and the service it calls is one story, and splitting it across two runs
   * leaves neither reviewer able to see the contract between them.
   */
  private async provision(run: StoryRun, signal: AbortSignal): Promise<void> {
    const story = await this.requireStory(run)
    const wanted = await this.repositoriesFor(run)
    const sources = new Map((story.sources ?? []).map(entry => [entry.repository, entry.baseBranch]))
    const sandboxRef = await this.requireSandbox(run)
    const workBranch = story.branch ?? `story/${pathSegment(story.title, run.storyId)}-${run.id.slice(0, 8)}`
    const root = joinRemote(
      this.config.sandboxRoot,
      pathSegment(run.projectId, 'project'),
      `${pathSegment(story.title, 'story')}-${run.id.slice(0, 8)}`,
    )

    const { connection } = await this.ctx.remoteHosts.connect(sandboxRef)
    const repositories: StoryRunCheckout[] = []
    for (const repository of wanted) {
      const credentials = await this.ctx.github.checkoutCredentials(repository)
      const baseBranch = sources.get(repository) ?? credentials.defaultBranch
      // Each clone gets its own directory named for the repository, so two
      // repositories with the same file at the same path stay distinct and the
      // agent can name which one it means.
      const workdir = joinRemote(root, pathSegment(repository.split('/').at(-1) ?? repository, 'repo'))

      await this.note(
        run.id,
        'phase',
        `Cloning ${repository}#${baseBranch} into ${sandboxRef.name}:${workdir}`,
      )
      const head = await provisionCheckout(connection, {
        workdir,
        remoteUrl: credentials.remoteUrl,
        baseBranch,
        workBranch,
        token: credentials.token,
        committerName: this.config.committerName,
        committerEmail: this.config.committerEmail,
      }, this.cloneBudget(signal))
      await this.note(run.id, 'note', `Checked out ${repository} ${workBranch} at ${head}`)
      repositories.push({ repository, remoteUrl: credentials.remoteUrl, baseBranch, workdir })
    }

    const sandbox: StoryRunSandbox = {
      sandboxId: sandboxRef.id,
      sandboxName: sandboxRef.name,
      workdir: root,
      workBranch,
      repositories,
    }

    // Written at the run root rather than inside a checkout: the documents
    // belong to the run, not to any one repository, and at the root they are
    // outside every git tree — so no exclusion is needed to keep them out of
    // the commits, and a second repository does not get a second copy.
    const spec = await this.materializeSpec(run, story, connection, root, signal)
    await this.store.mutate(run.id, current => ({
      ...current,
      sandbox,
      ...spec === undefined ? {} : { spec },
      phase: 'clarifying',
    }))
    await this.publishStatus(run, 'clarifying')
  }

  /**
   * The repositories one run works in: every repository its project holds.
   *
   * A story does not narrow this. Which repositories a change touches is a
   * question about the code, not about the person filing the story, and the
   * coding phase answers it by editing what the work needs — publishing then
   * opens a pull request only where a commit landed. Narrowing here would
   * instead decide it in advance, and get it wrong exactly when a change turns
   * out to span a boundary nobody expected.
   * @param run - the run being provisioned.
   * @returns the `owner/name` list, in project order.
   * @throws {@link StoryRunError} when the project holds none.
   */
  private async repositoriesFor(run: StoryRun): Promise<readonly string[]> {
    const { projects } = await this.ctx.projects.list()
    const project = projects.find(entry => entry.id === run.projectId)
    const all = (project?.repositories ?? [])
      .map(entry => entry.fullName)
      .filter(fullName => fullName.length > 0)
    if (all.length === 0) {
      throw new StoryRunError(
        'this project holds no repository; add one to the project before running a story',
        'STORY_RUN_NO_REPOSITORY',
      )
    }
    return all
  }

  /**
   * Ask one clarification round, or move on. The model decides whether it has
   * questions at all; an empty answer and an exhausted round budget both go
   * straight to planning.
   */
  private async clarify(run: StoryRun, signal: AbortSignal): Promise<void> {
    const sandbox = this.requireCheckout(run)
    if (run.clarifications.length >= this.config.maxClarificationRounds) {
      await this.enterPlanning(run)
      return
    }
    const story = await this.requireStory(run)

    // A packet states what it does not know, and which of those answers change
    // the build. On the first round those are asked verbatim instead of asking
    // a model to guess at questions their author already wrote down.
    const authored = await this.openDecisionRound(run)
    if (authored !== undefined) {
      await this.recordRound(run, authored)
      return
    }

    const repository = await this.readRepositoryContext(sandbox, signal)
    const prompt = buildClarifyPrompt(
      this.config.clarifyBrief,
      await this.briefOf(run, story, sandbox),
      repository,
      run.clarifications,
      this.config.maxQuestionsPerRound,
      await this.specTextFor(run),
    )

    const questions = await this.askForQuestions(run.id, prompt, signal)
    if (questions.length === 0) {
      await this.note(run.id, 'note', 'No further clarification needed; planning against the checkout')
      await this.enterPlanning(run)
      return
    }

    await this.recordRound(run, questions)
  }

  /**
   * Open one clarification round and park the run on it.
   * @param run - the run asking.
   * @param questions - what to ask, in the order to ask it.
   * @returns after the round is durable.
   */
  private async recordRound(run: StoryRun, questions: readonly StoryQuestion[]): Promise<void> {
    const round: ClarificationRound = {
      round: run.clarifications.length + 1,
      questions,
      askedAt: Date.now(),
    }
    await this.note(run.id, 'phase', `Clarification round ${String(round.round)}: ${String(questions.length)} question(s)`)
    await this.store.mutate(run.id, current => ({
      ...current,
      phase: 'clarifying',
      clarifications: [...current.clarifications, round],
    }))
  }

  /**
   * The packet's own unsettled load-bearing decisions, as a first round.
   *
   * Only ever the FIRST round: after it, the run has answers and any further
   * question is about what those answers left open, which is what the model is
   * for. Returns nothing when there is no packet, when its decisions are all
   * settled, or when none of the open ones are load-bearing — the packets mark
   * that precisely because those are buildable either way.
   *
   * @param run - the run being clarified.
   * @returns the questions to ask, or `undefined` to fall through to the model.
   */
  private async openDecisionRound(run: StoryRun): Promise<readonly StoryQuestion[] | undefined> {
    if (run.clarifications.length > 0 || run.spec === undefined) return undefined
    const service = this.ctx.get('specPackets')
    const story = await this.requireStory(run)
    if (service === undefined || story.specBundleId === undefined) return undefined
    const { packets } = await service.get({ bundleId: story.specBundleId })
    const packet = packets.find(candidate => candidate.id === run.spec?.packetId)
    if (packet === undefined) return undefined
    const questions = openDecisionQuestions(packet.openDecisions, this.config.maxQuestionsPerRound)
    if (questions.length === 0) return undefined
    await this.note(
      run.id,
      'note',
      `Packet ${packet.key} leaves ${String(questions.length)} load-bearing decision(s) open; asking its own questions`,
    )
    return questions
  }

  /**
   * Record what one phase spent.
   * @param runId - the run to bill.
   * @param role - which agent spent it.
   * @param route - the provider and model the call went out on.
   * @param totals - the token counts the adapter reported.
   * @returns after the append is durable.
   */
  private async recordUsage(
    runId: StoryRunId,
    role: StoryRunUsageRole,
    route: { provider: string; model: string },
    totals: Omit<StoryRunUsage, 'role' | 'provider' | 'model' | 'at'>,
  ): Promise<void> {
    if (totals.inputTokens === 0 && totals.outputTokens === 0) return
    const entry: StoryRunUsage = { role, provider: route.provider, model: route.model, ...totals, at: Date.now() }
    await this.store.mutate(runId, current => ({ ...current, usage: [...current.usage, entry] }))
  }

  /** One auxiliary model request, bounded, returning the text it produced. */
  private async requestText(runId: StoryRunId, prompt: string, signal: AbortSignal): Promise<string> {
    const route = this.route()
    // Bounded like every other phase: a provider that accepts the request and
    // then never answers would otherwise park the run in `clarifying` forever,
    // where a reader cannot tell it from a run waiting on a person.
    using budget = deadline(signal, this.config.clarifyTimeoutMs, 'STORY_RUN_CLARIFY_TIMEOUT')
    const options: GenerateOptions = {
      provider: route.provider,
      model: route.model,
      messages: [createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'user' } })],
      maxTokens: this.config.clarifyMaxTokens,
      purpose: 'story-clarification',
      signal: budget.signal,
    }
    const assembler = new BlockAssembler()
    for await (const chunk of this.ctx.llm.stream(options)) {
      budget.signal.throwIfAborted()
      assembler.push(chunk)
    }
    const terminal = finishError(assembler.finish)
    if (terminal !== undefined) throw terminal
    const usage = assembler.usage
    if (usage !== undefined) {
      await this.recordUsage(runId, 'clarify', route, {
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        ...usage.cacheReadTokens === undefined ? {} : { cacheReadTokens: usage.cacheReadTokens },
        ...usage.cacheWriteTokens === undefined ? {} : { cacheWriteTokens: usage.cacheWriteTokens },
        ...usage.reasoningTokens === undefined ? {} : { reasoningTokens: usage.reasoningTokens },
      })
    }
    return assembler.blocks()
      .filter(block => block.type === 'text')
      .map(block => block.text)
      .join('')
  }

  /**
   * Ask one round's questions.
   *
   * A model that answers in prose instead of the agreed JSON gets one
   * corrective retry and then, still unparsed, yields NO questions with a note
   * on the run. Clarification is an enhancement — the brief itself says asking
   * nothing is a valid answer — so failing a whole run over its formatting
   * would throw away a working checkout for the one phase the pipeline can do
   * without. Planning and coding carry the requirement regardless.
   * @param runId - the run a degraded round is noted against.
   * @param prompt - the assembled clarification request.
   * @param signal - aborts the request with the run.
   * @returns the questions, empty when the model produced none this round.
   */
  private async askForQuestions(
    runId: StoryRunId,
    prompt: string,
    signal: AbortSignal,
  ): Promise<readonly StoryQuestion[]> {
    let text = await this.requestText(runId, prompt, signal)
    let parsed = clarificationOutputSchema.safeParse(extractJson(text))
    if (!parsed.success) {
      text = await this.requestText(runId, `${prompt}\n\n${JSON_RETRY_NUDGE}`, signal)
      parsed = clarificationOutputSchema.safeParse(extractJson(text))
    }
    if (!parsed.success) {
      await this.note(
        runId,
        'note',
        'The clarification request did not answer with the agreed JSON after a retry, so this run '
        + `plans without asking. The model said: ${excerpt(text)}`,
      )
      return []
    }
    return parsed.data.questions.map(question => normalizeQuestion(question))
  }

  /** Derive the plan from the real checkout with one planning agent. */
  private async plan(run: StoryRun, signal: AbortSignal): Promise<void> {
    const sandbox = this.requireCheckout(run)
    const story = await this.requireStory(run)
    await this.note(run.id, 'phase', 'Planning against the checked-out repository')
    const prompt = buildPlanPrompt(this.config.planBrief, await this.briefOf(run, story, sandbox), run.clarifications)
    let outcome = await this.runAgent(run, sandbox, 'plan', prompt, signal)
    let parsed = planOutputSchema.safeParse(extractJson(outcome.text))
    if (!parsed.success) {
      // Says WHY the second attempt is being made. A turn the provider refused
      // and a model that skipped the JSON both land here, and only one of them
      // is the model's fault.
      await this.note(
        run.id,
        'note',
        outcome.failure === undefined
          ? 'The plan carried no structured breakdown; asking once more'
          : `The planning agent stopped early (${outcome.failure}); asking once more`,
      )
      outcome = await this.runAgent(run, sandbox, 'plan', `${prompt}\n\n${JSON_RETRY_NUDGE}`, signal)
      parsed = planOutputSchema.safeParse(extractJson(outcome.text))
    }
    if (outcome.text.trim().length === 0) {
      throw new StoryRunError(
        outcome.failure === undefined
          ? 'the planning agent produced no answer'
          : `the planning agent produced no answer: ${outcome.failure}`,
        'STORY_RUN_AGENT_FAILED',
      )
    }
    // The markdown IS the plan the coding phase reads; `summary` and `steps`
    // are the surface's rendering of it. A model that wrote a real plan and
    // skipped the JSON has not failed the phase, so its own words are kept and
    // the missing breakdown is stated rather than invented.
    const plan: StoryPlan = parsed.success
      ? {
        summary: parsed.data.summary,
        steps: parsed.data.steps,
        markdown: outcome.text,
        producedAt: Date.now(),
      }
      : {
        summary: 'The planning agent returned no structured breakdown; its plan document is below.',
        steps: [{
          id: 'plan-1',
          title: 'Implement the plan document as written',
          detail: 'No step breakdown was returned, so the plan reaches the coding phase verbatim.',
          files: [],
        }],
        markdown: outcome.text,
        producedAt: Date.now(),
      }
    await this.store.mutate(run.id, current => ({
      ...current,
      plan,
      phase: 'coding',
      sessions: { ...current.sessions, plan: outcome.sessionId },
    }))
    await this.publishStatus(run, 'coding')
  }

  /** Implement the plan, or fix what the reviews blocked on, then record the diff. */
  private async code(run: StoryRun, signal: AbortSignal): Promise<void> {
    const sandbox = this.requireCheckout(run)
    const story = await this.requireStory(run)
    const plan = run.plan
    if (plan === undefined) {
      throw new StoryRunError('the coding phase was reached with no plan', 'STORY_RUN_PHASE_CONFLICT')
    }
    const pass = nextReviewPass(run.reviews)

    // A failed check outranks a review finding as the reason for this pass.
    // It is evidence rather than opinion — the compiler said so — and a change
    // that does not build cannot be usefully reviewed anyway. Only the newest
    // round counts, and only while passes remain: past the ceiling the run
    // goes on to the reviews with the failure recorded rather than looping.
    const lastCheckRound = latestCheckRound(run.checks)
    const checksExhausted = (lastCheckRound[0]?.pass ?? 0) >= this.config.maxCheckPasses
    const failedChecks = checksExhausted
      ? []
      : lastCheckRound.filter(check => check.verdict === 'failed')

    // The last pass's findings, plus anything an earlier pass was given and
    // never answered. A pass that answered a finding — fixed it, or refused it
    // with a reason — has retired it and does not see it again; a pass that was
    // cut off mid-turn answered nothing, and without the carry-forward its
    // whole round of findings would retire unread on the next pass.
    const owed = failedChecks.length > 0
      ? []
      : outstandingFindings(run.reviews, run.fixes, this.config.fixSeverity, pass - 1)

    // One pass is given a BATCH, worst first, not everything owed. A pass
    // handed two dozen findings spends its whole deadline on them and is
    // cancelled before it reports on any — which is not slower than several
    // smaller passes, it is slower AND produces no account of the work it did.
    // What does not fit is carried by `outstandingFindings` into the next pass,
    // and blockers going first means the passes that do complete are the ones
    // that mattered.
    const outstanding = worstFirst(owed).slice(0, this.config.maxFindingsPerFixPass)
    const deferred = owed.length - outstanding.length
    const carried = outstanding.filter(finding =>
      (run.reviews.find(review => review.findings.includes(finding))?.pass ?? pass - 1) < pass - 1)
    const prompt = failedChecks.length > 0
      ? buildCheckFixPrompt(failedChecks)
      : outstanding.length === 0
        ? buildCodePrompt(this.config.codeBrief, await this.briefOf(run, story, sandbox), run.clarifications, plan)
        : buildFixPrompt(outstanding)
    await this.note(
      run.id,
      'phase',
      failedChecks.length > 0
        ? `Fixing ${String(failedChecks.length)} failed check(s) from round ${String(lastCheckRound[0]?.pass ?? 1)}`
        : outstanding.length === 0
          ? 'Implementing the plan in the sandbox'
          : `Addressing ${String(outstanding.length)} finding(s), pass ${String(pass)}`
            + (carried.length === 0
              ? ''
              : ` — ${String(carried.length)} carried over from a pass that never reported`)
            + (deferred === 0 ? '' : `; ${String(deferred)} more queued for the next pass`),
    )
    // Published BEFORE the turn so the surface can name the findings the agent
    // is holding while it holds them, rather than only once it lets go.
    if (outstanding.length > 0) {
      await this.store.mutate(run.id, current => ({
        ...current,
        activeFix: { pass, findingIds: outstanding.map(finding => finding.id), startedAt: Date.now() },
      }))
    }
    const outcome = await this.runAgent(run, sandbox, 'code', prompt, signal)
    // The commit below captures whatever reached the checkout, so a turn that
    // stopped early still leaves work — and a half-implemented plan that
    // nothing accounted for would otherwise reach the reviews looking finished.
    if (outcome.failure !== undefined) {
      await this.note(
        run.id,
        'note',
        `The coding agent stopped before finishing: ${outcome.failure}. Whatever it had already written `
        + 'is committed below and goes to the reviews as it stands.',
      )
    }
    const fix = outstanding.length === 0 ? undefined : this.readFixPass(pass, outcome)

    const { connection } = await this.ctx.remoteHosts.connect(this.address(sandbox))
    // Every checkout is committed, and a repository the agent did not touch
    // exits non-zero with nothing staged. That is not a failure here: the
    // empty-diff guard below judges the run as a whole, and a two-repository
    // story that only needed to change one of them is ordinary.
    for (const checkout of sandbox.repositories) {
      const commit = await commitWork(
        connection,
        checkout.workdir,
        `${story.title}\n\nStory ${run.storyId}, run ${run.id}.`,
        this.commandBudget(signal),
      )
      await this.record(run.id, 'command', commit.command, commit.exitCode ?? undefined)
    }
    const { diff, files: diffFiles } = await this.readBoundedDiff(connection, sandbox, signal)

    // Nothing to review and nothing to publish. `commitWork` documents its
    // non-zero exit as the caller's to interpret, and this is that reading:
    // an empty diff against the base means the coding agent left the checkout
    // exactly as it cloned it. Read from the diff rather than the commit's
    // exit status, because a later fix pass that changes nothing is not the
    // same condition — earlier passes may already have committed work worth
    // publishing, and only the diff knows the difference.
    //
    // Stopping here is the point. Carried forward, this run reviewed an empty
    // diff twice, produced findings about code that was never written, pushed
    // a branch identical to its base, and died at the pull request on a 422
    // that named none of it — every model call after this line spent against
    // nothing, which on a rate-limited route is also the next failure.
    if (diff.trim().length === 0) {
      throw new StoryRunError(noChangesMessage(outcome.failure), 'STORY_RUN_NO_CHANGES')
    }

    // The checks run on the COMMITTED work, after the diff is recorded, so a
    // failure is always about something a reviewer would otherwise have been
    // asked to read.
    const checkPass = nextCheckPass(run.checks)
    const checks = await this.runChecks(run, sandbox, connection, checkPass, signal)
    const brokenChecks = checks.filter(check => check.verdict === 'failed')
    const checkPassesLeft = checkPass < this.config.maxCheckPasses
    const nextPhase: StoryRunPhase = brokenChecks.length > 0 && checkPassesLeft
      ? 'coding'
      : 'reviewing'
    if (brokenChecks.length > 0 && !checkPassesLeft) {
      await this.note(
        run.id,
        'note',
        `${String(brokenChecks.length)} check(s) still failing after ${String(checkPass)} round(s); `
        + 'the reviews see the change as it stands, and the failure is recorded on the run.',
      )
    }

    await this.store.mutate(run.id, (current) => {
      // The pass is over either way, so the in-flight record goes with it: a
      // finding left marked "being worked on" by a pass that has ended reads
      // as progress that is not happening.
      const { activeFix: _done, ...rest } = current
      return {
        ...rest,
        diff,
        diffFiles,
        phase: nextPhase,
        checks: [...current.checks, ...checks],
        ...fix === undefined ? {} : { fixes: [...current.fixes, fix] },
        sessions: { ...current.sessions, code: outcome.sessionId },
      }
    })
    await this.publishStatus(run, nextPhase)
  }

  /**
   * Read what a checkout says about building and running itself.
   *
   * One round trip for both facts. Answers empty facts for a checkout it
   * cannot read, which lands the caller on "skip the check" rather than "fail
   * the run" — a repository with no `package.json` is ordinary.
   */
  private async readVerifyFacts(
    connection: SshConnection,
    workdir: string,
    signal: AbortSignal,
  ): Promise<ReturnType<typeof verifyFactsFrom>> {
    const marker = '---dsh-manifest---'
    const outcome = await runSandboxCommand(
      connection,
      [
        `cd ${shellQuote(workdir)} 2>/dev/null || exit 0`,
        'ls -1 2>/dev/null | head -200',
        `printf '\\n%s\\n' ${shellQuote(marker)}`,
        'cat package.json 2>/dev/null || true',
      ].join('\n'),
      undefined,
      this.commandBudget(signal),
    )
    const cut = outcome.stdout.indexOf(marker)
    const listing = (cut === -1 ? outcome.stdout : outcome.stdout.slice(0, cut))
      .split('\n').map(line => line.trim()).filter(line => line.length > 0)
    const manifest = cut === -1 ? '' : outcome.stdout.slice(cut + marker.length).trim()
    return verifyFactsFrom(manifest.length === 0 ? undefined : manifest, listing)
  }

  /**
   * Build and, when it builds, load every checkout this run touched.
   *
   * Never throws for a check's own result: a failed build is a finding about
   * the change, not an infrastructure error, and it belongs on the run where a
   * fix pass and a person can both read it. Only an unreachable sandbox
   * escapes, and it escapes from `runSandboxCommand` as it always did.
   */
  private async runChecks(
    run: StoryRun,
    sandbox: StoryRunSandbox,
    connection: SshConnection,
    pass: number,
    signal: AbortSignal,
  ): Promise<readonly StoryRunCheck[]> {
    const produced: StoryRunCheck[] = []
    // The command budget with the check deadline instead: an install and a
    // build take minutes, where every other sandbox command is seconds.
    const budget = { ...this.commandBudget(signal), timeoutMs: this.config.checkTimeoutMs }

    for (const checkout of sandbox.repositories) {
      const facts = await this.readVerifyFacts(connection, checkout.workdir, signal)
      const configured = this.config.verifyCommand
      const detected = detectVerifyCommand(facts)
      const command = configured ?? detected?.command

      if (command === undefined || command.trim().length === 0) {
        produced.push({
          kind: 'build',
          pass,
          verdict: 'skipped',
          reason: configured === '' ? 'turned-off' : 'no-build-script',
          command: '',
          output: '',
          at: Date.now(),
        })
        continue
      }

      await this.note(run.id, 'phase', `Build check on ${checkout.repository}: ${command}`)
      const built = await runSandboxCommand(
        connection,
        buildCheckScript(checkout.workdir, command),
        undefined,
        budget,
      )
      const buildVerdict = readCheckVerdict(built.stdout)
      produced.push({
        kind: 'build',
        pass,
        verdict: buildVerdict.verdict,
        ...buildVerdict.reason === undefined ? {} : { reason: buildVerdict.reason },
        command,
        output: excerpt(`${built.stdout}
${built.stderr}`.trim(), this.config.maxOutputBytes),
        at: Date.now(),
      })
      await this.note(
        run.id,
        'note',
        `Build check ${buildVerdict.verdict} on ${checkout.repository}`,
      )

      // A change that does not compile has nothing to load, and starting a dev
      // server on it would report a second failure with the same cause.
      if (buildVerdict.verdict !== 'passed' || !this.config.runtimeCheck) continue

      const runtime = detectRuntimeCheck(facts)
      if (runtime === undefined) {
        produced.push({
          kind: 'runtime',
          pass,
          verdict: 'skipped',
          reason: 'no-runtime-rule',
          command: '',
          output: '',
          at: Date.now(),
        })
        continue
      }

      const devCommand = renderCheckCommand(runtime.command, runtime.port)
      await this.note(run.id, 'phase', `Runtime check on ${checkout.repository}: ${devCommand}`)
      const loaded = await runSandboxCommand(
        connection,
        runtimeCheckScript({
          workdir: checkout.workdir,
          command: devCommand,
          port: runtime.port,
          path: runtime.path,
          waitSeconds: Math.max(10, Math.floor(this.config.checkTimeoutMs / 4000)),
        }),
        undefined,
        budget,
      )
      const runtimeVerdict = readCheckVerdict(loaded.stdout)
      produced.push({
        kind: 'runtime',
        pass,
        verdict: runtimeVerdict.verdict,
        ...runtimeVerdict.reason === undefined ? {} : { reason: runtimeVerdict.reason },
        command: devCommand,
        output: excerpt(loaded.stdout, this.config.maxOutputBytes),
        at: Date.now(),
      })
      await this.note(
        run.id,
        'note',
        `Runtime check ${runtimeVerdict.verdict} on ${checkout.repository}`
        + (runtimeVerdict.reason === undefined ? '' : ` (${runtimeVerdict.reason})`),
      )
    }

    return produced
  }

  /** Run the correctness review and the adversarial review over the recorded diff. */
  private async review(run: StoryRun, signal: AbortSignal): Promise<void> {
    const sandbox = this.requireCheckout(run)
    const story = await this.requireStory(run)
    const plan = run.plan
    if (plan === undefined) {
      throw new StoryRunError('the review phase was reached with no plan', 'STORY_RUN_PHASE_CONFLICT')
    }
    const pass = nextReviewPass(run.reviews)
    const brief = await this.briefOf(run, story, sandbox)
    const diff = run.diff ?? ''

    // Both reviewers read the same recorded diff and neither can see the
    // other's answer, so running them one after the other only ever added the
    // slower one's minutes to the faster one's. They are started together and
    // the round finishes when the later of the two does.
    const produced = (await Promise.all(
      (['code-review', 'adversarial'] as const).map(async kind =>
        await this.oneReview(run, sandbox, plan, brief, diff, kind, pass, signal)),
    )).flat()

    // The third reviewer, when a deployment configured one. It runs after the
    // agents rather than beside them so its issues join the same round, and a
    // scan that cannot run contributes a review that says so instead of
    // nothing — "SonarQube found no issues" and "SonarQube never ran" are not
    // the same statement about this branch.
    const sonar = await this.sonarReview(run, sandbox, pass, signal)
    if (sonar !== undefined) produced.push(sonar)

    const goldenFailures = goldenSetFailures(run.spec, [...run.reviews, ...produced])
    if (goldenFailures.length > 0) {
      await this.note(
        run.id,
        'note',
        `Packet ${run.spec?.packetKey ?? ''} golden criteria not met: ${goldenFailures.join(', ')}`,
      )
    }

    // Everything still owed an answer, not just what this round raised: a
    // round that found nothing new does not settle the findings an earlier
    // round raised and a cancelled pass never reported on, and sending the run
    // to the pull request on that basis is how 23 findings reach a reviewer
    // marked as unaddressed.
    const toFix = outstandingFindings(
      [...run.reviews, ...produced],
      run.fixes,
      this.config.fixSeverity,
      pass,
    )
    const exhausted = pass >= this.config.maxCodingPasses
    const nextPhase: StoryRunPhase = toFix.length > 0 && !exhausted
      ? 'coding'
      : this.config.openPullRequest ? 'publishing' : 'done'
    if (toFix.length > 0 && exhausted) {
      await this.note(
        run.id,
        'note',
        `${String(toFix.length)} finding(s) remain after ${String(pass)} pass(es); recorded on the run rather than retried`,
      )
    }
    await this.store.mutate(run.id, current => ({
      ...current,
      reviews: [...current.reviews, ...produced],
      phase: nextPhase,
    }))
    await this.publishStatus(run, nextPhase)
  }

  /**
   * Push the run branch and open a pull request for it.
   *
   * The only step that leaves the sandbox. It runs last and only when the
   * deployment opted in, so everything a reviewer sees on GitHub has already
   * been through both reviews and any fix pass they earned.
   */
  private async publish(run: StoryRun, signal: AbortSignal): Promise<void> {
    const sandbox = this.requireCheckout(run)
    const story = await this.requireStory(run)
    await this.note(run.id, 'phase', `Pushing ${sandbox.workBranch} and opening a pull request`)

    const { connection } = await this.ctx.remoteHosts.connect(this.address(sandbox))
    const opened: StoryRunPullRequest[] = []
    const unchanged: string[] = []

    for (const checkout of sandbox.repositories) {
      // A repository the run never committed to has nothing to publish. Pushing
      // its branch would create an empty one and the pull request would be
      // refused for having no commits between it and its base, which is a
      // confusing way to report "this story did not need that repository".
      const ahead = await runSandboxCommand(
        connection,
        `git rev-list --count origin/${checkout.baseBranch}..HEAD`,
        checkout.workdir,
        this.commandBudget(signal),
      )
      if (ahead.exitCode === 0 && ahead.stdout.trim() === '0') {
        unchanged.push(checkout.repository)
        continue
      }

      const credentials = await this.ctx.github.checkoutCredentials(checkout.repository)
      const pushed = await pushBranch(
        connection,
        checkout.workdir,
        sandbox.workBranch,
        credentials.token,
        this.commandBudget(signal),
      )
      await this.record(
        run.id,
        'command',
        `git push --set-upstream origin ${sandbox.workBranch} (${checkout.repository})`,
        pushed.exitCode ?? -1,
      )
      if (pushed.exitCode !== 0) {
        throw new StoryRunError(
          `pushing ${sandbox.workBranch} to ${checkout.repository} failed: `
          + pushFailureMessage(checkout.repository, pushed),
          'STORY_RUN_PUSH_FAILED',
        )
      }

      let pull: { url: string; number: number }
      try {
        pull = await this.ctx.github.openPullRequestForBranch({
          fullName: checkout.repository,
          head: sandbox.workBranch,
          base: checkout.baseBranch,
          title: story.title,
          body: this.pullRequestBody(run, story.title),
        })
      } catch (error) {
        throw new StoryRunError(
          `opening a pull request on ${checkout.repository} failed: `
          + (error instanceof Error ? error.message : String(error)),
          'STORY_RUN_PULL_REQUEST_FAILED',
        )
      }
      await this.note(
        run.id,
        'note',
        `Opened pull request #${String(pull.number)} on ${checkout.repository}: ${pull.url}`,
      )
      opened.push({
        repository: checkout.repository,
        url: pull.url,
        number: pull.number,
        openedAt: Date.now(),
      })
    }

    if (unchanged.length > 0) {
      await this.note(
        run.id,
        'note',
        `No commits in ${unchanged.join(', ')}; nothing was pushed there.`,
      )
    }
    if (opened.length === 0) {
      throw new StoryRunError(
        'no repository in this run carries a commit, so there is nothing to open a pull request for',
        'STORY_RUN_NO_CHANGES',
      )
    }

    await this.store.mutate(run.id, current => ({
      ...current,
      phase: 'done',
      pullRequests: opened,
    }))
    await this.publishStatus(run, 'done')
  }

  /** The pull-request description: what the run decided, found, and fixed. */
  private pullRequestBody(run: StoryRun, title: string): string {
    const answers = run.clarifications
      .filter(round => round.answers !== undefined)
      .flatMap(round => round.questions.map((question) => {
        const answer = round.answers?.find(item => item.questionId === question.id)
        const chosen = [
          ...(answer?.selected ?? []).map(id => question.control.kind === 'text'
            ? id
            : question.control.options.find(option => option.id === id)?.label ?? id),
          ...answer?.text === undefined || answer.text.length === 0 ? [] : [answer.text],
        ]
        return `- **${question.prompt}** ${chosen.length > 0 ? chosen.join('; ') : '(no answer)'}`
      }))
    const findings = run.reviews.flatMap(review => review.findings.map(finding =>
      `- \`${finding.severity}\` ${finding.summary}${finding.file === undefined ? '' : ` (${finding.file})`}`))
    // A reviewer that never ran is stated on the pull request too. "No
    // findings" and "nobody looked" read identically to whoever opens this
    // page, and only one of them means the change was checked.
    const unreviewed = run.reviews
      .filter(review => review.incomplete !== undefined)
      .map(review => `- ${REVIEW_NAMES[review.kind]}, `
        + `pass ${String(review.pass)}: ${review.incomplete ?? ''}`)
    const fixed = run.fixes.flatMap(pass => pass.fixed.map(item => `- ${item.note}`))
    const spec = run.spec
    // The packet's own completion condition, answered per criterion. An
    // unverified id is listed as unverified rather than folded into either
    // column: whoever merges this is owed the difference between "checked and
    // fine" and "nobody could check from a diff".
    const acceptance = spec === undefined
      ? []
      : spec.acceptanceIds.map((id) => {
        const verdict = latestAcceptance(run.reviews, id)
        const mark = verdict?.status === 'pass' ? 'x' : ' '
        const label = verdict === undefined
          ? 'not judged'
          : `${verdict.status}${verdict.note.length === 0 ? '' : ` — ${verdict.note}`}`
        const golden = spec.goldenSet.includes(id) ? ' **(golden)**' : ''
        return `- [${mark}] \`${id}\`${golden} — ${label}`
      })
    const unmet = goldenSetFailures(spec, run.reviews)
    return [
      `Opened by Cadence Factory for story “${title}”.`,
      '',
      `Run \`${run.id}\` · plan of ${String(run.plan?.steps.length ?? 0)} step(s) · `
      + `${String(run.reviews.length)} review pass(es).`,
      ...spec === undefined
        ? []
        : [
          '',
          `Built from specification packet \`${spec.packetKey}\` — ${spec.title}.`,
          ...unmet.length === 0
            ? []
            : ['', `> **Golden acceptance criteria not met: ${unmet.join(', ')}.** `
              + "The packet's completion condition is not satisfied by this branch."],
        ],
      ...acceptance.length > 0 ? ['', '## Acceptance criteria', ...acceptance] : [],
      ...answers.length > 0 ? ['', '## Decisions taken from the requester', ...answers] : [],
      ...unreviewed.length > 0 ? ['', '## Reviews that did not complete', ...unreviewed] : [],
      ...findings.length > 0 ? ['', '## What the reviews found', ...findings] : [],
      ...fixed.length > 0 ? ['', '## What the fix pass changed', ...fixed] : [],
      '',
      'Nothing was deployed; this branch is the whole output of the run.',
    ].join('\n')
  }

  /**
   * Read a fix pass's own account of what it did.
   * @param pass - the coding pass this record belongs to.
   * @param outcome - the agent's turn: its final answer and how it ended.
   * @returns the record, every finding unaccounted for when no JSON was
   * returned — stating whether the pass stopped early or simply skipped the
   * format, because only one of those leaves the findings genuinely untouched.
   */
  private readFixPass(pass: number, outcome: PhaseOutcome): StoryFixPass {
    const parsed = fixOutputSchema.safeParse(extractJson(outcome.text))
    return parsed.success
      ? { pass, fixed: parsed.data.fixed, unresolved: parsed.data.unresolved, at: Date.now() }
      : {
        pass,
        fixed: [],
        unresolved: [{
          findingId: '(all)',
          note: outcome.failure === undefined
            ? `The pass did not account for its findings in the agreed JSON. It said: ${excerpt(outcome.text, 1000)}`
            : `The pass stopped before accounting for its findings: ${outcome.failure}. `
              + 'Whatever it had already written is committed, so this finding may well have been '
              + 'addressed — nobody reported on it. It is carried into the next fix pass.',
        }],
        at: Date.now(),
      }
  }

  /**
   * One reviewer's pass over the recorded diff.
   *
   * Answers a LIST so the caller can start both reviewers at once and flatten
   * the results: every path here yields exactly one review, and the list is
   * only the shape that survives `Promise.all`.
   *
   * @param run - the run being reviewed.
   * @param sandbox - its checkout.
   * @param plan - the plan the change was built from.
   * @param brief - the story brief both reviewers read.
   * @param diff - the recorded diff under review.
   * @param kind - which reviewer this is.
   * @param pass - the review round.
   * @param signal - the run's cancellation signal.
   * @returns the review, as a one-element list.
   */
  private async oneReview(
    run: StoryRun,
    sandbox: StoryRunSandbox,
    plan: StoryPlan,
    brief: StoryBrief,
    diff: string,
    kind: StoryReviewKind,
    pass: number,
    signal: AbortSignal,
  ): Promise<readonly StoryReview[]> {
    const label = REVIEW_NAMES[kind]
    await this.note(run.id, 'phase', `${label}, pass ${String(pass)}`)
    // The kind IS the phase here. Both reviewers read the same diff, so the
    // only thing separating them is the brief they read it with — and an
    // operator who wants the adversarial pass on a stronger model than the
    // correctness pass has no other place to say so.
    const outcome = await this.runAgent(
      run,
      sandbox,
      kind === 'adversarial' ? 'adversarial' : 'review',
      buildReviewPrompt(this.briefFor(kind), brief, plan, diff),
      signal,
    )
    const parsed = reviewOutputSchema.safeParse(extractJson(outcome.text))
    if (parsed.success) {
      // Kept only for the ids the packet actually declared. A reviewer that
      // invents a criterion, or renames one, must not be able to add it to
      // the table the release gate reads.
      const declared = new Set(brief.spec?.acceptanceIds ?? [])
      const acceptance = (parsed.data.acceptance ?? [])
        .filter(verdict => declared.has(verdict.id))
      return [{
        kind,
        pass,
        findings: parsed.data.findings.map(finding => normalizeFinding(finding)),
        verdict: parsed.data.verdict,
        ...acceptance.length === 0 ? {} : { acceptance },
        completedAt: Date.now(),
      }]
    }
    // A review whose TURN failed — the provider refused the request, the
    // deadline passed, the output ceiling cut the answer off — never got to
    // an opinion about the change. It is recorded as a review that did not
    // complete, with the reason, and contributes NO findings: inventing one
    // would send a coding pass off to fix a defect nobody found, and calling
    // it a formatting mistake would blame the model for a failure upstream
    // of it.
    if (outcome.failure !== undefined) {
      await this.note(run.id, 'note', `${label} pass ${String(pass)} did not complete: ${outcome.failure}`)
      return [{
        kind,
        pass,
        findings: [],
        verdict: 'changes-requested',
        incomplete: `${outcome.failure}. The implementation is committed on the run branch and was not `
          + 'judged by this reviewer; run the story again or review the diff by hand.',
        completedAt: Date.now(),
      }]
    }
    // The turn DID complete and the model answered in prose anyway. That is
    // the model's own doing, so it is recorded as one MAJOR finding: only a
    // blocker sends the work back, so the run still terminates while a
    // reader sees what the reviewer said and that nothing machine-checked it.
    return [{
      kind,
      pass,
      findings: [{
        id: `${kind}-unparsed-${String(pass)}`,
        severity: 'major',
        summary: 'This review did not answer with the agreed JSON, so its verdict was not machine-read',
        detail: excerpt(outcome.text, 4000),
      }],
      verdict: 'changes-requested',
      completedAt: Date.now(),
    }]
  }

  /**
   * Scan every checkout with SonarQube and fold its issues into one review.
   *
   * Answers `undefined` when no server is configured, which is the default:
   * a deployment that never set one up must not gain a reviewer that fails.
   *
   * Never throws for the scan's own result. A missing scanner, an unreachable
   * server and a rejected token are all conditions of the machine rather than
   * of the change, and a run with a reviewed, committed diff must not be
   * discarded over one — each is recorded as a review that did not complete,
   * carrying no findings, exactly as an agent reviewer whose turn failed is.
   *
   * @param run - the run being reviewed.
   * @param sandbox - its checkout.
   * @param pass - the review round these issues belong to.
   * @param signal - the run's cancellation signal.
   * @returns the review, or undefined when SonarQube is not configured.
   */
  private async sonarReview(
    run: StoryRun,
    sandbox: StoryRunSandbox,
    pass: number,
    signal: AbortSignal,
  ): Promise<StoryReview | undefined> {
    const serverUrl = this.config.sonarUrl.trim()
    if (serverUrl.length === 0) return undefined

    const { connection } = await this.ctx.remoteHosts.connect(this.address(sandbox))
    const budget = { ...this.commandBudget(signal), timeoutMs: this.config.sonarTimeoutMs }
    const findings: StoryReviewFinding[] = []
    const unreachable: string[] = []

    for (const checkout of sandbox.repositories) {
      const configuredKey = this.config.sonarProjectKey.trim()
      const projectKey = configuredKey.length === 0
        ? sonarProjectKeyFor(checkout.repository)
        : configuredKey
      await this.note(run.id, 'phase', `SonarQube scan of ${checkout.repository} as ${projectKey}`)
      const script = buildSonarScript({
        workdir: checkout.workdir,
        serverUrl,
        projectKey,
        scannerCommand: this.config.sonarScannerCommand,
        timeoutSeconds: Math.max(30, Math.floor(this.config.sonarTimeoutMs / 1000)),
      })
      // The token is the first line of stdin and appears nowhere in `script`,
      // so nothing credential-bearing reaches the run's command record.
      const outcome = await runSandboxCommand(
        connection,
        script,
        undefined,
        budget,
        `${this.config.sonarToken}
`,
      )
      const result = readSonarOutput(outcome.stdout, checkout.repository, pass)
      if (result.verdict === 'passed') {
        findings.push(...result.findings)
        await this.note(
          run.id,
          'note',
          `SonarQube reported ${String(result.findings.length)} open issue(s) on ${checkout.repository}`,
        )
        continue
      }
      unreachable.push(`${checkout.repository}: ${result.verdict}`
        + (result.reason === undefined ? '' : ` (${result.reason})`))
      await this.note(
        run.id,
        'note',
        `SonarQube did not scan ${checkout.repository}: ${result.reason ?? result.verdict}`,
      )
    }

    // Every checkout failed to scan, so this reviewer has said nothing about
    // the change and must not read as an approval.
    if (unreachable.length === sandbox.repositories.length) {
      return {
        kind: 'sonarqube',
        pass,
        findings: [],
        verdict: 'changes-requested',
        incomplete: `the scan did not run — ${unreachable.join('; ')}. The branch was not measured by `
          + 'SonarQube; check the server URL, the token, and that the scanner is installed in the sandbox.',
        completedAt: Date.now(),
      }
    }
    return {
      kind: 'sonarqube',
      pass,
      findings,
      verdict: findings.length === 0 ? 'approved' : 'changes-requested',
      ...unreachable.length === 0
        ? {}
        : { incomplete: `some repositories were not scanned — ${unreachable.join('; ')}.` },
      completedAt: Date.now(),
    }
  }

  /** The brief one review kind uses. */
  private briefFor(kind: StoryReviewKind): string {
    return kind === 'adversarial' ? this.config.adversarialBrief : this.config.reviewBrief
  }

  /** Move a run into planning and mirror that onto its story card. */
  private async enterPlanning(run: StoryRun): Promise<void> {
    await this.store.mutate(run.id, current => ({ ...current, phase: 'planning' }))
    await this.publishStatus(run, 'planning')
  }

  /**
   * Run one phase agent in the run's sandbox checkout and return its final
   * answer. The session is bound to the sandbox directory before the agent
   * exists, so its very first command runs in the checkout rather than in
   * whatever directory the remote login shell would have chosen.
   */
  private async runAgent(
    run: StoryRun,
    sandbox: StoryRunSandbox,
    phase: StoryRunAgentPhase,
    prompt: string,
    signal: AbortSignal,
  ): Promise<PhaseOutcome> {
    const route = this.route(phase)
    const sessionId = SessionId(`story-run-${run.id}-${phase}-${randomUUID().slice(0, 8)}`)
    const cwd = `${this.config.localScratchRoot}/${run.id}`
    await mkdir(cwd, { recursive: true })
    const unbind = this.ctx.remoteHosts.bindSession(sessionId, this.address(sandbox))
    let handle: Awaited<ReturnType<Context['agents']['create']>> | undefined
    let timer: NodeJS.Timeout | undefined
    try {
      handle = await this.ctx.agents.create({
        sessionId,
        meta: { cwd, agentPreset: this.config.agentPreset },
        agentOptions: {
          provider: route.provider,
          model: route.model,
          maxTokens: this.config.agentMaxTokens,
        },
        signal,
        // The phase agent's only shell, registered on its own scoped catalog
        // before the session exists. It reads the binding made above, so the
        // agent cannot reach anything but this run's checkout — on any host
        // platform, whatever executor the deployment composed for `ctx.shell`.
        setup: async (agentCtx: Context) => {
          await installSandboxShell(agentCtx, createSandboxBashTool(
            this.ctx,
            sandbox.repositories.map(checkout => ({
              repository: checkout.repository,
              directory: checkout.workdir.slice(sandbox.workdir.length + 1),
            })),
            sandbox.workBranch,
            { maxBytes: this.config.maxOutputBytes, timeoutMs: this.config.commandTimeoutMs },
            // Recorded on the run, not just in the agent's session log, so the
            // story surface can show a phase working instead of looking idle
            // for the minutes an agent spends in the checkout. The write is
            // deliberately not awaited: a tool call must not wait on the run's
            // durable store, and a lost line costs a log entry, not the work.
            (command) => {
              // Appended immediately so the Terminal shows the command while it
              // runs; the seq it lands on is what the completion fills in.
              const appended = this.record(run.id, 'command', command).catch(() => undefined)
              return (exitCode, output) => {
                void appended
                  .then(seq => seq === undefined
                    ? undefined
                    : this.settleCommand(run.id, seq, exitCode, tail(output, this.config.maxCommandOutputBytes)))
                  .catch(() => undefined)
              }
            },
          ))
        },
      })
      const agent = handle.agent
      const idle = waitForIdle(this.ctx, agent)
      const onAbort = (): void => { agent.cancel({ kind: 'hook', reason: 'story-run: cancelled' }) }
      signal.addEventListener('abort', onAbort, { once: true })
      timer = setTimeout(() => {
        // The cause is the record: it reaches `turn/end`, and every phase reads
        // its own deadline back off the session rather than tracking it here.
        agent.cancel({
          kind: 'hook',
          reason: `story-run: the ${String(this.config.agentTimeoutMs)}ms phase deadline passed`,
        })
      }, this.config.agentTimeoutMs)
      timer.unref()
      agent.followup(createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'user' } }))
      await idle
      signal.removeEventListener('abort', onAbort)
      signal.throwIfAborted()
      // No empty-answer check here. What an empty answer MEANS differs per
      // phase — a coding phase is judged by its diff, a review by what it
      // found — and a run that has already written and committed code must not
      // be discarded because a later agent ran out of time. Each caller
      // decides; this returns the facts, the reason the turn stopped among
      // them.
      const events = [...agent.session.events]
      await this.recordUsage(run.id, phase, route, sumUsage(events))
      const failure = turnFailure(events)
      return {
        text: finalText(events),
        sessionId,
        ...failure === undefined ? {} : { failure },
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer)
      await handle?.dispose()
      unbind()
    }
  }

  /**
   * Read what the clarification request is told about the repositories.
   *
   * Every checkout contributes, each labelled with the repository it came from.
   * A run spanning a front end and a service would otherwise describe one of
   * them and leave the model to assume the other does not exist.
   */
  private async readRepositoryContext(
    sandbox: StoryRunSandbox,
    signal: AbortSignal,
  ): Promise<RepositoryContext> {
    const budget = this.commandBudget(signal)
    const { connection } = await this.ctx.remoteHosts.connect(this.address(sandbox))
    const parts = await Promise.all(sandbox.repositories.map(async (checkout) => {
      const [tree, readme, commits] = await Promise.all([
        runSandboxCommand(connection, 'ls -1A', checkout.workdir, budget),
        runSandboxCommand(
          connection,
          'head -c 4000 README.md 2>/dev/null || head -c 4000 README 2>/dev/null || true',
          checkout.workdir,
          budget,
        ),
        runSandboxCommand(connection, 'git log --format=%s -n 10', checkout.workdir, budget),
      ])
      return {
        repository: checkout.repository,
        tree: tree.exitCode === 0 ? tree.stdout.trim() : '',
        readme: readme.stdout.trim(),
        commits: commits.exitCode === 0 ? commits.stdout.trim() : '',
      }
    }))
    const label = (field: 'tree' | 'readme' | 'commits'): string => parts
      .filter(part => part[field].length > 0)
      .map(part => `# ${part.repository}\n${part[field]}`)
      .join('\n\n')
    return { tree: label('tree'), readme: label('readme'), commits: label('commits') }
  }

  /**
   * Read the run's diff across every checkout, truncated to the configured
   * budget.
   *
   * One diff per repository, each under a header naming it, because a reviewer
   * reading a hunk has to know which repository it changes — two repositories
   * can carry the same path. The budget applies to the joined text, so a run
   * that changes two repositories does not get twice the diff a reviewer can
   * read.
   */
  private async readBoundedDiff(
    connection: SshConnection,
    sandbox: StoryRunSandbox,
    signal: AbortSignal,
  ): Promise<{ diff: string; files: readonly StoryRunDiffFile[] }> {
    const budget = { ...this.commandBudget(signal), maxBytes: this.config.maxDiffBytes }
    const parts = await Promise.all(sandbox.repositories.map(async checkout => ({
      repository: checkout.repository,
      diff: await readDiff(connection, checkout.workdir, checkout.baseBranch, budget),
      stat: await readDiffStat(connection, checkout.workdir, checkout.baseBranch, budget),
    })))
    const files = parts.flatMap(part => parseDiffStat(part.stat)
      .map(entry => ({ repository: part.repository, ...entry })))
    const body = parts
      .filter(part => part.diff.trim().length > 0)
      .map(part => `===== ${part.repository} =====\n${part.diff}`)
      .join('\n')
    if (body.length === 0) {
      // Empty TEXT is not an empty change: a run that touched only a lockfile
      // has everything it did filtered out of the diff, and reporting that as
      // no diff would let the caller read it as "the agent changed nothing" and
      // stop the run on work that exists. The inventory is what knows.
      return {
        diff: files.length === 0
          ? ''
          : `${DIFF_LOCKFILE_NOTE}\n(every file this run changed is one of them)`,
        files,
      }
    }
    // The note is added AFTER the ceiling is applied, so the one line that
    // explains what is missing can never itself be the thing that is cut.
    const bounded = body.length > this.config.maxDiffBytes
      ? `${body.slice(0, this.config.maxDiffBytes)}\n… diff truncated at ${String(this.config.maxDiffBytes)} bytes`
      : body
    return { diff: `${DIFF_LOCKFILE_NOTE}\n${bounded}`, files }
  }

  /** Verify the sandbox is still reachable before a phase commits to it. */
  private async requireSandbox(run: StoryRun): Promise<{ id: string; name: string }> {
    const listed = await this.ctx.remoteHosts.list()
    const stored = run.sandbox
    if (stored !== undefined) {
      const match = listed.hosts.find(host => host.id === stored.sandboxId)
      if (match === undefined) {
        throw new StoryRunError(
          `the sandbox "${stored.sandboxName}" this run was started on no longer exists`,
          'STORY_RUN_NO_SANDBOX',
        )
      }
      return { id: match.id, name: match.name }
    }
    throw new StoryRunError('this run has no sandbox recorded', 'STORY_RUN_NO_SANDBOX')
  }

  /** The routing address for a run's checkout. */
  private address(sandbox: StoryRunSandbox): RemoteExecutionRef {
    return {
      id: RemoteHostId(sandbox.sandboxId),
      name: sandbox.sandboxName,
      workdir: sandbox.workdir,
    }
  }

  /** The checkout of a run that must already have one. */
  private requireCheckout(run: StoryRun): StoryRunSandbox {
    if (run.sandbox === undefined) {
      throw new StoryRunError('this run has no checkout yet', 'STORY_RUN_PHASE_CONFLICT')
    }
    return run.sandbox
  }

  /** The story a run was started for, read fresh so later edits reach later phases. */
  private async requireStory(run: StoryRun): Promise<ProjectStory> {
    const { projects } = await this.ctx.projects.list()
    const story = projects
      .find(project => project.id === run.projectId)
      ?.stories?.find(candidate => candidate.id === run.storyId)
    if (story === undefined) {
      throw new StoryRunError(
        'the story this run was started for no longer exists',
        'STORY_RUN_STORY_NOT_FOUND',
      )
    }
    return story
  }

  /** The story fields every phase's prompt opens with. */
  private async briefOf(
    run: StoryRun,
    story: ProjectStory,
    sandbox: StoryRunSandbox,
  ): Promise<StoryBrief> {
    const spec = await this.specBriefOf(run)
    return {
      title: story.title,
      description: story.description ?? '',
      acceptanceCriteria: '',
      repositories: sandbox.repositories.map(checkout => checkout.repository),
      ...spec === undefined ? {} : { spec },
    }
  }

  /**
   * The packet brief for one run, rebuilt from the stored packet each phase.
   *
   * Rebuilt rather than stored on the run because the digest is a rendering,
   * and a rendering improved after a run started should reach that run's next
   * phase. What IS stored on the run is the fact of the packet and the criteria
   * it declared, so a run whose packet was later deleted stays readable.
   *
   * @returns the brief, or `undefined` for a run with no packet or whose
   * packet has since been deleted.
   */
  private async specBriefOf(run: StoryRun): Promise<SpecBrief | undefined> {
    const recorded = run.spec
    if (recorded === undefined) return undefined
    const packets = this.ctx.get('specPackets')
    if (packets === undefined) return undefined
    const story = await this.requireStory(run)
    if (story.specBundleId === undefined) return undefined
    const { packets: stored } = await packets.get({ bundleId: story.specBundleId })
    const packet = stored.find(candidate => candidate.id === recorded.packetId)
    if (packet === undefined) return undefined
    return {
      key: packet.key,
      title: packet.title,
      digest: specDigest(packet),
      documents: recorded.paths.map(path => ({
        role: packet.files.find(file => path.endsWith(`/${file.name}`))?.role ?? 'other',
        path,
      })),
      acceptanceIds: recorded.acceptanceIds,
      goldenSet: recorded.goldenSet,
    }
  }

  /**
   * The specification documents, as text, for the one phase that cannot read
   * them off the checkout.
   *
   * Clarification is an auxiliary model request with no tools, so a packet's
   * prose is invisible to it unless it travels in the prompt. Only the
   * normative documents are inlined — the specification, the scenarios and the
   * task checklist — because those are what a question could be answered by;
   * the review, confirmations and technical log are commentary a later phase
   * reads from the checkout.
   *
   * Bounded per document AND in total: a packet is authored prose and nothing
   * stops one being enormous, while the request that carries it has a finite
   * window. A truncated document says so in place, so the model treats the tail
   * as unread rather than absent.
   *
   * @param run - the run being clarified.
   * @returns the concatenated documents, or `''` for a run with no packet.
   */
  private async specTextFor(run: StoryRun): Promise<string> {
    if (run.spec === undefined) return ''
    const service = this.ctx.get('specPackets')
    if (service === undefined) return ''
    try {
      const { files } = await service.files({
        packetId: run.spec.packetId,
        roles: ['spec', 'scenarios', 'task'],
      })
      const budget = this.config.maxSpecPromptBytes
      const parts: string[] = []
      let spent = 0
      for (const entry of files) {
        if (entry.file.binary || spent >= budget) continue
        const room = budget - spent
        const body = entry.content.length > room
          ? `${entry.content.slice(0, room)}\n\n[… truncated at ${String(room)} bytes; `
            + 'the rest of this document is in the checkout]'
          : entry.content
        spent += body.length
        parts.push(`### ${entry.file.name}\n\n${body}`)
      }
      return parts.join('\n\n')
    } catch {
      // A packet that cannot be read leaves clarification working from the
      // digest, which is what it did before this existed. Nothing else can
      // reach this catch: `files` is the only call in the try.
      return ''
    }
  }

  /**
   * Write one run's packet documents into its checkout, and keep them out of
   * the diff.
   *
   * The agents get the specification as FILES rather than as prompt text: the
   * bundle this was built against carries about a megabyte across a hundred
   * documents, and a phase agent with a shell can read exactly the part it
   * needs. `.git/info/exclude` keeps them out of the pull request, because the
   * requirement is not the change.
   *
   * A run whose packet cannot be read is NOT failed. The story still names the
   * work, and a run that builds from the title with a loud note beats a run
   * that refused because a bundle was deleted.
   *
   * @returns what was written, or `undefined` when this story has no packet.
   */
  private async materializeSpec(
    run: StoryRun,
    story: ProjectStory,
    connection: SshConnection,
    workdir: string,
    signal: AbortSignal,
  ): Promise<StoryRunSpec | undefined> {
    const bundleId = story.specBundleId
    const packetId = story.specPacketId
    if (bundleId === undefined || packetId === undefined) return undefined

    const service = this.ctx.get('specPackets')
    if (service === undefined) {
      await this.note(run.id, 'note', 'this story names a specification packet, but no packet domain is composed')
      return undefined
    }

    try {
      const { packets } = await service.get({ bundleId })
      const packet = packets.find(candidate => candidate.id === packetId)
      if (packet === undefined) {
        await this.note(run.id, 'note', `specification packet ${packetId} is no longer stored; building from the story alone`)
        return undefined
      }

      const { files } = await service.files({ packetId })
      const directory = joinRemote(SPEC_DIR, pathSegment(packet.key, 'packet'))
      const budget = this.commandBudget(signal)
      const written: string[] = []
      for (const entry of files) {
        const relative = joinRemote(directory, entry.file.name)
        const base64 = entry.file.binary
          ? entry.content
          : Buffer.from(entry.content, 'utf8').toString('base64')
        await writeRemoteFile(connection, joinRemote(workdir, relative), base64, budget)
        written.push(relative)
      }
      await excludeFromGit(connection, workdir, `/${SPEC_DIR}/`, budget)
      await this.note(
        run.id,
        'note',
        `Wrote specification packet ${packet.key} (${String(written.length)} documents) to ${directory}`,
      )

      return {
        packetId: packet.id,
        packetKey: packet.key,
        title: packet.title,
        directory,
        paths: written,
        acceptanceIds: packet.acceptanceIds,
        goldenSet: packet.goldenSet,
      }
    } catch (error) {
      await this.note(
        run.id,
        'error',
        `could not write the specification packet into the checkout: ${error instanceof Error ? error.message : String(error)}`,
      )
      return undefined
    }
  }

  /** Mirror a run phase onto its story card, ignoring a story that has since gone. */
  private async publishStatus(run: StoryRun, phase: StoryRunPhase): Promise<void> {
    const status = storyStatusFor(phase)
    if (status === undefined) return
    try {
      await this.ctx.projects.updateStoryStatus({ projectId: run.projectId, storyId: run.storyId, status })
    } catch {
      // The card is a projection of the run, not its authority: a story deleted
      // mid-run must not fail the run that is still finishing in the sandbox.
      // Nothing else can reach this catch — updateStoryStatus writes one field.
    }
  }

  /** Append one line to a run's activity log. */
  private async note(runId: StoryRunId, kind: StoryRunEvent['kind'], text: string): Promise<void> {
    await this.record(runId, kind, text)
  }

  /**
   * Fill in how an already-appended command ended.
   * @param runId - the run holding the line.
   * @param seq - the line to complete, as {@link record} returned it.
   * @param exitCode - the command's exit status.
   * @param output - the bounded tail of what it printed.
   * @returns after the update is durable.
   */
  private async settleCommand(
    runId: StoryRunId,
    seq: number,
    exitCode: number,
    output: string,
  ): Promise<void> {
    await this.store.mutate(runId, current => ({
      ...current,
      events: current.events.map(event => event.seq === seq
        ? { ...event, exitCode, ...output.length === 0 ? {} : { output } }
        : event),
    }))
  }

  /**
   * Append one line, optionally carrying a command's exit status and the tail
   * of what it printed.
   * @param runId - the run to append to.
   * @param kind - what kind of line this is.
   * @param text - the line itself.
   * @param exitCode - exit status, for a `command` line.
   * @param output - bounded combined output, for a `command` line.
   * @returns the seq the line landed on, so a later call can complete it.
   */
  private async record(
    runId: StoryRunId,
    kind: StoryRunEvent['kind'],
    text: string,
    exitCode?: number,
    output?: string,
  ): Promise<number> {
    let appended = 0
    await this.store.mutate(runId, (current) => {
      const event: StoryRunEvent = {
        seq: (current.events.at(-1)?.seq ?? 0) + 1,
        at: Date.now(),
        phase: current.phase,
        kind,
        text,
        ...exitCode === undefined ? {} : { exitCode },
        ...output === undefined || output.length === 0 ? {} : { output },
      }
      appended = event.seq
      const events = [...current.events, event]
      return {
        ...current,
        events: events.length > this.config.maxEvents
          ? events.slice(events.length - this.config.maxEvents)
          : events,
      }
    })
    return appended
  }

  /**
   * Record why a run stopped and put it in the terminal failed phase. A run
   * that is ALREADY terminal keeps the cause it has: a cancel records its own
   * cause and then aborts the driver, so the abort error that arrives after it
   * must not overwrite the reason a person will read.
   */
  private async recordFailure(runId: StoryRunId, error: unknown): Promise<void> {
    const code = error instanceof StoryRunError ? error.code : 'STORY_RUN_AGENT_FAILED'
    const message = error instanceof Error ? error.message : String(error)
    const stored = await this.store.mutate(runId, (current) => {
      if (current.phase === 'done' || current.phase === 'failed') return current
      // A run that died mid-pass must not leave its findings marked as being
      // worked on: nothing is holding them any more, and the surface would
      // show a stopped run as busy for as long as anyone left the page open.
      const { activeFix: _abandoned, ...rest } = current
      return {
        ...rest,
        phase: 'failed',
        failure: { code, message, phase: current.phase, at: Date.now() },
      }
    })
    if (stored.failure?.code === code && stored.failure.message === message) {
      await this.record(runId, 'error', message)
    }
  }

  /** Budget for the clone that provisions a checkout. */
  private cloneBudget(signal: AbortSignal): SandboxCommandBudget {
    return { maxBytes: this.config.maxOutputBytes, timeoutMs: this.config.cloneTimeoutMs, signal }
  }

  /** Budget for one ordinary sandbox command. */
  private commandBudget(signal: AbortSignal): SandboxCommandBudget {
    return { maxBytes: this.config.maxOutputBytes, timeoutMs: this.config.commandTimeoutMs, signal }
  }
}

/**
 * The newest verdict recorded for one acceptance criterion.
 *
 * Newest wins because a later review pass judged a later state of the branch:
 * a criterion that failed in pass one and passed in pass two is met, and
 * folding the two would report a defect the fix already closed.
 *
 * @param reviews - every completed review of the run, in order.
 * @param id - the criterion to look up.
 * @returns its latest verdict, or `undefined` when no review judged it.
 */
export function latestAcceptance(
  reviews: readonly StoryReview[],
  id: string,
): StoryAcceptanceVerdict | undefined {
  let found: StoryAcceptanceVerdict | undefined
  for (const review of reviews) {
    const verdict = review.acceptance?.find(candidate => candidate.id === id)
    if (verdict !== undefined) found = verdict
  }
  return found
}

/**
 * The packet's blocking criteria that the reviews did not find met.
 *
 * `unverified` counts as unmet, and so does a criterion no review judged at
 * all. The packet nominates its golden set as the evidence a release needs;
 * treating "nobody checked" as "fine" would turn the gate into decoration.
 *
 * @param spec - the packet the run realizes, absent for a run with none.
 * @param reviews - every completed review of the run.
 * @returns the unmet golden ids, empty when the set is satisfied or absent.
 */
export function goldenSetFailures(
  spec: StoryRunSpec | undefined,
  reviews: readonly StoryReview[],
): readonly string[] {
  if (spec === undefined || spec.goldenSet.length === 0) return []
  return spec.goldenSet.filter(id => latestAcceptance(reviews, id)?.status !== 'pass')
}

/**
 * One value as JSON parsing produces it: every optional key present and
 * possibly `undefined`. The stored types omit an absent key instead, which is
 * what the `normalize*` functions below convert between — the conversion is
 * real work under `exactOptionalPropertyTypes`, not a cast.
 */
type Loose<T> = { [K in keyof T]: T[K] | undefined }

/** Settle one parsed choice into the stored shape. */
function normalizeOption(option: Loose<StoryQuestionOption>): StoryQuestionOption {
  return {
    id: option.id ?? '',
    label: option.label ?? '',
    ...option.detail === undefined ? {} : { detail: option.detail },
  }
}

/** One answer control as JSON parsing produces it. */
type LooseControl =
  | { kind: 'single' | 'multiple'; options: readonly Loose<StoryQuestionOption>[] }
  | { kind: 'text'; placeholder?: string | undefined }

/** Settle one parsed control into the stored shape. */
function normalizeControl(control: LooseControl): StoryQuestionControl {
  if (control.kind === 'text') {
    return control.placeholder === undefined
      ? { kind: 'text' }
      : { kind: 'text', placeholder: control.placeholder }
  }
  return { kind: control.kind, options: control.options.map(option => normalizeOption(option)) }
}

/**
 * Settle one generated question into the stored shape: absent optional keys are
 * omitted rather than set to `undefined`, and a `text` control never carries a
 * custom-answer flag, because its whole answer is already free text.
 * @param question - the question as parsed from the model's JSON.
 * @returns the question as it is stored and rendered.
 */
export function normalizeQuestion(
  question: Omit<Loose<StoryQuestion>, 'control'> & { control: LooseControl },
): StoryQuestion {
  const control = normalizeControl(question.control)
  return {
    id: question.id ?? '',
    prompt: question.prompt ?? '',
    control,
    allowCustom: control.kind === 'text' ? false : question.allowCustom === true,
    ...question.rationale === undefined ? {} : { rationale: question.rationale },
  }
}

/**
 * Settle one generated finding into the stored shape, for the same reason
 * {@link normalizeQuestion} exists.
 * @param finding - the finding as parsed from the model's JSON.
 * @returns the finding as it is stored and rendered.
 */
export function normalizeFinding(finding: Loose<StoryReviewFinding> & {
  severity: StoryFindingSeverity
}): StoryReviewFinding {
  return {
    id: finding.id ?? '',
    severity: finding.severity,
    summary: finding.summary ?? '',
    detail: finding.detail ?? '',
    ...finding.file === undefined ? {} : { file: finding.file },
    ...finding.line === undefined ? {} : { line: finding.line },
  }
}

/**
 * Verify a set of answers covers the round it answers.
 * @param round - the open round.
 * @param answers - the submitted answers.
 * @returns the first problem found, or undefined when the answers are usable.
 */
export function validateAnswers(
  round: ClarificationRound,
  answers: readonly { questionId: string; selected: readonly string[]; text?: string }[],
): string | undefined {
  for (const answer of answers) {
    const question = round.questions.find(candidate => candidate.id === answer.questionId)
    if (question === undefined) return `no question "${answer.questionId}" was asked in this round`
    if (question.control.kind === 'text') continue
    const ids = new Set(question.control.options.map(option => option.id))
    const unknown = answer.selected.find(id => !ids.has(id))
    if (unknown !== undefined) return `"${unknown}" is not an option of question "${question.id}"`
    if (question.control.kind === 'single' && answer.selected.length > 1) {
      return `question "${question.id}" accepts one option`
    }
  }
  return undefined
}
