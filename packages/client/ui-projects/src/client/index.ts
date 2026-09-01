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
import type { BoundActions } from '@deepseek-ai/dsh-client-ui-slots'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  GithubDeviceFlowStart, GithubDevicePollResult, GithubDisconnectResult,
} from '@deepseek-ai/dsh-github/client'
import type { AnswerClarificationRequest } from '@deepseek-ai/dsh-story-run/client'
import { ProjectController } from './controller.ts'
import { StoryRunController } from './story-run-controller.ts'
import { createProjectsPageStore } from './page-store.ts'
import type { ProjectRemote, ProjectsInjected, ProjectsPageInjected, StoryRunRemote } from './slots.ts'
import { ProjectsAction } from './ProjectsAction.tsx'
import { ProjectsPage } from './ProjectsPage.tsx'
import { en, NS, type ProjectsKey } from './locales.ts'

type PageActions = BoundActions<ReturnType<typeof createProjectsPageStore>>

export { ProjectController } from './controller.ts'
export { StoryRunController, isAdvancing } from './story-run-controller.ts'
export type { StoryRunView } from './story-run-controller.ts'
export type {
  ProjectsInjected, ProjectsPageInjected, ProjectRemote, ProjectView,
  StoryRunActionResult, StoryRunRemote,
} from './slots.ts'
export { ProjectsAction } from './ProjectsAction.tsx'
export { ProjectsPage } from './ProjectsPage.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    projects: ProjectsKey
  }
}

export const inject = ['slots', 'remote', 'remote.projects', 'remote.github', 'locale']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en }), 'ui-projects: dictionaries')

  const remoteProjects = (ctx.remote as unknown as { projects?: ProjectRemote }).projects
  const controller = new ProjectController(remoteProjects)
  // The pipeline is an optional composition: a deployment may serve the
  // Projects board without it, and every run verb then refuses with NO_REMOTE
  // rather than the surface failing to mount.
  const remoteStoryRuns = (ctx.remote as unknown as { storyRuns?: StoryRunRemote }).storyRuns
  const storyRuns = new StoryRunController(remoteStoryRuns)
  const pageStore = createProjectsPageStore()
  ctx.effect(() => () => {
    controller.dispose()
    storyRuns.dispose()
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
      onOpenStoryRuns: (projectId: string) => { storyRuns.open(projectId) },
      hooks: { projects: controller, storyRuns },
    }),
  }, ProjectsAction))

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'projects-page',
    order: 15,
    locale: NS,
    store: pageStore,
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
      onOpenStoryRuns: (projectId: string) => { storyRuns.open(projectId) },
      hooks: { projects: controller, storyRuns },
    }),
  }, ProjectsPage))
}
