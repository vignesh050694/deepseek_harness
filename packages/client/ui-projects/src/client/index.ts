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
import { ProjectController } from './controller.ts'
import { createProjectsPageStore } from './page-store.ts'
import type { ProjectRemote, ProjectsInjected, ProjectsPageInjected } from './slots.ts'
import { ProjectsAction } from './ProjectsAction.tsx'
import { ProjectsPage } from './ProjectsPage.tsx'
import { en, NS, type ProjectsKey } from './locales.ts'

type PageActions = BoundActions<ReturnType<typeof createProjectsPageStore>>

export { ProjectController } from './controller.ts'
export type { ProjectsInjected, ProjectsPageInjected, ProjectRemote, ProjectView } from './slots.ts'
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
  const pageStore = createProjectsPageStore()
  ctx.effect(() => () => { controller.dispose() }, 'ui-projects: controller')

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

  const githubCreatePullRequest = async (request: {
    fullName: string
    title: string
    body?: string
    branch: string
    baseBranch?: string
    files?: readonly { path: string; content: string }[]
  }) => {
    const gh = ctx.remote.github as unknown as {
      createPullRequest: (req: typeof request) => Promise<RemoteResult<{
        ok: boolean
        prUrl?: string
        prNumber?: number
        message?: string
      }>>
    }
    return await gh.createPullRequest(request)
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
      onUpdateStoryStatus: async request => await controller.updateStoryStatus(request),
      onDeleteStory: async request => await controller.deleteStory(request),
      onLoad: () => { void controller.ensure() },
      onGithubStatus: githubStatus,
      onGithubRepos: githubRepos,
      onGithubBranches: githubBranches,
      onGithubConnectToken: githubConnectToken,
      onGithubStartDeviceFlow: githubStartDeviceFlow,
      onGithubPollDeviceFlow: githubPollDeviceFlow,
      onGithubDisconnect: githubDisconnect,
      onGithubCreatePullRequest: githubCreatePullRequest,
      hooks: { projects: controller },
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
      onUpdateStoryStatus: async request => await controller.updateStoryStatus(request),
      onDeleteStory: async request => await controller.deleteStory(request),
      onLoad: () => { void controller.ensure() },
      onGithubStatus: githubStatus,
      onGithubRepos: githubRepos,
      onGithubBranches: githubBranches,
      onGithubConnectToken: githubConnectToken,
      onGithubStartDeviceFlow: githubStartDeviceFlow,
      onGithubPollDeviceFlow: githubPollDeviceFlow,
      onGithubDisconnect: githubDisconnect,
      onGithubCreatePullRequest: githubCreatePullRequest,
      hooks: { projects: controller },
    }),
  }, ProjectsPage))
}
