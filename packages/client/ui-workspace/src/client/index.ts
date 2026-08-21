/**
 * Workspace plugin, browser half. Two registrations: WorkspaceBrowser fills
 * the sidebar shell's `sidebar.workspaces` hole (the whole browsing region),
 * and WorkspacePicker fills the conversation hero's picker hole
 * (`conversation.hero.workspace` — both hero forms). Both read real Host
 * Workspaces through the global useWorkspaces hook, and each declares its own
 * `single` child holes — a directory flow for the composed picker package's
 * client half, a GitHub flow for the GitHub package's, and an execution-target
 * step for the remote-host package's (see the contract module doc). Export
 * discipline:
 * packages/client/AGENTS.md.
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {
  DirectoryFlowSlotName, ExecutionTargetFlowSlotName, ProjectMemoryView, RepoFlowSlotName,
  WorkspaceBrowserInjected, WorkspacePickerInjected,
} from './contract/slots.ts'
import { createWorkspaceViewStore } from './stores.ts'
import { WorkspaceBrowser } from './WorkspaceBrowser.tsx'
import { WorkspacePicker } from './WorkspacePicker.tsx'
import { en, type WorkspaceKey } from './locales.ts'

export type {
  DirectoryFlowOwnerProps, DirectoryFlowSlotName, DirectoryPickingHooks, DirectoryPickingInjected,
  ExecutionTargetFlowOwnerProps, ExecutionTargetFlowSlotName,
  ProjectInfoActions, ProjectInfoView, ProjectMemoryActions, ProjectMemoryView,
  ProjectPrerequisiteView, ProjectSetupGuideView, ProjectSetupSourceView, ProjectSetupStepView,
  ProjectTechnologyView,
  ProvisionedRepo, RepoFlowOwnerProps, RepoFlowSlotName,
  WorkspaceBrowserInjected, WorkspaceBrowserProps, WorkspacePickerInjected, WorkspacePickerProps,
} from './contract/slots.ts'

/**
 * Flatten a Remote reply into its business value, throwing the message the
 * dialog renders. Two layers refuse independently: the carrier (transport,
 * routing) and the service (`workspace-not-found`, `provider-unavailable`,
 * `generate-failed`), and a surface has nothing different to do with either.
 * @param carried - the Remote reply wrapping one workspace-scoped result.
 * @returns the accepted business value.
 */
function unwrapReply<T>(
  carried: { ok: true; value: { ok: true; value: T } | { ok: false; error: { message: string } } }
    | { ok: false; error: { message: string } },
): T {
  if (!carried.ok) throw new Error(carried.error.message)
  const result = carried.value
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

/**
 * Project one stored digest onto what the dialog renders. Structural by
 * design: the fields are named here rather than imported, so this Client
 * package takes no dependency on the Host package's type module.
 * @param digest - the stored digest as the Remote returned it.
 * @returns the dialog's view of it.
 */
function memoryView(digest: {
  digest: string
  generatedAt: string
  source: 'generated' | 'user'
  sampledFiles: number
  totalFiles: number
}): ProjectMemoryView {
  return {
    digest: digest.digest,
    generatedAt: digest.generatedAt,
    source: digest.source,
    sampledFiles: digest.sampledFiles,
    totalFiles: digest.totalFiles,
  }
}

export type { WorkspaceKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The workspace browsing region and pick/create flow copy. */
    workspace: WorkspaceKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'workspace'

/**
 * Required services (cordis fiber inject). The target slots are declared by
 * the ui-sidebar / ui-conversation applies, whose activation order relative
 * to this one is NOT constrained: dsh.client.inject edges are informational
 * (loading/prefetch metadata, never apply sequencing) and neither owner
 * provides a waitable service. apply therefore depends on each slot
 * declaration through `slots.inject()` instead of assuming order.
 */
export const inject = [
  'slots', 'sessions', 'workspaces', 'locale', 'remote', 'remote.projectMemory', 'remote.projectInfo',
  'remote.projectDeployment',
]

/**
 * Register the browser and picker once their slot declarations are on the
 * ledger. Inject factories return plain callbacks; data reads use the
 * framework's global hooks.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en }), 'ui-workspace: dictionaries')

  const searchSessions: WorkspaceBrowserInjected['searchSessions'] = async (query, signal) => {
    const result = await ctx.sessions.search(query, signal)
    if (!result.ok) throw new Error(result.error.message)
    return result.value
  }

  // Stable per-surface occupancy sources (the renderer's hook cache keys by
  // source identity): true while that surface's flow hole is filled.
  const flowSource = (
    hole: DirectoryFlowSlotName | RepoFlowSlotName | ExecutionTargetFlowSlotName,
  ): HostObservable<boolean> => ({
    getSnapshot: () => ctx.slots.entries(hole).length > 0,
    subscribe: listener => ctx.slots.subscribe(hole, listener),
  })
  const browserFlowSource = flowSource('sidebar.workspaces.directoryFlow')
  const pickerFlowSource = flowSource('conversation.hero.workspace.directoryFlow')
  const browserGithubSource = flowSource('sidebar.workspaces.githubFlow')
  const pickerGithubSource = flowSource('conversation.hero.workspace.githubFlow')
  const browserTargetSource = flowSource('sidebar.workspaces.executionTarget')
  const pickerTargetSource = flowSource('conversation.hero.workspace.executionTarget')
  const browserInjected = (): WorkspaceBrowserInjected => ({
    // Explicit group actions keep their target; unscoped New Session inherits
    // the current Session Workspace before the recent-Workspace fallback.
    startSession: (workspaceId) => { ctx.workspaces.startSession(workspaceId) },
    open: (sessionId) => { ctx.sessions.open(sessionId) },
    searchSessions,
    searchResultLimit: ctx.sessions.searchResultLimit,
    renameSession: async (sessionId, title) => {
      // Row → session-face hop: rename is a per-session verb (ISession), not
      // a list-service verb; the binding resolves any listed session.
      const session = ctx.sessions.binding(sessionId)?.session
      if (session === undefined) throw new Error(`unknown session "${sessionId}"`)
      const result = await session.rename(title)
      if (!result.ok) throw new Error(result.error.message)
    },
    forkSession: (sessionId) => {
      ctx.sessions.fork({ sessionId, increaseTitle: true })
        .then((childId) => { ctx.sessions.open(childId) })
        .catch(() => {
          // Fork or child-rename failure keeps the current selection.
        })
    },
    renameWorkspace: async (workspaceId, title) => { await ctx.workspaces.rename(workspaceId, title) },
    deleteWorkspace: async (workspaceId) => { await ctx.workspaces.delete(workspaceId) },
    projectMemory: {
      read: async (workspaceId) => {
        const stored = unwrapReply(await ctx.remote.projectMemory.read(workspaceId))
        return stored === null ? null : memoryView(stored)
      },
      save: async (workspaceId, digest) =>
        memoryView(unwrapReply(await ctx.remote.projectMemory.save(workspaceId, digest))),
      regenerate: async workspaceId =>
        memoryView(unwrapReply(await ctx.remote.projectMemory.refresh(workspaceId)).digest),
    },
    projectInfo: {
      // No projection: the Client view mirrors the Remote reply field for
      // field, so this assignment is itself the check that they agree.
      read: async workspaceId => unwrapReply(await ctx.remote.projectInfo.read(workspaceId)),
      analyze: async workspaceId => unwrapReply(await ctx.remote.projectInfo.analyze(workspaceId)),
    },
    deployment: {
      // No projection: every verb answers with the same configuration the
      // dialog renders, field for field, so these assignments are themselves
      // the check that the Client view and the Remote reply agree.
      read: async workspaceId => unwrapReply(await ctx.remote.projectDeployment.read(workspaceId)),
      saveSteps: async (workspaceId, steps) =>
        unwrapReply(await ctx.remote.projectDeployment.saveSteps(workspaceId, steps)),
      resetSteps: async workspaceId => unwrapReply(await ctx.remote.projectDeployment.resetSteps(workspaceId)),
      setVariable: async (workspaceId, key, value) =>
        unwrapReply(await ctx.remote.projectDeployment.setVariable(workspaceId, key, value)),
      deleteVariable: async (workspaceId, key) =>
        unwrapReply(await ctx.remote.projectDeployment.deleteVariable(workspaceId, key)),
      importDotenv: async (workspaceId, document, overwrite) =>
        unwrapReply(await ctx.remote.projectDeployment.importDotenv(workspaceId, document, overwrite)),
    },
    insertWorkspaceBefore: async (workspaceId, beforeWorkspaceId) => {
      await ctx.workspaces.insertBefore(workspaceId, beforeWorkspaceId)
    },
    archiveSession: async (sessionId) => { await ctx.workspaces.archiveSession(sessionId) },
    insertSessionBefore: async (workspaceId, sessionId, beforeSessionId) => {
      await ctx.workspaces.insertSessionBefore(workspaceId, sessionId, beforeSessionId)
    },
    createWorkspace: input => ctx.workspaces.create(input),
    hooks: {
      directoryFlow: browserFlowSource,
      githubFlow: browserGithubSource,
      executionTargetFlow: browserTargetSource,
    },
  })
  const pickerInjected = (): WorkspacePickerInjected => ({
    createWorkspace: input => ctx.workspaces.create(input),
    hooks: {
      directoryFlow: pickerFlowSource,
      githubFlow: pickerGithubSource,
      executionTargetFlow: pickerTargetSource,
    },
  })
  // Each registration declares its child holes in the same call; slot
  // injection follows both the owner and declaration HMR lifetimes.
  ctx.slots.inject('sidebar.workspaces', () => ctx.slots.register(
    {
      name: 'sidebar.workspaces',
      children: {
        'sidebar.workspaces.directoryFlow': { kind: 'single', scope: 'root' },
        'sidebar.workspaces.githubFlow': { kind: 'single', scope: 'root' },
        'sidebar.workspaces.executionTarget': { kind: 'single', scope: 'root' },
      },
      store: createWorkspaceViewStore(),
      inject: browserInjected,
      locale: NS,
    },
    WorkspaceBrowser,
  ))
  ctx.slots.inject('conversation.hero.workspace', () => ctx.slots.register(
    {
      name: 'conversation.hero.workspace',
      children: {
        'conversation.hero.workspace.directoryFlow': { kind: 'single', scope: 'root' },
        'conversation.hero.workspace.githubFlow': { kind: 'single', scope: 'root' },
        'conversation.hero.workspace.executionTarget': { kind: 'single', scope: 'root' },
      },
      inject: pickerInjected,
      locale: NS,
    },
    WorkspacePicker,
  ))
}
