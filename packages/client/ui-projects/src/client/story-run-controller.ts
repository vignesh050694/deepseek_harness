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
  /** Why the last read failed, absent when it did not. */
  readonly error?: string
}

/** The phases that are still moving, and therefore worth polling for. */
const ACTIVE_PHASES: ReadonlySet<StoryRunPhase> = new Set<StoryRunPhase>([
  'provisioning',
  'planning',
  'coding',
  'reviewing',
])

/**
 * Whether a run is still being advanced by the host. `clarifying` is not
 * active: the run is parked on a person, and nothing will change until this
 * surface itself submits the answers.
 * @param run - the run to classify.
 * @returns true while the host is still working on it.
 */
export function isAdvancing(run: StoryRun): boolean {
  return ACTIVE_PHASES.has(run.phase)
}

/** Reads and refreshes the runs of one project. */
export class StoryRunController {
  private state: StoryRunView = { status: 'idle', runs: {} }
  private readonly listeners = new Set<() => void>()
  private projectId: string | undefined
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
   * Point the controller at one project and read its runs. Re-pointing at the
   * same project refreshes rather than restarting.
   * @param projectId - the project whose runs are shown.
   */
  open(projectId: string): void {
    if (this.projectId !== projectId) {
      this.projectId = projectId
      this.state = { status: 'loading', runs: {} }
      this.emit()
    }
    void this.refresh()
  }

  /** Stop polling and forget the current project. */
  close(): void {
    this.projectId = undefined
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
    if (projectId === undefined) return
    const remote = this.remote
    if (remote === undefined) {
      this.state = { status: 'ready', runs: {} }
      this.emit()
      return
    }
    this.inFlight = (async () => {
      try {
        const result = await remote.list({ projectId })
        if (this.disposed) return
        if (result.ok) {
          this.state = { status: 'ready', runs: newestByStory(result.value.runs) }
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
    if (this.disposed || this.projectId === undefined) return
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
