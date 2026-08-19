/**
 * The project-info analyzer: walks a workspace for manifests at any depth,
 * and turns them into a technology stack with one auxiliary model request.
 * It registers itself on `ctx.projectInfo`; the surface decides when to ask,
 * which is when the manifest read at the workspace root proved nothing.
 * @module @deepseek-ai/dsh-project-info-llm
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { FinishReason, GenerateOptions, Message } from '@deepseek-ai/dsh-llm'
import { deadline } from '@deepseek-ai/dsh-timeout'
// Type-only: the filesystem seam's `ctx.fs` declaration, which the walk and
// the manifest reads both go through.
import type {} from '@deepseek-ai/dsh-fs'
import type {
  ProjectAnalysisDraft,
  ProjectAnalysisRequest,
  ProjectInfoAnalyzer,
  ProjectTechnology,
} from '@deepseek-ai/dsh-project-info/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { manifestFingerprint, walkManifests } from './walk.ts'
import type { ManifestFile } from './walk.ts'
import { ANALYZER_SYSTEM_PROMPT, buildAnalyzerInput, parseAnalyzerAnswer } from './render.ts'
import type { AnalyzedFile } from './render.ts'

export * from './walk.ts'
export * from './render.ts'

/** Cordis plugin name. */
export const name = 'project-info-llm'
/** The analyzer registers on the project-info runtime and reads the workspace. */
export const inject = ['projectInfo', 'llm', 'fs']

/** Timeout code carried by an analysis that outran its budget. */
const ANALYZE_TIMEOUT_CODE = 'PROJECT_INFO_TIMEOUT'

/** Plugin configuration. */
export interface Config {
  /** LLM provider route for the analysis request. */
  provider: string
  /** Model on that provider. */
  model: string
  /** Directory levels below the workspace root the manifest walk descends. */
  maxDepth?: number
  /** Ceiling on manifests one walk collects. */
  maxManifests?: number
  /** Ceiling on directories one walk lists, which bounds a workspace of many shallow packages. */
  maxDirectories?: number
  /** Ceiling on bytes read from one manifest; a larger file is read truncated. */
  maxFileBytes?: number
  /**
   * UTF-8 byte budget for one request's manifest content. The default of
   * 200000 is roughly 50000 tokens at this repository's four-characters-per-token
   * estimate; the cap is enforced in bytes because no tokenizer is available
   * to the host.
   */
  maxInputBytes?: number
  /** Budget for the whole analysis, walk and model request together. */
  timeoutMs?: number
  /** Maximum output tokens for the answer. */
  maxOutputTokens?: number
}

/** Schemastery validator for {@link Config}. */
export const Config: z<Config> = z.object({
  provider: z.string().required(),
  model: z.string().required(),
  maxDepth: z.number().step(1).min(1).default(4),
  maxManifests: z.number().step(1).min(1).default(40),
  maxDirectories: z.number().step(1).min(1).default(2000),
  maxFileBytes: z.number().step(1).min(1).default(65_536),
  maxInputBytes: z.number().step(1).min(1024).default(200_000),
  timeoutMs: z.number().step(1).min(1).default(180_000),
  maxOutputTokens: z.number().step(1).min(1).default(2048),
})

/** What one analysis produced, kept against the manifests that produced it. */
interface CachedAnalysis {
  /** Identity of the manifests the answer was derived from. */
  readonly fingerprint: string
  /** The answer itself. */
  readonly draft: ProjectAnalysisDraft
}

/** Map a terminal finish reason to the error the analysis should report. */
function finishError(finish: FinishReason): Error | undefined {
  switch (finish.kind) {
    case 'stop':
      return undefined
    case 'max-tokens':
      // An answer cut mid-object cannot be parsed, so the truncation has to
      // reach the caller as the failure it is rather than as an empty stack.
      return new Error('project-info-llm: the analyzer ran out of output tokens before finishing its answer')
    case 'error':
    case 'aborted': {
      const error = new Error(finish.failure.message) as Error & { code?: string }
      error.code = finish.failure.code
      return error
    }
    case 'tool-calls':
      return new Error('project-info-llm: the analyzer requested a tool, which this call offers none of')
    default:
      return new Error(`project-info-llm: unsupported finish reason "${String((finish as { kind?: unknown }).kind)}"`)
  }
}

/**
 * Derives a workspace's stack from every manifest it holds, with one
 * auxiliary model request.
 *
 * The answer is kept in memory against the identity of the manifests it came
 * from: reopening the surface on an unchanged workspace costs nothing, and a
 * workspace whose manifests moved is analyzed again. Nothing is written to
 * disk — project info stores no result, and an answer this process derived is
 * not worth outliving it.
 */
export class LlmStackAnalyzer implements ProjectInfoAnalyzer {
  readonly id = 'project-info-llm'

  /** The last answer per workspace, with the manifest identity that produced it. */
  private readonly cache = new Map<WorkspaceId, CachedAnalysis>()

  /**
   * @param ctx - Plugin context carrying the llm and fs seams.
   * @param config - Validated plugin configuration.
   */
  constructor(
    private readonly ctx: Context,
    private readonly config: Required<Config>,
  ) {}

  async analyze(request: ProjectAnalysisRequest): Promise<ProjectAnalysisDraft> {
    using budget = deadline(request.signal, this.config.timeoutMs, ANALYZE_TIMEOUT_CODE)
    const signal = budget.signal
    const walk = await walkManifests(this.ctx, request.path, {
      maxDepth: this.config.maxDepth,
      maxFiles: this.config.maxManifests,
      maxDirectories: this.config.maxDirectories,
      signal,
    })
    const fingerprint = manifestFingerprint(walk.files)
    const cached = this.cache.get(request.workspaceId)
    if (cached?.fingerprint === fingerprint) return cached.draft
    const draft = await this.derive(request, walk.files, signal)
    this.cache.set(request.workspaceId, { fingerprint, draft })
    return draft
  }

  /** One analysis of a walked workspace, from the manifest reads to the parsed answer. */
  private async derive(
    request: ProjectAnalysisRequest,
    manifests: readonly ManifestFile[],
    signal: AbortSignal,
  ): Promise<ProjectAnalysisDraft> {
    const files = await this.readFiles(request.path, manifests, signal)
    // A workspace holding no manifest at all has nothing for a model to read,
    // and asking anyway would spend a request to be told so.
    if (files.length === 0) return this.draft([], 0)
    const input = buildAnalyzerInput({
      workspacePath: request.path,
      files,
      maxInputBytes: this.config.maxInputBytes,
    })
    const answer = await this.request(input.text, signal)
    return this.draft(parseAnalyzerAnswer(answer, new Set(input.paths)), input.paths.length)
  }

  /**
   * One finished answer, stamped with the instant it was derived. The stamp
   * is taken here rather than by the runtime so that a cached answer, served
   * later, still reports when the workspace was actually read.
   */
  private draft(technologies: readonly ProjectTechnology[], sampledFiles: number): ProjectAnalysisDraft {
    return { technologies, sampledFiles, model: this.config.model, generatedAt: new Date().toISOString() }
  }

  /** Read the walked manifests, skipping those the filesystem provider refuses. */
  private async readFiles(
    root: string,
    manifests: readonly ManifestFile[],
    signal: AbortSignal,
  ): Promise<AnalyzedFile[]> {
    const decoder = new TextDecoder()
    const files: AnalyzedFile[] = []
    for (const manifest of manifests) {
      signal.throwIfAborted()
      try {
        const target = await this.ctx.fs.resolve(manifest.path, { cwd: root, signal })
        const bytes = await this.ctx.fs.readBytes(target, signal, this.config.maxFileBytes)
        files.push({ path: manifest.path, content: decoder.decode(bytes) })
      } catch (error) {
        if (signal.aborted) throw error
        // A vanished file, a binary one, or one the policy refuses: the
        // analysis describes what it could read.
        continue
      }
    }
    return files
  }

  /** Run the one auxiliary model request that produces the answer. */
  private async request(text: string, signal: AbortSignal): Promise<string> {
    const messages: Message[] = [createUserMessage({
      content: [{ type: 'text', text }],
      source: { kind: 'plugin', plugin: 'dsh-project-info-llm' },
    })]
    const options: GenerateOptions = {
      provider: this.config.provider,
      model: this.config.model,
      messages,
      system: ANALYZER_SYSTEM_PROMPT,
      maxTokens: this.config.maxOutputTokens,
      purpose: 'project-info',
      signal,
    }
    let answer = ''
    let finish: FinishReason | undefined
    for await (const chunk of this.ctx.llm.stream(options)) {
      signal.throwIfAborted()
      if (chunk.type === 'text-delta') answer += chunk.text
      else if (chunk.type === 'finish') finish = chunk.reason
    }
    if (finish === undefined) throw new Error('project-info-llm: the analyzer stream ended without finishing')
    const terminal = finishError(finish)
    if (terminal !== undefined) throw terminal
    return answer
  }
}

/**
 * Register the analyzer on the project-info runtime.
 * @param ctx - Plugin context (must inject `projectInfo`, `llm`, `fs`).
 * @param config - Validated plugin configuration.
 */
export function apply(ctx: Context, config: Config): void {
  const analyzer = new LlmStackAnalyzer(ctx, config as Required<Config>)
  ctx.effect(() => ctx.projectInfo.registerAnalyzer(analyzer), 'project-info-llm.registerAnalyzer')
}
