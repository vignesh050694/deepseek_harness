import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import type { WorkspaceExecutionTarget, WorkspaceId, WorkspaceSource } from '@deepseek-ai/dsh-workspace/types'
import { ProjectInfoRuntime } from '../src/index.ts'

/** One registered workspace, as much of it as the runtime reads. */
interface TestWorkspace {
  path: string
  title: string
  source: WorkspaceSource
  executionTarget: WorkspaceExecutionTarget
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

const roots: string[] = []
const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

/** Write a workspace whose manifests the read will find. */
async function seedWorkspace(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-project-info-'))
  roots.push(root)
  for (const [relative, content] of Object.entries(files)) {
    const target = join(root, relative)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, content)
  }
  return root
}

/** Compose the runtime over the real local filesystem and subprocess providers. */
async function harness(config: {
  probeEnvironment?: boolean
  maxFileBytes?: number
  probeTimeoutMs?: number
} = {}): Promise<{
  ctx: Context
  workspaces: TestWorkspaces
  info: ProjectInfoRuntime
}> {
  const ctx = new Context()
  contexts.push(ctx)
  const workspaces = new TestWorkspaces()
  ctx.provide('workspaceRegistry', workspaces as never)
  await ctx.plugin(LocalFileSystem, { cwd: '/' })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(ProjectInfoRuntime, config)
  return { ctx, workspaces, info: ctx.projectInfo }
}

/** Register one workspace and describe it. */
async function describeWorkspace(
  files: Record<string, string>,
  workspace: Partial<TestWorkspace> = {},
  config: { probeEnvironment?: boolean } = {},
) {
  const path = await seedWorkspace(files)
  const { workspaces, info } = await harness(config)
  const id = 'ws-1' as WorkspaceId
  workspaces.add(id, {
    path,
    title: 'Demo',
    source: { kind: 'local' },
    executionTarget: { kind: 'local' },
    ...workspace,
  })
  return { path, result: await info.describe(id) }
}

describe('describing a workspace', () => {
  it('reports the stack, the requirements and the setup its files prove', async () => {
    const { path, result } = await describeWorkspace({
      'package.json': JSON.stringify({
        name: 'demo',
        engines: { node: '>=18.0.0' },
        scripts: { dev: 'vite', test: 'vitest run' },
        dependencies: { react: '^18.2.0', express: '^4.19.2' },
        devDependencies: { typescript: '^5.4.5', vite: '^5.2.0' },
      }),
      'pnpm-lock.yaml': '',
      '.env.example': 'DATABASE_URL=\n',
      'README.md': '# Demo\n\n## Getting Started\n\nRun `pnpm dev`.\n',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const info = result.value
    expect(info.path).toBe(path)
    expect(info.title).toBe('Demo')
    expect(info.executionTarget).toStrictEqual({ kind: 'local' })
    expect(info.technologies.map(technology => technology.id))
      .toStrictEqual(['react', 'vite', 'typescript', 'node', 'express', 'pnpm'])
    expect(info.technologies.find(technology => technology.id === 'react')?.version).toBe('18.2.0')
    expect(info.prerequisites).toStrictEqual([expect.objectContaining({
      id: 'node',
      name: 'Node.js',
      constraint: '>=18.0.0',
      evidence: 'package.json',
    })])
    expect(info.setup.source).toStrictEqual({ kind: 'readme', path: 'README.md', heading: 'Getting Started' })
    expect(info.setup.quickStart).toContain('pnpm install')
    expect(info.setup.quickStart).toContain('cp .env.example .env')
    expect(info.setup.quickStart).toContain('pnpm run dev')
  })

  it('probes the machine this workspace runs on', async () => {
    // The suite runs on Node, so the probe has a real answer to find and the
    // comparison against a range this Node satisfies must come out satisfied.
    const { result } = await describeWorkspace({
      'package.json': JSON.stringify({ engines: { node: '>=18.0.0' } }),
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const node = result.value.prerequisites[0]
    expect(node?.detectedVersion).toMatch(/^\d+\.\d+\.\d+$/)
    expect(node?.status).toBe('satisfied')
  })

  it('reports a mismatch against a constraint this machine cannot meet', async () => {
    const { result } = await describeWorkspace({
      'package.json': JSON.stringify({ engines: { node: '<1.0.0' } }),
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.prerequisites[0]?.status).toBe('mismatch')
  })

  it('reports a required tool the machine does not have as missing', async () => {
    // No `.python-version` on this machine's PATH would name an interpreter
    // this test controls, so the requirement is stated with a constraint no
    // interpreter satisfies and the probe result is what is asserted.
    const { result } = await describeWorkspace({ 'go.mod': 'module demo\n\ngo 99.0\n' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const go = result.value.prerequisites[0]
    expect(go?.id).toBe('go')
    expect(['missing', 'mismatch']).toContain(go?.status)
  })

  it('never probes for a workspace whose commands run in a sandbox', async () => {
    const { result } = await describeWorkspace(
      { 'package.json': JSON.stringify({ engines: { node: '>=18.0.0' } }) },
      { executionTarget: { kind: 'sandbox', sandboxId: 'host-1' as never, sandboxName: 'build-box' } },
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // Reporting this host's Node version for a workspace that runs elsewhere
    // would describe the wrong computer.
    expect(result.value.prerequisites[0]).toStrictEqual({
      id: 'node',
      name: 'Node.js',
      constraint: '>=18.0.0',
      evidence: 'package.json',
      status: 'unchecked',
    })
    expect(result.value.executionTarget).toMatchObject({ kind: 'sandbox', sandboxName: 'build-box' })
  })

  it('leaves every requirement unchecked when probing is turned off', async () => {
    const { result } = await describeWorkspace(
      { 'package.json': JSON.stringify({ engines: { node: '>=18.0.0' } }) },
      {},
      { probeEnvironment: false },
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.prerequisites[0]?.status).toBe('unchecked')
    expect(result.value.prerequisites[0]?.detectedVersion).toBeUndefined()
  })

  it('carries the repository a provisioned working copy came from into the clone step', async () => {
    const { result } = await describeWorkspace({ 'package.json': '{}' }, {
      source: {
        kind: 'github',
        fullName: 'acme/demo',
        remoteUrl: 'https://github.com/acme/demo.git',
        defaultBranch: 'main',
      },
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.repositoryUrl).toBe('https://github.com/acme/demo.git')
    expect(result.value.setup.steps.find(step => step.id === 'clone')?.commands)
      .toStrictEqual(['git clone https://github.com/acme/demo.git', 'cd demo'])
  })

  it('describes an empty workspace as one with nothing detected', async () => {
    const { result } = await describeWorkspace({})
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.technologies).toStrictEqual([])
    expect(result.value.prerequisites).toStrictEqual([])
    expect(result.value.setup.source).toStrictEqual({ kind: 'derived' })
    expect(result.value.setup.quickStart).toContain('cd ')
  })

  it('stamps every read with the instant it was produced', async () => {
    const { result } = await describeWorkspace({ 'package.json': '{}' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(Number.isNaN(new Date(result.value.generatedAt).getTime())).toBe(false)
  })

  it('refuses a workspace the registry does not know', async () => {
    const { info } = await harness()
    const result = await info.describe('missing' as WorkspaceId)
    expect(result).toStrictEqual({
      ok: false,
      error: { code: 'workspace-not-found', message: "project-info: no workspace 'missing'" },
    })
  })

  it('refuses a read whose caller cancelled it', async () => {
    const path = await seedWorkspace({ 'package.json': '{}' })
    const { workspaces, info } = await harness()
    const id = 'ws-1' as WorkspaceId
    workspaces.add(id, { path, title: 'Demo', source: { kind: 'local' }, executionTarget: { kind: 'local' } })
    const controller = new AbortController()
    controller.abort()
    const result = await info.describe(id, controller.signal)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('read-failed')
  })

  it('reports a cancellation reason that is not an Error as its own text', async () => {
    const path = await seedWorkspace({ 'package.json': '{}' })
    const { workspaces, info } = await harness()
    const id = 'ws-1' as WorkspaceId
    workspaces.add(id, { path, title: 'Demo', source: { kind: 'local' }, executionTarget: { kind: 'local' } })
    const controller = new AbortController()
    controller.abort('the caller gave up')
    const result = await info.describe(id, controller.signal)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.message).toContain('the caller gave up')
  })

  it('takes the ceilings and the probe switch from configuration', async () => {
    const path = await seedWorkspace({
      'package.json': JSON.stringify({ engines: { node: '>=18.0.0' } }),
      'README.md': '# Demo\n\n## Getting Started\n\nabcdefghij\n',
    })
    const { workspaces, info } = await harness({
      maxFileBytes: 1024,
      probeTimeoutMs: 5000,
      probeEnvironment: true,
    })
    const id = 'ws-1' as WorkspaceId
    workspaces.add(id, { path, title: 'Demo', source: { kind: 'local' }, executionTarget: { kind: 'local' } })
    const result = await info.describe(id)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.prerequisites[0]?.status).toBe('satisfied')
  })

  it('answers the browser Remote with the same result', async () => {
    const path = await seedWorkspace({ 'package.json': JSON.stringify({ dependencies: { react: '18.2.0' } }) })
    const { workspaces, info } = await harness()
    const id = 'ws-1' as WorkspaceId
    workspaces.add(id, { path, title: 'Demo', source: { kind: 'local' }, executionTarget: { kind: 'local' } })
    const result = await info.read(id)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.technologies.map(technology => technology.id)).toContain('react')
  })
})

describe('registry lifetime', () => {
  it('removes the service when the fiber is disposed', async () => {
    const ctx = new Context()
    ctx.provide('workspaceRegistry', new TestWorkspaces() as never)
    await ctx.plugin(LocalFileSystem, { cwd: '/' })
    await ctx.plugin(LocalSubprocessRuntime)
    const fiber = await ctx.plugin(ProjectInfoRuntime)
    expect(ctx.get('projectInfo')).toBeDefined()
    await fiber.dispose()
    expect(ctx.get('projectInfo')).toBeUndefined()
    await ctx.fiber.dispose()
  })
})
