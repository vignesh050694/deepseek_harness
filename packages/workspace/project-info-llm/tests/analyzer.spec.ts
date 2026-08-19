/**
 * The analyzer as the runtime drives it: what one analysis reads, when it
 * spends a model request, and what it does with the answer.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { ProjectInfoRuntime } from '@deepseek-ai/dsh-project-info'
import type { WorkspaceExecutionTarget, WorkspaceId, WorkspaceSource } from '@deepseek-ai/dsh-workspace/types'
import * as analyzerPlugin from '../src/index.ts'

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

/** The llm double: it records each request and replays a scripted answer. */
class TestLlm {
  readonly requests: GenerateOptions[] = []

  private readonly answers: string[]

  private finish: StreamChunk = { type: 'finish', reason: { kind: 'stop' } }

  constructor(answers: string[]) {
    this.answers = [...answers]
  }

  /** Replace the finish chunk every later request ends with. */
  finishWith(chunk: StreamChunk): void {
    this.finish = chunk
  }

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    const answer = this.answers.shift() ?? '{"technologies": []}'
    yield { type: 'text-delta', index: 0, text: answer }
    yield this.finish
  }
}

const roots: string[] = []
const contexts: Context[] = []
const WORKSPACE = 'ws-1' as WorkspaceId

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

/** Write a workspace the analysis will walk. */
async function seed(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-project-info-llm-'))
  roots.push(root)
  for (const [relative, content] of Object.entries(files)) {
    const target = join(root, relative)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, content)
  }
  return root
}

/** Compose the runtime, the analyzer, and the doubles the analyzer reads through. */
async function harness(files: Record<string, string>, answers: string[] = []) {
  const path = await seed(files)
  const ctx = new Context()
  contexts.push(ctx)
  const workspaces = new TestWorkspaces()
  workspaces.add(WORKSPACE, { path, title: 'Demo', source: { kind: 'local' }, executionTarget: { kind: 'local' } })
  const llm = new TestLlm(answers)
  ctx.provide('workspaceRegistry', workspaces as never)
  ctx.provide('llm', llm as never)
  await ctx.plugin(LocalFileSystem, { cwd: '/' })
  // The project-info runtime probes tool versions through the subprocess
  // seam; the analyzer never spawns, but the service it registers on needs it.
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(ProjectInfoRuntime)
  const fiber = await ctx.plugin(analyzerPlugin, { provider: 'openrouter', model: 'test-model' })
  return { ctx, path, llm, fiber, info: ctx.projectInfo }
}

/** One well-formed answer naming a single technology. */
function answerNaming(evidence: string): string {
  return JSON.stringify({
    technologies: [{ id: 'fastapi', name: 'FastAPI', category: 'backend', role: 'server-framework', evidence }],
  })
}

describe('the analysis', () => {
  it('identifies a stack the workspace root does not state', async () => {
    const { info, llm } = await harness({
      'frontend/package.json': '{"dependencies":{"react":"18.2.0"}}',
      'backend/pyproject.toml': '[project]\nname = "api"\n',
    }, [answerNaming('backend/pyproject.toml')])
    const result = await info.analyze(WORKSPACE)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.technologies.map(entry => entry.id)).toEqual(['fastapi'])
    expect(result.value.model).toBe('test-model')
    expect(result.value.sampledFiles).toBe(2)
    const request = llm.requests[0]
    expect(request?.purpose).toBe('project-info')
    expect(request?.provider).toBe('openrouter')
    const text = request?.messages[0]?.content.map(block => block.type === 'text' ? block.text : '').join('')
    expect(text).toContain('## frontend/package.json')
    expect(text).toContain('## backend/pyproject.toml')
  })

  it('spends no request on a workspace holding no manifest', async () => {
    const { info, llm } = await harness({ 'src/main.rs': 'fn main() {}\n' })
    const result = await info.analyze(WORKSPACE)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.technologies).toEqual([])
    expect(result.value.sampledFiles).toBe(0)
    expect(llm.requests.length).toBe(0)
  })

  it('reuses the answer while the manifests it came from have not moved', async () => {
    const { info, llm } = await harness(
      { 'backend/pyproject.toml': '[project]\n' },
      [answerNaming('backend/pyproject.toml')],
    )
    const first = await info.analyze(WORKSPACE)
    const again = await info.analyze(WORKSPACE)
    expect(again.ok && first.ok).toBe(true)
    if (!again.ok || !first.ok) return
    expect(again.value.technologies.map(entry => entry.id)).toEqual(['fastapi'])
    expect(llm.requests.length).toBe(1)
    // A served answer reports when the workspace was read, not when the
    // surface asked for it again.
    expect(again.value.generatedAt).toBe(first.value.generatedAt)
  })

  it('analyzes again once a manifest has changed', async () => {
    const { info, llm, path } = await harness(
      { 'backend/pyproject.toml': '[project]\n' },
      [answerNaming('backend/pyproject.toml'), answerNaming('backend/pyproject.toml')],
    )
    await info.analyze(WORKSPACE)
    await writeFile(join(path, 'backend/pyproject.toml'), '[project]\nname = "api"\n')
    await info.analyze(WORKSPACE)
    expect(llm.requests.length).toBe(2)
  })

  it('reports an answer the model could not finish as a refusal', async () => {
    const { info, llm } = await harness({ 'backend/pyproject.toml': '[project]\n' }, ['{"technologies": ['])
    llm.finishWith({ type: 'finish', reason: { kind: 'max-tokens' } })
    const result = await info.analyze(WORKSPACE)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('analyze-failed')
    expect(result.error.message).toContain('output tokens')
  })

  it('reports an answer that names a file the request never carried as an empty stack', async () => {
    const { info } = await harness(
      { 'backend/pyproject.toml': '[project]\n' },
      [answerNaming('invented/manage.py')],
    )
    const result = await info.analyze(WORKSPACE)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.technologies).toEqual([])
  })

  it('leaves the seam empty again when the plugin is disposed', async () => {
    const { info, fiber } = await harness({ 'backend/pyproject.toml': '[project]\n' })
    await fiber.dispose()
    const result = await info.analyze(WORKSPACE)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('analyzer-unavailable')
  })
})
