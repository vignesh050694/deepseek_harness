/**
 * Live view of every story run in one project.
 *
 * The host advances a run on its own — provisioning, phases, reviews — so this
 * controller does not drive anything. It reads, and it forwards the two
 * decisions a person owns: starting a run, and answering the clarification
 * questions the model asked.
 *
 * It polls while any run is unfinished and stops when none is. The host emits
 * `story-run/advanced` at each phase commit, but that event is not on the
 * Remote forwarding allowlist yet, so a re-read is the only way a surface
 * learns a phase changed.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/story-run-controller
 */

import type {
  AnswerClarificationRequest,
  ModelRate,
  StoryRun,
  StoryRunPhase,
} from '@deepseek-ai/dsh-story-run/client'
import type { StoryRunActionResult, StoryRunRemote } from './slots.ts'

/** How a run listing stands right now. */
export interface StoryRunView {
  /** Where the listing itself is. */
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  /** The newest run of each story, keyed by story id. */
  readonly runs: Readonly<Record<string, StoryRun>>
  /** Every run read, in creation order — what a cost view aggregates over. */
  readonly all: readonly StoryRun[]
  /** USD per million tokens per model, as the deployment configured them. */
  readonly pricing: Readonly<Record<string, ModelRate>>
  /**
   * Why the rates could not be read, absent when they were. Held apart from
   * `error`, which is about the runs: a cost column with no rates is a smaller
   * failure than a board with no runs, and conflating them hid this one.
   */
  readonly pricingError?: string
  /** Why the last read failed, absent when it did not. */
  readonly error?: string
}

/** The phases the host always drives without waiting on anyone. */
const ACTIVE_PHASES: ReadonlySet<StoryRunPhase> = new Set<StoryRunPhase>([
  'provisioning',
  'planning',
  'coding',
  'reviewing',
])

/**
 * Whether a run is parked on a person: the `clarifying` phase WITH a round
 * that has no answers yet. The phase alone does not say — a run is also in
 * `clarifying` while the host is deciding what to ask, and nothing about that
 * is waiting on anyone.
 * @param run - the run to classify.
 * @returns true when the next move is the operator's.
 */
export function isAwaitingAnswers(run: StoryRun): boolean {
  return run.phase === 'clarifying'
    && run.clarifications.some(round => round.answers === undefined)
}

/**
 * Whether the host is still advancing a run, and it is therefore worth reading
 * again. `clarifying` counts unless a round is open: the model deciding what to
 * ask is work in flight, and treating the whole phase as parked freezes the
 * surface on a snapshot the host has already moved past.
 * @param run - the run to classify.
 * @returns true while the host is still working on it.
 */
export function isAdvancing(run: StoryRun): boolean {
  if (run.phase === 'clarifying') return !isAwaitingAnswers(run)
  return ACTIVE_PHASES.has(run.phase)
}

/** Reads and refreshes the runs of one project. */
export class StoryRunController {
  private state: StoryRunView = { status: 'idle', runs: {}, all: [], pricing: {} }
  private readonly listeners = new Set<() => void>()
  private projectId: string | undefined
  /** Whether `open` was ever called; separates "every project" from "not yet". */
  private opened = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private inFlight: Promise<void> | undefined
  private disposed = false

  /**
   * @param remote - the story-run Remote, absent when the host does not compose the domain.
   * @param pollIntervalMs - delay between reads while any run is advancing.
   */
  constructor(
    private readonly remote: StoryRunRemote | undefined,
    private readonly pollIntervalMs: number = 3000,
  ) {}

  /** The current listing. */
  getSnapshot = (): StoryRunView => this.state

  /**
   * Subscribe to listing changes.
   * @param listener - called after every state replacement.
   * @returns the unsubscriber.
   */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private emit(): void {
    for (const listener of this.listeners) listener()
  }

  /**
   * Point the controller at one project, or at every project, and read the
   * runs. Re-pointing at the same target refreshes rather than restarting.
   * @param projectId - the project whose runs are shown; omitted reads every
   * project's, which is what a cost view across the deployment needs.
   */
  open(projectId?: string): void {
    if (this.projectId !== projectId || !this.opened) {
      this.projectId = projectId
      this.opened = true
      this.state = { ...this.state, status: 'loading' }
      this.emit()
    }
    void this.refresh()
  }

  /** Stop polling and forget the current target. */
  close(): void {
    this.projectId = undefined
    this.opened = false
    this.clearTimer()
  }

  /**
   * Read the project's runs once, then schedule the next read when any run is
   * still advancing.
   * @returns after the read settles.
   */
  async refresh(): Promise<void> {
    if (this.inFlight !== undefined) {
      await this.inFlight
      return
    }
    const projectId = this.projectId
    if (!this.opened) return
    const remote = this.remote
    if (remote === undefined) {
      this.state = { ...this.state, status: 'ready', runs: {}, all: [] }
      this.emit()
      return
    }
    this.inFlight = (async () => {
      try {
        const result = await remote.list(projectId === undefined ? {} : { projectId })
        if (this.disposed) return
        if (result.ok) {
          this.state = {
            ...this.state,
            status: 'ready',
            runs: newestByStory(result.value.runs),
            all: result.value.runs,
          }
          // Rates change only when an operator changes them, so reading them
          // beside the runs keeps a cost view current without its own poll.
          // A write after disposal reaches nobody — `dispose()` clears the
          // listeners — so this needs no second disposal check.
          //
          // Contained on purpose. This read is an ENRICHMENT of a run list that
          // has already arrived: a failure here must cost the cost column, not
          // the runs. Sharing the outer catch meant one throw marked the whole
          // view errored and left `pricing` empty for the life of the
          // controller, which the surface then showed as every model being
          // unpriced — indistinguishable from a deployment that prices none.
          try {
            const rates = await remote.pricing()
            if (rates.ok) {
              // The key is dropped rather than set to undefined: the view type
              // is exact-optional, so "no error" is the absence of the field.
              const { pricingError: _cleared, ...rest } = this.state
              this.state = { ...rest, pricing: rates.value.pricing }
            } else {
              this.state = { ...this.state, pricingError: rates.error.message }
            }
          } catch (error) {
            this.state = {
              ...this.state,
              pricingError: error instanceof Error ? error.message : String(error),
            }
          }
        } else {
          this.state = { ...this.state, status: 'error', error: result.error.message }
        }
      } catch (error) {
        if (this.disposed) return
        this.state = {
          ...this.state,
          status: 'error',
          error: error instanceof Error ? error.message : String(error),
        }
      } finally {
        this.inFlight = undefined
        this.emit()
        this.schedule()
      }
    })()
    await this.inFlight
  }

  /**
   * The newest run recorded for one story.
   * @param storyId - the story to read.
   * @returns that story's newest run, or undefined when it has none.
   */
  runFor(storyId: string): StoryRun | undefined {
    return this.state.runs[storyId]
  }

  /**
   * Begin a run for one story.
   * @param projectId - the story's project.
   * @param storyId - the story to run.
   * @param sandboxId - the sandbox to run on; omitted uses the only configured one.
   * @returns the outcome, with the host's own message on refusal.
   */
  async start(projectId: string, storyId: string, sandboxId?: string): Promise<StoryRunActionResult> {
    return await this.call(async (remote) => {
      const result = await remote.start({
        projectId,
        storyId,
        ...sandboxId === undefined ? {} : { sandboxId },
      })
      return outcomeOf(result)
    })
  }

  /**
   * Submit the answers to one open clarification round.
   * @param request - the run, the round, and one answer per question.
   * @returns the outcome, with the host's own message on refusal.
   */
  async answer(request: AnswerClarificationRequest): Promise<StoryRunActionResult> {
    return await this.call(async (remote) => {
      const result = await remote.answer(request)
      return outcomeOf(result)
    })
  }

  /**
   * Stop one run.
   * @param runId - the run to stop.
   * @returns the outcome, with the host's own message on refusal.
   */
  async cancel(runId: string): Promise<StoryRunActionResult> {
    return await this.call(async (remote) => {
      const result = await remote.cancel({ runId })
      return outcomeOf(result)
    })
  }

  /** Run one mutation and refresh, mapping an absent Remote and a throw alike. */
  private async call(
    operation: (remote: StoryRunRemote) => Promise<StoryRunActionResult>,
  ): Promise<StoryRunActionResult> {
    if (this.remote === undefined) {
      return { ok: false, error: { code: 'NO_REMOTE', message: 'The story pipeline is not available on this deployment' } }
    }
    try {
      const outcome = await operation(this.remote)
      await this.refresh()
      return outcome
    } catch (error) {
      return {
        ok: false,
        error: { code: 'RPC_ERROR', message: error instanceof Error ? error.message : String(error) },
      }
    }
  }

  /** Arm the next read only while something is still moving. */
  private schedule(): void {
    this.clearTimer()
    if (this.disposed || !this.opened) return
    if (!Object.values(this.state.runs).some(run => isAdvancing(run))) return
    this.timer = setTimeout(() => { void this.refresh() }, this.pollIntervalMs)
  }

  private clearTimer(): void {
    if (this.timer === undefined) return
    clearTimeout(this.timer)
    this.timer = undefined
  }

  /** Stop polling, drop every listener, and refuse later state changes. */
  dispose(): void {
    this.disposed = true
    this.clearTimer()
    this.listeners.clear()
  }
}

/**
 * Reduce one Remote result to the outcome this surface renders: the code and
 * the message, and none of the wire error's other fields.
 */
function outcomeOf(result: { ok: true } | { ok: false; error: { code: string; message: string } }): StoryRunActionResult {
  return result.ok
    ? { ok: true }
    : { ok: false, error: { code: result.error.code, message: result.error.message } }
}

/** Keep one run per story: the newest, which is the one a surface acts on. */
function newestByStory(runs: readonly StoryRun[]): Record<string, StoryRun> {
  const newest: Record<string, StoryRun> = {}
  for (const run of runs) {
    const existing = newest[run.storyId]
    if (existing === undefined || run.startedAt >= existing.startedAt) newest[run.storyId] = run
  }
  return newest
}
