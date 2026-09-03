/**
 * Live view of one run's preview.
 *
 * Unlike the run controller, this one drives: starting and stopping a preview
 * are the operator's decisions, and the host does nothing on its own. It reads
 * when a run is selected and polls only while a session is `starting` — a
 * `ready` preview changes nothing until someone acts, and a `failed` one never
 * changes again.
 *
 * `start` and `stop` are deliberately long calls. The host waits for the port
 * to answer before it resolves, so the surface holds `busy` for the real
 * duration rather than reporting success against a session that has not become
 * reachable yet.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/story-preview-controller
 */

import type { DetectedPreviewCommand, StoryPreview } from '@deepseek-ai/dsh-story-preview/client'
import type { StoryPreviewActionResult, StoryPreviewRemote } from './slots.ts'

/** How one run's preview stands right now. */
export interface StoryPreviewView {
  /** The session, absent when the run has none. */
  readonly preview?: StoryPreview
  /** What the host would run if asked now, absent when it found nothing runnable. */
  readonly proposal?: DetectedPreviewCommand
  /** Whether a start or stop is in flight. */
  readonly busy: boolean
}

/** The empty view a run with no read yet shows. */
const EMPTY: StoryPreviewView = { busy: false }

/** Reads one run's preview and forwards the two decisions an operator owns. */
export class StoryPreviewController {
  private state: Readonly<Record<string, StoryPreviewView>> = {}
  private readonly listeners = new Set<() => void>()
  private runId: string | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private disposed = false

  /**
   * @param remote - the story-preview Remote, absent when the host does not compose the domain.
   * @param pollIntervalMs - delay between reads while a session is starting.
   */
  constructor(
    private readonly remote: StoryPreviewRemote | undefined,
    private readonly pollIntervalMs: number = 2000,
  ) {}

  /** The current per-run views. */
  getSnapshot = (): Readonly<Record<string, StoryPreviewView>> => this.state

  /**
   * Subscribe to view changes.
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

  /** Replace one run's view, leaving every other run's untouched. */
  private set(runId: string, next: StoryPreviewView): void {
    this.state = { ...this.state, [runId]: next }
    this.emit()
  }

  /** The view of one run, or the empty one. */
  private viewOf(runId: string): StoryPreviewView {
    return this.state[runId] ?? EMPTY
  }

  /**
   * Point the controller at one run and read its preview. Pointing at the run
   * already open refreshes rather than restarting.
   * @param runId - the run to watch, or `undefined` to stop watching.
   */
  open(runId: string | undefined): void {
    if (this.runId === runId) return
    this.runId = runId
    this.clearTimer()
    if (runId !== undefined) void this.refresh(runId)
  }

  /**
   * Read one run's preview once, then schedule the next read while it is
   * still starting.
   * @param runId - the run to read.
   * @returns after the read settles.
   */
  async refresh(runId: string): Promise<void> {
    const remote = this.remote
    if (remote === undefined || this.isDisposed()) return
    const result = await remote.get({ runId })
    // Re-read after the await: a dispose or a run change during the request
    // must discard the answer rather than publish it over a newer view.
    if (this.isDisposed() || this.runId !== runId) return
    if (!result.ok) return
    // Built fresh rather than spread over the previous view: a host that now
    // reports no session must clear the one being shown, and spreading would
    // keep serving a preview the host has forgotten.
    this.set(runId, {
      busy: this.viewOf(runId).busy,
      ...result.value.preview === undefined ? {} : { preview: result.value.preview },
      ...result.value.proposal === undefined ? {} : { proposal: result.value.proposal },
    })
    this.schedule(runId, result.value.preview?.state === 'starting')
  }

  private schedule(runId: string, again: boolean): void {
    this.clearTimer()
    if (!again || this.isDisposed()) return
    this.timer = setTimeout(() => { void this.refresh(runId) }, this.pollIntervalMs)
  }

  private clearTimer(): void {
    if (this.timer === undefined) return
    clearTimeout(this.timer)
    this.timer = undefined
  }

  /**
   * Start a preview of one run's checkout.
   * @param runId - the run to preview.
   * @param command - the operator's command; empty lets the host decide.
   * @returns ok, or the host's own refusal, which names what to go and fix.
   */
  async start(runId: string, command: string): Promise<StoryPreviewActionResult> {
    return await this.act(runId, async (remote) => {
      const trimmed = command.trim()
      const result = await remote.start({ runId, ...trimmed.length > 0 ? { command: trimmed } : {} })
      if (result.ok) this.set(runId, { ...this.viewOf(runId), preview: result.value.preview, busy: true })
      return result
    })
  }

  /**
   * Stop one run's preview.
   * @param runId - the run whose preview to stop.
   * @returns ok, or the host's own refusal.
   */
  async stop(runId: string): Promise<StoryPreviewActionResult> {
    return await this.act(runId, async (remote) => {
      const result = await remote.stop({ runId })
      if (result.ok) this.set(runId, { ...this.viewOf(runId), preview: result.value.preview, busy: true })
      return result
    })
  }

  /**
   * Hold `busy` across one mutation, then re-read so the view reflects what
   * the host actually recorded rather than what the call returned.
   */
  private async act(
    runId: string,
    operation: (remote: StoryPreviewRemote) => Promise<{ ok: boolean; error?: { code: string; message: string } }>,
  ): Promise<StoryPreviewActionResult> {
    const remote = this.remote
    if (remote === undefined) {
      return { ok: false, error: { code: 'STORY_PREVIEW_UNAVAILABLE', message: 'this deployment composes no preview domain' } }
    }
    this.set(runId, { ...this.viewOf(runId), busy: true })
    try {
      const result = await operation(remote)
      if (!result.ok) {
        return {
          ok: false,
          error: result.error ?? { code: 'STORY_PREVIEW_FAILED', message: 'the preview call failed' },
        }
      }
      return { ok: true }
    } finally {
      if (!this.isDisposed()) {
        this.set(runId, { ...this.viewOf(runId), busy: false })
        await this.refresh(runId)
      }
    }
  }

  /**
   * Whether this controller has been disposed. Read through a method so a
   * check before an `await` cannot narrow away the check after it.
   * @returns true once `dispose` has run.
   */
  private isDisposed(): boolean {
    return this.disposed
  }

  /** Stop polling and release every listener. */
  dispose(): void {
    this.disposed = true
    this.clearTimer()
    this.listeners.clear()
  }
}
