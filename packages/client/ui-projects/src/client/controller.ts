/**
 * Controller managing project and story data fetching, caching, and mutations.
 * @module @deepseek-ai/dsh-client-ui-projects/controller
 */

import type {
  CreateProjectRequest, CreateStoryRequest, DeleteStoryRequest,
  Project, UpdateStoryStatusRequest,
} from '@deepseek-ai/dsh-project-management/client'
import type {
  AddProjectResult, AddStoryResult, ProjectRemote, RemoveProjectResult,
  RemoveStoryResult, UpdateStoryResult,
} from './slots.ts'

export interface ProjectView {
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  readonly projects: readonly Project[]
  readonly error?: string
}

export class ProjectController {
  private state: ProjectView = { status: 'idle', projects: [] }
  private listeners = new Set<() => void>()
  private inFlight: Promise<void> | undefined

  constructor(private readonly remote?: ProjectRemote) {}

  getSnapshot = (): ProjectView => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private emit(): void {
    for (const fn of this.listeners) fn()
  }

  async ensure(): Promise<void> {
    if (this.state.status === 'ready' || this.state.status === 'loading') return
    if (this.inFlight !== undefined) return this.inFlight

    this.state = { ...this.state, status: 'loading' }
    this.emit()

    this.inFlight = (async () => {
      try {
        if (this.remote === undefined) {
          this.state = { status: 'ready', projects: [] }
          this.emit()
          return
        }
        const res = await this.remote.list()
        if (!res.ok) {
          this.state = { status: 'error', projects: [], error: res.error.message }
        } else {
          this.state = { status: 'ready', projects: res.value.projects }
        }
      } catch (err) {
        this.state = { status: 'error', projects: [], error: err instanceof Error ? err.message : String(err) }
      } finally {
        this.inFlight = undefined
        this.emit()
      }
    })()

    return this.inFlight
  }

  /**
   * Re-read the project list, whatever state it is already in.
   *
   * Distinct from {@link ensure}, which loads once and returns early when the
   * list is already `ready`. Every mutation this controller performs itself
   * folds its own result into the state, so only a change made through ANOTHER
   * service needs this — creating stories from a specification bundle is one:
   * the rows land host-side and this controller would otherwise keep drawing a
   * board that no longer matches the database.
   *
   * @returns after the read settles.
   */
  async reload(): Promise<void> {
    if (this.remote === undefined) return
    if (this.inFlight !== undefined) {
      await this.inFlight
      return
    }
    this.inFlight = (async () => {
      try {
        const res = await this.remote?.list()
        if (res?.ok === true) this.state = { status: 'ready', projects: res.value.projects }
      } catch {
        // A refresh that fails leaves the last good listing on screen: the
        // board a person is looking at is still the one they acted on, and
        // blanking it would lose more than the stale row costs. Nothing else
        // can reach this catch — `list` is the only call in the try.
      } finally {
        this.inFlight = undefined
        this.emit()
      }
    })()
    await this.inFlight
  }

  async create(request: CreateProjectRequest): Promise<AddProjectResult> {
    if (this.remote === undefined) {
      return { ok: false, error: { code: 'NO_REMOTE', message: 'Projects remote service is unavailable' } }
    }
    try {
      const res = await this.remote.create(request)
      if (res.ok) {
        this.state = {
          ...this.state,
          status: 'ready',
          projects: [...this.state.projects, res.value.project],
        }
        this.emit()
        return { ok: true, value: res.value }
      }
      return { ok: false, error: { code: res.error.code, message: res.error.message } }
    } catch (err) {
      return { ok: false, error: { code: 'RPC_ERROR', message: err instanceof Error ? err.message : String(err) } }
    }
  }

  async delete(id: string): Promise<RemoveProjectResult> {
    if (this.remote === undefined) {
      return { ok: false, error: { code: 'NO_REMOTE', message: 'Projects remote service is unavailable' } }
    }
    try {
      const res = await this.remote.delete({ id })
      if (res.ok) {
        this.state = {
          ...this.state,
          projects: this.state.projects.filter(p => p.id !== id),
        }
        this.emit()
        return { ok: true }
      }
      return { ok: false, error: { code: res.error.code, message: res.error.message } }
    } catch (err) {
      return { ok: false, error: { code: 'RPC_ERROR', message: err instanceof Error ? err.message : String(err) } }
    }
  }

  async createStory(request: CreateStoryRequest): Promise<AddStoryResult> {
    if (this.remote === undefined) {
      return { ok: false, error: { code: 'NO_REMOTE', message: 'Projects remote service is unavailable' } }
    }
    try {
      const res = await this.remote.createStory(request)
      if (res.ok) {
        this.state = {
          ...this.state,
          projects: this.state.projects.map((p) => {
            if (p.id !== request.projectId) return p
            return {
              ...p,
              stories: [...(p.stories ?? []), res.value.story],
            }
          }),
        }
        this.emit()
        return { ok: true, value: res.value }
      }
      return { ok: false, error: { code: res.error.code, message: res.error.message } }
    } catch (err) {
      return { ok: false, error: { code: 'RPC_ERROR', message: err instanceof Error ? err.message : String(err) } }
    }
  }

  async updateStoryStatus(request: UpdateStoryStatusRequest): Promise<UpdateStoryResult> {
    if (this.remote === undefined) {
      return { ok: false, error: { code: 'NO_REMOTE', message: 'Projects remote service is unavailable' } }
    }
    try {
      const res = await this.remote.updateStoryStatus(request)
      if (res.ok) {
        this.state = {
          ...this.state,
          projects: this.state.projects.map((p) => {
            if (p.id !== request.projectId) return p
            return {
              ...p,
              stories: (p.stories ?? []).map(s => s.id === request.storyId ? { ...s, status: request.status } : s),
            }
          }),
        }
        this.emit()
        return { ok: true }
      }
      return { ok: false, error: { code: res.error.code, message: res.error.message } }
    } catch (err) {
      return { ok: false, error: { code: 'RPC_ERROR', message: err instanceof Error ? err.message : String(err) } }
    }
  }

  async deleteStory(request: DeleteStoryRequest): Promise<RemoveStoryResult> {
    if (this.remote === undefined) {
      return { ok: false, error: { code: 'NO_REMOTE', message: 'Projects remote service is unavailable' } }
    }
    try {
      const res = await this.remote.deleteStory(request)
      if (res.ok) {
        this.state = {
          ...this.state,
          projects: this.state.projects.map((p) => {
            if (p.id !== request.projectId) return p
            return {
              ...p,
              stories: (p.stories ?? []).filter(s => s.id !== request.storyId),
            }
          }),
        }
        this.emit()
        return { ok: true }
      }
      return { ok: false, error: { code: res.error.code, message: res.error.message } }
    } catch (err) {
      return { ok: false, error: { code: 'RPC_ERROR', message: err instanceof Error ? err.message : String(err) } }
    }
  }

  dispose(): void {
    this.listeners.clear()
  }
}
