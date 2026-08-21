/**
 * Shared composition for the project-deployment suites: the real local
 * filesystem, storage hub, JSON backend and domain form, with doubles for the
 * two facts the runtime reads from elsewhere — a registered workspace's path,
 * and a credential store that holds values.
 * @module
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { ProjectDeploymentRuntime } from '../src/index.ts'
import type { Config } from '../src/index.ts'

/** One registered workspace, as much of it as the runtime reads. */
interface TestWorkspace {
  path: string
  title: string
}

/** The registry double: the runtime resolves a workspace or does not. */
class TestWorkspaces {
  private readonly registered = new Map<string, TestWorkspace>()

  add(id: WorkspaceId, workspace: TestWorkspace): void {
    this.registered.set(id, workspace)
  }

  get(id: WorkspaceId): TestWorkspace | undefined {
    return this.registered.get(id)
  }
}

/**
 * The credential-store double: values by reference, plus the references a
 * read-only layer shadows, which is the one refusal the seam produces.
 */
class TestCredentials {
  readonly values = new Map<string, string>()
  readonly shadowed = new Set<string>()

  resolve(ref: string): Promise<{ value: string; source: string } | undefined> {
    const value = this.values.get(ref)
    return Promise.resolve(value === undefined ? undefined : { value, source: 'file' })
  }

  describe(ref: string): Promise<{ configured: boolean; source?: string; writable: boolean }> {
    const configured = this.values.has(ref)
    return Promise.resolve({
      configured,
      ...configured ? { source: this.shadowed.has(ref) ? 'env' : 'file' } : {},
      writable: !this.shadowed.has(ref),
    })
  }

  set(ref: string, value: string): Promise<void> {
    if (this.shadowed.has(ref)) return Promise.reject(new Error(`"${ref}" is supplied by a read-only source`))
    this.values.set(ref, value)
    return Promise.resolve()
  }

  unset(ref: string): Promise<void> {
    if (this.shadowed.has(ref)) return Promise.reject(new Error(`"${ref}" is supplied by a read-only source`))
    this.values.delete(ref)
    return Promise.resolve()
  }
}

/** One composed runtime and the doubles a test drives it through. */
interface TestHarness {
  readonly ctx: Context
  readonly workspaces: TestWorkspaces
  readonly credentials: TestCredentials
  readonly deployment: ProjectDeploymentRuntime
}

const roots: string[] = []
const contexts: Context[] = []

/** Tear down every context and temporary directory one test file created. */
export async function cleanup(): Promise<void> {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
}

/**
 * Write a workspace whose manifests a read will find.
 * @param files - Workspace-relative paths to content.
 * @returns the workspace directory.
 */
async function seedWorkspace(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-project-deployment-'))
  roots.push(root)
  for (const [relative, content] of Object.entries(files)) {
    const target = join(root, relative)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, content)
  }
  return root
}

/**
 * Compose the runtime over the real filesystem, storage hub and domain form.
 * @param config - Plugin configuration under test.
 * @returns the composed runtime and its doubles.
 */
async function harness(config: Config = {}): Promise<TestHarness> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-project-deployment-store-'))
  roots.push(root)
  const ctx = new Context()
  contexts.push(ctx)
  const workspaces = new TestWorkspaces()
  const credentials = new TestCredentials()
  ctx.provide('workspaceRegistry', workspaces as never)
  ctx.provide('credentials', credentials as never)
  await ctx.plugin(LocalFileSystem, { cwd: '/' })
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  await ctx.plugin(ProjectDeploymentRuntime, config)
  return { ctx, workspaces, credentials, deployment: ctx.projectDeployment }
}

/**
 * Compose one runtime over one seeded workspace, already registered.
 * @param files - Workspace-relative paths to content.
 * @param config - Plugin configuration under test.
 * @returns the harness, the workspace id, and its directory.
 */
export async function workspaceHarness(
  files: Record<string, string>,
  config: Config = {},
): Promise<TestHarness & { id: WorkspaceId; path: string }> {
  const path = await seedWorkspace(files)
  const composed = await harness(config)
  const id = 'ws-1' as WorkspaceId
  composed.workspaces.add(id, { path, title: 'Demo' })
  return { ...composed, id, path }
}
