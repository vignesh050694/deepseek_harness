/**
 * ui-workspace contracts. Two registrations share this package:
 *
 * - WorkspaceBrowser fills the sidebar shell's `sidebar.workspaces` hole —
 *   the whole browsing region (section header, search, grouped/flat session
 *   list, workspace dialogs). It registers this package's viewing store and
 *   consumes the shell's two-fact owner share (wide / expandSidebar).
 * - WorkspacePicker fills the conversation empty-state hole (menu + error
 *   dialog shared with the browser).
 *
 * Each registration declares two **flow holes** (`single` kind), one per
 * workspace source:
 *
 * - the **directory-flow hole**, filled by a composed picker package's client
 *   half with its picking interaction — a renderless native-chooser driver or
 *   an in-app browsing dialog. The occupant owns everything between `open` and
 *   the picked path, including creating a new directory to hand back.
 * - the **GitHub-flow hole**, filled by the GitHub package's client half with
 *   its repository chooser. That occupant owns connecting an account, listing
 *   repositories, and cloning the chosen one, and hands back the working copy
 *   it provisioned. It also serves the separate `pull` request a Workspace row
 *   raises for a working copy that already exists.
 *
 * ui-workspace owns the triggers and the adoption semantics in both cases:
 * which sources a person may choose between (an unoccupied hole is simply not
 * offered, and with neither occupied the surface has no add affordance at
 * all), `createWorkspace({ path, source })`, and the retryable error dialog
 * with its Choose again.
 * Each hole exists twice because the two menu surfaces are independent slot
 * entries and a hole has exactly one declaring entry — the pair carries the
 * same owner contract and the same occupant.
 */
import type { HostObservable, PropsLocale, PropsRenderSlots, PropsRuntime, PropsStore, SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pull the owner SlotMap merges into programs that resolve the
// runtime shares below.
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {
  SessionId, SessionSearchResultItem, WorkspaceExecutionTargetView, WorkspaceId, WorkspaceSourceView, WorkspaceView,
} from '@deepseek-ai/dsh-client-runtime/client'
import type { createWorkspaceViewStore } from '../stores.ts'

/**
 * Owner share of the directory-flow holes: the complete conversation between
 * the trigger surface and the picking interaction. The occupant reads `open`
 * to run/render its interaction and reports exactly one outcome per open.
 */
export interface DirectoryFlowOwnerProps {
  /** True while a picking interaction is requested; flipping back to false withdraws the request. */
  open: boolean
  /** True while the owner adopts a picked path (`createWorkspace` in flight); occupants disable their commit affordances. */
  busy: boolean
  /** The operator picked a directory (absolute host path); the owner adopts it. */
  onPicked: (path: string) => void
  /** The operator dismissed the interaction; the owner just closes the flow. */
  onCancel: () => void
  /** The interaction itself failed (chooser missing, listing denied); the owner shows its error surface. */
  onError: (message: string) => void
}

/** The working copy one provisioned repository left on the host. */
export interface ProvisionedRepo {
  /** Absolute host path of the working copy. */
  path: string
  /** `owner/name` identity of the provisioned repository. */
  fullName: string
  /** Plain HTTPS remote the working copy tracks. */
  remoteUrl: string
  /** Branch checked out at provisioning time. */
  defaultBranch: string
}

/**
 * Owner share of the GitHub-flow holes: the conversation between the trigger
 * surface and the repository interaction. `open` requests the repository
 * chooser, which reports exactly one outcome per open; `pull` is the separate
 * refresh request a Workspace row raises for a working copy that already
 * exists, and the occupant reports its own progress and failures for that arm.
 */
export interface RepoFlowOwnerProps {
  /** True while a repository-choosing interaction is requested. */
  open: boolean
  /** True while the owner adopts a provisioned working copy (`createWorkspace` in flight). */
  busy: boolean
  /** The working copy to fast-forward, or null when no refresh is requested. */
  pull: { fullName: string; path: string } | null
  /** The operator chose a repository and the occupant provisioned it; the owner adopts the path. */
  onProvisioned: (repo: ProvisionedRepo) => void
  /** The requested pull settled (either way); the owner drops the request. */
  onPulled: () => void
  /** The operator dismissed the interaction; the owner just closes the flow. */
  onCancel: () => void
  /** The interaction itself failed before a working copy existed; the owner shows its error surface. */
  onError: (message: string) => void
}

/**
 * Owner share of the execution-target holes: the step between a source handing
 * back a directory and the owner adopting it, where the operator says whether
 * the workspace's agent commands run on this machine or in a remote sandbox.
 *
 * The occupant reports exactly one outcome per open, and reporting
 * `{ kind: 'local' }` immediately is a complete answer — that is how a
 * composition with no sandbox configured passes the step through invisibly,
 * the same way a renderless directory occupant drives a native chooser.
 */
export interface ExecutionTargetFlowOwnerProps {
  /** True while the owner is asking where the workspace being added should run. */
  open: boolean
  /** True while the owner adopts the directory (`createWorkspace` in flight). */
  busy: boolean
  /** The operator chose a target; the owner records it on the Workspace it creates. */
  onChosen: (target: WorkspaceExecutionTargetView) => void
  /** The operator dismissed the step; the owner abandons the whole add. */
  onCancel: () => void
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /** Directory-flow hole under the conversation empty-state picker (declared by the WorkspacePicker entry). */
    'conversation.hero.workspace.directoryFlow': { kind: 'single'; scope: 'root'; owner: DirectoryFlowOwnerProps }
    /** Directory-flow hole under the sidebar browsing region (declared by the WorkspaceBrowser entry). */
    'sidebar.workspaces.directoryFlow': { kind: 'single'; scope: 'root'; owner: DirectoryFlowOwnerProps }
    /** GitHub-flow hole under the conversation empty-state picker (declared by the WorkspacePicker entry). */
    'conversation.hero.workspace.githubFlow': { kind: 'single'; scope: 'root'; owner: RepoFlowOwnerProps }
    /** GitHub-flow hole under the sidebar browsing region (declared by the WorkspaceBrowser entry). */
    'sidebar.workspaces.githubFlow': { kind: 'single'; scope: 'root'; owner: RepoFlowOwnerProps }
    /** Execution-target hole under the conversation empty-state picker (declared by the WorkspacePicker entry). */
    'conversation.hero.workspace.executionTarget': { kind: 'single'; scope: 'root'; owner: ExecutionTargetFlowOwnerProps }
    /** Execution-target hole under the sidebar browsing region (declared by the WorkspaceBrowser entry). */
    'sidebar.workspaces.executionTarget': { kind: 'single'; scope: 'root'; owner: ExecutionTargetFlowOwnerProps }
  }
}

/** The two directory-flow holes; a flow package's client half registers its one component into both. */
export type DirectoryFlowSlotName =
  | 'conversation.hero.workspace.directoryFlow'
  | 'sidebar.workspaces.directoryFlow'

/** The two GitHub-flow holes; the GitHub package's client half registers its one component into both. */
export type RepoFlowSlotName =
  | 'conversation.hero.workspace.githubFlow'
  | 'sidebar.workspaces.githubFlow'

/** The two execution-target holes; the remote-host package's client half registers its one component into both. */
export type ExecutionTargetFlowSlotName =
  | 'conversation.hero.workspace.executionTarget'
  | 'sidebar.workspaces.executionTarget'

/**
 * Directory-picking share both trigger surfaces consume. Occupancy rides the
 * inject face's reserved `hooks` compartment: the renderer binds the source
 * into the `useDirectoryFlow` selector hook, so an empty hole hides the
 * "Add workspace…" entry reactively and the surface withdraws an open
 * flow whose occupant unloaded mid-interaction (nobody is left to cancel).
 */
export type DirectoryPickingInjected = {
  hooks: {
    /** True while this surface's directory-flow hole is occupied. */
    directoryFlow: HostObservable<boolean>
    /** True while this surface's GitHub-flow hole is occupied. */
    githubFlow: HostObservable<boolean>
    /** True while this surface's execution-target hole is occupied. */
    executionTargetFlow: HostObservable<boolean>
  }
}

/** Component-side view of the picking share: the bound occupancy selector hooks. */
export type DirectoryPickingHooks = {
  /** Selector hook over this surface's directory-flow occupancy. */
  useDirectoryFlow: SnapshotSelectorHook<boolean>
  /** Selector hook over this surface's GitHub-flow occupancy. */
  useGithubFlow: SnapshotSelectorHook<boolean>
  /** Selector hook over this surface's execution-target occupancy. */
  useExecutionTargetFlow: SnapshotSelectorHook<boolean>
}

/**
 * Browser-private injected share (arrives via the register inject factory).
 * Data reads use the global framework hooks; these are the Host actions the
 * browsing region drives.
 */
export type WorkspaceBrowserInjected = DirectoryPickingInjected & {
  /**
   * Start a New Session in a Workspace: reuse-or-create its blank session and
   * open it; without an explicit workspace, inherit the current Session
   * Workspace, then the recent Workspace, or clear into the New Session view.
   */
  startSession: (workspaceId?: WorkspaceId) => void
  /** Open a real Session. */
  open: (sessionId: SessionId) => void
  /**
   * Search current visible conversation messages. The Host fixes the result
   * bound; `hasMore` means the query needs narrowing.
   */
  searchSessions: (
    query: string,
    signal: AbortSignal,
  ) => Promise<{ items: readonly SessionSearchResultItem[]; hasMore: boolean }>
  /** Maximum number of merged rows rendered for one search. */
  searchResultLimit: number
  /** Rename a Session (explicit user title; resolves on host acceptance). */
  renameSession: (sessionId: SessionId, title: string) => Promise<void>
  /** Fork a Session at its last completed turn and open the child. */
  forkSession: (sessionId: SessionId) => void
  /** Rename a Host Workspace (rejects on name conflict; resolves on durability). */
  renameWorkspace: (workspaceId: WorkspaceId, title: string) => Promise<void>
  /** Delete only a Host Workspace registration; directory and Session logs remain. */
  deleteWorkspace: (workspaceId: WorkspaceId) => Promise<void>
  /**
   * Reorder a Workspace in the durable registry display order.
   * Omitted anchor appends to the end.
   */
  insertWorkspaceBefore: (workspaceId: WorkspaceId, beforeWorkspaceId?: WorkspaceId) => Promise<void>
  /**
   * Archive a Session into the registry-global set: hidden from grouping
   * surfaces, log and accounting slot retained. Archiving the current
   * session clears the selection into the New Session view state.
   */
  archiveSession: (sessionId: SessionId) => Promise<void>
  /**
   * Reorder a session inside its Workspace account (DOM-insertBefore
   * semantics: omitted anchor appends to the end). The view refreshes from
   * the Host response/changed frame; failures leave the order unchanged.
   */
  insertSessionBefore: (workspaceId: WorkspaceId, sessionId: SessionId, beforeSessionId?: SessionId) => Promise<void>
  /**
   * Adopt a host directory as a real Workspace before targeting a Session.
   * `source` records the repository a provisioned working copy came from;
   * omitted registers the local adoption a picked directory is.
   */
  createWorkspace: (input: {
    path: string
    source?: WorkspaceSourceView
    executionTarget?: WorkspaceExecutionTargetView
  }) => Promise<WorkspaceView>
  /**
   * The project-memory verbs behind the row's Manage Memory action. Absent
   * when no summarizer capability is composed, which is what leaves the row
   * without the action — the same rule the Pull action follows.
   */
  projectMemory?: ProjectMemoryActions | undefined
  /**
   * The project-info verb behind the row's Info action. Absent when no
   * project-info capability is composed, which is what leaves the row without
   * the action.
   */
  projectInfo?: ProjectInfoActions | undefined
  /**
   * The deployment verbs behind the row's Deployment action. Absent when no
   * project-deployment capability is composed, which is what leaves the row
   * without the action.
   */
  deployment?: DeploymentActions | undefined
}

/** One deployment step as the Deployment dialog renders and edits it. */
export interface DeploymentStepView {
  /** What the step accomplishes. */
  kind: 'install' | 'build' | 'migrate' | 'start' | 'custom'
  /** One line describing the step, shown above the command. */
  description: string
  /** The shell command, without a leading `cd`. */
  command: string
  /** Workspace-relative directory the command runs in; `.` is the workspace root. */
  workingDirectory: string
  /** Manifest that proved a derived step; absent on one a person wrote. */
  evidence?: string | undefined
}

/** One environment variable as the Deployment dialog renders it — never its value. */
export interface DeploymentVariableView {
  /** POSIX environment-variable name, as the command sees it. */
  key: string
  /** Whether the credential store currently resolves a value for it. */
  configured: boolean
  /** Which layer supplies the value, absent while unconfigured. */
  source?: string | undefined
  /** Whether storing a new value for it would succeed. */
  writable: boolean
}

/** One workspace's deployment configuration as the dialog renders it. */
export interface DeploymentConfigView {
  /** Workspace this describes. */
  workspaceId: WorkspaceId
  /** ISO-8601 instant the configuration was read. */
  generatedAt: string
  /** The steps in force, in run order. */
  steps: readonly DeploymentStepView[]
  /** Whether the steps were deduced on this read or restored from a saved list. */
  stepsSource: 'derived' | 'user'
  /** Whether the workspace's manifests now derive different steps than the saved list. */
  stale: boolean
  /** The workspace's environment variables, in the order they were added. */
  variables: readonly DeploymentVariableView[]
  /** The steps as one copyable shell block, with every `$NAME` left as written. */
  preview: string
}

/** What one `.env` import stored, beside the configuration it produced. */
export interface DeploymentImportView {
  /** Names stored by the import, in document order. */
  imported: readonly string[]
  /** Names left untouched because they already existed. */
  skipped: readonly string[]
  /** The configuration now in force. */
  config: DeploymentConfigView
}

/**
 * The verbs behind the Deployment dialog. Every one answers with the
 * configuration now in force, so the dialog never has to reconstruct state
 * from what it submitted.
 */
export interface DeploymentActions {
  /**
   * Read one workspace's deployment configuration as of now.
   * @param workspaceId - Workspace to read.
   * @returns the configuration in force.
   */
  read: (workspaceId: WorkspaceId) => Promise<DeploymentConfigView>
  /**
   * Replace the workspace's steps with the complete edited list. Editing,
   * adding, deleting, and reordering all submit the whole list.
   * @param workspaceId - Workspace to store the steps for.
   * @param steps - The complete ordered list, which may be empty.
   * @returns the configuration now in force.
   */
  saveSteps: (workspaceId: WorkspaceId, steps: readonly DeploymentStepView[]) => Promise<DeploymentConfigView>
  /**
   * Discard the saved steps so the next read derives them again; the
   * variables are untouched.
   * @param workspaceId - Workspace to reset.
   * @returns the configuration now in force.
   */
  resetSteps: (workspaceId: WorkspaceId) => Promise<DeploymentConfigView>
  /**
   * Store one environment variable's value. The value goes to the credential
   * store and never comes back in a reply.
   * @param workspaceId - Workspace the variable belongs to.
   * @param key - POSIX environment-variable name.
   * @param value - The value to store.
   * @returns the configuration now in force.
   */
  setVariable: (workspaceId: WorkspaceId, key: string, value: string) => Promise<DeploymentConfigView>
  /**
   * Remove one environment variable, value included.
   * @param workspaceId - Workspace the variable belongs to.
   * @param key - The name to remove.
   * @returns the configuration now in force.
   */
  deleteVariable: (workspaceId: WorkspaceId, key: string) => Promise<DeploymentConfigView>
  /**
   * Store every assignment of a `.env` document.
   * @param workspaceId - Workspace the variables belong to.
   * @param document - The file's text.
   * @param overwrite - Whether an assignment for an existing name replaces it.
   * @returns what was stored and what was skipped.
   */
  importDotenv: (workspaceId: WorkspaceId, document: string, overwrite: boolean) => Promise<DeploymentImportView>
}

/** One detected technology as the Info dialog renders it. */
export interface ProjectTechnologyView {
  /** Stable slug, unique within one result. */
  id: string
  /** Display name. */
  name: string
  /** Section it belongs to. */
  category: 'frontend' | 'backend' | 'database' | 'devtools'
  /** What it does inside that section. */
  role: string
  /** The version its evidence states, absent when the evidence names none. */
  version?: string | undefined
  /** Workspace-relative file the detection read. */
  evidence: string
}

/** One required tool and how this machine compares against the requirement. */
export interface ProjectPrerequisiteView {
  /** Stable slug. */
  id: string
  /** Display name. */
  name: string
  /** The version range the project declares, absent when it constrains none. */
  constraint?: string | undefined
  /** Workspace-relative file the requirement was read from. */
  evidence: string
  /** The version the probe found, absent when nothing was probed or nothing answered. */
  detectedVersion?: string | undefined
  /** How the machine compares; `unchecked` is what a sandbox workspace reports. */
  status: 'satisfied' | 'mismatch' | 'missing' | 'unchecked'
}

/** One setup step: what it achieves and the commands that do it. */
export interface ProjectSetupStepView {
  /** Which step this is. */
  id: string
  /** Short imperative title. */
  title: string
  /** Shell commands in run order; empty when the step is a statement. */
  commands: readonly string[]
  /** One sentence of context, when the commands alone do not carry it. */
  note?: string | undefined
}

/** Where the setup guidance came from, which the dialog states above it. */
export type ProjectSetupSourceView =
  | { kind: 'file'; path: string }
  | { kind: 'readme'; path: string; heading: string }
  | { kind: 'derived' }

/** The setup half of one project's info. */
export interface ProjectSetupGuideView {
  /** Provenance of `document`, or `derived` when there is none. */
  source: ProjectSetupSourceView
  /** The authored Markdown, absent for a derived source. */
  document?: string | undefined
  /** Steps deduced from the detected stack; present either way. */
  steps: readonly ProjectSetupStepView[]
  /** The derived steps as one copyable shell block. */
  quickStart: string
}

/** One workspace's project info as the Info dialog renders it. */
export interface ProjectInfoView {
  /** Canonical workspace directory. */
  path: string
  /** Workspace display title. */
  title: string
  /** ISO-8601 instant this result was produced. */
  generatedAt: string
  /** Where this workspace's commands run, which is why a sandbox reports nothing probed. */
  executionTarget: WorkspaceExecutionTargetView
  /** HTTPS remote this working copy was cloned from, when it was cloned at all. */
  repositoryUrl?: string | undefined
  /** Every technology the read found, ordered by section and then role. */
  technologies: readonly ProjectTechnologyView[]
  /** Every tool the project requires, with how the machine compares. */
  prerequisites: readonly ProjectPrerequisiteView[]
  /** How to set the project up. */
  setup: ProjectSetupGuideView
}

/** One workspace's model-derived stack as the Info dialog renders it. */
export interface ProjectAnalysisView {
  /** The stack the analyzer found, which may be empty. */
  technologies: readonly ProjectTechnologyView[]
  /** Files whose content reached the analyzer. */
  sampledFiles: number
  /** Model that produced the answer, which the dialog states beside it. */
  model: string
  /** ISO-8601 instant the answer was produced. */
  generatedAt: string
}

/**
 * Read one workspace's project info, and derive the stack the read could not
 * prove. Each verb rejects with a message the dialog renders directly, so the
 * surface never branches on a wire code.
 */
export interface ProjectInfoActions {
  /**
   * Describe one workspace as of now.
   * @param workspaceId - Workspace to describe.
   * @returns the info the dialog renders.
   */
  read: (workspaceId: WorkspaceId) => Promise<ProjectInfoView>
  /**
   * Derive one workspace's stack with the composed analyzer, which spends a
   * model request. The dialog asks only for a read that proved no technology
   * at all, and rejects — with the analyzer's own message — when no analyzer
   * is composed.
   * @param workspaceId - Workspace to analyze.
   * @returns the stack the analyzer found.
   */
  analyze: (workspaceId: WorkspaceId) => Promise<ProjectAnalysisView>
}

/** One workspace's stored digest as the Manage Memory dialog renders it. */
export interface ProjectMemoryView {
  /** Markdown digest text. */
  digest: string
  /** ISO-8601 instant the text in force was produced. */
  generatedAt: string
  /** Whether the summarizer or a person wrote the text in force. */
  source: 'generated' | 'user'
  /** Files whose content reached the summarizer. */
  sampledFiles: number
  /** Files the scan found before sampling. */
  totalFiles: number
}

/**
 * Read, replace, and regenerate one workspace's project memory. Each verb
 * rejects with a message the dialog renders directly, so the surface never
 * branches on a wire code.
 */
export interface ProjectMemoryActions {
  /**
   * Read the stored digest.
   * @param workspaceId - Workspace whose memory is shown.
   * @returns the digest, or `null` when none has been generated yet.
   */
  read: (workspaceId: WorkspaceId) => Promise<ProjectMemoryView | null>
  /**
   * Replace the digest with text a person wrote. A saved digest is marked
   * user-authored, so a scheduled sweep no longer overwrites it.
   * @param workspaceId - Workspace whose memory is being replaced.
   * @param digest - the Markdown text to store.
   * @returns the digest now in force.
   */
  save: (workspaceId: WorkspaceId, digest: string) => Promise<ProjectMemoryView>
  /**
   * Regenerate the digest from the workspace's current content. This is the
   * explicit request that replaces a hand-edited digest.
   * @param workspaceId - Workspace to summarize again.
   * @returns the digest now in force.
   */
  regenerate: (workspaceId: WorkspaceId) => Promise<ProjectMemoryView>
}

/** Full browser props: shell owner share + viewing store + injected actions + the locale seat. */
export type WorkspaceBrowserProps =
  PropsRuntime<'sidebar.workspaces'>
  & PropsRenderSlots<
    'sidebar.workspaces.directoryFlow' | 'sidebar.workspaces.githubFlow' | 'sidebar.workspaces.executionTarget'
  >
  & PropsStore<ReturnType<typeof createWorkspaceViewStore>>
  & Omit<WorkspaceBrowserInjected, 'hooks'>
  & DirectoryPickingHooks
  & PropsLocale<'workspace'>

/**
 * Picker-private injected share. Pick semantics remain in the owner's onPick
 * callback; this callback creates only the real Host Workspace. A type alias
 * supplies the implicit index signature required by the registry.
 */
export type WorkspacePickerInjected = DirectoryPickingInjected & {
  /** Adopt a host directory as a real Workspace, carrying the origin of a provisioned working copy. */
  createWorkspace: (input: {
    path: string
    source?: WorkspaceSourceView
    executionTarget?: WorkspaceExecutionTargetView
  }) => Promise<WorkspaceView>
}

/**
 * Full picker props: the owner share plus the creation callback and the
 * locale seat. The two picker holes (blank-session hero / New-Session view)
 * share one owner currency, so one composed type serves both registrations.
 */
export type WorkspacePickerProps =
  PropsRuntime<'conversation.hero.workspace'>
  & PropsRenderSlots<
    'conversation.hero.workspace.directoryFlow'
    | 'conversation.hero.workspace.githubFlow'
    | 'conversation.hero.workspace.executionTarget'
  >
  & Omit<WorkspacePickerInjected, 'hooks'>
  & DirectoryPickingHooks
  & PropsLocale<'workspace'>
