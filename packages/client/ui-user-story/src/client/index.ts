/**
 * User-story surface plugin, browser half: a `sidebar.footer.action` trigger
 * that opens the user-story module as a full-screen page in `shell.overlay`.
 * The store is root-scoped (one durable list shared across every session), so
 * this plugin owns no session binding and no projection — the live list
 * reaches the components through a {@link UserStoryController} published in
 * the inject `hooks` compartment, and the create/load verbs ride the
 * session-less userStory Remote API. Page open/closed state lives in a shared
 * page store declared on both entries.
 */
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
// Type-only: pulls the generated Remote API and ctx.remote merge through the Client assembly boundary.
import type { WorkspaceId } from '@deepseek-ai/dsh-api-remotes/client'
// Type-only: pulls the ui-sidebar SlotMap merge (the sidebar.footer.action entry).
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
// Type-only: pulls the ui-layout SlotMap merge (the shell.overlay entry).
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { BoundActions } from '@deepseek-ai/dsh-client-ui-slots'
import { UserStoryController } from './controller.ts'
import { createUserStoryPageStore } from './page-store.ts'
import { formatStoryPrompt } from './prompt.ts'
import type { DevelopDestination, DevelopStoryResult, UserStoryInjected, UserStoryPageInjected } from './slots.ts'
import { UserStoryAction } from './UserStoryAction.tsx'
import { UserStoryPage } from './UserStoryPage.tsx'
import { en, NS, type UserStoryKey } from './locales.ts'
import type { UserStory } from '@deepseek-ai/dsh-user-story/client'

/** The baked write set of the shared page store (what inject factories receive). */
type PageActions = BoundActions<ReturnType<typeof createUserStoryPageStore>>

export { UserStoryController } from './controller.ts'
export type { UserStoryInjected, UserStoryPageInjected, UserStoryRemote, UserStoryView } from './slots.ts'
export type { DevelopDestination, DevelopStoryResult } from './slots.ts'
export { UserStoryAction } from './UserStoryAction.tsx'
export { UserStoryPage } from './UserStoryPage.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The user-story surface's copy. */
    userStory: UserStoryKey
  }
}

/**
 * Required services for the footer entry, the userStory and github Remotes,
 * copy, and the Develop flow's workspace/session seats. The Develop verb
 * connects the owning workspace's blank session through `ctx.workspaces` and
 * reveals it through `ctx.sessions`.
 */
export const inject = ['slots', 'remote', 'remote.userStories', 'remote.github', 'locale', 'workspaces', 'sessions']

/**
 * Client plugin body: the sidebar trigger and the full-screen page, sharing
 * one object-layer controller and one page store.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en }), 'ui-user-story: dictionaries')

  // One controller backs the trigger badge and the page list; one page store
  // carries open/closed between them. Both lifetimes are the plugin fiber's.
  const controller = new UserStoryController(ctx.remote.userStories)
  const pageStore = createUserStoryPageStore()
  ctx.effect(() => () => { controller.dispose() }, 'ui-user-story: controller')

  // Develop flow: spin a fresh development conversation out of one story.
  // Resolve the target workspace — for a local destination the current
  // session's workspace, else the most recent; for a GitHub destination the
  // provisioned clone — connect its blank session (reuse-or-create), reveal
  // it, and send the story as the opening prompt. connectWorkspace's
  // resolution guarantee makes sessions.binding resolve synchronously for the
  // returned id. The page closes (through the store's baked actions) only
  // after the prompt is accepted; failure stays on the card.
  const resolveLocalWorkspace = (): WorkspaceId | undefined => {
    const workspace = ctx.workspaces.list.getSnapshot()
    const current = ctx.sessions.list.getSnapshot().current
    const currentWorkspaceId = current === undefined
      ? undefined
      : workspace.items.find(item => item.sessionIds.includes(current))?.workspaceId
    return currentWorkspaceId ?? workspace.recentWorkspaceId
  }
  const developStory = async (
    story: UserStory,
    destination: DevelopDestination | undefined,
    close: () => void,
  ): Promise<DevelopStoryResult> => {
    let target: WorkspaceId | undefined
    if (destination?.kind === 'github') {
      target = await provisionWorkspace(ctx, destination.fullName)
    } else {
      target = resolveLocalWorkspace()
    }
    if (target === undefined) {
      return { ok: false, error: { code: 'NO_WORKSPACE', message: 'no workspace to develop against' } }
    }
    let sessionId
    try {
      sessionId = await ctx.workspaces.connectWorkspace(target)
    } catch (reason) {
      return { ok: false, error: { code: 'CONNECT_FAILED', message: reason instanceof Error ? reason.message : String(reason) } }
    }
    const session = ctx.sessions.binding(sessionId)?.session
    if (session === undefined) {
      return { ok: false, error: { code: 'NO_SESSION', message: `session "${sessionId}" is not resolvable` } }
    }
    ctx.sessions.open(sessionId)
    const result = await session.prompt([{ type: 'text', text: formatStoryPrompt(story) }], 'queue')
    if (!result.ok) {
      return { ok: false, error: { code: 'PROMPT_FAILED', message: result.error.message } }
    }
    close()
    return { ok: true }
  }

  const githubStatus = async () => await ctx.remote.github.status()
  const githubRepos = async () => await ctx.remote.github.listRepos()

  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
    name: 'sidebar.footer.action',
    id: 'user-story',
    order: 20,
    locale: NS,
    store: pageStore,
    inject: (actions: PageActions): UserStoryInjected => ({
      onCreate: async request => await controller.create(request),
      onLoad: () => { void controller.ensure() },
      onDevelop: async (story, destination) => await developStory(story, destination, () => { actions.close() }),
      onGithubStatus: githubStatus,
      onGithubRepos: githubRepos,
      hooks: { stories: controller },
    }),
  }, UserStoryAction))

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'user-story-page',
    order: 20,
    locale: NS,
    store: pageStore,
    inject: (actions: PageActions): UserStoryPageInjected => ({
      onCreate: async request => await controller.create(request),
      onLoad: () => { void controller.ensure() },
      onDevelop: async (story, destination) => await developStory(story, destination, () => { actions.close() }),
      onGithubStatus: githubStatus,
      onGithubRepos: githubRepos,
      hooks: { stories: controller },
    }),
  }, UserStoryPage))
}

/**
 * Provision a GitHub repo as a workspace and return its workspace id, or
 * undefined when the repo could not be cloned or its clone could not be
 * registered — the caller reports either as an unavailable destination.
 */
async function provisionWorkspace(ctx: ClientContext, fullName: string): Promise<WorkspaceId | undefined> {
  const provisioned = await ctx.remote.github.provision({ fullName })
  if (!provisioned.ok) {
    return undefined
  }
  try {
    return (await ctx.workspaces.create({ path: provisioned.value.path })).workspaceId
  } catch {
    // WorkspaceCreateError: the clone exists but the Host refused to register
    // it as a workspace, and there is no other path to a workspace id here.
    return undefined
  }
}
