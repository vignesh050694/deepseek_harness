/**
 * The project-memory summarizer: scans a workspace through ripgrep and the
 * filesystem seam, samples the files that describe it, and turns them into a
 * Markdown digest with one auxiliary model request.
 * @module @deepseek-ai/dsh-project-memory-llm
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { BlockAssembler, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { FinishReason, GenerateOptions, Message } from '@deepseek-ai/dsh-llm'
import { deadline } from '@deepseek-ai/dsh-timeout'
// Type-only: the filesystem seam's `ctx.fs` declaration. The scan reads
// through the seam rather than node:fs so a routed provider serves it.
import type {} from '@deepseek-ai/dsh-fs'
import type {
  ProjectMemoryDraft,
  ProjectMemoryProvider,
  ProjectMemoryRequest,
  ProjectMemoryScan,
} from '@deepseek-ai/dsh-project-memory'
import {
  SECRET_EXCLUDE_GLOBS,
  VCS_EXCLUDE_GLOBS,
  enumerateFiles,
  fingerprint,
  sampleFiles,
} from './scan.ts'
import type { ScannedFile } from './scan.ts'
import { EMPTY_DIGEST, SUMMARIZER_SYSTEM_PROMPT, buildSummarizerInput, samplingNote } from './render.ts'
import type { SourceFile } from './render.ts'
import { readCommitSubjects } from './git.ts'

export * from './scan.ts'
export * from './render.ts'
export { readCommitSubjects } from './git.ts'

/** Cordis plugin name. */
export const name = 'project-memory-llm'
/** The summarizer registers on the project-memory runtime and reads the workspace. */
export const inject = ['projectMemory', 'llm', 'fs', 'subprocess']

/** Timeout code carried by a summarization that outran its budget. */
const SUMMARIZE_TIMEOUT_CODE = 'PROJECT_MEMORY_TIMEOUT'

/** Plugin configuration. */
export interface Config {
  /** LLM provider route for the summarization request. */
  provider: string
  /** Model on that provider. */
  model: string
  /**
   * UTF-8 byte budget for one summarization request's workspace content. The
   * default is 600000, which is roughly 150000 tokens at this repository's
   * four-characters-per-token estimate; the cap is enforced in bytes because
   * no tokenizer is available to the host.
   */
  maxInputBytes?: number
  /** Ceiling on paths one enumeration lists. */
  maxFiles?: number
  /** Ceiling on files whose contents are read. */
  maxSampledFiles?: number
  /** Ceiling on bytes read from one file; larger files are read truncated. */
  maxFileBytes?: number
  /** How many recent commit subjects to include, when the workspace is a git checkout. */
  commitCount?: number
  /** Budget for the whole summarization request. */
  timeoutMs?: number
  /** Additional globs excluded from the scan, beyond the built-in secret and VCS sets. */
  excludeGlobs?: string[]
  /** Maximum output tokens for the digest. */
  maxOutputTokens?: number
}

/** Schemastery validator for {@link Config}. */
export const Config: z<Config> = z.object({
  provider: z.string().required(),
  model: z.string().required(),
  maxInputBytes: z.number().step(1).min(1024).default(600_000),
  maxFiles: z.number().step(1).min(1).default(20_000),
  maxSampledFiles: z.number().step(1).min(1).default(60),
  maxFileBytes: z.number().step(1).min(1).default(65_536),
  commitCount: z.number().step(1).min(0).default(3),
  timeoutMs: z.number().step(1).min(1).default(120_000),
  excludeGlobs: z.array(z.string()).default([]),
  maxOutputTokens: z.number().step(1).min(1).default(1024),
})

/** Map a terminal finish reason to the error the refresh should report. */
function finishError(finish: FinishReason): Error | undefined {
  switch (finish.kind) {
    case 'stop':
      return undefined
    case 'error':
    case 'aborted': {
      const error = new Error(finish.failure.message) as Error & { code?: string }
      error.code = finish.failure.code
      return error
    }
    case 'max-tokens':
      // A digest cut mid-sentence is still a usable description of the
      // project, and refusing it would leave the workspace with none.
      return undefined
    case 'tool-calls':
      return new Error('project-memory-llm: the summarizer requested a tool, which this call offers none of')
    default:
      return new Error(`project-memory-llm: unsupported finish reason "${String((finish as { kind?: unknown }).kind)}"`)
  }
}

/** The scan carried between `scan()` and `generate()` for one refresh. */
interface ScanState {
  readonly sampled: readonly string[]
  readonly totalFiles: number
}

/**
 * Scans a workspace and summarizes it with one auxiliary model request. The
 * runtime calls `scan` first and only calls `generate` when the returned
 * identity differs from the stored one.
 */
export class LlmDigestProvider implements ProjectMemoryProvider {
  readonly id = 'project-memory-llm'

  /** Scan state keyed by the identity it produced, consumed by `generate`. */
  private readonly states = new Map<string, ScanState>()

  /**
   * @param ctx - Plugin context carrying the llm, fs and subprocess seams.
   * @param config - Validated plugin configuration.
   */
  constructor(
    private readonly ctx: Context,
    private readonly config: Required<Config>,
  ) {}

  /** Every glob excluded from enumeration, built-in sets first. */
  private get excludeGlobs(): string[] {
    return [...VCS_EXCLUDE_GLOBS, ...SECRET_EXCLUDE_GLOBS, ...this.config.excludeGlobs]
  }

  async scan(request: ProjectMemoryRequest): Promise<ProjectMemoryScan> {
    const enumeration = await enumerateFiles(
      this.ctx, request.path, this.excludeGlobs, this.config.maxFiles, request.signal,
    )
    const sampled = sampleFiles(enumeration.paths, this.config.maxSampledFiles)
    const scanned: ScannedFile[] = []
    for (const path of sampled) {
      request.signal.throwIfAborted()
      const target = await this.ctx.fs.resolve(path, { cwd: request.path, signal: request.signal })
      const info = await this.ctx.fs.stat(target, request.signal)
      // A file listed by the enumeration and gone by the stat is a workspace
      // mutating under the scan; leaving it out of the fingerprint is correct,
      // because it will not be read either.
      if (info?.type === 'file') scanned.push({ path, version: String(info.version) })
    }
    const value = fingerprint(scanned, enumeration.totalFiles)
    this.states.set(value, { sampled: scanned.map(file => file.path), totalFiles: enumeration.totalFiles })
    return { value, totalFiles: enumeration.totalFiles }
  }

  async generate(request: ProjectMemoryRequest, scan: ProjectMemoryScan): Promise<ProjectMemoryDraft> {
    const state = this.states.get(scan.value)
    this.states.delete(scan.value)
    if (state === undefined) {
      throw new Error(`project-memory-llm: no scan state for identity ${scan.value}`)
    }
    if (state.sampled.length === 0) {
      return { digest: EMPTY_DIGEST, status: 'empty', sampledFiles: 0 }
    }
    const files = await this.readFiles(request, state.sampled)
    const commits = await readCommitSubjects(this.ctx, request.path, this.config.commitCount, request.signal)
    const input = buildSummarizerInput({
      workspacePath: request.path,
      files,
      totalFiles: state.totalFiles,
      commits,
      maxInputBytes: this.config.maxInputBytes,
    })
    const digest = await this.summarize(input.text, request.signal)
    const sampledAll = input.sampledFiles === state.totalFiles
    return {
      digest: sampledAll ? digest : `${digest}\n\n${samplingNote(input.sampledFiles, state.totalFiles)}`,
      status: 'ok',
      sampledFiles: input.sampledFiles,
    }
  }

  /** Read the sampled files, skipping those the provider refuses as non-text. */
  private async readFiles(request: ProjectMemoryRequest, paths: readonly string[]): Promise<SourceFile[]> {
    const files: SourceFile[] = []
    for (const path of paths) {
      request.signal.throwIfAborted()
      const target = await this.ctx.fs.resolve(path, { cwd: request.path, signal: request.signal })
      let bytes: Uint8Array
      try {
        bytes = await this.ctx.fs.readBytes(target, request.signal, this.config.maxFileBytes)
      } catch {
        // A binary file, a vanished file, or one the policy refuses: the
        // digest describes what it could read, and one unreadable file is
        // never a reason to leave a workspace with no memory at all.
        continue
      }
      files.push({ path, content: new TextDecoder().decode(bytes) })
    }
    return files
  }

  /** Run the one auxiliary model request that produces the digest text. */
  private async summarize(text: string, signal: AbortSignal): Promise<string> {
    using callDeadline = deadline(signal, this.config.timeoutMs, SUMMARIZE_TIMEOUT_CODE)
    const messages: Message[] = [createUserMessage({
      content: [{ type: 'text', text }],
      source: { kind: 'plugin', plugin: 'dsh-project-memory-llm' },
    })]
    const options: GenerateOptions = {
      provider: this.config.provider,
      model: this.config.model,
      messages,
      system: SUMMARIZER_SYSTEM_PROMPT,
      maxTokens: this.config.maxOutputTokens,
      purpose: 'project-memory',
      signal: callDeadline.signal,
    }
    const assembler = new BlockAssembler()
    for await (const chunk of this.ctx.llm.stream(options)) {
      callDeadline.signal.throwIfAborted()
      assembler.push(chunk)
    }
    const terminal = finishError(assembler.finish)
    if (terminal !== undefined) throw terminal
    const digest = assembler.blocks()
      .filter((block): block is Extract<ReturnType<BlockAssembler['blocks']>[number], { type: 'text' }> => block.type === 'text')
      .map(block => block.text)
      .join('')
      .trim()
    if (digest.length === 0) throw new Error('project-memory-llm: the summarizer produced no text')
    return digest
  }
}

/**
 * Register the summarizer on the project-memory runtime.
 * @param ctx - Plugin context (must inject `projectMemory`, `llm`, `fs`, `subprocess`).
 * @param config - Validated plugin configuration.
 */
export function apply(ctx: Context, config: Config): void {
  const provider = new LlmDigestProvider(ctx, config as Required<Config>)
  ctx.effect(() => ctx.projectMemory.registerProvider(provider), 'project-memory-llm.registerProvider')
}
