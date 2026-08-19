/**
 * Project memory: one durable Markdown digest per workspace, refreshed on
 * demand or on a schedule, and injected into sessions by a separate consumer.
 * This package is the Service Definition — it owns the digest, its storage,
 * and the refresh lifecycle; a summarizer provider produces the text.
 * @module @deepseek-ai/dsh-project-memory
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
// The id arrives from the type subpath: Typert requires every Remote boundary
// type to resolve through a public non-root subpath, and the root entry is a
// value module. The bare root edge stays for the `ctx.workspaceRegistry` merge.
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type {} from '@deepseek-ai/dsh-workspace'
import { projectMemoryDomainSpec } from './spec.ts'
import type { ProjectMemoryRecord } from './spec.ts'
import type {
  ProjectMemoryDigest,
  ProjectMemoryFailure,
  ProjectMemoryProvider,
  ProjectMemoryReadResult,
  ProjectMemoryRefreshReason,
  ProjectMemoryRefreshResult,
  ProjectMemoryRequest,
  ProjectMemorySaveResult,
} from './types.ts'

export type * from './types.ts'
export { projectMemoryDomainSpec, projectMemoryRecord, projectMemoryStatusSchema } from './spec.ts'
export type { ProjectMemoryRecord } from './spec.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    projectMemory: ProjectMemoryRuntime
  }

  interface Events {
    /**
     * One workspace's project memory changed durably. Fires after the write
     * resolves, including the checked-only update a skipped regeneration
     * makes, so a surface can move its "as of" stamp without re-reading.
     * A listener that throws propagates to the refresh caller after the write
     * has already committed.
     * @param payload.workspaceId - workspace whose digest changed.
     * @param payload.digest - the digest now in force.
     * @param payload.regenerated - whether the summarizer ran.
     * @param payload.reason - why the refresh that committed this ran.
     * @mode emit
     * @dshScopeScan unsupported
     */
    'project-memory/changed'(payload: {
      workspaceId: WorkspaceId
      digest: ProjectMemoryDigest
      regenerated: boolean
      reason: ProjectMemoryRefreshReason
    }): void
  }
}

/** Build a frozen refusal branch. */
function failed(code: ProjectMemoryFailure['code'], message: string): { ok: false; error: ProjectMemoryFailure } {
  return Object.freeze({ ok: false as const, error: Object.freeze({ code, message }) })
}

/** Copy and freeze one digest before it crosses the service boundary. */
function snapshot(workspaceId: WorkspaceId, record: ProjectMemoryRecord): ProjectMemoryDigest {
  return Object.freeze({
    workspaceId,
    digest: record.digest,
    status: record.status,
    generatedAt: record.generatedAt,
    checkedAt: record.checkedAt,
    scanFingerprint: record.scanFingerprint,
    sampledFiles: record.sampledFiles,
    totalFiles: record.totalFiles,
    source: record.source,
  })
}

/**
 * The project-memory runtime. It owns the durable digests and serializes
 * refreshes per workspace; producing the text belongs to the registered
 * summarizer provider.
 */
export class ProjectMemoryRuntime extends TypertRemoteService {
  static inject = ['storageDomain', 'workspaceRegistry']

  private table?: KvTable<WorkspaceId, ProjectMemoryRecord>
  private provider: ProjectMemoryProvider | undefined
  /** In-flight refresh per workspace; a second caller joins rather than starting another. */
  private readonly inFlight = new Map<WorkspaceId, Promise<ProjectMemoryRefreshResult>>()
  private admissionOpen = true

  /**
   * @param ctx - Host context carrying the storage-domain form and the workspace registry.
   */
  constructor(ctx: Context) {
    super(ctx, 'projectMemory')
  }

  /** Open and own the project-memory domain. */
  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(projectMemoryDomainSpec)
    this.ctx.effect(() => async () => {
      this.admissionOpen = false
      await Promise.allSettled(this.inFlight.values())
      await domain.close()
    }, 'project-memory.domainClose')
    this.table = domain.table('digests')
  }

  /**
   * Register the composition's summarizer. One provider serves a
   * composition: two digests for one workspace have no defined precedence,
   * so a second registration throws rather than shadowing the first.
   * @param provider - The summarizer to install.
   * @returns the disposer that unregisters it.
   */
  registerProvider(provider: ProjectMemoryProvider): () => void {
    if (this.provider !== undefined) {
      throw new Error(
        `project-memory: provider '${this.provider.id}' is already registered; '${provider.id}' cannot replace it`,
      )
    }
    const dispose = this.ctx.effect(() => {
      this.provider = provider
      return () => {
        if (this.provider === provider) this.provider = undefined
      }
    }, 'project-memory.registerProvider()')
    return () => void dispose()
  }

  /**
   * Read one workspace's stored digest, synchronously from memory.
   * @param workspaceId - Workspace to read.
   * @returns the digest, or `undefined` when none has been generated.
   */
  get(workspaceId: WorkspaceId): ProjectMemoryDigest | undefined {
    const record = this.requireTable().get(workspaceId)
    return record === undefined ? undefined : snapshot(workspaceId, record)
  }

  /**
   * Bring one workspace's digest up to date. A scan identity equal to the
   * stored one moves `checkedAt` and returns without calling the summarizer,
   * which is what keeps a scheduled sweep over untouched workspaces cheap.
   * A generation failure leaves any stored digest in place.
   * @param workspaceId - Workspace to refresh.
   * @param options - Why the refresh was requested, and cancellation.
   * @returns the digest now in force, or an explicit refusal.
   */
  refresh(
    workspaceId: WorkspaceId,
    options: { reason: ProjectMemoryRefreshReason; signal?: AbortSignal } = { reason: 'manual' },
  ): Promise<ProjectMemoryRefreshResult> {
    const joined = this.inFlight.get(workspaceId)
    if (joined !== undefined) return joined
    if (!this.admissionOpen) {
      return Promise.resolve(failed('generate-failed', 'project-memory: the runtime is shutting down'))
    }
    // Clear the slot inside the operation, not on a continuation chained to
    // it: a detached `.finally` runs after an awaiting caller resumes, so the
    // next refresh would join a run that had already settled and receive its
    // stale result instead of scanning again.
    const running = (async () => {
      try {
        return await this.runRefresh(workspaceId, options)
      } finally {
        this.inFlight.delete(workspaceId)
      }
    })()
    this.inFlight.set(workspaceId, running)
    return running
  }

  private async runRefresh(
    workspaceId: WorkspaceId,
    options: { reason: ProjectMemoryRefreshReason; signal?: AbortSignal },
  ): Promise<ProjectMemoryRefreshResult> {
    const workspace = this.ctx.workspaceRegistry.get(workspaceId)
    if (workspace === undefined) {
      return failed('workspace-not-found', `project-memory: no workspace '${workspaceId}'`)
    }
    const provider = this.provider
    if (provider === undefined) {
      return failed('provider-unavailable', 'project-memory: no summarizer provider is composed')
    }
    const controller = new AbortController()
    const abort = (): void => { controller.abort(options.signal?.reason) }
    options.signal?.addEventListener('abort', abort, { once: true })
    const request: ProjectMemoryRequest = {
      workspaceId,
      path: workspace.path,
      reason: options.reason,
      signal: controller.signal,
    }
    // A hand-written digest is not the summarizer's to replace. Checked
    // before the scan so an edited workspace costs a sweep nothing, and again
    // at the commit point below, where a save may have landed while the
    // summarizer ran. `manual` is the person asking for exactly this
    // replacement, so it passes both checks.
    const held = this.userHeld(workspaceId, options.reason)
    if (held !== undefined) {
      return Object.freeze({
        ok: true as const,
        value: Object.freeze({ digest: snapshot(workspaceId, held), regenerated: false }),
      })
    }
    let committed: { record: ProjectMemoryRecord; regenerated: boolean }
    // Only the scan, the summarizer, and the durable write are guarded here.
    // Announcing the result is deliberately outside: a listener that throws is
    // a defect in that listener, and reporting it as a failed generation would
    // both hide it and contradict the digest this call just made durable.
    try {
      const scan = await provider.scan(request)
      const table = this.requireTable()
      const stored = table.get(workspaceId)
      const now = new Date().toISOString()
      if (stored !== undefined && stored.scanFingerprint === scan.value) {
        const checked: ProjectMemoryRecord = { ...stored, checkedAt: now }
        await table.put(workspaceId, checked)
        committed = { record: checked, regenerated: false }
      } else {
        const draft = await provider.generate(request, scan)
        const saved = this.userHeld(workspaceId, options.reason)
        if (saved !== undefined) {
          return Object.freeze({
            ok: true as const,
            value: Object.freeze({ digest: snapshot(workspaceId, saved), regenerated: false }),
          })
        }
        const record: ProjectMemoryRecord = {
          digest: draft.digest,
          status: draft.status,
          generatedAt: now,
          checkedAt: now,
          scanFingerprint: scan.value,
          sampledFiles: draft.sampledFiles,
          totalFiles: scan.totalFiles,
          source: 'generated',
        }
        await table.put(workspaceId, record)
        committed = { record, regenerated: true }
      }
    } catch (error) {
      return failed(
        'generate-failed',
        `project-memory: refreshing workspace '${workspaceId}' failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    } finally {
      options.signal?.removeEventListener('abort', abort)
    }
    return this.commit(workspaceId, committed.record, committed.regenerated, options.reason)
  }

  /** Announce a committed write and project its accepted result. */
  private commit(
    workspaceId: WorkspaceId,
    record: ProjectMemoryRecord,
    regenerated: boolean,
    reason: ProjectMemoryRefreshReason,
  ): ProjectMemoryRefreshResult {
    const digest = snapshot(workspaceId, record)
    this.ctx.emit('project-memory/changed', { workspaceId, digest, regenerated, reason })
    return Object.freeze({ ok: true as const, value: Object.freeze({ digest, regenerated }) })
  }

  /**
   * Read one workspace's digest for a browser client.
   * @param workspaceId - Workspace to read.
   * @returns the stored digest, `null` when none exists, or a refusal.
   */
  @Remote('read')
  read(workspaceId: WorkspaceId): Promise<ProjectMemoryReadResult> {
    if (this.ctx.workspaceRegistry.get(workspaceId) === undefined) {
      return Promise.resolve(failed('workspace-not-found', `project-memory: no workspace '${workspaceId}'`))
    }
    return Promise.resolve(Object.freeze({ ok: true as const, value: this.get(workspaceId) ?? null }))
  }

  /**
   * Regenerate one workspace's digest at a person's request.
   * @param workspaceId - Workspace to refresh.
   * @returns the digest now in force, or an explicit refusal.
   */
  @Remote('refresh')
  refreshRemote(workspaceId: WorkspaceId): Promise<ProjectMemoryRefreshResult> {
    return this.refresh(workspaceId, { reason: 'manual' })
  }

  /**
   * The stored record when it is a person's text that this refresh must not
   * replace: `manual` is an explicit request to regenerate, so it never holds.
   */
  private userHeld(
    workspaceId: WorkspaceId,
    reason: ProjectMemoryRefreshReason,
  ): ProjectMemoryRecord | undefined {
    if (reason === 'manual') return undefined
    const stored = this.requireTable().get(workspaceId)
    return stored?.source === 'user' ? stored : undefined
  }

  /**
   * Replace one workspace's digest with text a person wrote. The stored scan
   * fingerprint and file counts are carried forward — they describe the
   * workspace content, which an edit to the prose does not change — and the
   * record is marked `user`, so a scheduled sweep leaves it alone.
   * @param workspaceId - Workspace whose digest is being replaced.
   * @param digest - The Markdown text to store.
   * @returns the digest now in force, or an explicit refusal.
   */
  @Remote('save')
  async save(workspaceId: WorkspaceId, digest: string): Promise<ProjectMemorySaveResult> {
    if (this.ctx.workspaceRegistry.get(workspaceId) === undefined) {
      return failed('workspace-not-found', `project-memory: no workspace '${workspaceId}'`)
    }
    if (!this.admissionOpen) {
      return failed('generate-failed', 'project-memory: the runtime is shutting down')
    }
    // Await a refresh already running for this workspace so its write lands
    // first and this save is what survives; the commit-point re-check inside
    // runRefresh covers the reverse order.
    await this.inFlight.get(workspaceId)?.catch(() => undefined)
    const table = this.requireTable()
    const stored = table.get(workspaceId)
    const now = new Date().toISOString()
    const record: ProjectMemoryRecord = {
      digest,
      // Blank text is the `empty` answer rather than a missing digest, which
      // is how a person clears the memory without deleting the record.
      status: digest.trim() === '' ? 'empty' : 'ok',
      generatedAt: now,
      checkedAt: stored?.checkedAt ?? now,
      scanFingerprint: stored?.scanFingerprint ?? '',
      sampledFiles: stored?.sampledFiles ?? 0,
      totalFiles: stored?.totalFiles ?? 0,
      source: 'user',
    }
    await table.put(workspaceId, record)
    const value = snapshot(workspaceId, record)
    this.ctx.emit('project-memory/changed', {
      workspaceId, digest: value, regenerated: false, reason: 'manual',
    })
    return Object.freeze({ ok: true as const, value })
  }

  private requireTable(): KvTable<WorkspaceId, ProjectMemoryRecord> {
    if (this.table === undefined) {
      throw new Error('project-memory: the digest domain is not open yet')
    }
    return this.table
  }
}

export default ProjectMemoryRuntime
