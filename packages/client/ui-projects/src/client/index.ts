/**
 * Projects surface client plugin:
 * - A sidebar.footer.action trigger button with live counter badge
 * - A shell.overlay full-screen Projects management page
 * @module @deepseek-ai/dsh-client-ui-projects
 */

import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { BoundActions } from '@deepseek-ai/dsh-client-ui-slots'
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

  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
    name: 'sidebar.footer.action',
    id: 'projects',
    order: 15,
    locale: NS,
    store: pageStore,
    inject: (_actions: PageActions): ProjectsInjected => ({
      onCreate: async request => await controller.create(request),
      onDelete: async id => await controller.delete(id),
      onLoad: () => { void controller.ensure() },
      onGithubStatus: githubStatus,
      onGithubRepos: githubRepos,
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
      onLoad: () => { void controller.ensure() },
      onGithubStatus: githubStatus,
      onGithubRepos: githubRepos,
      hooks: { projects: controller },
    }),
  }, ProjectsPage))
}
