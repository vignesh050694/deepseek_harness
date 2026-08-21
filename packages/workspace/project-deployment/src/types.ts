/**
 * Public type vocabulary of project deployment: the ordered steps that build
 * and start one workspace, and the environment variables those commands need.
 * Types only — this module carries no runtime code, so a Client package can
 * name what the Remote returns without importing the runtime.
 * @module @deepseek-ai/dsh-project-deployment/src/types
 */

import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'

/**
 * What a step accomplishes. The kind is what lets a surface label and order a
 * step without matching on its command text, and what the derivation assigns
 * when it turns a detected stack into commands. `custom` is the kind a step a
 * person wrote carries, because nothing else can be inferred about it.
 */
export type DeploymentStepKind = 'install' | 'build' | 'migrate' | 'start' | 'custom'

/**
 * One step of a deployment: what it achieves, the command that does it, and
 * where that command runs. The working directory is a separate field rather
 * than a `cd` inside the command so that a surface can edit either half and an
 * executor can run the command without parsing shell syntax; the copyable
 * preview is what re-joins them.
 */
export interface DeploymentStep {
  /** What this step accomplishes. */
  readonly kind: DeploymentStepKind
  /** One line describing the step, shown above the command. */
  readonly description: string
  /** The shell command, without a leading `cd`. */
  readonly command: string
  /** Workspace-relative directory the command runs in; `.` is the workspace root. */
  readonly workingDirectory: string
  /**
   * Workspace-relative manifest that proved this step, present only on a
   * derived step. A step a person wrote carries none: nothing in the project
   * states it, and claiming a file behind it would be a guess.
   */
  readonly evidence?: string
}

/** One step as a caller submits it; the runtime owns evidence, so a saved step never carries one. */
export type DeploymentStepInput = Omit<DeploymentStep, 'evidence'>

/**
 * Where the steps in force came from. `derived` means nothing is stored and
 * the answer was deduced from the workspace's manifests on this read;
 * `user` means a person saved a list, which is what stops the derivation from
 * overruling them.
 */
export type DeploymentStepsSource = 'derived' | 'user'

/**
 * One environment variable of one workspace, as every surface sees it: the
 * name, and whether a value is currently stored behind it. The value itself
 * never appears here — it lives in the credential store and reaches only the
 * environment of a command this workspace runs.
 */
export interface DeploymentVariable {
  /** POSIX environment-variable name, as the command sees it. */
  readonly key: string
  /** Whether the credential store currently resolves a value for this key. */
  readonly configured: boolean
  /**
   * Credential-provider source layer supplying the value, absent while
   * unconfigured. A surface shows it so a person can tell a stored value from
   * one an ambient environment supplies.
   */
  readonly source?: string
  /** Whether storing a new value for this key would currently succeed. */
  readonly writable: boolean
}

/** Everything the Deployment surface shows for one workspace, as of one read. */
export interface DeploymentConfig {
  /** Workspace this describes. */
  readonly workspaceId: WorkspaceId
  /** Canonical workspace directory. */
  readonly path: string
  /** Workspace display title. */
  readonly title: string
  /** ISO-8601 instant this result was produced. */
  readonly generatedAt: string
  /** The steps in force, in run order. */
  readonly steps: readonly DeploymentStep[]
  /** Whether {@link steps} was deduced on this read or restored from a saved list. */
  readonly stepsSource: DeploymentStepsSource
  /**
   * Whether the workspace's manifests now derive different steps than they did
   * when the stored list was saved. Always `false` for a `derived` source,
   * which is by definition current. The runtime reports the difference and
   * never acts on it: replacing a list a person saved is their decision.
   */
  readonly stale: boolean
  /** The workspace's environment variables, in the order they were added. */
  readonly variables: readonly DeploymentVariable[]
  /**
   * The steps as one copyable shell block, each step's working directory
   * folded back into a `cd`. Variables appear as `$NAME` references; no value
   * is ever substituted into it.
   */
  readonly preview: string
}

/** Why a deployment operation was refused. */
export interface DeploymentFailure {
  /**
   * Closed refusal vocabulary. `invalid-key` names an environment-variable
   * name outside the POSIX grammar, `invalid-step` a step field a surface must
   * fix before saving, and `credential-rejected` a store that would not hold
   * the value — a read-only ambient layer shadowing the reference is the case
   * that produces it.
   */
  readonly code:
    | 'workspace-not-found'
    | 'read-failed'
    | 'invalid-key'
    | 'invalid-step'
    | 'invalid-document'
    | 'credential-rejected'
  /** Message a surface renders directly. */
  readonly message: string
}

/** One operation's outcome: the configuration now in force, or an explicit refusal. */
export type DeploymentResult =
  | { readonly ok: true; readonly value: DeploymentConfig }
  | { readonly ok: false; readonly error: DeploymentFailure }

/** One key-value pair parsed out of a `.env` document. */
export interface DotenvEntry {
  /** POSIX environment-variable name. */
  readonly key: string
  /** The value as written, with surrounding quotes removed and never expanded. */
  readonly value: string
}

/** What an import did, beside the configuration it produced. */
export interface DeploymentImport {
  /** Keys stored by this import, in document order. */
  readonly imported: readonly string[]
  /** Keys left untouched because they already existed and the caller did not ask to overwrite. */
  readonly skipped: readonly string[]
  /** The configuration now in force. */
  readonly config: DeploymentConfig
}

/** One import's outcome: what it stored, or an explicit refusal. */
export type DeploymentImportResult =
  | { readonly ok: true; readonly value: DeploymentImport }
  | { readonly ok: false; readonly error: DeploymentFailure }
