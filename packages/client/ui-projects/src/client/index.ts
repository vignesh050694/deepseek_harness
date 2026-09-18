/**
 * Projects surface client plugin:
 * - A sidebar.footer.action trigger button with live counter badge
 * - A shell.overlay full-screen Projects management page & Kanban Story board
 * @module @deepseek-ai/dsh-client-ui-projects
 */

import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
// The Models tab's own slot declaration, merged into SlotMap on import.
import './slot-contract.ts'
import type { BoundActions } from '@deepseek-ai/dsh-client-ui-slots'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  GithubDeviceFlowStart, GithubDevicePollResult, GithubDisconnectResult,
} from '@deepseek-ai/dsh-github/client'
import type { AnswerClarificationRequest } from '@deepseek-ai/dsh-story-run/client'
import { ProjectController } from './controller.ts'
import { StoryRunController } from './story-run-controller.ts'
import { StoryPreviewController } from './story-preview-controller.ts'
import { SpecPacketController } from './spec-packet-controller.ts'
import { createProjectsPageStore } from './page-store.ts'
import type {
  ProjectRemote, ProjectsInjected, ProjectsPageInjected, SpecPacketRemote,
  StoryPreviewRemote, StoryRunRemote,
} from './slots.ts'
import type { SpecStorySelection } from '@deepseek-ai/dsh-spec-packet/client'
import { ProjectsAction } from './ProjectsAction.tsx'
import { ProjectsPage } from './ProjectsPage.tsx'
import { en, NS, type ProjectsKey } from './locales.ts'

type PageActions = BoundActions<ReturnType<typeof createProjectsPageStore>>

export { ProjectController } from './controller.ts'
export { StoryRunController, isAdvancing, isAwaitingAnswers } from './story-run-controller.ts'
export type { StoryRunView } from './story-run-controller.ts'
export { StoryPreviewController } from './story-preview-controller.ts'
export type { StoryPreviewView } from './story-preview-controller.ts'
export { StoryPreviewTab } from './StoryPreviewTab.tsx'
export { SpecPacketController, fileToBase64 } from './spec-packet-controller.ts'
export type { SpecBundleView } from './spec-packet-controller.ts'
export { SpecImportModal } from './SpecImportModal.tsx'
export type {
  ProjectsInjected, ProjectsPageInjected, ProjectRemote, ProjectView,
  SpecPacketActionResult, SpecPacketRemote,
  StoryPreviewActionResult, StoryPreviewRemote, StoryRunActionResult, StoryRunRemote,
} from './slots.ts'
export { ProjectsAction } from './ProjectsAction.tsx'
export { ProjectsPage } from './ProjectsPage.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    projects: ProjectsKey
  }
}

export const inject = [
  'slots', 'remote', 'remote.projects', 'remote.github', 'remote.storyRuns',
  'remote.storyPreviews', 'remote.specPackets', 'locale',
]

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en }), 'ui-projects: dictionaries')

  const remoteProjects = (ctx.remote as unknown as { projects?: ProjectRemote }).projects
  const controller = new ProjectController(remoteProjects)
  // Declared in `inject` beside the other two namespaces: the cordis property
  // proxy refuses `ctx.remote.<name>` that no injection names, so a cast alone
  // satisfies the compiler and then fails at load. The controller still accepts
  // an absent Remote — that path serves its tests, not a deployment.
  const remoteStoryRuns = (ctx.remote as unknown as { storyRuns?: StoryRunRemote }).storyRuns
  const storyRuns = new StoryRunController(remoteStoryRuns)
  const remoteStoryPreviews = (ctx.remote as unknown as { storyPreviews?: StoryPreviewRemote }).storyPreviews
  const storyPreviews = new StoryPreviewController(remoteStoryPreviews)
  const remoteSpecPackets = (ctx.remote as unknown as { specPackets?: SpecPacketRemote }).specPackets
  const specBundles = new SpecPacketController(remoteSpecPackets)
  const pageStore = createProjectsPageStore()
  ctx.effect(() => () => {
    controller.dispose()
    storyRuns.dispose()
    storyPreviews.dispose()
    specBundles.dispose()
  }, 'ui-projects: controllers')

  const githubStatus = async () => await ctx.remote.github.status()
  const githubRepos = async () => await ctx.remote.github.listRepos()
  const githubBranches = async (fullName: string) => {
    const gh = ctx.remote.github as unknown as {
      listBranches: (req: { fullName: string }) => Promise<RemoteResult<{ branches: readonly string[] }>>
    }
    return await gh.listBranches({ fullName })
  }

  const githubConnectToken = async (token: string) => {
    const gh = ctx.remote.github as unknown as {
      connectToken: (req: { token: string }) => Promise<RemoteResult<{ account: unknown }>>
    }
    return await gh.connectToken({ token })
  }

  const githubStartDeviceFlow = async () => {
    const gh = ctx.remote.github as unknown as {
      startDeviceFlow: () => Promise<RemoteResult<GithubDeviceFlowStart>>
    }
    return await gh.startDeviceFlow()
  }

  const githubPollDeviceFlow = async () => {
    const gh = ctx.remote.github as unknown as {
      pollDeviceFlow: () => Promise<RemoteResult<GithubDevicePollResult>>
    }
    return await gh.pollDeviceFlow()
  }

  const githubDisconnect = async () => {
    const gh = ctx.remote.github as unknown as {
      disconnect: () => Promise<RemoteResult<GithubDisconnectResult>>
    }
    return await gh.disconnect()
  }

  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
    name: 'sidebar.footer.action',
    id: 'projects',
    order: 15,
    locale: NS,
    store: pageStore,
    inject: (_actions: PageActions): ProjectsInjected => ({
      onCreate: async request => await controller.create(request),
      onDelete: async id => await controller.delete(id),
      onCreateStory: async request => await controller.createStory(request),
      onDeleteStory: async request => await controller.deleteStory(request),
      onLoad: () => { void controller.ensure() },
      onGithubStatus: githubStatus,
      onGithubRepos: githubRepos,
      onGithubBranches: githubBranches,
      onGithubConnectToken: githubConnectToken,
      onGithubStartDeviceFlow: githubStartDeviceFlow,
      onGithubPollDeviceFlow: githubPollDeviceFlow,
      onGithubDisconnect: githubDisconnect,
      onStartStoryRun: async (projectId, storyId, sandboxId) =>
        await storyRuns.start(projectId, storyId, sandboxId),
      onAnswerClarification: async (request: AnswerClarificationRequest) =>
        await storyRuns.answer(request),
      onCancelStoryRun: async runId => await storyRuns.cancel(runId),
      onOpenStoryRuns: (projectId?: string) => { storyRuns.open(projectId) },
      onOpenSpecBundles: (projectId: string | undefined) => { specBundles.open(projectId) },
      onImportSpecBundle: async (file: File) => await specBundles.importArchive(file),
      onCreateSpecStories: async (selections: readonly SpecStorySelection[]) => {
        const result = await specBundles.createStories(selections)
        // The rows were created through the spec-packet service, so the project
        // controller never saw them; without this the board keeps drawing the
        // story list it last read.
        if (result.ok) await controller.reload()
        return result
      },
      onSelectSpecBundle: async (bundleId: string) => await specBundles.selectBundle(bundleId),
      onClearSpecBundle: () => { specBundles.clear() },
      onOpenStorySpec: (bundleId: string | undefined, packetId: string | undefined) => {
        specBundles.openStory(bundleId, packetId)
      },
      onOpenStoryPreview: (runId: string | undefined) => { storyPreviews.open(runId) },
      onStartStoryPreview: async (runId: string, command: string) =>
        await storyPreviews.start(runId, command),
      onStopStoryPreview: async (runId: string) => await storyPreviews.stop(runId),
      hooks: {
        projects: controller, storyRuns, storyPreviews, specBundles,
        storySpec: {
          getSnapshot: specBundles.getSpecSnapshot,
          subscribe: specBundles.subscribeSpec,
        },
      },
    }),
  }, ProjectsAction))

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'projects-page',
    order: 15,
    locale: NS,
    store: pageStore,
    // The Models tab's body comes from whichever plugin owns story-run model
    // routing. Declaring it as a child is how this page reaches it: the client
    // bundle admits no cross-plugin value import, so the component arrives
    // through the slot rather than through an import of its module.
    children: { 'cadence.models.page': { kind: 'list', scope: 'root' } },
    inject: (_actions: PageActions): ProjectsPageInjected => ({
      onCreate: async request => await controller.create(request),
      onDelete: async id => await controller.delete(id),
      onCreateStory: async request => await controller.createStory(request),
      onDeleteStory: async request => await controller.deleteStory(request),
      onLoad: () => { void controller.ensure() },
      onGithubStatus: githubStatus,
      onGithubRepos: githubRepos,
      onGithubBranches: githubBranches,
      onGithubConnectToken: githubConnectToken,
      onGithubStartDeviceFlow: githubStartDeviceFlow,
      onGithubPollDeviceFlow: githubPollDeviceFlow,
      onGithubDisconnect: githubDisconnect,
      onStartStoryRun: async (projectId, storyId, sandboxId) =>
        await storyRuns.start(projectId, storyId, sandboxId),
      onAnswerClarification: async (request: AnswerClarificationRequest) =>
        await storyRuns.answer(request),
      onCancelStoryRun: async runId => await storyRuns.cancel(runId),
      onOpenStoryRuns: (projectId?: string) => { storyRuns.open(projectId) },
      onOpenSpecBundles: (projectId: string | undefined) => { specBundles.open(projectId) },
      onImportSpecBundle: async (file: File) => await specBundles.importArchive(file),
      onCreateSpecStories: async (selections: readonly SpecStorySelection[]) => {
        const result = await specBundles.createStories(selections)
        // The rows were created through the spec-packet service, so the project
        // controller never saw them; without this the board keeps drawing the
        // story list it last read.
        if (result.ok) await controller.reload()
        return result
      },
      onSelectSpecBundle: async (bundleId: string) => await specBundles.selectBundle(bundleId),
      onClearSpecBundle: () => { specBundles.clear() },
      onOpenStorySpec: (bundleId: string | undefined, packetId: string | undefined) => {
        specBundles.openStory(bundleId, packetId)
      },
      onOpenStoryPreview: (runId: string | undefined) => { storyPreviews.open(runId) },
      onStartStoryPreview: async (runId: string, command: string) =>
        await storyPreviews.start(runId, command),
      onStopStoryPreview: async (runId: string) => await storyPreviews.stop(runId),
      hooks: {
        projects: controller, storyRuns, storyPreviews, specBundles,
        storySpec: {
          getSnapshot: specBundles.getSpecSnapshot,
          subscribe: specBundles.subscribeSpec,
        },
      },
    }),
  }, ProjectsPage))
}
