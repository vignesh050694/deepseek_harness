/**
 * Shared composition for the project-memory suites: the real storage hub,
 * JSON backend and domain form, with a workspace-registry double supplying
 * the one fact the runtime reads from it (a registered workspace's path).
 * @module
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import { ProjectMemoryRuntime } from '../src/index.ts'
import type {
  ProjectMemoryDraft,
  ProjectMemoryProvider,
  ProjectMemoryRequest,
  ProjectMemoryScan,
} from '../src/types.ts'

/** Registered workspaces the runtime can resolve, keyed by id. */
export class TestWorkspaces {
  private readonly paths = new Map<string, string>()

  add(id: WorkspaceId, path: string): void {
    this.paths.set(id, path)
  }

  get(id: WorkspaceId): { path: string } | undefined {
    const path = this.paths.get(id)
    return path === undefined ? undefined : { path }
  }
}

/** A summarizer whose scan identity and output each test drives directly. */
export class TestProvider implements ProjectMemoryProvider {
  readonly id = 'test-provider'
  /** Scan identities returned in order; the last one repeats once exhausted. */
  scans: ProjectMemoryScan[] = [{ value: 'scan-1', totalFiles: 3 }]
  draft: ProjectMemoryDraft = { digest: '# Project', status: 'ok', sampledFiles: 3 }
  scanCalls = 0
  generateCalls = 0
  /** Awaited inside `scan`, so a test can hold a refresh open. */
  gate: Promise<void> | undefined
  scanError: Error | undefined
  generateError: Error | undefined

  async scan(_request: ProjectMemoryRequest): Promise<ProjectMemoryScan> {
    this.scanCalls += 1
    await this.gate
    if (this.scanError !== undefined) throw this.scanError
    return this.scans[Math.min(this.scanCalls - 1, this.scans.length - 1)] as ProjectMemoryScan
  }

  generate(_request: ProjectMemoryRequest, _scan: ProjectMemoryScan): Promise<ProjectMemoryDraft> {
    this.generateCalls += 1
    if (this.generateError !== undefined) return Promise.reject(this.generateError)
    return Promise.resolve(this.draft)
  }
}

export interface TestHarness {
  readonly ctx: Context
  readonly workspaces: TestWorkspaces
  readonly memory: ProjectMemoryRuntime
  dispose(): Promise<void>
}

/** Compose the runtime over the real storage hub, domain form and JSON backend. */
export async function setupHarness(): Promise<TestHarness> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-project-memory-test-'))
  const ctx = new Context()
  const workspaces = new TestWorkspaces()
  try {
    ctx.provide('workspaceRegistry', workspaces as never)
    await ctx.plugin(Storage)
    await ctx.plugin(StorageJson, { root })
    await ctx.plugin(StorageDomain, { backend: 'json' })
    await ctx.plugin(ProjectMemoryRuntime)
  } catch (error) {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
    throw error
  }
  return {
    ctx,
    workspaces,
    memory: ctx.projectMemory,
    async dispose() {
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true })
    },
  }
}
