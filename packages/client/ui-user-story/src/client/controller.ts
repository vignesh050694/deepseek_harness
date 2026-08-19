/**
 * Browser-local object layer over the root-scoped user-story store. One
 * controller backs both the sidebar trigger badge and the panel list, so a
 * single session-less list read seeds them all; a successful create appends
 * its committed story to the published view without a refetch.
 * @module @deepseek-ai/dsh-client-ui-user-story/client/controller
 */

import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { CreateUserStoryRequest, UserStory } from '@deepseek-ai/dsh-user-story/client'
import type {
  AddStoryResult,
  UserStoryRemote,
  UserStoryView,
} from './slots.ts'

const EMPTY_STORIES: readonly UserStory[] = Object.freeze([])

const INITIAL_VIEW: UserStoryView = Object.freeze({
  status: 'cold',
  stories: EMPTY_STORIES,
  error: null,
})

const OK: AddStoryResult = Object.freeze({ ok: true })

/** Human-readable text for one business failure code. */
function describe(code: string): string {
  switch (code) {
    case 'USER_STORY_INVALID_TITLE': return 'the story title is invalid'
    case 'USER_STORY_INVALID_PRIORITY': return 'the story priority is invalid'
    case 'USER_STORY_INVALID_STATUS': return 'the story status is invalid'
    default: return code
  }
}

/**
 * Root-scoped user-story object layer. The store is global (not per-session),
 * so one instance serves the whole sidebar surface for the app's lifetime.
 */
export class UserStoryController implements HostObservable<UserStoryView> {
  private view = INITIAL_VIEW
  private readonly listeners = new Set<() => void>()
  private loadPromise: Promise<void> | null = null
  private disposed = false

  /**
   * @param remote - the userStory Remote namespace (session-less).
   */
  constructor(private readonly remote: UserStoryRemote) {}

  /** Return the cached immutable view. */
  getSnapshot = (): UserStoryView => this.view

  /** Subscribe to view replacement. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Load once; concurrent callers collapse onto one in-flight read.
   * @returns resolution after the read settles.
   */
  ensure(): Promise<void> {
    if (this.view.status === 'ready') return Promise.resolve()
    return this.refresh()
  }

  /**
   * Re-read the authoritative list, collapsing concurrent callers.
   * @returns resolution after the read settles.
   */
  refresh(): Promise<void> {
    if (this.loadPromise !== null) return this.loadPromise
    this.publish({ status: 'loading', stories: this.view.stories, error: null })
    const pending = this.load()
    this.loadPromise = pending
    return pending.finally(() => { this.loadPromise = null })
  }

  /**
   * Create one story, appending the committed result to the published view.
   * @param request - validated story fields.
   * @returns the settled create result.
   */
  async create(request: CreateUserStoryRequest): Promise<AddStoryResult> {
    try {
      const carried = await this.remote.create(request)
      if (!carried.ok) {
        return { ok: false, error: { code: carried.error.code, message: carried.error.message } }
      }
      // The create reply carries only the new id, so the story is read back
      // from the refreshed list to stay the single source of truth.
      await this.refresh()
      return OK
    } catch (error) {
      return {
        ok: false,
        error: {
          code: 'transport',
          message: error instanceof Error ? error.message : 'user story create failed',
        },
      }
    }
  }

  /** Drop subscribers and refuse further work when the owning fiber unloads. */
  dispose(): void {
    this.disposed = true
    this.listeners.clear()
  }

  /** Fetch the whole shared list and publish it as the seeded view. */
  private async load(): Promise<void> {
    if (this.disposed) return
    try {
      const carried = await this.remote.list()
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- dispose() can run during the await.
      if (this.disposed) return
      if (!carried.ok) {
        this.publish({ status: 'error', stories: this.view.stories, error: carried.error.message })
        return
      }
      this.publish({ status: 'ready', stories: carried.value.stories, error: null })
    } catch (error) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- dispose() can run during the await.
      if (this.disposed) return
      const message = error instanceof Error ? error.message : 'user story list failed'
      this.publish({ status: 'error', stories: this.view.stories, error: describe(message) })
    }
  }

  /** Replace the view and contain subscriber failures at the observable boundary. */
  private publish(view: UserStoryView): void {
    this.view = Object.freeze(view)
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (error) {
        console.error('[ui-user-story] subscriber threw:', error)
      }
    }
  }
}
