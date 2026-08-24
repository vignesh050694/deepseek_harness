/**
 * Controller managing project data fetching, caching, and mutations.
 * @module @deepseek-ai/dsh-client-ui-projects/controller
 */

import type { CreateProjectRequest, Project } from '@deepseek-ai/dsh-project-management/client'
import type { AddProjectResult, ProjectRemote, RemoveProjectResult } from './slots.ts'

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
      return { ok: false, error: { code: res.error.code ?? 'ERROR', message: res.error.message } }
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
      return { ok: false, error: { code: res.error.code ?? 'ERROR', message: res.error.message } }
    } catch (err) {
      return { ok: false, error: { code: 'RPC_ERROR', message: err instanceof Error ? err.message : String(err) } }
    }
  }

  dispose(): void {
    this.listeners.clear()
  }
}
