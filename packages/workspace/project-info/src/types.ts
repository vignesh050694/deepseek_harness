/**
 * Public type vocabulary of project info: the detected technologies, the
 * environment a workspace requires, and the setup guidance derived from its
 * files. Types only — this module carries no runtime code, so a Client
 * package can name what the Remote returns without importing the runtime.
 * @module @deepseek-ai/dsh-project-info/src/types
 */

import type { WorkspaceExecutionTarget, WorkspaceId } from '@deepseek-ai/dsh-workspace/types'

/**
 * Which part of the project a detected technology belongs to. The four
 * categories are the sections the Info surface renders; a technology whose
 * category has no detection at all is what makes that section report nothing
 * found rather than disappear.
 */
export type ProjectTechCategory = 'frontend' | 'backend' | 'database' | 'devtools'

/**
 * What a detected technology does inside its category. The role is the fact
 * that lets a surface label an entry ("Framework", "Package manager") without
 * hardcoding a table of technology names.
 */
export type ProjectTechRole =
  | 'framework'
  | 'bundler'
  | 'ui-library'
  | 'language'
  | 'runtime'
  | 'server-framework'
  | 'dbms'
  | 'orm'
  | 'package-manager'
  | 'linter'
  | 'formatter'
  | 'testing'
  | 'container'

/**
 * One technology the scan found, with the file that proves it. Every entry
 * names its evidence: a reader has to be able to check a detection, and a
 * technology asserted without a file behind it is a guess.
 */
export interface ProjectTechnology {
  /** Stable slug, unique within one result (`react`, `postgresql`). */
  readonly id: string
  /** Display name (`React`, `PostgreSQL`). */
  readonly name: string
  /** Section this entry belongs to. */
  readonly category: ProjectTechCategory
  /** What it does inside that section. */
  readonly role: ProjectTechRole
  /**
   * The version the evidence states, normalized from the declared range
   * (`^18.2.0` reads as `18.2.0`). Absent when the evidence proves the
   * technology without naming a version — a config file's presence, or a
   * dependency pinned to a tag or a URL.
   */
  readonly version?: string
  /** Workspace-relative file the detection read. */
  readonly evidence: string
}

/**
 * How a required tool compares against what the machine actually has.
 * `unchecked` is the honest answer for a workspace whose commands run on a
 * remote sandbox: the harness can read the requirement but not the machine
 * that will satisfy it.
 */
export type ProjectPrerequisiteStatus = 'satisfied' | 'mismatch' | 'missing' | 'unchecked'

/** One tool the project requires before its setup commands can run. */
export interface ProjectPrerequisite {
  /** Stable slug (`node`, `python`, `docker`). */
  readonly id: string
  /** Display name (`Node.js`). */
  readonly name: string
  /**
   * The version range the project declares, verbatim from its manifest
   * (`>=18.0.0`, `^3.11`). Absent when the project requires the tool without
   * constraining it.
   */
  readonly constraint?: string
  /** Workspace-relative file the requirement was read from. */
  readonly evidence: string
  /** The version the probe found on the machine, absent when none ran or none answered. */
  readonly detectedVersion?: string
  /** How {@link detectedVersion} compares against {@link constraint}. */
  readonly status: ProjectPrerequisiteStatus
}

/** The steps a setup guide is composed of, in the order they must run. */
export type ProjectSetupStepId =
  | 'prerequisites'
  | 'clone'
  | 'install'
  | 'environment'
  | 'database'
  | 'run'
  | 'test'

/** One step of the setup guide: what it achieves and the commands that do it. */
export interface ProjectSetupStep {
  /** Which step this is. */
  readonly id: ProjectSetupStepId
  /** Short imperative title (`Install dependencies`). */
  readonly title: string
  /** Shell commands, in run order; empty when the step is a statement rather than a command. */
  readonly commands: readonly string[]
  /** One sentence of context, when the commands alone do not carry it. */
  readonly note?: string
}

/**
 * Where the setup guidance came from. An authored file outranks a README
 * section, which outranks the steps deduced from the detected stack, so a
 * project that documents its own setup is never overruled by a guess.
 */
export type ProjectSetupSource =
  | {
    readonly kind: 'file'
    /** Workspace-relative path of the authored setup document. */
    readonly path: string
  }
  | {
    readonly kind: 'readme'
    /** Workspace-relative path of the README the section was taken from. */
    readonly path: string
    /** Heading text of the section that was extracted. */
    readonly heading: string
  }
  | { readonly kind: 'derived' }

/** The setup half of one project's info: where the guidance came from and what it says. */
export interface ProjectSetupGuide {
  /** Provenance of {@link document}, or `derived` when there is none. */
  readonly source: ProjectSetupSource
  /**
   * The authored Markdown, when the workspace has any. Absent for a
   * `derived` source, which is exactly when {@link steps} is all there is.
   */
  readonly document?: string
  /**
   * Steps deduced from the detected stack. Always present, including beside
   * an authored document: the derived commands are what the Quick Start block
   * is built from, and an authored document rarely states the test command
   * and the run command in a form a surface can copy.
   */
  readonly steps: readonly ProjectSetupStep[]
  /** The derived steps as one copyable shell block, comments included. */
  readonly quickStart: string
}

/** Everything the Info surface shows for one workspace, as of one read. */
export interface ProjectInfo {
  /** Workspace this describes. */
  readonly workspaceId: WorkspaceId
  /** Canonical workspace directory. */
  readonly path: string
  /** Workspace display title. */
  readonly title: string
  /** ISO-8601 instant this result was produced; nothing is stored between reads. */
  readonly generatedAt: string
  /** Where this workspace's commands run, which is what decides whether prerequisites were probed. */
  readonly executionTarget: WorkspaceExecutionTarget
  /** HTTPS remote of the repository this working copy was cloned from, when it was cloned at all. */
  readonly repositoryUrl?: string
  /** Every technology the scan found, ordered by category and then role. */
  readonly technologies: readonly ProjectTechnology[]
  /** Every tool the project requires, with how the machine compares. */
  readonly prerequisites: readonly ProjectPrerequisite[]
  /** How to set the project up. */
  readonly setup: ProjectSetupGuide
}

/** Why a project-info read was refused. */
export interface ProjectInfoFailure {
  /** Closed refusal vocabulary. */
  readonly code: 'workspace-not-found' | 'read-failed'
  /** Message a surface renders directly. */
  readonly message: string
}

/** One read's outcome: the info, or an explicit refusal. */
export type ProjectInfoReadResult =
  | { readonly ok: true; readonly value: ProjectInfo }
  | { readonly ok: false; readonly error: ProjectInfoFailure }

/** What one analyzer run is asked to describe. */
export interface ProjectAnalysisRequest {
  /** Workspace being analyzed. */
  readonly workspaceId: WorkspaceId
  /** Canonical workspace directory the analyzer reads. */
  readonly path: string
  /** Cancellation for the whole run, including its model request. */
  readonly signal: AbortSignal
}

/** An analyzer's finished work, before the runtime names the workspace on it. */
export interface ProjectAnalysisDraft {
  /** The stack the analyzer reports, each entry naming the file that proves it. */
  readonly technologies: readonly ProjectTechnology[]
  /** Files whose content reached the analyzer. */
  readonly sampledFiles: number
  /** Model that produced the answer, which the surface states beside it. */
  readonly model: string
  /**
   * ISO-8601 instant the answer was derived. The analyzer stamps it rather
   * than the runtime, because an analyzer serving an answer it derived
   * earlier must report when that answer was derived — a surface reading a
   * serve time would say a stack was identified from a workspace as it is
   * now, when it was identified from the workspace as it was.
   */
  readonly generatedAt: string
}

/**
 * One analysis as the runtime returns it: an analyzer's draft with the
 * workspace it describes named on it.
 */
export interface ProjectAnalysis extends ProjectAnalysisDraft {
  /** Workspace this describes. */
  readonly workspaceId: WorkspaceId
}

/**
 * The analyzer half of project info: a stack derived from the workspace's
 * files by a model rather than by the manifest signature table. One
 * composition registers at most one, and the surface asks for it only when
 * the manifest read reported nothing — a monorepo whose manifests all sit one
 * directory below the workspace root is exactly that case.
 */
export interface ProjectInfoAnalyzer {
  /** Stable identity, named in the refusal a failed run produces. */
  readonly id: string
  /**
   * Analyze one workspace.
   * @param request - Workspace to analyze and cancellation for the run.
   * @returns the stack the analyzer found, which may be empty.
   */
  analyze(request: ProjectAnalysisRequest): Promise<ProjectAnalysisDraft>
}

/** Why an analysis was refused. */
export interface ProjectAnalysisFailure {
  /** Closed refusal vocabulary. */
  readonly code: 'workspace-not-found' | 'analyzer-unavailable' | 'analyze-failed'
  /** Message a surface renders directly. */
  readonly message: string
}

/** One analysis's outcome: the stack, or an explicit refusal. */
export type ProjectAnalysisResult =
  | { readonly ok: true; readonly value: ProjectAnalysis }
  | { readonly ok: false; readonly error: ProjectAnalysisFailure }
