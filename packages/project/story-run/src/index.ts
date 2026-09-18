/**
 * Root-scoped story-run domain: the durable record of every autonomous run of
 * a project story, and the pipeline that drives one.
 *
 * The Remote surface is deliberately small — start, read, answer, cancel —
 * because a run is not steered from the browser. What the browser supplies is
 * the one thing a model cannot: the answers to the clarification questions the
 * model itself decided to ask.
 *
 * Two ownership rules run through the package.
 *
 * **The harness machine never holds the repository.** Provisioning clones into
 * a directory on the run's sandbox, every phase agent's session is bound to
 * that directory before the agent exists, and the diff a review reads is read
 * back over the same connection. A deployment with no configured sandbox
 * cannot start a run at all, rather than quietly running one locally.
 *
 * **Nothing in a run is derived from the story's wording.** Questions, plan
 * steps, edits, and findings are all produced by a model that has the checkout
 * in front of it. This package owns the sequence, the budgets, and the parse.
 *
 * @module @deepseek-ai/dsh-story-run
 */

import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import type { DomainGlobal } from '@deepseek-ai/dsh-storage-domain'
// Type-only: resolves ctx.storageDomain for the service inject.
import type {} from '@deepseek-ai/dsh-storage-domain'
// Type-only: resolves the services the pipeline drives.
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-github'
import type {} from '@deepseek-ai/dsh-remote-host'
import type {} from '@deepseek-ai/dsh-project-management'
import { storyRunDomainSpec } from './spec.ts'
import { StoryRunError, StoryRunId } from './runtime.ts'
import {
  DEFAULT_ADVERSARIAL_BRIEF,
  DEFAULT_CLARIFY_BRIEF,
  DEFAULT_CODE_BRIEF,
  DEFAULT_PLAN_BRIEF,
  DEFAULT_REVIEW_BRIEF,
} from './prompts.ts'
import { StoryRunPipeline, validateAnswers } from './pipeline.ts'
import type { ResolvedStoryRunConfig, StoryRunStore } from './pipeline.ts'
import type {
  AnswerClarificationRequest,
  AnswerClarificationResult,
  CancelStoryRunRequest,
  CancelStoryRunResult,
  GetStoryRunRequest,
  GetStoryRunResult,
  ListStoryRunsRequest,
  ListStoryRunsResult,
  StartStoryRunRequest,
  StartStoryRunResult,
  StoryRun,
  StoryRunId as StoryRunIdType,
  StoryRunListValue,
  StoryRunPhase,
  ModelPricingResult,
  ModelRate,
} from './types.ts'

export type * from './types.ts'
export {
  clarificationOutputSchema, planOutputSchema, reviewOutputSchema,
  storyAcceptanceVerdictSchema, storyRunDomainSpec, storyRunListSchema,
  storyRunSchema, storyRunSpecSchema,
} from './spec.ts'
export { StoryRunError, StoryRunId } from './runtime.ts'
export type { StoryRunErrorCode } from './runtime.ts'
export {
  DEFAULT_ADVERSARIAL_BRIEF, DEFAULT_CLARIFY_BRIEF, DEFAULT_CODE_BRIEF,
  DEFAULT_PLAN_BRIEF, DEFAULT_REVIEW_BRIEF, REVIEW_ACCEPTANCE_CONTRACT,
  acceptanceBlock, buildClarifyPrompt,
  buildCodePrompt, buildFixPrompt, buildPlanPrompt, buildReviewPrompt,
  extractJson, findingsToFix, openDecisionQuestions, outstandingFindings, renderClarifications, specDigest,
} from './prompts.ts'
export type { RepositoryContext, SpecBrief, SpecDigestSource, StoryBrief } from './prompts.ts'
export {
  SandboxCommandError, commitWork, excludeFromGit, executionAddress, joinRemote, parentOf,
  pathSegment, provisionCheckout, provisionScript, readDiff, removeCheckout,
  requireSandboxCommand, runSandboxCommand, writeRemoteFile,
} from './sandbox.ts'
export type { ProvisionRequest, SandboxCommandBudget, SandboxCommandOutcome } from './sandbox.ts'
export {
  SPEC_DIR, StoryRunPipeline, goldenSetFailures, latestAcceptance, noChangesMessage, normalizeFinding,
  normalizeQuestion, storyStatusFor, validateAnswers,
} from './pipeline.ts'
export { SANDBOX_BASH_NAME, createSandboxBashTool, installSandboxShell } from './tool.ts'
export {
  BROWSER_CANDIDATES, CHECK_PREFIX, DEFAULT_CHECK_PORT, buildCheckScript, detectRuntimeCheck,
  detectVerifyCommand, latestCheckRound, nextCheckPass, readCheckVerdict, renderCheckCommand,
  runtimeCheckScript, verifyFactsFrom,
} from './verify.ts'
export type {
  CheckCommand, CheckVerdict, RuntimeCheckCommand, RuntimeProbeRequest, VerifyFacts,
} from './verify.ts'
export {
  STORY_RUN_AGENT_PHASES, STORY_RUN_ROUTES_SETTINGS_NAMESPACE, routeFor,
} from './routes.ts'
export type { StoryRunAgentPhase, StoryRunPhaseRoute, StoryRunRouteSettings } from './routes.ts'
export { STORY_RUN_ROUTES_SETTINGS_SCHEMA, installStoryRunRoutes } from './routes-settings.ts'
export type { SandboxToolBudget } from './tool.ts'
export type { PipelineDeps, ResolvedStoryRunConfig, StoryRunStore } from './pipeline.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    storyRuns: StoryRunService
  }

  interface Events {
    /**
     * One run reached a new durable phase. Fires after the write that recorded
     * the phase resolves, so a listener that reads the run sees the phase the
     * payload names. A listener that throws propagates to the pipeline step
     * that advanced the run, whose failure handler then records it against the
     * run — the phase itself is already committed.
     * @param payload.run - the run as stored at the moment of the transition.
     * @param payload.previous - the phase it left.
     * @mode emit
     */
    'story-run/advanced'(payload: {
      run: StoryRun
      previous: StoryRunPhase
    }): void
  }
}

/**
 * Deployment configuration for the story-run pipeline. Every field is a
 * deployment's choice: how many times a model may come back with questions,
 * which machine directory runs are created under, which route the phases use,
 * and what each phase is asked to weigh.
 */
export interface Config {
  /** Ceiling on clarification exchanges before planning begins regardless. */
  maxClarificationRounds?: number
  /** Ceiling on questions one round may ask. */
  maxQuestionsPerRound?: number
  /** Ceiling on coding passes, counting the first. */
  maxCodingPasses?: number
  /**
   * The lowest finding severity that sends work back for another coding pass.
   * `blocker` fixes only what makes the change wrong; `minor` fixes everything
   * the reviews raise, bounded by `maxCodingPasses`.
   */
  fixSeverity?: 'blocker' | 'major' | 'minor'
  /**
   * Install-and-build command the coding phase must satisfy before its work
   * reaches a reviewer. Detected from the checkout when unset; set it to the
   * empty string to turn the build check off.
   *
   * A run used to publish code that did not compile, because nothing between
   * the commit and the pull request ever built it: two agents read a diff, and
   * a diff does not have a compiler in it.
   */
  verifyCommand?: string
  /**
   * Whether to start the app and read its browser console after a clean build.
   * On by default, and skipped without complaint on a sandbox with no browser
   * or a checkout no rule can pin a port on.
   *
   * This is the only check that catches a change which compiles and still
   * renders nothing — a class both the compiler and the diff are blind to.
   */
  runtimeCheck?: boolean
  /** Ceiling on coding passes driven by a failed check, counting the first. */
  maxCheckPasses?: number
  /** How many findings one fix pass is handed; the rest wait for the next pass. */
  maxFindingsPerFixPass?: number
  /** Whole-command deadline for one check, which installs and builds. */
  checkTimeoutMs?: number
  /**
   * Whether a finished run pushes its branch and opens a pull request. Off by
   * default: pushing is the one step that leaves the sandbox and becomes
   * visible to everyone with access to the repository, so a deployment says so
   * explicitly.
   */
  openPullRequest?: boolean
  /** Absolute directory on every sandbox that run checkouts are created under. */
  sandboxRoot?: string
  /** Directory on the harness machine each run's agents are given as their cwd. */
  localScratchRoot?: string
  /** Agent preset every phase agent mounts. */
  agentPreset?: string
  /**
   * LLM provider route for the phase agents and the clarification request.
   * Omitted inherits the deployment's default model selection, which is what a
   * deployment wants unless it deliberately runs unattended work on a
   * different route from its conversations. Stating one without the other
   * fails at load.
   */
  provider?: string
  /** Model on that provider; omitted inherits the default selection with it. */
  model?: string
  /** `user.name` stamped on a run's commits. */
  committerName?: string
  /** `user.email` stamped on a run's commits. */
  committerEmail?: string
  /** Brief for the clarification request. */
  clarifyBrief?: string
  /** Brief for the planning agent. */
  planBrief?: string
  /** Brief for the coding agent. */
  codeBrief?: string
  /** Brief for the correctness review. */
  reviewBrief?: string
  /** Brief for the adversarial review. */
  adversarialBrief?: string
  /** Maximum output tokens for the clarification request. */
  clarifyMaxTokens?: number
  /**
   * Maximum output tokens one phase agent may spend on a single message
   * (default 16384).
   *
   * Stated rather than left to the provider, which otherwise sizes every
   * request at the model's full output capacity. A gateway that bills per
   * request reserves that whole capacity against the account balance for as
   * long as the request is in flight, so an unstated ceiling makes each phase
   * reserve tens of dollars' worth of headroom it will never use and can have
   * its requests refused for funds that were only ever committed, not spent.
   * The ceiling applies per message, not per phase: an agent still takes as
   * many steps as the work needs. Raise it for a deployment whose agents write
   * very large files in one step; a message that reaches the ceiling ends its
   * turn, and the run says so.
   */
  agentMaxTokens?: number
  /** Deadline for one clarification request. */
  clarifyTimeoutMs?: number
  /** Deadline for the clone that provisions a checkout. */
  cloneTimeoutMs?: number
  /** Deadline for one ordinary sandbox command. */
  commandTimeoutMs?: number
  /** Deadline for one phase agent's whole turn. */
  agentTimeoutMs?: number
  /** Base URL of a self-hosted SonarQube server; empty turns the scan off. */
  sonarUrl?: string
  /** Token the scanner and the issues fetch authenticate with. */
  sonarToken?: string
  /** Project key every repository reports under; absent derives one per repository. */
  sonarProjectKey?: string
  /** The scanner binary in the sandbox. */
  sonarScannerCommand?: string
  /** Whole-command deadline for one scan. */
  sonarTimeoutMs?: number
  /** Per-stream capture budget for one sandbox command. */
  maxOutputBytes?: number
  /** Ceiling on the stored diff. */
  maxDiffBytes?: number
  /**
   * Ceiling on the specification text inlined into the clarification request.
   *
   * Clarification is the one phase with no tools, so a packet's prose reaches
   * it only through the prompt; every later phase reads the same documents off
   * the checkout instead. Stated rather than fixed because it trades a request's
   * window against how much of an authored specification the questions are
   * allowed to be informed by, and both sides of that vary by deployment.
   */
  maxSpecPromptBytes?: number
  /** Ceiling on a run's own activity log. */
  maxEvents?: number
  /** Ceiling on the output tail stored beside one command line. */
  maxCommandOutputBytes?: number
  /**
   * USD per MILLION tokens, keyed by model id, OVERRIDING what the provider's
   * own catalogue publishes for that model.
   *
   * Rates are read from the adapter by default, so this is for the cases the
   * catalogue cannot know: a negotiated price, a gateway markup, or a model the
   * catalogue does not price at all. A model neither priced here nor by its
   * adapter shows its tokens and no cost, because an invented price is worse
   * than a missing one.
   */
  modelPricing?: Record<string, {
    /** USD per million uncached input tokens. */
    input: number
    /** USD per million output tokens, reasoning tokens included at the same rate. */
    output: number
    /** USD per million cached input tokens; omitted bills them at `input`. */
    cacheRead?: number
    /** USD per million tokens written to the cache; omitted bills them at `input`. */
    cacheWrite?: number
  }>
}

/** Schemastery validator for {@link Config}. */
export const Config: z<Config> = z.object({
  maxClarificationRounds: z.number().step(1).min(0).default(2),
  maxQuestionsPerRound: z.number().step(1).min(1).default(5),
  maxCodingPasses: z.number().step(1).min(1).default(2),
  fixSeverity: z.union([z.const('blocker'), z.const('major'), z.const('minor')]).default('major'),
  verifyCommand: z.string(),
  runtimeCheck: z.boolean().default(true),
  maxCheckPasses: z.number().step(1).min(1).default(2),
  maxFindingsPerFixPass: z.number().step(1).min(1).default(8),
  checkTimeoutMs: z.number().step(1).min(10_000).default(900_000),
  openPullRequest: z.boolean().default(false),
  sandboxRoot: z.string().default('/tmp/cadence-runs'),
  localScratchRoot: z.string().default(''),
  agentPreset: z.string().default('standard'),
  provider: z.string(),
  model: z.string(),
  committerName: z.string().default('Cadence Factory'),
  committerEmail: z.string().default('cadence-factory@localhost'),
  clarifyBrief: z.string().default(DEFAULT_CLARIFY_BRIEF),
  planBrief: z.string().default(DEFAULT_PLAN_BRIEF),
  codeBrief: z.string().default(DEFAULT_CODE_BRIEF),
  reviewBrief: z.string().default(DEFAULT_REVIEW_BRIEF),
  adversarialBrief: z.string().default(DEFAULT_ADVERSARIAL_BRIEF),
  clarifyMaxTokens: z.number().step(1).min(256).default(8192),
  agentMaxTokens: z.number().step(1).min(256).default(16_384),
  clarifyTimeoutMs: z.number().step(1).min(1000).default(180_000),
  cloneTimeoutMs: z.number().step(1).min(1000).default(180_000),
  commandTimeoutMs: z.number().step(1).min(1000).default(60_000),
  agentTimeoutMs: z.number().step(1).min(1000).default(2_700_000),
  sonarUrl: z.string().default(''),
  sonarToken: z.string().default(''),
  sonarProjectKey: z.string().default(''),
  sonarScannerCommand: z.string().default('sonar-scanner'),
  sonarTimeoutMs: z.number().step(1).min(1000).default(900_000),
  maxOutputBytes: z.number().step(1).min(1024).default(262_144),
  maxDiffBytes: z.number().step(1).min(1024).default(262_144),
  maxSpecPromptBytes: z.number().step(1).min(1024).default(196_608),
  maxEvents: z.number().step(1).min(1).default(500),
  maxCommandOutputBytes: z.number().step(1).min(0).default(4096),
  modelPricing: z.dict(z.object({
    input: z.number(),
    output: z.number(),
    cacheRead: z.number(),
    cacheWrite: z.number(),
  })).default({}),
})

/** One live run's cancellation handle. */
interface ActiveRun {
  readonly controller: AbortController
  readonly settled: Promise<void>
}

/** Freeze one run for a reader outside the domain. */
function snapshotRun(run: StoryRun): StoryRun {
  return Object.freeze({
    ...run,
    clarifications: Object.freeze(run.clarifications.map(round => Object.freeze({ ...round }))),
    reviews: Object.freeze(run.reviews.map(review => Object.freeze({ ...review }))),
    fixes: Object.freeze(run.fixes.map(fix => Object.freeze({ ...fix }))),
    checks: Object.freeze(run.checks.map(check => Object.freeze({ ...check }))),
    usage: Object.freeze(run.usage.map(entry => Object.freeze({ ...entry }))),
    events: Object.freeze([...run.events]),
    sessions: Object.freeze({ ...run.sessions }),
  })
}

/**
 * The StoryRunService (`ctx.storyRuns`): the durable run store, the Remote
 * surface over it, and the pipeline that advances a run.
 */
export class StoryRunService extends TypertRemoteService {
  static inject = ['storageDomain', 'projects', 'github', 'remoteHosts', 'agents', 'llm']
  static Config: z<Config> = Config

  private store?: DomainGlobal<StoryRunListValue>
  private readonly resolved: ResolvedStoryRunConfig
  private readonly pipeline: StoryRunPipeline
  private readonly active = new Map<string, ActiveRun>()
  /** Serializes read-modify-write on the one shared list across concurrent runs. */
  private writes: Promise<unknown> = Promise.resolve()

  /**
   * @param ctx - the host context carrying every injected service.
   * @param config - the deployment's validated configuration.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'storyRuns')
    this.resolved = resolveConfig(config)
    const runStore: StoryRunStore = {
      read: runId => this.find(runId),
      mutate: (runId, change) => this.mutate(runId, change),
    }
    this.pipeline = new StoryRunPipeline({ ctx, config: this.resolved, store: runStore })
    ctx.effect(() => () => {
      for (const entry of this.active.values()) entry.controller.abort()
      this.active.clear()
    }, 'story-run: stop live runs')
  }

  /** Open and own the one root-scoped story-run domain global. */
  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(storyRunDomainSpec)
    this.ctx.effect(() => async () => {
      await domain.close()
    }, 'story-run.domainClose')
    this.store = domain.global
    this.resumeInterrupted()
  }

  /**
   * Pick up every run this process did not finish.
   *
   * A driver lives in the process that started it, so a restart leaves any
   * unfinished run stranded: its record still says `coding` while nothing
   * advances it, and `start` then refuses a fresh run because that one is
   * still "in progress". `advance()` is re-entrant against the durable record
   * precisely so this is recoverable — it just needed calling.
   *
   * A run parked on an open clarification round is deliberately NOT resumed:
   * it is waiting on a person, and `advance()` would return immediately
   * anyway. It resumes when the answers arrive.
   */
  private resumeInterrupted(): void {
    for (const run of this.requireStore().get().runs) {
      if (run.phase === 'done' || run.phase === 'failed') continue
      if (run.clarifications.some(round => round.answers === undefined)) continue
      this.drive(run.id)
    }
  }

  private requireStore(): DomainGlobal<StoryRunListValue> {
    if (this.store === undefined) {
      throw new Error('story-run: durable domain is not initialized')
    }
    return this.store
  }

  /** The stored run with one id, unfrozen, for internal readers. */
  private find(runId: StoryRunIdType): StoryRun | undefined {
    return this.requireStore().get().runs.find(run => run.id === runId)
  }

  /**
   * Apply one change to one run under the service's write chain, so a phase
   * writing progress and a browser writing answers cannot lose each other's
   * work on the shared list.
   */
  private mutate(runId: StoryRunIdType, change: (run: StoryRun) => StoryRun): Promise<StoryRun> {
    const next = this.writes.then(async () => {
      const store = this.requireStore()
      const current = store.get()
      const existing = current.runs.find(run => run.id === runId)
      if (existing === undefined) {
        throw new StoryRunError(`no story run "${runId}"`, 'STORY_RUN_NOT_FOUND')
      }
      const updated: StoryRun = { ...change(existing), updatedAt: Date.now() }
      await store.set(Object.freeze({
        runs: Object.freeze(current.runs.map(run => run.id === runId ? updated : run)),
      }))
      // Announced here rather than in the pipeline so every writer of a phase —
      // a phase step, a cancel, a failure — announces it the same way, and
      // never before the write resolved.
      if (updated.phase !== existing.phase) {
        this.ctx.emit('story-run/advanced', { run: snapshotRun(updated), previous: existing.phase })
      }
      return updated
    })
    // The chain must survive a rejected link, or one failed write would strand
    // every later one; callers still see their own rejection through `next`.
    this.writes = next.catch(() => undefined)
    return next
  }

  /**
   * Read stored runs, newest last.
   * @param request - optional project filter.
   * @returns the matching runs in creation order.
   */
  @Remote('list')
  list(request: ListStoryRunsRequest): Promise<ListStoryRunsResult> {
    const runs = this.requireStore().get().runs
    const filtered = request.projectId === undefined
      ? runs
      : runs.filter(run => run.projectId === request.projectId)
    return Promise.resolve(Object.freeze({ runs: Object.freeze(filtered.map(snapshotRun)) }))
  }

  /**
   * USD-per-million-token rates for every model this deployment's runs have
   * actually spent on, so a surface can price the usage they recorded.
   *
   * Served rather than folded into each usage entry because a rate is not a
   * fact about the run: it changes when the provider's price list or the
   * operator's override changes, and yesterday's runs reprice with it.
   *
   * The provider's own catalogue is the default source — asking the adapter
   * what a model costs is what makes the figure REAL, where a hand-maintained
   * table is a copy that silently goes stale. `modelPricing` still wins where a
   * deployment states one, because a negotiated rate is a fact only the
   * operator has.
   * @returns the rates, keyed by model id; a model neither priced by its
   * adapter nor configured is absent, and its tokens stay unpriced rather than
   * being given a guessed cost.
   */
  @Remote('pricing')
  async pricing(): Promise<ModelPricingResult> {
    const configured = this.resolved.modelPricing
    const pricing: Record<string, ModelRate> = {}
    for (const [model, rate] of Object.entries(configured)) {
      pricing[model] = { ...rate, source: 'configured' }
    }
    // Only the routes usage was actually recorded on: the catalogue holds
    // hundreds of models, and a page that shows what was spent needs the price
    // of what ran, not a price list.
    const routes = new Map<string, { provider: string; model: string }>()
    for (const run of this.requireStore().get().runs) {
      for (const entry of run.usage) {
        if (pricing[entry.model] !== undefined) continue
        routes.set(entry.model, { provider: entry.provider, model: entry.model })
      }
    }
    await Promise.all([...routes.values()].map(async (route) => {
      try {
        const info = await this.ctx.llm.resolveModelInfo(route.provider, route.model)
        if (info.rates === undefined) return
        pricing[route.model] = {
          input: info.rates.input,
          output: info.rates.output,
          ...info.rates.cacheRead === undefined ? {} : { cacheRead: info.rates.cacheRead },
          ...info.rates.cacheWrite === undefined ? {} : { cacheWrite: info.rates.cacheWrite },
          source: 'catalogue',
        }
      } catch {
        // A route whose provider is no longer registered, or whose model left
        // the catalogue, simply has no rate today. The run that spent on it
        // still shows its tokens; only the cost column admits the gap.
      }
    }))
    return Object.freeze({ pricing })
  }

  /**
   * Read one run.
   * @param request - the run to read.
   * @returns the run, or an empty result when no run carries that id.
   */
  @Remote('get')
  get(request: GetStoryRunRequest): Promise<GetStoryRunResult> {
    const run = this.find(StoryRunId(request.runId))
    return Promise.resolve(run === undefined ? {} : { run: snapshotRun(run) })
  }

  /**
   * Begin one run for one story: record it, then drive it in the background
   * until it needs an answer. The call returns as soon as the record exists,
   * because provisioning clones a repository and a browser must not wait on
   * that.
   * @param request - the story to run and the sandbox to run it on.
   * @returns the run as recorded, before the first phase completes.
   * @throws {@link StoryRunError} when the story is unknown, already running,
   * names no repository, or the deployment has no unambiguous sandbox.
   */
  @Remote('start')
  async start(request: StartStoryRunRequest): Promise<StartStoryRunResult> {
    const { projects } = await this.ctx.projects.list()
    const project = projects.find(candidate => candidate.id === request.projectId)
    const story = project?.stories?.find(candidate => candidate.id === request.storyId)
    if (project === undefined || story === undefined) {
      throw new StoryRunError('no such story in this project', 'STORY_RUN_STORY_NOT_FOUND')
    }
    // The project's repositories are what a run works in. A story chooses the
    // branch each one starts at, never which of them the work touches — that is
    // decided by the coding phase, which can only know it by reading them.
    if (project.repositories.length === 0) {
      throw new StoryRunError(
        'this project holds no repository; add one to the project before running a story',
        'STORY_RUN_NO_REPOSITORY',
      )
    }
    const store = this.requireStore()
    const current = store.get()
    const running = current.runs.find(run =>
      run.storyId === request.storyId && run.phase !== 'done' && run.phase !== 'failed')
    if (running !== undefined) {
      throw new StoryRunError('this story already has a run in progress', 'STORY_RUN_ALREADY_ACTIVE')
    }
    const sandbox = await this.selectSandbox(request.sandboxId)

    const now = Date.now()
    const run: StoryRun = Object.freeze({
      id: StoryRunId(randomUUID()),
      projectId: request.projectId,
      storyId: request.storyId,
      phase: 'provisioning',
      sandbox: {
        sandboxId: sandbox.id,
        sandboxName: sandbox.name,
        // Provisioning replaces these with the checkouts it actually created;
        // recording the machine now is what lets a failed clone still say
        // which machine refused it. The repository list is empty until then
        // because which repositories a run takes is resolved there, not here.
        workdir: '',
        workBranch: story.branch ?? '',
        repositories: Object.freeze([]),
      },
      pullRequests: Object.freeze([]),
      clarifications: Object.freeze([]),
      reviews: Object.freeze([]),
      fixes: Object.freeze([]),
      checks: Object.freeze([]),
      usage: Object.freeze([]),
      events: Object.freeze([]),
      sessions: Object.freeze({}),
      startedAt: now,
      updatedAt: now,
    })
    await store.set(Object.freeze({ runs: Object.freeze([...current.runs, run]) }))
    this.drive(run.id)
    return { run: snapshotRun(run) }
  }

  /**
   * Record the answers to one open clarification round and resume the run.
   * @param request - the run, the round being answered, and the answers.
   * @returns the run after the answers were recorded.
   * @throws {@link StoryRunError} when the run is unknown, no round is open,
   * the round number is stale, or an answer names something that was not asked.
   */
  @Remote('answer')
  async answer(request: AnswerClarificationRequest): Promise<AnswerClarificationResult> {
    const runId = StoryRunId(request.runId)
    const run = this.find(runId)
    if (run === undefined) throw new StoryRunError(`no story run "${request.runId}"`, 'STORY_RUN_NOT_FOUND')
    const open = run.clarifications.find(round => round.answers === undefined)
    if (open === undefined) {
      throw new StoryRunError('this run has no open clarification round', 'STORY_RUN_PHASE_CONFLICT')
    }
    if (open.round !== request.round) {
      throw new StoryRunError(
        `round ${String(request.round)} is not the open round (${String(open.round)})`,
        'STORY_RUN_ROUND_CONFLICT',
      )
    }
    const problem = validateAnswers(open, request.answers)
    if (problem !== undefined) throw new StoryRunError(problem, 'STORY_RUN_ROUND_CONFLICT')

    const answeredAt = Date.now()
    const updated = await this.mutate(runId, current => ({
      ...current,
      clarifications: current.clarifications.map(round => round.round === open.round
        ? { ...round, answers: [...request.answers], answeredAt }
        : round),
    }))
    this.drive(runId)
    return { run: snapshotRun(updated) }
  }

  /**
   * Stop one run. The phase in flight is aborted and the run is recorded as
   * failed; its checkout is left on the sandbox for inspection.
   * @param request - the run to stop.
   * @returns the run in its terminal state.
   * @throws {@link StoryRunError} when no run carries that id.
   */
  @Remote('cancel')
  async cancel(request: CancelStoryRunRequest): Promise<CancelStoryRunResult> {
    const runId = StoryRunId(request.runId)
    const entry = this.active.get(runId)
    if (entry !== undefined) {
      // Aborted, not awaited: a phase can be blocked in an await that carries
      // no signal (a provider request, an SSH handshake), and a cancel that
      // waited for it would hang the caller. The abort is what stops the
      // driver; the terminal state below is what a reader sees, and the
      // driver's own failure record defers to it.
      entry.controller.abort()
      this.active.delete(runId)
    }
    const updated = await this.mutate(runId, current =>
      current.phase === 'done' || current.phase === 'failed'
        ? current
        : {
          ...current,
          phase: 'failed',
          failure: {
            code: 'STORY_RUN_CANCELLED',
            message: 'the run was cancelled',
            phase: current.phase,
            at: Date.now(),
          },
        })
    return { run: snapshotRun(updated) }
  }

  /** Start or restart the background driver for one run. */
  private drive(runId: StoryRunIdType): void {
    const existing = this.active.get(runId)
    if (existing !== undefined && !existing.controller.signal.aborted) return
    const controller = new AbortController()
    const settled = this.pipeline.advance(runId, controller.signal).finally(() => {
      if (this.active.get(runId)?.controller === controller) this.active.delete(runId)
    })
    this.active.set(runId, { controller, settled })
  }

  /**
   * The sandbox a run executes on: the named one, or the deployment's single
   * configured machine. Never a silent choice among several — a run writes
   * files on the machine it picks.
   */
  private async selectSandbox(sandboxId: string | undefined): Promise<{ id: string; name: string }> {
    const { hosts } = await this.ctx.remoteHosts.list()
    if (sandboxId !== undefined) {
      const named = hosts.find(host => host.id === sandboxId)
      if (named === undefined) {
        throw new StoryRunError(`no sandbox "${sandboxId}" is configured`, 'STORY_RUN_NO_SANDBOX')
      }
      return { id: named.id, name: named.name }
    }
    if (hosts.length === 0) {
      throw new StoryRunError(
        'no sandbox is configured; add one in Settings before running a story',
        'STORY_RUN_NO_SANDBOX',
      )
    }
    if (hosts.length > 1) {
      throw new StoryRunError(
        'more than one sandbox is configured; choose which one this run executes on',
        'STORY_RUN_AMBIGUOUS_SANDBOX',
      )
    }
    const only = hosts[0]
    if (only === undefined) {
      throw new StoryRunError('no sandbox is configured', 'STORY_RUN_NO_SANDBOX')
    }
    return { id: only.id, name: only.name }
  }
}

/**
 * Apply the schema defaults that cannot be literals, and reject a half-stated
 * route at load rather than at the first phase of the first run.
 */
function resolveConfig(config: Config): ResolvedStoryRunConfig {
  if ((config.provider === undefined) !== (config.model === undefined)) {
    throw new StoryRunError(
      'story-run: provider and model are set together or not at all; omitting both inherits the '
      + "deployment's default model selection",
      'STORY_RUN_NO_MODEL_ROUTE',
    )
  }
  return {
    maxClarificationRounds: config.maxClarificationRounds ?? 2,
    maxQuestionsPerRound: config.maxQuestionsPerRound ?? 5,
    maxCodingPasses: config.maxCodingPasses ?? 2,
    fixSeverity: config.fixSeverity ?? 'major',
    ...config.verifyCommand === undefined ? {} : { verifyCommand: config.verifyCommand },
    runtimeCheck: config.runtimeCheck ?? true,
    maxCheckPasses: config.maxCheckPasses ?? 2,
    maxFindingsPerFixPass: config.maxFindingsPerFixPass ?? 8,
    checkTimeoutMs: config.checkTimeoutMs ?? 900_000,
    openPullRequest: config.openPullRequest ?? false,
    sandboxRoot: config.sandboxRoot ?? '/tmp/cadence-runs',
    // The scratch root defaults to this machine's temp area rather than a
    // literal, because the literal would be wrong on one of the two platforms
    // this harness runs on.
    localScratchRoot: config.localScratchRoot !== undefined && config.localScratchRoot.length > 0
      ? config.localScratchRoot
      : `${tmpdir().replace(/\\/g, '/')}/dsh-story-runs`,
    agentPreset: config.agentPreset ?? 'standard',
    ...config.provider === undefined ? {} : { provider: config.provider },
    ...config.model === undefined ? {} : { model: config.model },
    committerName: config.committerName ?? 'Cadence Factory',
    committerEmail: config.committerEmail ?? 'cadence-factory@localhost',
    clarifyBrief: config.clarifyBrief ?? DEFAULT_CLARIFY_BRIEF,
    planBrief: config.planBrief ?? DEFAULT_PLAN_BRIEF,
    codeBrief: config.codeBrief ?? DEFAULT_CODE_BRIEF,
    reviewBrief: config.reviewBrief ?? DEFAULT_REVIEW_BRIEF,
    adversarialBrief: config.adversarialBrief ?? DEFAULT_ADVERSARIAL_BRIEF,
    clarifyMaxTokens: config.clarifyMaxTokens ?? 8192,
    agentMaxTokens: config.agentMaxTokens ?? 16_384,
    clarifyTimeoutMs: config.clarifyTimeoutMs ?? 180_000,
    cloneTimeoutMs: config.cloneTimeoutMs ?? 180_000,
    commandTimeoutMs: config.commandTimeoutMs ?? 60_000,
    agentTimeoutMs: config.agentTimeoutMs ?? 2_700_000,
    sonarUrl: config.sonarUrl ?? '',
    sonarToken: config.sonarToken ?? '',
    sonarProjectKey: config.sonarProjectKey ?? '',
    sonarScannerCommand: config.sonarScannerCommand ?? 'sonar-scanner',
    sonarTimeoutMs: config.sonarTimeoutMs ?? 900_000,
    maxOutputBytes: config.maxOutputBytes ?? 262_144,
    maxDiffBytes: config.maxDiffBytes ?? 262_144,
    maxSpecPromptBytes: config.maxSpecPromptBytes ?? 196_608,
    maxEvents: config.maxEvents ?? 500,
    maxCommandOutputBytes: config.maxCommandOutputBytes ?? 4096,
    modelPricing: config.modelPricing ?? {},
  }
}

export default StoryRunService
