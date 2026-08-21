/**
 * Project deployment: the ordered commands that build and start one
 * workspace, and the environment variables those commands need.
 *
 * The steps are derived from the workspace's manifests on every read until a
 * person saves a list, which is what stops the derivation from overruling
 * them. The variables are names here and values in the credential store; this
 * package never holds a secret and never returns one.
 * @module @deepseek-ai/dsh-project-deployment
 */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { readManifests } from '@deepseek-ai/dsh-project-info'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
// The id arrives from the type subpath: Typert requires every Remote boundary
// type to resolve through a public non-root subpath, and the root entry is a
// value module. The bare root edge stays for the `ctx.workspaceRegistry` merge.
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type {} from '@deepseek-ai/dsh-workspace'
// Type-only: the seams a read and a write go through.
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-credentials'
import { deriveSteps, fingerprintSteps, renderPreview } from './derive.ts'
import type { ServiceManifests } from './derive.ts'
import { parseDotenv } from './dotenv.ts'
import { credentialRefFor, isValidKey } from './ref.ts'
import { deploymentDomainSpec } from './spec.ts'
import type { DeploymentConfigRecord } from './spec.ts'
import { discoverServiceRoots, ROOT_DIRECTORY } from './services.ts'
import type {
  DeploymentConfig,
  DeploymentFailure,
  DeploymentImportResult,
  DeploymentResult,
  DeploymentStep,
  DeploymentStepInput,
  DeploymentVariable,
} from './types.ts'

export type * from './types.ts'
export * from './derive.ts'
export * from './dotenv.ts'
export * from './ref.ts'
export * from './services.ts'
export { deploymentDomainSpec } from './spec.ts'
export type { DeploymentConfigRecord } from './spec.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    projectDeployment: ProjectDeploymentRuntime
  }
}

/** Default ceiling on bytes read from one manifest. */
const DEFAULT_MAX_FILE_BYTES = 262_144

/** Default number of levels below the workspace root the service scan descends. */
const DEFAULT_MAX_DEPTH = 2

/** Default ceiling on the number of services one workspace reports. */
const DEFAULT_MAX_SERVICES = 12

/** Plugin configuration. */
export interface Config {
  /** Ceiling on bytes read from one manifest; a larger file is read truncated. */
  maxFileBytes?: number
  /**
   * How many levels below the workspace root the service scan descends. `0`
   * reads the root only, which is what a deployment of a single project needs;
   * the default reaches a monorepo's `apps/web` without walking a whole tree.
   */
  maxDepth?: number
  /**
   * Ceiling on the number of services one workspace reports. A workspace with
   * more reports the shallowest ones: a surface listing every package of a
   * large monorepo is not a deployment description.
   */
  maxServices?: number
}

/** Schemastery validator for {@link Config}. */
export const Config: z<Config> = z.object({
  maxFileBytes: z.number().step(1).min(1024).default(DEFAULT_MAX_FILE_BYTES),
  maxDepth: z.number().step(1).min(0).default(DEFAULT_MAX_DEPTH),
  maxServices: z.number().step(1).min(1).default(DEFAULT_MAX_SERVICES),
})

/** Build a frozen refusal branch. */
function failed(code: DeploymentFailure['code'], message: string): { ok: false; error: DeploymentFailure } {
  return Object.freeze({ ok: false as const, error: Object.freeze({ code, message }) })
}

/** The record a workspace with nothing stored starts from. */
function emptyRecord(updatedAt: string): DeploymentConfigRecord {
  return { steps: null, variableKeys: [], updatedAt }
}

/**
 * The deployment runtime (`ctx.projectDeployment`): what one workspace runs to
 * build and start itself, and the environment its commands need.
 *
 * Two rules govern it. **A read is a fresh read**: the steps are derived from
 * the workspace's manifests every time, so a project that grew a build script
 * since the last read reports one. **A saved list is not the derivation's to
 * replace**: once a person stores steps, a read returns exactly those and
 * reports separately whether the manifests now imply something else.
 */
export class ProjectDeploymentRuntime extends TypertRemoteService {
  static inject = ['storageDomain', 'workspaceRegistry', 'fs', 'credentials']

  static Config: z<Config> = Config

  private readonly maxFileBytes: number
  private readonly maxDepth: number
  private readonly maxServices: number

  private table: KvTable<WorkspaceId, DeploymentConfigRecord> | undefined

  /**
   * @param ctx - Host context carrying the storage-domain form, the workspace registry, and the filesystem and credential seams.
   * @param config - Plugin configuration, already validated by {@link Config}.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'projectDeployment')
    // Every field arrives carrying its schema default; naming that once is
    // more honest than three fallbacks restating defaults already applied.
    const complete = config as Required<Config>
    this.maxFileBytes = complete.maxFileBytes
    this.maxDepth = complete.maxDepth
    this.maxServices = complete.maxServices
  }

  /** Open and own the project-deployment domain. */
  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(deploymentDomainSpec)
    this.ctx.effect(() => async () => {
      this.table = undefined
      await domain.close()
    }, 'project-deployment.domainClose')
    this.table = domain.table('configs')
  }

  /**
   * Describe one workspace's deployment as of now.
   * @param workspaceId - Workspace to describe.
   * @param signal - Cancellation for the manifest reads.
   * @returns the configuration in force, or an explicit refusal.
   */
  async describe(workspaceId: WorkspaceId, signal?: AbortSignal): Promise<DeploymentResult> {
    const workspace = this.ctx.workspaceRegistry.get(workspaceId)
    if (workspace === undefined) {
      return failed('workspace-not-found', `project-deployment: no workspace '${workspaceId}'`)
    }
    const derivation = await this.derive(workspaceId, workspace.path, signal)
    if (!derivation.ok) return derivation
    const derived = derivation.steps
    const stored = this.requireTable().get(workspaceId)
    const saved = stored?.steps ?? null
    const steps = saved?.steps ?? derived
    const variables = await this.describeVariables(workspaceId, stored?.variableKeys ?? [])
    const config: DeploymentConfig = {
      workspaceId,
      path: workspace.path,
      title: workspace.title,
      generatedAt: new Date().toISOString(),
      steps,
      stepsSource: saved === null ? 'derived' : 'user',
      stale: saved !== null && saved.derivedFingerprint !== fingerprintSteps(derived),
      variables,
      preview: renderPreview(steps, variables.map(variable => variable.key)),
    }
    return Object.freeze({ ok: true as const, value: Object.freeze(config) })
  }

  /**
   * Replace the workspace's steps with the list a person authored. The whole
   * list is submitted every time, so editing, adding, deleting, and reordering
   * are one operation and no step identity has to survive between them.
   * @param workspaceId - Workspace to store the steps for.
   * @param steps - The complete ordered list, which may be empty.
   * @param signal - Cancellation for the manifest reads the stored fingerprint is taken from.
   * @returns the configuration now in force, or an explicit refusal.
   */
  async saveSteps(
    workspaceId: WorkspaceId,
    steps: readonly DeploymentStepInput[],
    signal?: AbortSignal,
  ): Promise<DeploymentResult> {
    const workspace = this.ctx.workspaceRegistry.get(workspaceId)
    if (workspace === undefined) {
      return failed('workspace-not-found', `project-deployment: no workspace '${workspaceId}'`)
    }
    for (const [index, step] of steps.entries()) {
      const problem = stepProblem(step)
      if (problem !== undefined) return failed('invalid-step', `project-deployment: step ${index + 1} ${problem}`)
    }
    // The list is stored beside the fingerprint of what the manifests derive
    // right now, which is what a later read compares against to say whether
    // the project has moved on since a person wrote these steps.
    const derivation = await this.derive(workspaceId, workspace.path, signal)
    if (!derivation.ok) return derivation
    const derived = derivation.steps
    await this.write(workspaceId, current => ({
      ...current,
      steps: {
        steps: steps.map(step => ({
          kind: step.kind,
          description: step.description,
          command: step.command,
          workingDirectory: step.workingDirectory,
        })),
        derivedFingerprint: fingerprintSteps(derived),
      },
    }))
    return this.describe(workspaceId)
  }

  /**
   * Discard the saved steps, so the next read derives them again. The
   * workspace's variables are untouched: they are what a person configured,
   * not what the derivation guessed.
   * @param workspaceId - Workspace to reset.
   * @returns the configuration now in force, or an explicit refusal.
   */
  async resetSteps(workspaceId: WorkspaceId): Promise<DeploymentResult> {
    if (this.ctx.workspaceRegistry.get(workspaceId) === undefined) {
      return failed('workspace-not-found', `project-deployment: no workspace '${workspaceId}'`)
    }
    await this.write(workspaceId, current => ({ ...current, steps: null }))
    return this.describe(workspaceId)
  }

  /**
   * Store one environment variable's value. The value goes to the credential
   * store under this workspace's namespaced reference; this package records
   * only that the workspace has the name.
   * @param workspaceId - Workspace the variable belongs to.
   * @param key - POSIX environment-variable name.
   * @param value - The value, which is never stored or returned here.
   * @returns the configuration now in force, or an explicit refusal.
   */
  async setVariable(workspaceId: WorkspaceId, key: string, value: string): Promise<DeploymentResult> {
    if (this.ctx.workspaceRegistry.get(workspaceId) === undefined) {
      return failed('workspace-not-found', `project-deployment: no workspace '${workspaceId}'`)
    }
    if (!isValidKey(key)) {
      return failed('invalid-key', `project-deployment: "${key}" is not a valid environment-variable name`)
    }
    const rejected = await this.store(workspaceId, key, value)
    if (rejected !== undefined) return rejected
    await this.write(workspaceId, current => ({
      ...current,
      variableKeys: current.variableKeys.includes(key) ? current.variableKeys : [...current.variableKeys, key],
    }))
    return this.describe(workspaceId)
  }

  /**
   * Remove one environment variable, value included.
   * @param workspaceId - Workspace the variable belongs to.
   * @param key - The name to remove; removing an absent one is a no-op.
   * @returns the configuration now in force, or an explicit refusal.
   */
  async deleteVariable(workspaceId: WorkspaceId, key: string): Promise<DeploymentResult> {
    if (this.ctx.workspaceRegistry.get(workspaceId) === undefined) {
      return failed('workspace-not-found', `project-deployment: no workspace '${workspaceId}'`)
    }
    if (!isValidKey(key)) {
      return failed('invalid-key', `project-deployment: "${key}" is not a valid environment-variable name`)
    }
    try {
      await this.ctx.credentials.unset(credentialRefFor(workspaceId, key))
    } catch (error) {
      return failed('credential-rejected', credentialMessage(key, error))
    }
    await this.write(workspaceId, current => ({
      ...current,
      variableKeys: current.variableKeys.filter(stored => stored !== key),
    }))
    return this.describe(workspaceId)
  }

  /**
   * Store every assignment of a `.env` document.
   *
   * The document is read before anything is stored, so a file the reader
   * cannot fully understand changes nothing: a partial import leaves a person
   * believing the whole file landed. Values are never expanded — no `$NAME`,
   * no command substitution — because the file arrives from outside the
   * harness.
   * @param workspaceId - Workspace the variables belong to.
   * @param document - The file's text.
   * @param overwrite - Whether an assignment for a key the workspace already has replaces it.
   * @returns what was stored and what was skipped, or an explicit refusal.
   */
  async importDotenv(workspaceId: WorkspaceId, document: string, overwrite: boolean): Promise<DeploymentImportResult> {
    if (this.ctx.workspaceRegistry.get(workspaceId) === undefined) {
      return failed('workspace-not-found', `project-deployment: no workspace '${workspaceId}'`)
    }
    const parsed = parseDotenv(document)
    if (!parsed.ok) {
      return failed(
        'invalid-document',
        `project-deployment: ${parsed.problems.map(problem => `line ${problem.line}: ${problem.message}`).join('; ')}`,
      )
    }
    const existing = new Set(this.requireTable().get(workspaceId)?.variableKeys ?? [])
    const imported: string[] = []
    const skipped: string[] = []
    for (const entry of parsed.entries) {
      if (existing.has(entry.key) && !overwrite) {
        skipped.push(entry.key)
        continue
      }
      const rejected = await this.store(workspaceId, entry.key, entry.value)
      if (rejected !== undefined) return rejected
      imported.push(entry.key)
      existing.add(entry.key)
    }
    await this.write(workspaceId, current => ({
      ...current,
      variableKeys: [...current.variableKeys, ...imported.filter(key => !current.variableKeys.includes(key))],
    }))
    const config = await this.describe(workspaceId)
    /* v8 ignore next -- the workspace resolved above and every value is stored;
       only a filesystem that stops answering mid-import reaches this. */
    if (!config.ok) return config
    return Object.freeze({ ok: true as const, value: Object.freeze({ imported, skipped, config: config.value }) })
  }

  /**
   * The environment one workspace's commands run with.
   *
   * Host-only, and deliberately not a Remote verb: this is the one operation
   * that returns values, and it exists for the shell seam that puts them in a
   * child process's environment. A key whose credential no longer resolves is
   * omitted rather than passed as an empty string, which would shadow an
   * ambient value with a blank.
   * @param workspaceId - Workspace whose commands are about to run.
   * @returns every configured variable, keyed by the name the command sees.
   */
  async resolveEnvironment(workspaceId: WorkspaceId): Promise<Record<string, string>> {
    const keys = this.requireTable().get(workspaceId)?.variableKeys ?? []
    const environment: Record<string, string> = {}
    for (const key of keys) {
      const resolved = await this.ctx.credentials.resolve(credentialRefFor(workspaceId, key))
      if (resolved !== undefined) environment[key] = resolved.value
    }
    return environment
  }

  /**
   * What the workspace's manifests derive right now. Both the read and the
   * save need it — one to answer with, one to fingerprint — and both report a
   * filesystem that would not answer as the same refusal.
   */
  private async derive(
    workspaceId: WorkspaceId,
    path: string,
    signal: AbortSignal | undefined,
  ): Promise<{ ok: true; steps: DeploymentStep[] } | { ok: false; error: DeploymentFailure }> {
    try {
      return { ok: true, steps: deriveSteps(await this.readServices(path, signal ?? new AbortController().signal)) }
    } catch (error) {
      return failed('read-failed', `project-deployment: reading workspace '${workspaceId}' failed: ${message(error)}`)
    }
  }

  /** Read every discovered service's manifests, root first. */
  private async readServices(path: string, signal: AbortSignal): Promise<ServiceManifests[]> {
    const roots = await discoverServiceRoots(this.ctx, path, this.maxDepth, this.maxServices, signal)
    const services: ServiceManifests[] = []
    for (const directory of roots) {
      const base = directory === ROOT_DIRECTORY ? path : `${path}/${directory}`
      services.push({ directory, files: await readManifests(this.ctx, base, this.maxFileBytes, signal) })
    }
    return services
  }

  /** Source and writability of every stored key, never a value. */
  private async describeVariables(workspaceId: WorkspaceId, keys: readonly string[]): Promise<DeploymentVariable[]> {
    const variables: DeploymentVariable[] = []
    for (const key of keys) {
      const info = await this.ctx.credentials.describe(credentialRefFor(workspaceId, key))
      variables.push({
        key,
        configured: info.configured,
        ...info.source === undefined ? {} : { source: info.source },
        writable: info.writable,
      })
    }
    return variables
  }

  /** Hand one value to the credential store, reporting a refusal as this seam's failure. */
  private async store(
    workspaceId: WorkspaceId,
    key: string,
    value: string,
  ): Promise<{ ok: false; error: DeploymentFailure } | undefined> {
    try {
      await this.ctx.credentials.set(credentialRefFor(workspaceId, key), value)
      return undefined
    } catch (error) {
      return failed('credential-rejected', credentialMessage(key, error))
    }
  }

  /** Apply one transform to a workspace's record, creating it when this is the first write. */
  private async write(
    workspaceId: WorkspaceId,
    transform: (current: DeploymentConfigRecord) => DeploymentConfigRecord,
  ): Promise<void> {
    const table = this.requireTable()
    const updatedAt = new Date().toISOString()
    const current = table.get(workspaceId) ?? emptyRecord(updatedAt)
    await table.put(workspaceId, { ...transform(current), updatedAt })
  }

  /** The open table, or the defect of using the runtime before its domain opened. */
  private requireTable(): KvTable<WorkspaceId, DeploymentConfigRecord> {
    /* v8 ignore next 3 -- the service is published only after its domain opened, so no caller can observe the gap. */
    if (this.table === undefined) {
      throw new Error('project-deployment: the configuration domain is not open yet')
    }
    return this.table
  }

  /**
   * Describe one workspace's deployment for a browser client.
   * @param workspaceId - Workspace to describe.
   * @returns the configuration in force, or an explicit refusal.
   */
  @Remote('read')
  read(workspaceId: WorkspaceId): Promise<DeploymentResult> {
    return this.describe(workspaceId)
  }

  /**
   * Replace the workspace's steps for a browser client.
   * @param workspaceId - Workspace to store the steps for.
   * @param steps - The complete ordered list.
   * @returns the configuration now in force, or an explicit refusal.
   */
  @Remote('saveSteps')
  saveStepsRemote(workspaceId: WorkspaceId, steps: readonly DeploymentStepInput[]): Promise<DeploymentResult> {
    return this.saveSteps(workspaceId, steps)
  }

  /**
   * Discard the saved steps for a browser client.
   * @param workspaceId - Workspace to reset.
   * @returns the configuration now in force, or an explicit refusal.
   */
  @Remote('resetSteps')
  resetStepsRemote(workspaceId: WorkspaceId): Promise<DeploymentResult> {
    return this.resetSteps(workspaceId)
  }

  /**
   * Store one environment variable for a browser client.
   * @param workspaceId - Workspace the variable belongs to.
   * @param key - POSIX environment-variable name.
   * @param value - The value, which no reply ever carries back.
   * @returns the configuration now in force, or an explicit refusal.
   */
  @Remote('setVariable')
  setVariableRemote(workspaceId: WorkspaceId, key: string, value: string): Promise<DeploymentResult> {
    return this.setVariable(workspaceId, key, value)
  }

  /**
   * Remove one environment variable for a browser client.
   * @param workspaceId - Workspace the variable belongs to.
   * @param key - The name to remove.
   * @returns the configuration now in force, or an explicit refusal.
   */
  @Remote('deleteVariable')
  deleteVariableRemote(workspaceId: WorkspaceId, key: string): Promise<DeploymentResult> {
    return this.deleteVariable(workspaceId, key)
  }

  /**
   * Import a `.env` document for a browser client.
   * @param workspaceId - Workspace the variables belong to.
   * @param document - The file's text.
   * @param overwrite - Whether an assignment for an existing key replaces it.
   * @returns what was stored and what was skipped, or an explicit refusal.
   */
  @Remote('importDotenv')
  importDotenvRemote(workspaceId: WorkspaceId, document: string, overwrite: boolean): Promise<DeploymentImportResult> {
    return this.importDotenv(workspaceId, document, overwrite)
  }
}

/** What is wrong with one submitted step, or `undefined` when nothing is. */
function stepProblem(step: DeploymentStepInput): string | undefined {
  if (step.command.trim().length === 0) return 'has no command'
  if (step.description.trim().length === 0) return 'has no description'
  if (step.workingDirectory.trim().length === 0) return 'has no working directory'
  if (step.workingDirectory.startsWith('/') || step.workingDirectory.split('/').includes('..')) {
    return 'must run inside the workspace'
  }
  return undefined
}

/** One thrown value as the text a refusal carries. */
function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** A credential-store refusal, phrased for the person who submitted the key. */
function credentialMessage(key: string, error: unknown): string {
  return `project-deployment: the credential store refused "${key}": ${message(error)}`
}

export default ProjectDeploymentRuntime
