/**
 * Project info: what one workspace is built from, and what a newcomer has to
 * run to get it working. The answer is derived on every read from the
 * workspace's own manifests — nothing is stored, because a stack that has
 * drifted from the files is worse than one read a moment later.
 * @module @deepseek-ai/dsh-project-info
 */

import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
// The id arrives from the type subpath: Typert requires every Remote boundary
// type to resolve through a public non-root subpath, and the root entry is a
// value module. The bare root edge stays for the `ctx.workspaceRegistry` merge.
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type {} from '@deepseek-ai/dsh-workspace'
// Type-only: the seams the read goes through. A routed filesystem provider is
// what lets a workspace on a remote sandbox be read at all.
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-subprocess'
import { readManifests } from './manifest.ts'
import { detectTechnologies } from './detect.ts'
import { buildSetupGuide } from './setup.ts'
import { derivePrerequisites, prerequisiteStatus } from './prerequisites.ts'
import { probeVersions } from './probe.ts'
import type {
  ProjectAnalysis,
  ProjectAnalysisFailure,
  ProjectAnalysisResult,
  ProjectInfo,
  ProjectInfoAnalyzer,
  ProjectInfoFailure,
  ProjectInfoReadResult,
  ProjectPrerequisite,
} from './types.ts'

export type * from './types.ts'
export * from './detect.ts'
export * from './setup.ts'
export * from './prerequisites.ts'
export * from './probe.ts'
export { MANIFEST_PATHS, readManifests } from './manifest.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    projectInfo: ProjectInfoRuntime
  }
}

/** Default ceiling on bytes read from one manifest. */
const DEFAULT_MAX_FILE_BYTES = 262_144

/** Default budget for one `--version` invocation. */
const DEFAULT_PROBE_TIMEOUT_MS = 3000

/** Plugin configuration. */
export interface Config {
  /**
   * Ceiling on bytes read from one manifest; a larger file is read truncated.
   * A README is the only file here that routinely runs long, and its setup
   * section is near the top.
   */
  maxFileBytes?: number
  /**
   * Budget for one `--version` invocation. A tool that has not answered
   * within it counts as absent, which is what the surface shows.
   */
  probeTimeoutMs?: number
  /**
   * Whether a read may spawn `--version` probes at all. A deployment that
   * forbids the host from starting processes turns this off and receives
   * every prerequisite `unchecked` rather than a failed read.
   */
  probeEnvironment?: boolean
}

/** Schemastery validator for {@link Config}. */
export const Config: z<Config> = z.object({
  maxFileBytes: z.number().step(1).min(1024).default(DEFAULT_MAX_FILE_BYTES),
  probeTimeoutMs: z.number().step(1).min(1).default(DEFAULT_PROBE_TIMEOUT_MS),
  probeEnvironment: z.boolean().default(true),
})

/** Build a frozen refusal branch. */
function failed(code: ProjectInfoFailure['code'], message: string): { ok: false; error: ProjectInfoFailure } {
  return Object.freeze({ ok: false as const, error: Object.freeze({ code, message }) })
}

/** Build a frozen refusal branch of an analysis. */
function analysisFailed(
  code: ProjectAnalysisFailure['code'],
  message: string,
): { ok: false; error: ProjectAnalysisFailure } {
  return Object.freeze({ ok: false as const, error: Object.freeze({ code, message }) })
}

/**
 * The project-info runtime (`ctx.projectInfo`): reads one workspace's
 * manifests and reports the stack they prove, the tools they require, and the
 * setup they imply.
 *
 * Every read is a fresh read. There is no stored result and no cache: the
 * facts live in files a person edits between one read and the next, and the
 * whole read costs a fixed handful of stats plus, on a local workspace, one
 * `--version` invocation per required tool.
 */
export class ProjectInfoRuntime extends TypertRemoteService {
  static inject = ['workspaceRegistry', 'fs', 'subprocess']

  static Config: z<Config> = Config

  private readonly maxFileBytes: number
  private readonly probeTimeoutMs: number
  private readonly probeEnvironment: boolean

  /** The composition's analyzer, absent until one registers. */
  private analyzer: ProjectInfoAnalyzer | undefined

  /** Analyses in flight, keyed by workspace, so a second caller joins the first run. */
  private readonly running = new Map<WorkspaceId, Promise<ProjectAnalysisResult>>()

  /**
   * @param ctx - Host context carrying the workspace registry and the filesystem and subprocess seams.
   * @param config - Plugin configuration, already validated by {@link Config}.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'projectInfo')
    // Every field arrives carrying its schema default; naming that once is
    // more honest than three fallbacks restating defaults already applied.
    const complete = config as Required<Config>
    this.maxFileBytes = complete.maxFileBytes
    this.probeTimeoutMs = complete.probeTimeoutMs
    this.probeEnvironment = complete.probeEnvironment
  }

  /**
   * Describe one workspace as of now.
   * @param workspaceId - Workspace to describe.
   * @param signal - Cancellation for the manifest reads and the probes.
   * @returns the info, or an explicit refusal.
   */
  async describe(workspaceId: WorkspaceId, signal?: AbortSignal): Promise<ProjectInfoReadResult> {
    const workspace = this.ctx.workspaceRegistry.get(workspaceId)
    if (workspace === undefined) {
      return failed('workspace-not-found', `project-info: no workspace '${workspaceId}'`)
    }
    const reading = signal ?? new AbortController().signal
    let files: ReadonlyMap<string, string>
    try {
      files = await readManifests(this.ctx, workspace.path, this.maxFileBytes, reading)
    } catch (error) {
      return failed(
        'read-failed',
        `project-info: reading workspace '${workspaceId}' failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    const technologies = detectTechnologies(files)
    const prerequisites = await this.resolvePrerequisites(files, workspace.path, workspace.executionTarget.kind, reading)
    const repositoryUrl = workspace.source.kind === 'github' ? workspace.source.remoteUrl : undefined
    const info: ProjectInfo = {
      workspaceId,
      path: workspace.path,
      title: workspace.title,
      generatedAt: new Date().toISOString(),
      executionTarget: workspace.executionTarget,
      ...repositoryUrl === undefined ? {} : { repositoryUrl },
      technologies,
      prerequisites,
      setup: buildSetupGuide({
        files,
        technologies,
        workspacePath: workspace.path,
        repositoryUrl,
        prerequisiteNames: prerequisites.map(entry =>
          entry.constraint === undefined ? entry.name : `${entry.name} ${entry.constraint}`),
      }),
    }
    return Object.freeze({ ok: true as const, value: Object.freeze(info) })
  }

  /**
   * Requirements with the machine's answer beside them. A workspace whose
   * commands run in a sandbox is never probed: the host can read what the
   * project requires but not the machine that will satisfy it, and reporting
   * this host's versions there would describe the wrong computer.
   */
  private async resolvePrerequisites(
    files: ReadonlyMap<string, string>,
    path: string,
    target: 'local' | 'sandbox',
    signal: AbortSignal,
  ): Promise<ProjectPrerequisite[]> {
    const probes = derivePrerequisites(files)
    const installed = this.probeEnvironment && target === 'local'
      ? await probeVersions(this.ctx, probes, path, this.probeTimeoutMs, signal)
      : undefined
    return probes.map((probe) => {
      const detected = installed?.get(probe.id)
      return {
        id: probe.id,
        name: probe.name,
        ...probe.constraint === undefined ? {} : { constraint: probe.constraint },
        evidence: probe.evidence,
        ...detected === undefined ? {} : { detectedVersion: detected },
        status: installed === undefined ? 'unchecked' : prerequisiteStatus(probe.constraint, detected),
      }
    })
  }

  /**
   * Install the composition's analyzer: the model-backed stack detection a
   * surface falls back to when the manifest read proves nothing.
   * @param analyzer - The analyzer to install.
   * @returns the disposer that removes it.
   */
  registerAnalyzer(analyzer: ProjectInfoAnalyzer): () => void {
    if (this.analyzer !== undefined) {
      throw new Error(
        `project-info: analyzer '${this.analyzer.id}' is already registered; '${analyzer.id}' cannot replace it`,
      )
    }
    // The seam holds this analyzer for the whole life of the registration:
    // a second registration is refused above, and the effect's disposer runs
    // once, so the slot it clears is always the one it filled.
    const dispose = this.ctx.effect(() => {
      this.analyzer = analyzer
      return () => { this.analyzer = undefined }
    }, 'project-info.registerAnalyzer()')
    return () => void dispose()
  }

  /**
   * Derive one workspace's stack through the registered analyzer. This is the
   * expensive answer — it spends a model request — so the runtime never runs
   * it as part of {@link describe}; a surface asks for it when the manifest
   * read reported nothing.
   *
   * One analysis runs per workspace at a time: a second caller joins the run
   * already in flight rather than starting a competing one, which is what
   * keeps a reopened dialog from paying twice.
   * @param workspaceId - Workspace to analyze.
   * @param signal - Cancellation for the run that this call starts; a joined run keeps its own.
   * @returns the analysis, or an explicit refusal.
   */
  analyze(workspaceId: WorkspaceId, signal?: AbortSignal): Promise<ProjectAnalysisResult> {
    const joined = this.running.get(workspaceId)
    if (joined !== undefined) return joined
    const run = this.runAnalysis(workspaceId, signal).finally(() => {
      this.running.delete(workspaceId)
    })
    this.running.set(workspaceId, run)
    return run
  }

  /** One analysis, from the workspace lookup to the stamped result. */
  private async runAnalysis(workspaceId: WorkspaceId, signal?: AbortSignal): Promise<ProjectAnalysisResult> {
    const workspace = this.ctx.workspaceRegistry.get(workspaceId)
    if (workspace === undefined) {
      return analysisFailed('workspace-not-found', `project-info: no workspace '${workspaceId}'`)
    }
    const analyzer = this.analyzer
    if (analyzer === undefined) {
      return analysisFailed('analyzer-unavailable', 'project-info: no analyzer is registered')
    }
    try {
      const draft = await analyzer.analyze({
        workspaceId,
        path: workspace.path,
        signal: signal ?? new AbortController().signal,
      })
      const analysis: ProjectAnalysis = { workspaceId, ...draft }
      return Object.freeze({ ok: true as const, value: Object.freeze(analysis) })
    } catch (error) {
      return analysisFailed(
        'analyze-failed',
        `project-info: analyzer '${analyzer.id}' failed for workspace '${workspaceId}': ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
    }
  }

  /**
   * Describe one workspace for a browser client.
   * @param workspaceId - Workspace to describe.
   * @returns the info, or an explicit refusal.
   */
  @Remote('read')
  read(workspaceId: WorkspaceId): Promise<ProjectInfoReadResult> {
    return this.describe(workspaceId)
  }

  /**
   * Derive one workspace's stack for a browser client.
   * @param workspaceId - Workspace to analyze.
   * @returns the analysis, or an explicit refusal.
   */
  @Remote('analyze')
  analyzeRemote(workspaceId: WorkspaceId): Promise<ProjectAnalysisResult> {
    return this.analyze(workspaceId)
  }
}

export default ProjectInfoRuntime
